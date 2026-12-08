import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyApiUsage, runWithApiUsage } from '../../src/common/http/api-usage.js';
import { AuddApiClient } from '../../src/recognition/audd-api.client.js';
import { RecognitionError } from '../../src/recognition/recognition.client.js';
import type { AudioDownloader } from '../../src/recognition/youtube-audio.downloader.js';

describe('AuddApiClient', () => {
  let dir: string;
  let removed: number;
  let downloader: AudioDownloader;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dubu-audd-test-'));
    const path = join(dir, 'video.webm');
    await writeFile(path, 'audio');
    removed = 0;
    downloader = {
      download: async () => ({
        path,
        durationSec: 125,
        remove: async () => {
          removed++;
        },
      }),
    };
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  });

  function stubFetch(body: unknown, status = 200) {
    const fetchMock = vi.fn(async () => Response.json(body, { status }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('내려받은 음원을 올리고 조각 결과를 곡 목록으로 합친다', async () => {
    const fetchMock = stubFetch({
      status: 'success',
      result: [
        { offset: '00:00', songs: [{ artist: 'Woo', title: 'We Are' }] },
        { offset: '01:00', songs: [{ artist: 'Woo', title: 'We Are' }] },
      ],
    });

    const songs = await new AuddApiClient('token', downloader).recognize('abc');

    expect(songs).toEqual([
      { title: 'We Are', artists: ['Woo'], offsetSec: 0, spotifyTrackId: null, searchLocale: 'en' },
    ]);
    const form = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    expect(form.get('api_token')).toBe('token');
    expect(form.get('file')).toBeInstanceOf(Blob);
    expect(removed).toBe(1);
  });

  it('요청 1회와 영상 길이만큼(1분에 1요청) 차감된 요청 수를 센다', async () => {
    stubFetch({ status: 'success', result: [] });
    const usage = emptyApiUsage();
    await runWithApiUsage(usage, () => new AuddApiClient('token', downloader).recognize('abc'));

    expect(usage).toMatchObject({ audd: 1, auddUnits: 3 });
  });

  it('AudD가 거절하면 차감된 요청은 세지 않는다', async () => {
    stubFetch({ status: 'error', error: { error_code: 902, error_message: 'the limit was reached' } });
    const usage = emptyApiUsage();
    await runWithApiUsage(usage, () => new AuddApiClient('token', downloader).recognize('abc')).catch(
      () => {},
    );

    expect(usage).toMatchObject({ audd: 1, auddUnits: 0 });
  });

  it('AudD가 오류를 주면 RecognitionError를 던지고 음원은 지운다', async () => {
    stubFetch({ status: 'error', error: { error_code: 904, error_message: 'not allowed' } });

    await expect(new AuddApiClient('token', downloader).recognize('abc')).rejects.toThrow(
      new RecognitionError('AudD 오류 #904: not allowed'),
    );
    expect(removed).toBe(1);
  });

  it('HTTP 오류도 RecognitionError다', async () => {
    stubFetch({}, 500);

    await expect(new AuddApiClient('token', downloader).recognize('abc')).rejects.toBeInstanceOf(
      RecognitionError,
    );
    expect(removed).toBe(1);
  });
});
