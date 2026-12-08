import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../common/config/app-config.js';
import { emptyApiUsage, runWithApiUsage } from '../common/http/api-usage.js';
import type { Track } from '../generated/prisma/client.js';
import { TrackSource } from '../generated/prisma/enums.js';
import {
  RECOGNITION_CLIENT,
  type RecognitionClient,
  RecognitionError,
  type RecognizedSong,
} from '../recognition/recognition.client.js';
import { memoizeLookups, type SpotifyLookups } from '../spotify/memoized-lookups.js';
import { SPOTIFY_CLIENT, type SpotifyClient, SpotifyError } from '../spotify/spotify.client.js';
import { findBestMatch, type MatchResult, type TrackCandidate } from '../track/track-matcher.js';
import { type FoundTrack, fromRecognized, mergeWithRecognition } from '../track/track-merge.js';
import { parseTrackList } from '../track/track-parser.js';
import {
  thumbnailUrls,
  type VideoInfo,
  YOUTUBE_CLIENT,
  type YoutubeClient,
  YoutubeError,
} from '../youtube/youtube.client.js';
import { type ConversionWithTracks, ConversionRepository } from './conversion.repository.js';
import { ConversionFailure } from './domain/conversion-failure.js';
import { ConversionStatus } from './domain/conversion-status.js';

const PLAYLIST_NAME_MAX_LENGTH = 100;

interface TrackList {
  source: TrackSource;
  tracks: FoundTrack[];
}

/**
 * 변환 파이프라인.
 *
 *   QUEUED → FETCHING_YOUTUBE → PARSING / RECOGNIZING → MATCHING → CREATING_PLAYLIST → COMPLETED
 *
 * 곡 목록은 설명란·댓글 파싱(PARSING)과 음원 인식(RECOGNIZING) 두 군데서 찾는다.
 * - 실제 인식 서비스(AudD, ACRCloud)를 쓰면 둘 다 하고 시각으로 합친다(mergeWithRecognition).
 *   적힌 목록은 곡을 빠짐없이 알려 주지만 이름이 별칭·한글이라 엉뚱한 곡에 매칭되기 쉽고,
 *   인식은 실제로 재생된 곡의 정식 이름을 주지만 짧은 곡·편곡을 놓친다.
 *   한쪽만 있으면 그쪽을 쓴다.
 * - 그 밖에는 설명란·댓글이 먼저고, 곡 목록이 없거나 YouTube를 일시적으로 쓸 수 없을 때만 음원 인식을 거친다.
 * 어느 단계에서든 실패하면 FAILED로 끝난다.
 */
@Injectable()
export class ConversionProcessor {
  private readonly logger = new Logger(ConversionProcessor.name);

  private readonly recognitionFirst: boolean;

  constructor(
    config: AppConfig,
    private readonly repository: ConversionRepository,
    @Inject(YOUTUBE_CLIENT) private readonly youtube: YoutubeClient,
    @Inject(SPOTIFY_CLIENT) private readonly spotify: SpotifyClient,
    @Inject(RECOGNITION_CLIENT) private readonly recognition: RecognitionClient,
  ) {
    this.recognitionFirst = config.usesRealRecognition;
  }

  async process(conversionId: string): Promise<void> {
    const conversion = await this.repository.findById(conversionId);
    if (!conversion) return;

    const usage = emptyApiUsage();
    try {
      await runWithApiUsage(usage, () => this.run(conversion));
    } catch (error) {
      const failure = this.toFailure(error);
      await this.repository.fail(conversionId, failure);
      this.logger.log(`${conversionId} FAILED ${failure.code}: ${failure.message}`);
    } finally {
      await this.repository.saveApiUsage(conversionId, usage);
    }
  }

  private async run(conversion: ConversionWithTracks): Promise<void> {
    const { id, videoId } = conversion;
    const video = await this.fetchVideo(id, videoId);
    const trackList = await this.findTrackList(id, videoId, video);

    await this.repository.startMatching(id, trackList.source, trackList.tracks);
    const matchedUris = await this.matchTracks(conversion, trackList.tracks);

    await this.createPlaylist(conversion, video, matchedUris);
    this.logger.log(`${id} COMPLETED (${matchedUris.length}/${trackList.tracks.length}곡)`);
  }

  /** 영상 정보를 가져온다. YouTube를 일시적으로 쓸 수 없으면 null을 돌려주고 음원 인식으로 넘어간다. */
  private async fetchVideo(id: string, videoId: string): Promise<VideoInfo | null> {
    await this.repository.updateStatus(id, ConversionStatus.FETCHING_YOUTUBE);
    try {
      const video = await this.youtube.getVideo(videoId);
      if (!video) throw ConversionFailure.videoUnavailable();

      await this.repository.saveVideo(id, video);
      return video;
    } catch (error) {
      if (error instanceof YoutubeError && error.isTemporary) {
        this.logger.warn(`${id} YouTube 조회 실패 → 음원 인식으로 진행: ${error.message}`);
        return null;
      }
      throw error;
    }
  }

