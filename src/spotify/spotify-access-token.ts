import type { SpotifyCredentials } from '../common/config/app-config.js';
import { fetchWithRetry, UpstreamUnreachableError } from '../common/http/fetch-with-retry.js';
import { SpotifyError } from './spotify.client.js';

const TOKEN_URL = 'https://accounts.spotify.com/api/token';
/** 만료 1분 전에 미리 갱신한다. */
const REFRESH_MARGIN_MS = 60_000;

interface TokenResponse {
  access_token: string;
  expires_in: number;
}

/** 서비스 계정의 refresh token으로 access token(1시간 유효)을 받아 메모리에 보관한다. */
export class SpotifyAccessToken {
  private token: string | null = null;
  private expiresAt = 0;

  constructor(private readonly credentials: SpotifyCredentials) {}

  async get(): Promise<string> {
    if (this.token && Date.now() < this.expiresAt - REFRESH_MARGIN_MS) return this.token;
    return this.refresh();
  }

  /** 401을 받았을 때처럼 보관 중인 토큰을 버린다. */
  invalidate(): void {
    this.token = null;
  }

  private async refresh(): Promise<string> {
    const { clientId, clientSecret, refreshToken } = this.credentials;
    const response = await fetchWithRetry(TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
    }).catch((error: unknown) => {
      if (error instanceof UpstreamUnreachableError) throw new SpotifyError(error.message);
      throw error;
    });

    if (!response.ok) throw new SpotifyError(`Spotify 토큰 갱신 실패 (${response.status})`);

    const body = (await response.json()) as TokenResponse;
    this.token = body.access_token;
    this.expiresAt = Date.now() + body.expires_in * 1000;
    return this.token;
  }
}
