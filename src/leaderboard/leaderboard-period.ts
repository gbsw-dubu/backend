import { ApiException } from '../common/error/api.exception.js';
import { LeaderboardPeriod } from '../generated/prisma/enums.js';

export type PeriodPath = 'day' | 'week' | 'month' | 'year';

export interface PeriodRange {
  start: Date;
  end: Date;
}

export const LEADERBOARD_PERIODS: readonly LeaderboardPeriod[] = [
  LeaderboardPeriod.DAY,
  LeaderboardPeriod.WEEK,
  LeaderboardPeriod.MONTH,
  LeaderboardPeriod.YEAR,
];
export const UPDATE_INTERVAL_MS = 3 * 60 * 60 * 1000;
export const LEADERBOARD_SIZE = 20;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const KST_OFFSET_MS = 9 * HOUR_MS;

const PATH_TO_PERIOD: Record<PeriodPath, LeaderboardPeriod> = {
  day: LeaderboardPeriod.DAY,
  week: LeaderboardPeriod.WEEK,
  month: LeaderboardPeriod.MONTH,
  year: LeaderboardPeriod.YEAR,
};

export function parsePeriod(value: string): LeaderboardPeriod {
  if (Object.hasOwn(PATH_TO_PERIOD, value)) return PATH_TO_PERIOD[value as PeriodPath];
  throw ApiException.invalidRequest('period는 day, week, month, year 중 하나여야 합니다.', {
    field: 'period',
  });
}

export function toPeriodPath(period: LeaderboardPeriod): PeriodPath {
  return period.toLowerCase() as PeriodPath;
}

export function periodRange(period: LeaderboardPeriod, now: Date): PeriodRange {
  const end = now;
  const kst = new Date(now.getTime() + KST_OFFSET_MS);
  const year = kst.getUTCFullYear();
  const month = kst.getUTCMonth();
  switch (period) {
    case LeaderboardPeriod.DAY:
      return { start: new Date(now.getTime() - DAY_MS), end };
    case LeaderboardPeriod.WEEK:
      return { start: new Date(now.getTime() - 7 * DAY_MS), end };
    case LeaderboardPeriod.MONTH:
      return { start: new Date(Date.UTC(year, month, 1) - KST_OFFSET_MS), end };
    case LeaderboardPeriod.YEAR:
      return { start: new Date(Date.UTC(year, 0, 1) - KST_OFFSET_MS), end };
  }
}

export function nextUpdateAt(now: Date): Date {
  return new Date((Math.floor(now.getTime() / UPDATE_INTERVAL_MS) + 1) * UPDATE_INTERVAL_MS);
}

export function kstDay(date: Date): string {
  return new Date(date.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}
