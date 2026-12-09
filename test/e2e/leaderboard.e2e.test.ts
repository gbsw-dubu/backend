import type { Conversion } from '../../src/generated/prisma/client.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeaderboardRepository } from '../../src/leaderboard/leaderboard.repository.js';
import { LeaderboardService } from '../../src/leaderboard/leaderboard.service.js';
import { clearDatabase, createTestApp, mockVideoId, type TestApp } from './test-app.js';

let t: TestApp;
let service: LeaderboardService;

const now = new Date('2026-12-09T03:00:00Z');
const HOUR = 60 * 60 * 1000;
const ago = (ms: number) => new Date(now.getTime() - ms);

beforeAll(async () => {
  t = await createTestApp();
  service = t.app.get(LeaderboardService);
});

beforeEach(() => clearDatabase(t.prisma));

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await t.runner.whenIdle();
  await t.app.close();
});

type ConversionOverrides = Partial<
  Pick<Conversion, 'status' | 'isMock' | 'videoTitle' | 'channelTitle' | 'thumbnailUrl' | 'playlistSpotifyId'>
>;

function completedConversion(
  videoId: string,
  overrides: ConversionOverrides = {},
): Promise<Conversion> {
  return t.prisma.conversion.create({
    data: {
      videoId,
      dedupKey: videoId,
      isMock: true,
      status: 'COMPLETED',
      videoTitle: '제목',
      channelTitle: '채널',
      thumbnailUrl: 'https://example.com/t.jpg',
      playlistSpotifyId: `pl-${videoId}`,
      playlistUrl: `https://open.spotify.com/playlist/pl-${videoId}`,
      playlistName: '플리',
      playlistTrackCount: 3,
      ...overrides,
    },
  });
}

async function addRequests(videoId: string, conversionId: string, requestedAt: Date[]) {
  await t.prisma.conversionRequest.createMany({
    data: requestedAt.map((at, i) => ({
      videoId,
      conversionId,
      ipHash: `ip-${i}`,
      requestDay: `day-${at.toISOString()}`,
      requestedAt: at,
    })),
  });
}

async function ranked(period: 'DAY' | 'WEEK' | 'MONTH' | 'YEAR') {
  const snapshot = await service.getSnapshot(period);
  return snapshot?.entries.map((e) => e.videoId) ?? [];
}

describe('리더보드 계산', () => {
  it('DAY는 24시간 넘은 요청을 빼고 WEEK는 넣는다', async () => {
    const recent = mockVideoId('dft');
    const old = mockVideoId('dft');
    const recentConv = await completedConversion(recent);
    const oldConv = await completedConversion(old);
    await addRequests(recent, recentConv.id, [ago(HOUR)]);
    await addRequests(old, oldConv.id, [ago(30 * HOUR), ago(31 * HOUR)]);

    await service.refreshAll(now);

    expect(await ranked('DAY')).toEqual([recent]);
    expect(await ranked('WEEK')).toEqual([old, recent]);
  });

  it('같은 computedAt으로 네 기간을 저장한다', async () => {
    const result = await service.refreshAll(now);
    expect(result.computedAt).toEqual(now);
    expect(result.periods.map((p) => p.period)).toEqual(['DAY', 'WEEK', 'MONTH', 'YEAR']);
    const snapshots = await t.prisma.leaderboardSnapshot.findMany();
    expect(snapshots).toHaveLength(4);
    expect(new Set(snapshots.map((s) => s.computedAt.getTime()))).toEqual(new Set([now.getTime()]));
  });

  it('실패한 변환, 처리 중인 변환, isMock이 지금 모드와 다른 변환은 순위에 없다', async () => {
    const ok = mockVideoId('dft');
    const failed = mockVideoId('dft');
    const processing = mockVideoId('dft');
    const real = mockVideoId('dft');
    const noPlaylist = mockVideoId('dft');
    const cases: [string, ConversionOverrides][] = [
      [ok, {}],
      [failed, { status: 'FAILED' }],
      [processing, { status: 'MATCHING' }],
      [real, { isMock: false }],
      [noPlaylist, { playlistSpotifyId: null }],
    ];
    for (const [videoId, overrides] of cases) {
      const conv = await completedConversion(videoId, overrides);
      await addRequests(videoId, conv.id, [ago(HOUR)]);
    }

    await service.refreshAll(now);

    expect(await ranked('DAY')).toEqual([ok]);
  });

  it('영상 정보 없이 완료된 변환(video 필드 null)도 플레이리스트가 있으면 순위에 든다', async () => {
    const videoId = mockVideoId('dft');
    const conv = await completedConversion(videoId, {
      videoTitle: null,
      channelTitle: null,
      thumbnailUrl: null,
    });
    await addRequests(videoId, conv.id, [ago(HOUR)]);

    await service.refreshAll(now);

    expect(await ranked('DAY')).toEqual([videoId]);
  });

  it('다시 계산하면 이전 항목을 통째로 바꾼다', async () => {
    const first = mockVideoId('dft');
    const conv = await completedConversion(first);
    await addRequests(first, conv.id, [ago(HOUR)]);
    await service.refreshAll(now);
    await t.prisma.conversionRequest.deleteMany();

    await service.refreshAll(now);

    expect(await ranked('DAY')).toEqual([]);
    expect(await t.prisma.leaderboardEntry.count()).toBe(0);
  });

  it('refreshAll을 동시에 두 번 불러도 둘 다 성공하고 항목이 중복되지 않는다', async () => {
    const videoId = mockVideoId('dft');
    const conv = await completedConversion(videoId);
    await addRequests(videoId, conv.id, [ago(HOUR), ago(2 * HOUR)]);

    const countRequests = vi.spyOn(t.app.get(LeaderboardRepository), 'countRequests');
    const [a, b] = await Promise.all([service.refreshAll(now), service.refreshAll(now)]);

    expect(a).toEqual(b);
    expect(countRequests).toHaveBeenCalledTimes(4);
    const entries = await t.prisma.leaderboardEntry.findMany({ where: { period: 'DAY' } });
    expect(entries).toHaveLength(1);
    expect(new Set(entries.map((e) => e.rank)).size).toBe(entries.length);
  });
});
