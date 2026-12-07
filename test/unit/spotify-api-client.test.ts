import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpotifyAccessToken } from '../../src/spotify/spotify-access-token.js';
import { SpotifyApiClient } from '../../src/spotify/spotify-api.client.js';
import { SpotifyError } from '../../src/spotify/spotify.client.js';

const token = { get: async () => 'token', invalidate: () => {} } as unknown as SpotifyAccessToken;
const emptySearch = () => Response.json({ tracks: { items: [] } });
const tooManyRequests = (retryAfterSec: number) =>
  new Response(null, { status: 429, headers: { 'Retry-After': String(retryAfterSec) } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SpotifyApiClient 429 처리', () => {
  it('Retry-After가 짧으면 기다렸다가 다시 보낸다', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(tooManyRequests(0)).mockResolvedValueOnce(emptySearch());
    vi.stubGlobal('fetch', fetch);

    await expect(
      new SpotifyApiClient(token, 'ko').searchTracks({ title: 'a', artist: null }),
    ).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('Retry-After가 너무 길면 기다리지 않고 실패한다', async () => {
    const fetch = vi.fn().mockResolvedValue(tooManyRequests(3600));
    vi.stubGlobal('fetch', fetch);

    const startedAt = Date.now();
    await expect(
      new SpotifyApiClient(token, 'ko').searchTracks({ title: 'a', artist: null }),
    ).rejects.toThrow(SpotifyError);
    expect(Date.now() - startedAt).toBeLessThan(1000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('SpotifyApiClient.getTrack', () => {
  it('곡을 후보 형태로 돌려준다', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ id: 'abc', uri: 'spotify:track:abc', name: '시차', artists: [{ name: '우원재' }] }),
        ),
    );

    await expect(new SpotifyApiClient(token, 'ko').getTrack('abc')).resolves.toEqual({
      id: 'abc',
      uri: 'spotify:track:abc',
      name: '시차',
      artists: ['우원재'],
      url: 'https://open.spotify.com/track/abc',
    });
  });

  it('없는 곡이면 null', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    await expect(new SpotifyApiClient(token, 'ko').getTrack('nope')).resolves.toBeNull();
  });
});
