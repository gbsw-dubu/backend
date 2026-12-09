import type { ApiUsage } from '../../common/http/api-usage.js';
import type { Conversion, Track } from '../../generated/prisma/client.js';
import { MatchStatus } from '../../generated/prisma/enums.js';
import type { ConversionWithTracks } from '../conversion.repository.js';
import { ConversionStatus, pollAfterMs } from '../domain/conversion-status.js';

/** 명세 'Conversion' 객체. 필드 순서도 명세와 같다. 값이 없으면 null(배열은 []). */
export interface ConversionResponse {
  conversionId: string;
  status: ConversionStatus;
  /** POST 응답에만 있다. */
  cached?: boolean;
  video: VideoResponse | null;
  source: string | null;
  progress: ProgressResponse | null;
  playlist: PlaylistResponse | null;
  stats: StatsResponse | null;
  tracks: TrackResponse[];
  error: ErrorResponse | null;
  pollAfterMs: number | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  /** 명세 밖 필드. 이 작업이 외부 서비스에 보낸 요청 수. 끝나기 전이나 이 필드가 생기기 전 작업은 null. */
  apiUsage: ApiUsage | null;
}

export interface VideoResponse {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string;
}

export interface ProgressResponse {
  processedTracks: number;
  totalTracks: number;
}

export interface PlaylistResponse {
  spotifyPlaylistId: string;
  url: string;
  name: string;
  trackCount: number;
}

export interface StatsResponse {
  totalTracks: number;
  matchedTracks: number;
  unmatchedTracks: number;
}

export interface TrackResponse {
  position: number;
  startSec: number | null;
  rawText: string;
  title: string;
  artist: string | null;
  matchStatus: MatchStatus;
  spotify: SpotifyTrackResponse | null;
}

export interface SpotifyTrackResponse {
  trackId: string;
  uri: string;
  title: string;
  artists: string[];
  url: string;
}

export interface ErrorResponse {
  code: string;
  message: string;
  retryable: boolean;
}

/**
 * DB 엔티티를 응답 객체로 바꾼다. 내부 컬럼(dedupKey, isMock 등)이 새어 나가지 않도록 필드를 하나씩 옮긴다.
 * @param options.cached POST 응답일 때만 넘긴다. 넘기지 않으면 cached 키 자체가 빠진다.
 */
export function toConversionResponse(
  conversion: ConversionWithTracks,
  options: { cached?: boolean } = {},
): ConversionResponse {
  const { status, tracks } = conversion;

  return {
    conversionId: conversion.id,
    status,
    ...(options.cached !== undefined && { cached: options.cached }),
    video: toVideo(conversion),
    source: conversion.source,
    progress: status === ConversionStatus.MATCHING ? toProgress(tracks) : null,
    playlist: status === ConversionStatus.COMPLETED ? toPlaylist(conversion) : null,
    stats: status === ConversionStatus.COMPLETED ? toStats(tracks) : null,
    tracks: tracks.map(toTrack),
    error: status === ConversionStatus.FAILED ? toError(conversion) : null,
    pollAfterMs: pollAfterMs(status),
    createdAt: toIsoSeconds(conversion.createdAt),
    updatedAt: toIsoSeconds(conversion.updatedAt),
    completedAt: conversion.completedAt ? toIsoSeconds(conversion.completedAt) : null,
    apiUsage: (conversion.apiUsage as ApiUsage | null) ?? null,
  };
}

export function toVideo(conversion: Conversion): VideoResponse | null {
  const { videoId, videoTitle, channelTitle, thumbnailUrl } = conversion;
  if (videoTitle === null || channelTitle === null || thumbnailUrl === null) return null;
  return { videoId, title: videoTitle, channelTitle, thumbnailUrl };
}

function toProgress(tracks: Track[]): ProgressResponse {
  const processed = tracks.filter((track) => track.matchStatus !== MatchStatus.PENDING).length;
  return { processedTracks: processed, totalTracks: tracks.length };
}

export function toPlaylist(conversion: Conversion): PlaylistResponse | null {
  const { playlistSpotifyId, playlistUrl, playlistName, playlistTrackCount } = conversion;
  if (!playlistSpotifyId || !playlistUrl || !playlistName || playlistTrackCount === null) return null;
  return {
    spotifyPlaylistId: playlistSpotifyId,
    url: playlistUrl,
    name: playlistName,
    trackCount: playlistTrackCount,
  };
}

function toStats(tracks: Track[]): StatsResponse {
  const matched = tracks.filter((track) => track.matchStatus === MatchStatus.MATCHED).length;
  return { totalTracks: tracks.length, matchedTracks: matched, unmatchedTracks: tracks.length - matched };
}

function toTrack(track: Track): TrackResponse {
  return {
    position: track.position,
    startSec: track.startSec,
    rawText: track.rawText,
    title: track.title,
    artist: track.artist,
    matchStatus: track.matchStatus,
    spotify: toSpotifyTrack(track),
  };
}

function toSpotifyTrack(track: Track): SpotifyTrackResponse | null {
  const { spotifyTrackId, spotifyUri, spotifyTitle, spotifyUrl } = track;
  if (
    track.matchStatus !== MatchStatus.MATCHED ||
    !spotifyTrackId ||
    !spotifyUri ||
    !spotifyTitle ||
    !spotifyUrl
  ) {
    return null;
  }
  return {
    trackId: spotifyTrackId,
    uri: spotifyUri,
    title: spotifyTitle,
    artists: toStringArray(track.spotifyArtists),
    url: spotifyUrl,
  };
}

function toError(conversion: ConversionWithTracks): ErrorResponse | null {
  const { errorCode, errorMessage, errorRetryable } = conversion;
  if (!errorCode || errorMessage === null || errorRetryable === null) return null;
  return { code: errorCode, message: errorMessage, retryable: errorRetryable };
}

/** 명세 예시처럼 밀리초 없이 "2026-12-07T01:02:03Z" 형태로 */
export function toIsoSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function toStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}
