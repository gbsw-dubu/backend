import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AcrcloudApiClient } from '../../src/recognition/acrcloud-api.client.js';
import { RecognitionError } from '../../src/recognition/recognition.client.js';

/** 실제 스캔 결과(hgBHLdWayus, 50분 15곡)에서 계정 ID만 지운 것 */
const scanned = JSON.parse(
  readFileSync(join(import.meta.dirname, '../fixtures/acrcloud/hgBHLdWayus.json'), 'utf8'),
) as { id: string; state: number; duration: number; results: { music: unknown[] } };

const VIDEO_ID = 'hgBHLdWayus';
const credentials = { token: 'token', region: 'ap-southeast-1', containerId: '1' };
const processing = { ...scanned, state: 0, duration: 0, results: null };

interface Calls {
  method: string;
  path: string;
  body: unknown;
}

/** 요청마다 handler가 돌려준 data를 { data } 응답으로 감싼다. */
function stubAcrcloud(handler: (call: Calls) => unknown | Response): Calls[] {
  const calls: Calls[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const { pathname, search } = new URL(url);
      const call = {
        method: init.method ?? 'GET',
        path: pathname.replace(/^\/api\/fs-containers\/1\/files/, '') + search,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      };
      calls.push(call);
      const result = handler(call);
      return result instanceof Response ? result : Response.json({ data: result });
    }),
  );
  return calls;
}

function client(baseTimeoutMs = 60_000) {
  return new AcrcloudApiClient(credentials, { pollIntervalMs: 0, baseTimeoutMs });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AcrcloudApiClient', () => {
  it('영상을 등록하고 스캔이 끝날 때까지 기다린 뒤, 곡과 Spotify ID를 돌려준다', async () => {
    let polls = 0;
    const calls = stubAcrcloud(({ method, path }) => {
      if (method === 'GET' && path.startsWith('?')) return [];
      if (method === 'POST') return processing;
      return ++polls < 3 ? processing : { ...scanned, state: 1 };
    });

    const songs = await client().recognize(VIDEO_ID);

    expect(calls[1]).toMatchObject({
      method: 'POST',
      body: { data_type: 'platforms', url: `https://www.youtube.com/watch?v=${VIDEO_ID}` },
    });
    expect(songs).toHaveLength(15);
    expect(songs[0]).toEqual({
      title: '시차 (We Are) (Feat. 로꼬 & GRAY)',
      artists: ['우원재'],
      offsetSec: 0,
      spotifyTrackId: '2SMq0lOqCTHayWa9juoI0d',
      searchLocale: null,
    });
    // 컨테이너 용량 한도가 있어 결과를 읽으면 지운다.
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: `/${scanned.id}` });
  });

  it('같은 영상을 이미 스캔했으면 다시 등록하지 않는다', async () => {
    const calls = stubAcrcloud(() => [{ ...scanned, state: 1 }]);

    await expect(client().recognize(VIDEO_ID)).resolves.toHaveLength(15);
    expect(calls.map((call) => call.method)).not.toContain('POST');
  });

  it('점수가 낮거나 잠깐 스친 곡은 버린다', async () => {
    const hit = (score: number, playedSec: number) => ({
      offset: 0,
      played_duration: playedSec,
      result: { title: `${score}/${playedSec}`, artists: [], score },
    });
    stubAcrcloud(() => [
      {
        ...scanned,
        state: 1,
        results: { music: [hit(100, 200), hit(50, 200), hit(100, 5)] },
      },
    ]);

    const songs = await client().recognize(VIDEO_ID);
    expect(songs.map((song) => song.title)).toEqual(['100/200']);
  });

  it('인식 결과가 없으면(state -1) 빈 배열', async () => {
    stubAcrcloud(() => [{ ...processing, state: -1 }]);
    await expect(client().recognize(VIDEO_ID)).resolves.toEqual([]);
  });

  it('음원을 가져오지 못하면(state -3) RecognitionError, 등록한 파일은 지운다', async () => {
    const calls = stubAcrcloud(({ method }) => (method === 'GET' ? [] : { ...processing, state: -3 }));
    await expect(client().recognize(VIDEO_ID)).rejects.toThrow(RecognitionError);
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: `/${scanned.id}` });
  });

  it('컨테이너가 가득 차면 ACRCloud가 준 이유를 담아 실패한다', async () => {
    stubAcrcloud(({ method }) =>
      method === 'GET'
        ? []
        : Response.json({ error: "Your container's size exceeds limits" }, { status: 400 }),
    );
    await expect(client().recognize(VIDEO_ID)).rejects.toThrow("Your container's size exceeds limits");
  });

  it('제한 시간 안에 끝나지 않으면 RecognitionError', async () => {
    stubAcrcloud(({ path }) => (path.startsWith('?') ? [processing] : processing));
    await expect(client(0).recognize(VIDEO_ID)).rejects.toThrow('끝나지 않았습니다');
  });

  it('토큰이 잘못되면 RecognitionError', async () => {
    stubAcrcloud(() => new Response(null, { status: 401 }));
    await expect(client().recognize(VIDEO_ID)).rejects.toThrow(RecognitionError);
  });
});