  private async findTrackList(id: string, videoId: string, video: VideoInfo | null): Promise<TrackList> {
    const parsed = video && (await this.parseTrackList(id, video));
    if (!this.recognitionFirst) {
      return parsed ?? this.recognizedOnly(await this.recognize(id, videoId), video);
    }

    const songs = await this.recognize(id, videoId).catch((error: unknown) => {
      if (!(parsed && error instanceof RecognitionError)) throw error;
      this.logger.warn(`${id} 음원 인식 실패 → 설명란·댓글 곡 목록으로 진행: ${error.message}`);
      return [];
    });
    if (!parsed) return this.recognizedOnly(songs, video);
    if (songs.length === 0) return parsed;

    const merged = mergeWithRecognition(parsed.tracks, songs);
    return merged ? { source: parsed.source, tracks: merged } : this.recognizedOnly(songs, video);
  }

  /** 설명란 → 업로더 댓글 → 나머지 상위 댓글 순으로 곡 목록을 찾는다. 없으면 null. */
  private async parseTrackList(id: string, video: VideoInfo): Promise<TrackList | null> {
    await this.repository.updateStatus(id, ConversionStatus.PARSING);

    const fromDescription = parseTrackList(video.description);
    if (fromDescription) return { source: TrackSource.DESCRIPTION, tracks: fromDescription };

    for (const comment of await this.fetchCommentsUploaderFirst(video)) {
      const fromComment = parseTrackList(comment);
      if (fromComment) return { source: TrackSource.COMMENT, tracks: fromComment };
    }
    return null;
  }

  private async fetchCommentsUploaderFirst(video: VideoInfo): Promise<string[]> {
    try {
      const comments = await this.youtube.getComments(video.videoId);
      const isUploader = (authorChannelId: string | null) => authorChannelId === video.channelId;
      return [
        ...comments.filter((comment) => isUploader(comment.authorChannelId)),
        ...comments.filter((comment) => !isUploader(comment.authorChannelId)),
      ].map((comment) => comment.text);
    } catch (error) {
      if (error instanceof YoutubeError && error.isTemporary) return [];
      throw error;
    }
  }

  private async recognize(id: string, videoId: string): Promise<RecognizedSong[]> {
    await this.repository.updateStatus(id, ConversionStatus.RECOGNIZING);
    return mergeConsecutiveDuplicates(await this.recognition.recognize(videoId));
  }

  private recognizedOnly(songs: RecognizedSong[], video: VideoInfo | null): TrackList {
    if (songs.length === 0) {
      // 영상 정보도 못 가져온 상태라면 YouTube 쪽 문제일 수 있으니 다시 시도할 수 있게 둔다.
      throw video
        ? ConversionFailure.noTracksFound()
        : ConversionFailure.acrcloudFailed('YouTube 조회 실패 후 음원 인식으로도 곡을 찾지 못했습니다.');
    }
    return { source: TrackSource.ACRCLOUD, tracks: songs.map(fromRecognized) };
  }

  /**
   * 곡마다 Spotify에서 찾아 결과를 저장하고, 찾은 곡의 URI를 돌려준다. 진행률은 저장된 결과 수로 계산된다.
   * @param found startMatching에 넘긴 목록. 저장된 곡과 같은 순서다.
   */
  private async matchTracks({ id, isMock }: ConversionWithTracks, found: FoundTrack[]): Promise<string[]> {
    const uris: string[] = [];
    const saved = await this.repository.findTracks(id);
    const lookups = memoizeLookups(this.spotify);

    for (const [index, track] of saved.entries()) {
      const uri = await this.matchTrack(track, found[index], lookups, isMock);
      if (uri) uris.push(uri);
    }
    return uris;
  }

  /**
   * 0. 인식 단서가 없는 곡은 다른 변환에서 같은 이름으로 찾은 곡을 그대로 쓴다. 검색하지 않는다.
   * 1. 음원 인식이 알려 준 Spotify 곡 ID
   * 2. 인식된 이름. 그 이름이 적힌 언어로 찾고, 아티스트가 다른 곡은 받지 않는다.
   * 3. 저장된 이름(설명란·댓글에 적힌 것, 없으면 인식된 것). 기본 언어로 찾는다.
   *    AudD는 영문 이름을 주지만 "? (물음표)"처럼 한글 제목만 있는 곡도 섞여 있다.
   */
  private async matchTrack(
    track: Track,
    hint: FoundTrack | undefined,
    lookups: SpotifyLookups,
    isMock: boolean,
  ): Promise<string | null> {
    const recognized = hint?.recognized;
    const previous = recognized
      ? null
      : await this.repository.findPreviousMatch(track.title, track.artist, isMock);
    if (previous) {
      await this.saveMatch(track, previous.candidate, previous.swapped);
      return previous.candidate.uri;
    }

    const byId = recognized?.spotifyTrackId ? await lookups.getTrack(recognized.spotifyTrackId) : null;
    if (byId) {
      await this.saveMatch(track, byId, false);
      return byId.uri;
    }

    const byRecognizedName = recognized && (await this.searchRecognized(recognized, lookups));
    if (byRecognizedName) {
      await this.saveMatch(track, byRecognizedName.candidate, false);
      return byRecognizedName.candidate.uri;
    }

    // 인식 결과에서 온 이름이면 제목과 아티스트가 뒤집혀 있을 일이 없다.
    const namedByRecognition = recognized?.title === track.title;
    const match = await findBestMatch((query) => lookups.searchTracks(query), track, {
      allowSwap: !namedByRecognition,
    });
    if (!match) {
      await this.repository.markTrackNotFound(track.id);
      return null;
    }
    await this.saveMatch(track, match.candidate, match.swapped);
    return match.candidate.uri;
  }

