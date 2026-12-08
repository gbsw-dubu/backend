import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyApiUsage, runWithApiUsage } from '../../src/common/http/api-usage.js';
import { fetchWithRetry } from '../../src/common/http/fetch-with-retry.js';

describe('API 호출 수 세기', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('주소로 서비스를 가려 실제로 보낸 요청을 센다. 재시도도 한 번씩 센다', async () => {
    const statuses = [503, 200];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: statuses.shift() ?? 200 })),
    );
    const usage = emptyApiUsage();

    await runWithApiUsage(usage, async () => {
      await fetchWithRetry('https://api.spotify.com/v1/search', {}, { delaysMs: [0] });
      await fetchWithRetry('https://accounts.spotify.com/api/token');
      await fetchWithRetry('https://www.googleapis.com/youtube/v3/videos');
      await fetchWithRetry('https://example.com/');
    });

    expect(usage).toEqual({ ...emptyApiUsage(), spotify: 3, youtube: 1 });
  });

  it('동시에 도는 작업끼리 섞이지 않는다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null)),
    );
    const first = emptyApiUsage();
    const second = emptyApiUsage();

    await Promise.all([
      runWithApiUsage(first, async () => {
        await fetchWithRetry('https://api.spotify.com/v1/search');
        await fetchWithRetry('https://api.spotify.com/v1/search');
      }),
      runWithApiUsage(second, () => fetchWithRetry('https://www.googleapis.com/youtube/v3/videos')),
    ]);

    expect(first.spotify).toBe(2);
    expect(second).toMatchObject({ spotify: 0, youtube: 1 });
  });

  it('세는 중이 아니면 아무것도 하지 않는다', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null)),
    );
    await expect(fetchWithRetry('https://api.spotify.com/v1/search')).resolves.toBeInstanceOf(Response);
  });
});
