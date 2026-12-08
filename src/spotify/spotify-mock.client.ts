import { createHash, randomUUID } from 'node:crypto';
import { sleep } from '../common/http/fetch-with-retry.js';
import type { SearchQuery, TrackCandidate } from '../track/track-matcher.js';
import type { CreatedPlaylist, SpotifyClient } from './spotify.client.js';

/**
 * 가짜 Spotify. 제목이나 아티스트에 "모르는"이 들어간 곡은 검색 결과가 없다(NOT_FOUND 확인용).
 * ID 조회는 "missing"으로 시작하는 ID만 없는 곡으로 친다.
 */
export class SpotifyMockClient implements SpotifyClient {
  constructor(private readonly delayMs: number) {}

  async searchTracks({ title, artist }: SearchQuery): Promise<TrackCandidate[]> {
    await sleep(this.delayMs);
    if (`${title} ${artist}`.includes('모르는')) return [];

    const id = fakeSpotifyId(`${artist}|${title}`);
    return [
      {
        id,
        uri: `spotify:track:${id}`,
        name: title,
        artists: [artist ?? 'Unknown Artist'],
        url: `https://open.spotify.com/track/${id}`,
      },
    ];
  }

  async getTrack(trackId: string): Promise<TrackCandidate | null> {
    await sleep(this.delayMs);
    if (trackId.startsWith('missing')) return null;
    return {
      id: trackId,
      uri: `spotify:track:${trackId}`,
      name: `Spotify ${trackId}`,
      artists: ['Spotify Artist'],
      url: `https://open.spotify.com/track/${trackId}`,
    };
  }

  async createPlaylist(_name: string, _description: string): Promise<CreatedPlaylist> {
    await sleep(this.delayMs);
    const id = fakeSpotifyId(randomUUID());
    return { id, url: `https://open.spotify.com/playlist/${id}` };
  }

  async uploadCover(_playlistId: string, _imageUrls: string[]): Promise<void> {
    await sleep(this.delayMs);
  }

  async replaceTracks(_playlistId: string, _trackUris: string[]): Promise<void> {
    await sleep(this.delayMs);
  }
}

function fakeSpotifyId(seed: string): string {
  return createHash('sha256').update(seed).digest('hex').slice(0, 22);
}
