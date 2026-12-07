import { fetchWithRetry, sleep, UpstreamUnreachableError } from '../common/http/fetch-with-retry.js';
import type { SearchQuery, TrackCandidate } from '../track/track-matcher.js';
import type { SpotifyAccessToken } from './spotify-access-token.js';
import { type CreatedPlaylist, type SpotifyClient, SpotifyError } from './spotify.client.js';

const API_BASE = 'https://api.spotify.com/v1';
const SEARCH_LIMIT = 5;
/** POST /playlists/{id}/items 한 번에 넣을 수 있는 최대 곡 수 */
const ADD_ITEMS_BATCH_SIZE = 100;
const MAX_ATTEMPTS = 4;
const MAX_RETRY_AFTER_SEC = 30;

interface TrackItem {
  id: string;
  uri: string;
  name: string;
  artists: { name: string }[];
  external_urls?: { spotify?: string };
}

interface SearchResponse {
  tracks?: { items: TrackItem[] };
}

interface PlaylistResponse {
  id: string;
  external_urls?: { spotify?: string };
}

interface RequestOptions {
  query?: Record<string, string>;
  body?: unknown;
  locale?: string;
}

/**
 * Spotify Web API (2026년 2월 이후 Development Mode 기준 엔드포인트).
 * - 플레이리스트 생성은 POST /me/playlists, 곡 추가는 /items (이전 /users/{id}/playlists, /tracks 아님)
 * - Accept-Language를 보내지 않으면 한국 곡이 영문 표기("Through the Night / IU")로 와서 매칭이 안 된다.
 */
export class SpotifyApiClient implements SpotifyClient {
  constructor(
    private readonly accessToken: SpotifyAccessToken,
    private readonly locale: string,
  ) {}

  async searchTracks({ title, artist }: SearchQuery, locale?: string): Promise<TrackCandidate[]> {
    const q = artist ? `track:${title} artist:${artist}` : title;
    const response = await this.request<SearchResponse>('GET', '/search', {
      query: { type: 'track', q, limit: String(SEARCH_LIMIT) },
      locale,
    });

    return (response.tracks?.items ?? []).map(toCandidate);
  }

  /** 여러 곡을 한 번에 가져오는 GET /tracks?ids=는 Development Mode에서 403이라 한 곡씩 가져온다. */
  async getTrack(trackId: string): Promise<TrackCandidate | null> {
    try {
      return toCandidate(await this.request<TrackItem>('GET', `/tracks/${encodeURIComponent(trackId)}`));
    } catch (error) {
      if (error instanceof SpotifyError && (error.status === 404 || error.status === 400)) return null;
      throw error;
    }
  }

  async createPlaylist(name: string, description: string): Promise<CreatedPlaylist> {
    const playlist = await this.request<PlaylistResponse>('POST', '/me/playlists', {
      body: { name, description, public: true },
    });
    return {
      id: playlist.id,
      url: playlist.external_urls?.spotify ?? `https://open.spotify.com/playlist/${playlist.id}`,
    };
  }

  async replaceTracks(playlistId: string, trackUris: string[]): Promise<void> {
    for (let start = 0; start < trackUris.length; start += ADD_ITEMS_BATCH_SIZE) {
      await this.request(start === 0 ? 'PUT' : 'POST', `/playlists/${playlistId}/items`, {
        body: { uris: trackUris.slice(start, start + ADD_ITEMS_BATCH_SIZE) },
      });
    }
  }

  /** 429는 Retry-After(최대 30초)만큼 기다렸다가, 401은 토큰을 새로 받아서 다시 보낸다. */
  private async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const url = new URL(API_BASE + path);
    for (const [key, value] of Object.entries(options.query ?? {})) url.searchParams.set(key, value);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const response = await this.send(method, url, options.body, options.locale ?? this.locale);

      if (response.status === 429) {
        const header = response.headers.get('retry-after');
        const retryAfterSec = Number.isFinite(Number(header)) && header ? Number(header) : 1;
        if (retryAfterSec > MAX_RETRY_AFTER_SEC) {
          throw new SpotifyError(`Spotify ${method} ${path} 실패 (429, Retry-After ${header}초)`);
        }
        await sleep(retryAfterSec * 1000);
        continue;
      }
      if (response.status === 401 && attempt === 1) {
        this.accessToken.invalidate();
        continue;
      }
      if (!response.ok) {
        throw new SpotifyError(`Spotify ${method} ${path} 실패 (${response.status})`, response.status);
      }

      return (response.status === 204 ? null : await response.json()) as T;
    }
    throw new SpotifyError(`Spotify ${method} ${path} 실패 (재시도 ${MAX_ATTEMPTS}회)`);
  }

  private async send(method: string, url: URL, body: unknown, locale: string): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${await this.accessToken.get()}`,
      'Accept-Language': locale,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    try {
      return await fetchWithRetry(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      if (error instanceof UpstreamUnreachableError) throw new SpotifyError(error.message);
      throw error;
    }
  }
}

function toCandidate(track: TrackItem): TrackCandidate {
  return {
    id: track.id,
    uri: track.uri,
    name: track.name,
    artists: track.artists.map((artist) => artist.name),
    url: track.external_urls?.spotify ?? `https://open.spotify.com/track/${track.id}`,
  };
}
