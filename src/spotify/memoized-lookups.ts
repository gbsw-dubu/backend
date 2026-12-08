import type { SearchQuery, TrackCandidate } from '../track/track-matcher.js';
import type { SpotifyClient } from './spotify.client.js';

export type SpotifyLookups = Pick<SpotifyClient, 'searchTracks' | 'getTrack'>;

/**
 * 같은 검색·조회는 한 번만 보낸다. 같은 곡이 목록에 두 번 나오거나 인식된 이름과 적힌 이름이 같을 때 아낀다.
 * 검색 결과는 시간이 지나면 바뀌므로 변환 하나 동안만 쓴다.
 */
export function memoizeLookups(spotify: SpotifyClient): SpotifyLookups {
  const searches = new Map<string, Promise<TrackCandidate[]>>();
  const tracks = new Map<string, Promise<TrackCandidate | null>>();

  return {
    searchTracks: (query: SearchQuery, locale?: string) =>
      remember(searches, JSON.stringify([locale ?? null, query.title, query.artist]), () =>
        spotify.searchTracks(query, locale),
      ),
    getTrack: (trackId: string) => remember(tracks, trackId, () => spotify.getTrack(trackId)),
  };
}

function remember<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let result = cache.get(key);
  if (!result) {
    result = load();
    cache.set(key, result);
  }
  return result;
}
