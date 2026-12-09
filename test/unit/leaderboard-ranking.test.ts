import { describe, expect, it } from 'vitest';
import { rankEntries } from '../../src/leaderboard/leaderboard-ranking.js';

const at = (iso: string) => new Date(iso);

describe('rankEntries', () => {
  const counts = [
    { videoId: 'a', requestCount: 2, lastRequestedAt: at('2026-12-09T01:00:00Z') },
    { videoId: 'b', requestCount: 5, lastRequestedAt: at('2026-12-09T00:00:00Z') },
    { videoId: 'c', requestCount: 2, lastRequestedAt: at('2026-12-09T02:00:00Z') },
  ];

  it('요청 수 내림차순, 같으면 최근 요청이 위', () => {
    const ranked = rankEntries(
      counts,
      new Map([['a', 'ca'], ['b', 'cb'], ['c', 'cc']]),
      20,
    );
    expect(ranked.map((e) => [e.rank, e.videoId, e.conversionId])).toEqual([
      [1, 'b', 'cb'],
      [2, 'c', 'cc'],
      [3, 'a', 'ca'],
    ]);
  });

  it('보여 줄 변환이 없는 영상은 빼고 순위를 빈 번호 없이 매긴다', () => {
    const ranked = rankEntries(counts, new Map([['a', 'ca'], ['c', 'cc']]), 20);
    expect(ranked.map((e) => [e.rank, e.videoId])).toEqual([
      [1, 'c'],
      [2, 'a'],
    ]);
  });

  it('limit개까지만', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      videoId: `v${i}`,
      requestCount: 25 - i,
      lastRequestedAt: at('2026-12-09T00:00:00Z'),
    }));
    const displayable = new Map(many.map((m) => [m.videoId, `c-${m.videoId}`]));
    const ranked = rankEntries(many, displayable, 20);
    expect(ranked).toHaveLength(20);
    expect(ranked.at(-1)?.rank).toBe(20);
  });
});
