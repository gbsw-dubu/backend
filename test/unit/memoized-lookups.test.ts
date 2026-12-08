import { describe, expect, it, vi } from 'vitest';
import { memoizeLookups } from '../../src/spotify/memoized-lookups.js';
import type { SpotifyClient } from '../../src/spotify/spotify.client.js';

function fakeSpotify() {
  return {
    searchTracks: vi.fn(async () => []),
    getTrack: vi.fn(async () => null),
    createPlaylist: vi.fn(),
    uploadCover: vi.fn(),
    replaceTracks: vi.fn(),
  } satisfies SpotifyClient;
}

describe('memoizeLookups', () => {
  it('같은 검색은 한 번만 보낸다', async () => {
    const spotify = fakeSpotify();
    const lookups = memoizeLookups(spotify);

    await lookups.searchTracks({ title: '밤편지', artist: '아이유' });
    await lookups.searchTracks({ title: '밤편지', artist: '아이유' });
    expect(spotify.searchTracks).toHaveBeenCalledTimes(1);
  });

  it('검색어나 언어가 다르면 따로 보낸다', async () => {
    const spotify = fakeSpotify();
    const lookups = memoizeLookups(spotify);

    await lookups.searchTracks({ title: '밤편지', artist: '아이유' });
    await lookups.searchTracks({ title: '밤편지', artist: null });
    await lookups.searchTracks({ title: '밤편지', artist: '아이유' }, 'en');
    expect(spotify.searchTracks).toHaveBeenCalledTimes(3);
  });

  it('같은 ID 조회는 한 번만 보낸다', async () => {
    const spotify = fakeSpotify();
    const lookups = memoizeLookups(spotify);

    await lookups.getTrack('abc');
    await lookups.getTrack('abc');
    expect(spotify.getTrack).toHaveBeenCalledTimes(1);
  });
});
