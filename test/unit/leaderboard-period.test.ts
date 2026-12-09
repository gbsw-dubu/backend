import { describe, expect, it } from 'vitest';
import { ApiException } from '../../src/common/error/api.exception.js';
import {
  kstDay,
  nextUpdateAt,
  parsePeriod,
  periodRange,
  toPeriodPath,
} from '../../src/leaderboard/leaderboard-period.js';

const now = new Date('2026-12-09T04:12:30Z'); // KST 12-09 13:12:30

describe('leaderboard-period', () => {
  it('DAY·WEEK는 최근 24시간·7일', () => {
    expect(periodRange('DAY', now)).toEqual({ start: new Date('2026-12-08T04:12:30Z'), end: now });
    expect(periodRange('WEEK', now).start).toEqual(new Date('2026-12-02T04:12:30Z'));
  });

  it('MONTH·YEAR는 KST 달력 기준', () => {
    expect(periodRange('MONTH', now).start).toEqual(new Date('2026-11-30T15:00:00Z'));
    expect(periodRange('YEAR', now).start).toEqual(new Date('2025-12-31T15:00:00Z'));
  });

  it('KST로 해가 바뀐 직후면 YEAR·MONTH는 새해 0시부터', () => {
    const newYear = new Date('2026-12-31T15:00:00Z');
    expect(periodRange('YEAR', newYear).start).toEqual(newYear);
    expect(periodRange('MONTH', newYear).start).toEqual(newYear);
  });

  it('nextUpdateAt은 다음 3시간 경계, 경계 시각이면 그다음', () => {
    expect(nextUpdateAt(now)).toEqual(new Date('2026-12-09T06:00:00Z'));
    expect(nextUpdateAt(new Date('2026-12-09T06:00:00Z'))).toEqual(new Date('2026-12-09T09:00:00Z'));
    expect(nextUpdateAt(new Date('2026-12-09T22:59:59Z'))).toEqual(new Date('2026-12-10T00:00:00Z'));
  });

  it('kstDay는 KST 날짜', () => {
    expect(kstDay(new Date('2026-12-09T14:59:59Z'))).toBe('2026-12-09');
    expect(kstDay(new Date('2026-12-09T15:00:00Z'))).toBe('2026-12-10');
  });

  it('parsePeriod는 소문자 4개만 받는다', () => {
    expect(parsePeriod('week')).toBe('WEEK');
    expect(() => parsePeriod('DAY')).toThrow(ApiException);
    expect(() => parsePeriod('hour')).toThrow(ApiException);
  });

  it('toPeriodPath는 소문자 경로 값', () => {
    expect(toPeriodPath('YEAR')).toBe('year');
  });
});