  private searchRecognized(song: RecognizedSong, lookups: SpotifyLookups): Promise<MatchResult | null> {
    const locale = song.searchLocale ?? undefined;
    return findBestMatch(
      (query) => lookups.searchTracks(query, locale),
      { title: song.title, artist: song.artists.join(', ') || null },
      { requireArtist: true, allowSwap: false },
    );
  }

  private async saveMatch(track: Track, candidate: TrackCandidate, swapped: boolean): Promise<void> {
    await this.repository.saveTrackMatch(track.id, {
      // "제목 - 아티스트" 순서였다면 바로잡아 저장한다.
      title: swapped ? (track.artist ?? track.title) : track.title,
      artist: swapped ? track.title : track.artist,
      spotifyTrackId: candidate.id,
      spotifyUri: candidate.uri,
      spotifyTitle: candidate.name,
      spotifyArtists: candidate.artists,
      spotifyUrl: candidate.url,
    });
  }

  private async createPlaylist(
    { id, videoId, isMock }: ConversionWithTracks,
    video: VideoInfo | null,
    matchedUris: string[],
  ): Promise<void> {
    if (matchedUris.length === 0) throw ConversionFailure.noTracksMatched();
    await this.repository.updateStatus(id, ConversionStatus.CREATING_PLAYLIST);

    const name = playlistName(video, videoId);
    const reusable = await this.repository.findReusablePlaylist(videoId, isMock);
    const playlist =
      reusable ?? (await this.spotify.createPlaylist(name, `https://www.youtube.com/watch?v=${videoId}`));
    await this.repository.savePlaylist(id, { spotifyId: playlist.id, url: playlist.url, name });

    // 같은 곡이 여러 번 나와도 플레이리스트에는 한 번만 넣는다.
    const uris = [...new Set(matchedUris)];
    await this.spotify.replaceTracks(playlist.id, uris);
    if (!reusable) await this.uploadCover(id, playlist.id, videoId);

    await this.repository.complete(id, uris.length);
  }

  /** 표지는 꾸밈이라 실패해도 변환은 성공으로 끝낸다. */
  private async uploadCover(id: string, playlistId: string, videoId: string): Promise<void> {
    try {
      await this.spotify.uploadCover(playlistId, thumbnailUrls(videoId));
    } catch (error) {
      this.logger.warn(`${id} 표지 업로드 실패: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private toFailure(error: unknown): ConversionFailure {
    if (error instanceof ConversionFailure) return error;
    if (error instanceof SpotifyError) return ConversionFailure.spotifyFailed(error.message);
    // 명세의 오류 코드는 ACRCloud 시절 이름(ACRCLOUD_FAILED) 그대로다. 지금은 "음원 인식 실패"라는 뜻이다.
    if (error instanceof RecognitionError) return ConversionFailure.acrcloudFailed(error.message);

    this.logger.error(error instanceof Error ? error.stack : String(error));
    return ConversionFailure.internal(error instanceof Error ? error.message : '알 수 없는 오류');
  }
}

/**
 * 영상 제목을 플레이리스트 이름으로 쓴다.
 * 보이지 않는 문자(U+202D 등)만으로 된 제목도 있어서, 글자·숫자가 하나도 없으면 기본 이름을 쓴다.
 */
export function playlistName(video: VideoInfo | null, videoId: string): string {
  const title = video?.title.trim();
  const usable = title && /[\p{L}\p{N}]/u.test(title) ? title : `YouTube ${videoId}`;
  return usable.slice(0, PLAYLIST_NAME_MAX_LENGTH);
}

/** 한 곡이 여러 구간으로 나뉘어 잡히면 같은 곡이 연속으로 나온다. */
function mergeConsecutiveDuplicates(songs: RecognizedSong[]): RecognizedSong[] {
  const sorted = [...songs].sort((a, b) => a.offsetSec - b.offsetSec);
  const isSameSong = (a: RecognizedSong, b: RecognizedSong) =>
    a.title === b.title && a.artists.join() === b.artists.join();
  return sorted.filter((song, index) => {
    const previous = sorted[index - 1];
    return !previous || !isSameSong(previous, song);
  });
}
