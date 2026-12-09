import {
  type PlaylistResponse,
  type VideoResponse,
  toIsoSeconds,
  toPlaylist,
  toVideo,
} from '../../conversion/dto/conversion.response.js';
import { toPeriodPath, type PeriodPath } from '../leaderboard-period.js';
import type { RefreshResult } from '../leaderboard.service.js';
import type { SnapshotWithEntries } from '../leaderboard.repository.js';

/** 명세 4.1. 필드 순서도 명세와 같다. */
export interface LeaderboardResponse {
  period: PeriodPath;
  range: { from: string; to: string };
  computedAt: string;
  nextUpdateAt: string;
  entries: LeaderboardEntryResponse[];
}

export interface LeaderboardEntryResponse {
  rank: number;
  requestCount: number;
  conversionId: string;
  video: VideoResponse | null;
  playlist: PlaylistResponse | null;
}

/** 명세 4.2 */
export interface RefreshResponse {
  computedAt: string;
  nextUpdateAt: string;
  periods: { period: PeriodPath; entryCount: number }[];
}

export function toLeaderboardResponse(snapshot: SnapshotWithEntries, nextUpdateAt: Date): LeaderboardResponse {
  return {
    period: toPeriodPath(snapshot.period),
    range: { from: toIsoSeconds(snapshot.rangeStart), to: toIsoSeconds(snapshot.rangeEnd) },
    computedAt: toIsoSeconds(snapshot.computedAt),
    nextUpdateAt: toIsoSeconds(nextUpdateAt),
    entries: snapshot.entries.map((entry) => ({
      rank: entry.rank,
      requestCount: entry.requestCount,
      conversionId: entry.conversionId,
      video: toVideo(entry.conversion),
      playlist: toPlaylist(entry.conversion),
    })),
  };
}

export function toRefreshResponse(result: RefreshResult, nextUpdateAt: Date): RefreshResponse {
  return {
    computedAt: toIsoSeconds(result.computedAt),
    nextUpdateAt: toIsoSeconds(nextUpdateAt),
    periods: result.periods.map((p) => ({ period: toPeriodPath(p.period), entryCount: p.entryCount })),
  };
}
