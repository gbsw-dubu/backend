import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service.js';
import { type Conversion, Prisma, type Track } from '../generated/prisma/client.js';
import { MatchStatus, type TrackSource } from '../generated/prisma/enums.js';
import type { ApiUsage } from '../common/http/api-usage.js';
import type { CreatedPlaylist } from '../spotify/spotify.client.js';
import type { MatchResult } from '../track/track-matcher.js';
import type { ParsedTrack } from '../track/track-parser.js';
import type { ConversionFailure } from './domain/conversion-failure.js';
import { ConversionStatus, inProgressStatuses } from './domain/conversion-status.js';

export type ConversionWithTracks = Conversion & { tracks: Track[] };

export interface NewConversion {
  videoId: string;
  isMock: boolean;
}

export interface NewConversionRequest {
  videoId: string;
  conversionId: string;
  ipHash: string;
  requestDay: string;
  requestedAt: Date;
}

export interface VideoSummary {
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
}

export interface SpotifyTrackMatch {
  title: string;
  artist: string | null;
  spotifyTrackId: string;
  spotifyUri: string;
  spotifyTitle: string;
  spotifyArtists: string[];
  spotifyUrl: string;
}

export interface SavedPlaylist {
  spotifyId: string;
  url: string;
  name: string;
}

/** 같은 영상의 작업이 이미 있어 dedupKey UNIQUE 제약에 걸렸을 때 */
export class DuplicateConversionError extends Error {}

const WITH_TRACKS = { tracks: { orderBy: { position: 'asc' } } } satisfies Prisma.ConversionInclude;

/** conversions·tracks 테이블 접근. Prisma는 이 클래스 밖에서 쓰지 않는다. */
@Injectable()
export class ConversionRepository {
  constructor(private readonly prisma: PrismaService) {}

  // ---------------------------------------------------------------------------
  // 조회
  // ---------------------------------------------------------------------------

  findById(id: string): Promise<ConversionWithTracks | null> {
    return this.prisma.conversion.findUnique({ where: { id }, include: WITH_TRACKS });
  }

  /** 같은 영상으로 처리 중이거나 재사용할 수 있는 작업 */
  findByDedupKey(videoId: string): Promise<ConversionWithTracks | null> {
    return this.prisma.conversion.findUnique({ where: { dedupKey: videoId }, include: WITH_TRACKS });
  }

