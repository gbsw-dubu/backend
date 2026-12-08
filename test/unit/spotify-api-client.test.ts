import { afterEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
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

describe('SpotifyApiClient.createPlaylist', () => {
  it('공개로 생겼으면 그대로 쓴다', async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({ id: 'p1', public: true }));
    vi.stubGlobal('fetch', fetch);

    await new SpotifyApiClient(token, 'ko').createPlaylist('이름', '설명');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('비공개로 생기면 공개로 바꾼다', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ id: 'p1', public: false }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetch);

    await new SpotifyApiClient(token, 'ko').createPlaylist('이름', '설명');
    const [url, init] = fetch.mock.calls[1] as [URL, RequestInit];
    expect(String(url)).toBe('https://api.spotify.com/v1/playlists/p1');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({ public: true });
  });

  it('공개 전환이 실패해도 만든 플레이리스트를 돌려준다', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ id: 'p1', public: false }))
        .mockResolvedValueOnce(new Response(null, { status: 403 })),
    );

    await expect(new SpotifyApiClient(token, 'ko').createPlaylist('이름', '설명')).resolves.toEqual({
      id: 'p1',
      url: 'https://open.spotify.com/playlist/p1',
    });
  });
});

describe('SpotifyApiClient.uploadCover', () => {
  it('받아지는 첫 썸네일을 정사각형 JPEG로 올린다', async () => {
    const thumbnail = await sharp({
      create: { width: 480, height: 360, channels: 3, background: '#3366aa' },
    })
      .jpeg()
      .toBuffer();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(new Uint8Array(thumbnail)))
      .mockResolvedValueOnce(new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', fetch);

    await new SpotifyApiClient(token, 'ko').uploadCover('p1', ['https://img/max.jpg', 'https://img/hq.jpg']);

    const [url, init] = fetch.mock.calls[2] as [URL, RequestInit];
    expect(String(url)).toBe('https://api.spotify.com/v1/playlists/p1/images');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('image/jpeg');
    const cover = await sharp(Buffer.from(init.body as string, 'base64')).metadata();
    expect(cover).toMatchObject({ format: 'jpeg', width: 640, height: 640 });
  });

  it('썸네일을 하나도 못 받으면 실패한다', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    await expect(
      new SpotifyApiClient(token, 'ko').uploadCover('p1', ['https://img/max.jpg']),
    ).rejects.toThrow(SpotifyError);
  });
});
