import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConversionRepository } from '../../src/conversion/conversion.repository.js';
import { kstDay } from '../../src/common/time/kst.js';
import { clearDatabase, createTestApp, mockVideoId, type TestApp, youtubeUrl } from './test-app.js';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp({ env: { TRUST_PROXY: '1' } });
  await clearDatabase(t.prisma);
});

afterAll(async () => {
  await t.runner.whenIdle();
  await t.app.close();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function post(videoId: string, ip: string) {
  return t
    .http()
    .post('/api/v1/conversions')
    .set('X-Real-IP', ip)
    .send({ youtubeUrl: youtubeUrl(videoId) });
}

describe('변환 요청 기록', () => {
  it('받아들인 요청마다 videoId·conversionId·KST 날짜를 기록한다', async () => {
    const videoId = mockVideoId('dft');
    const res = await post(videoId, '1.1.1.1');
    expect(res.status).toBe(202);

    const rows = await t.prisma.conversionRequest.findMany({ where: { videoId } });
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({
      conversionId: res.body.conversionId,
      requestDay: kstDay(row!.requestedAt),
    });
    expect(row!.ipHash).not.toContain('1.1.1.1');
  });

  it('같은 IP가 같은 영상을 다시 요청하면(처리 중·캐시 응답 포함) 1건만 남는다', async () => {
    const videoId = mockVideoId('dft');
    expect((await post(videoId, '1.1.1.1')).status).toBe(202);
    expect((await post(videoId, '1.1.1.1')).status).toBe(202);
    await t.runner.whenIdle();
    expect((await post(videoId, '1.1.1.1')).status).toBe(200);

    expect(await t.prisma.conversionRequest.count({ where: { videoId } })).toBe(1);
  });

  it('완료된 영상을 새 IP가 요청하면(200 캐시 응답) 그 요청도 기록한다', async () => {
    const videoId = mockVideoId('dft');
    expect((await post(videoId, '1.1.1.1')).status).toBe(202);
    await t.runner.whenIdle();
    const before = await t.prisma.conversionRequest.count({ where: { videoId } });

    expect((await post(videoId, '4.4.4.4')).status).toBe(200);

    expect(await t.prisma.conversionRequest.count({ where: { videoId } })).toBe(before + 1);
  });

  it('다른 IP면 따로 센다', async () => {
    const videoId = mockVideoId('dft');
    await post(videoId, '1.1.1.1');
    await post(videoId, '2.2.2.2');

    expect(await t.prisma.conversionRequest.count({ where: { videoId } })).toBe(2);
  });

  it('잘못된 URL은 기록하지 않는다', async () => {
    const before = await t.prisma.conversionRequest.count();
    const res = await t
      .http()
      .post('/api/v1/conversions')
      .set('X-Real-IP', '1.1.1.1')
      .send({ youtubeUrl: 'not a url' });

    expect(res.status).toBe(400);
    expect(await t.prisma.conversionRequest.count()).toBe(before);
  });

  it('기록이 실패해도 변환 응답은 나간다', async () => {
    const videoId = mockVideoId('dft');
    const spy = vi
      .spyOn(t.app.get(ConversionRepository), 'recordRequest')
      .mockRejectedValueOnce(new Error('db down'));

    expect((await post(videoId, '3.3.3.3')).status).toBe(202);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