  /** 같은 영상에서 실패하기 전에 이미 만들어 둔 플레이리스트 */
  async findReusablePlaylist(videoId: string, isMock: boolean): Promise<CreatedPlaylist | null> {
    const failed = await this.prisma.conversion.findFirst({
      where: { videoId, isMock, status: ConversionStatus.FAILED, playlistSpotifyId: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { playlistSpotifyId: true, playlistUrl: true },
    });
    if (!failed?.playlistSpotifyId || !failed.playlistUrl) return null;
    return { id: failed.playlistSpotifyId, url: failed.playlistUrl };
  }

  /**
   * 다른 변환에서 같은 이름으로 이미 찾은 곡. 있으면 Spotify를 다시 검색하지 않는다.
   * 저장할 때 "제목 - 아티스트" 순서를 바로잡으므로, 뒤집힌 이름으로 찾았으면 swapped로 알린다.
   */
  async findPreviousMatch(
    title: string,
    artist: string | null,
    isMock: boolean,
  ): Promise<MatchResult | null> {
    const names = artist
      ? [
          { title, artist },
          { title: artist, artist: title },
        ]
      : [{ title, artist: null }];
    const track = await this.prisma.track.findFirst({
      where: { matchStatus: MatchStatus.MATCHED, conversion: { isMock }, OR: names },
      orderBy: { conversion: { createdAt: 'desc' } },
    });
    if (!track?.spotifyTrackId || !track.spotifyUri || !track.spotifyTitle || !track.spotifyUrl) return null;

    return {
      candidate: {
        id: track.spotifyTrackId,
        uri: track.spotifyUri,
        name: track.spotifyTitle,
        artists: Array.isArray(track.spotifyArtists) ? track.spotifyArtists.map(String) : [],
        url: track.spotifyUrl,
      },
      swapped: track.title !== title,
    };
  }

  findTracks(conversionId: string): Promise<Track[]> {
    return this.prisma.track.findMany({ where: { conversionId }, orderBy: { position: 'asc' } });
  }

  // ---------------------------------------------------------------------------
  // 요청 단계
  // ---------------------------------------------------------------------------

  /** @throws DuplicateConversionError 같은 영상의 작업이 방금 먼저 만들어졌을 때 */
  async create({ videoId, isMock }: NewConversion): Promise<ConversionWithTracks> {
    return this.translateDuplicate(() =>
      this.prisma.conversion.create({
        data: { videoId, dedupKey: videoId, isMock },
        include: WITH_TRACKS,
      }),
    );
  }

  /** 더 이상 재사용하지 않을 기존 작업의 자리를 비우고, 같은 트랜잭션에서 새 작업을 만든다. */
  async replace(staleId: string, { videoId, isMock }: NewConversion): Promise<ConversionWithTracks> {
    return this.translateDuplicate(() =>
      this.prisma.$transaction(async (tx) => {
        await tx.conversion.update({ where: { id: staleId }, data: { dedupKey: null } });
        return tx.conversion.create({ data: { videoId, dedupKey: videoId, isMock }, include: WITH_TRACKS });
      }),
    );
  }

  /**
   * 캐시 응답 시각을 남긴다. Prisma update를 쓰면 @updatedAt도 바뀌는데,
   * updatedAt은 "마지막 상태 변경 시각"이어야 하므로 SQL로 이 컬럼만 바꾼다.
   */
  async touchLastRequested(id: string): Promise<void> {
    await this.prisma.$executeRaw`UPDATE conversions SET lastRequestedAt = ${new Date()} WHERE id = ${id}`;
  }

  /** 같은 IP·영상·날의 요청은 한 번만 남긴다. 이미 있으면 조용히 넘긴다. */
  async recordRequest(request: NewConversionRequest): Promise<void> {
    try {
      await this.prisma.conversionRequest.create({ data: request });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return;
      throw error;
    }
  }

  // ---------------------------------------------------------------------------
  // 처리 단계
  // ---------------------------------------------------------------------------

  async updateStatus(id: string, status: ConversionStatus): Promise<void> {
    await this.prisma.conversion.update({ where: { id }, data: { status } });
  }

  async saveVideo(id: string, video: VideoSummary): Promise<void> {
    await this.prisma.conversion.update({
      where: { id },
      data: { videoTitle: video.title, channelTitle: video.channelTitle, thumbnailUrl: video.thumbnailUrl },
    });
  }

  /** 찾은 곡 목록을 저장하고 MATCHING 단계로 넘긴다. */
  async startMatching(id: string, source: TrackSource, tracks: ParsedTrack[]): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.track.createMany({
        data: tracks.map((track, index) => ({
          conversionId: id,
          position: index + 1,
          startSec: track.startSec,
          rawText: track.rawText.slice(0, 500),
          title: track.title.slice(0, 255),
          artist: track.artist?.slice(0, 255) ?? null,
        })),
      }),
      this.prisma.conversion.update({ where: { id }, data: { source, status: ConversionStatus.MATCHING } }),
    ]);
  }

  async saveTrackMatch(trackId: string, match: SpotifyTrackMatch): Promise<void> {
    await this.prisma.track.update({
      where: { id: trackId },
      data: { ...match, matchStatus: MatchStatus.MATCHED },
    });
  }

  async markTrackNotFound(trackId: string): Promise<void> {
    await this.prisma.track.update({ where: { id: trackId }, data: { matchStatus: MatchStatus.NOT_FOUND } });
  }

  /** 상태를 바꾸는 저장이 아니므로 touchLastRequested처럼 SQL로 이 컬럼만 바꿔 updatedAt을 그대로 둔다. */
  async saveApiUsage(id: string, usage: ApiUsage): Promise<void> {
    await this.prisma
      .$executeRaw`UPDATE conversions SET apiUsage = ${JSON.stringify(usage)} WHERE id = ${id}`;
  }

  async savePlaylist(id: string, playlist: SavedPlaylist): Promise<void> {
    await this.prisma.conversion.update({
      where: { id },
      data: { playlistSpotifyId: playlist.spotifyId, playlistUrl: playlist.url, playlistName: playlist.name },
    });
  }

  async complete(id: string, trackCount: number): Promise<void> {
    await this.prisma.conversion.update({
      where: { id },
      data: { status: ConversionStatus.COMPLETED, playlistTrackCount: trackCount, completedAt: new Date() },
    });
  }

  /** 실패로 끝낸다. 다시 시도할 수 있는 실패면 dedupKey를 비워 같은 영상의 새 요청을 받는다. */
  async fail(id: string, failure: ConversionFailure): Promise<void> {
    await this.prisma.conversion.update({
      where: { id },
      data: {
        status: ConversionStatus.FAILED,
        errorCode: failure.code,
        errorMessage: failure.message.slice(0, 500),
        errorRetryable: failure.retryable,
        completedAt: new Date(),
        ...(failure.retryable && { dedupKey: null }),
      },
    });
  }

  /** 서버가 처리 도중 꺼져 진행 상태로 남은 작업을 모두 실패로 닫는다. 닫은 개수를 돌려준다. */
  async failInterrupted(failure: ConversionFailure): Promise<number> {
    const { count } = await this.prisma.conversion.updateMany({
      where: { status: { in: inProgressStatuses() } },
      data: {
        status: ConversionStatus.FAILED,
        errorCode: failure.code,
        errorMessage: failure.message,
        errorRetryable: failure.retryable,
        completedAt: new Date(),
        dedupKey: null,
      },
    });
    return count;
  }

  private async translateDuplicate<T>(query: () => Promise<T>): Promise<T> {
    try {
      return await query();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new DuplicateConversionError();
      }
      throw error;
    }
  }
}
