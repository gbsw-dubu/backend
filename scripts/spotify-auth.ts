/**
 * Spotify 서비스 계정의 refresh token을 한 번 발급받아 .env에 저장한다.
 *
 *   npm run spotify:auth → 출력된 주소를 브라우저에서 열고 서비스 계정으로 로그인·동의
 *
 * 사전 조건
 *   - .env에 SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET
 *   - Spotify 앱의 Redirect URI에 http://127.0.0.1:8888/callback 등록
 *
 * Node 24는 타입만 지워서 바로 실행하므로 빌드 없이 돈다. (타입 전용 문법만 쓸 것)
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';

const PORT = 8888;
const REDIRECT_URI = `http://127.0.0.1:${PORT}/callback`;
// 표지 업로드에 ugc-image-upload가 필요하다. 비공개로 생긴 플리를 고칠 때를 위해 private도 받는다.
const SCOPE = 'playlist-modify-public playlist-modify-private ugc-image-upload';
const ENV_PATH = join(import.meta.dirname, '..', '.env');

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  error?: string;
  error_description?: string;
}

const clientId = process.env.SPOTIFY_CLIENT_ID;
const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error('.env에 SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET를 먼저 넣어 주세요.');
  process.exit(1);
}

const state = randomBytes(16).toString('hex');
const authorizeUrl = `https://accounts.spotify.com/authorize?${new URLSearchParams({
  response_type: 'code',
  client_id: clientId,
  scope: SCOPE,
  redirect_uri: REDIRECT_URI,
  state,
})}`;

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', REDIRECT_URI);
  if (url.pathname !== '/callback') {
    res.writeHead(404).end();
    return;
  }
  handleCallback(url, res).catch((error: unknown) => finish(res, 500, `오류: ${String(error)}`));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('브라우저에서 아래 주소를 열고, 플레이리스트를 만들 서비스 계정으로 로그인해 동의하세요.\n');
  console.log(`${authorizeUrl}\n`);
});

async function handleCallback(url: URL, res: ServerResponse): Promise<void> {
  if (url.searchParams.get('state') !== state) {
    return finish(res, 400, 'state 값이 맞지 않습니다. 다시 실행해 주세요.');
  }
  const denied = url.searchParams.get('error');
  if (denied) return finish(res, 400, `동의 실패: ${denied}`);

  const token = await exchangeCode(url.searchParams.get('code') ?? '');
  if (!token.ok) return finish(res, 500, `토큰 교환 실패 (${token.status}): ${token.reason}`);

  const accountName = await fetchAccountName(token.accessToken);
  saveRefreshToken(token.refreshToken);
  finish(
    res,
    200,
    `완료: ${accountName ? `${accountName} 계정의 ` : ''}refresh token을 .env에 저장했습니다. 이 창은 닫아도 됩니다.`,
  );
}

async function exchangeCode(
  code: string,
): Promise<
  { ok: true; accessToken: string; refreshToken: string } | { ok: false; status: number; reason: string }
> {
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI }),
  });
  const data = (await response.json().catch(() => ({}))) as TokenResponse;
  if (!response.ok || !data.access_token || !data.refresh_token) {
    return {
      ok: false,
      status: response.status,
      reason: data.error_description ?? data.error ?? '응답 없음',
    };
  }
  return { ok: true, accessToken: data.access_token, refreshToken: data.refresh_token };
}

async function fetchAccountName(accessToken: string): Promise<string | null> {
  try {
    const response = await fetch('https://api.spotify.com/v1/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) return null;
    const me = (await response.json()) as { id: string; display_name?: string | null };
    return me.display_name || me.id;
  } catch {
    return null;
  }
}

function saveRefreshToken(refreshToken: string): void {
  const line = `SPOTIFY_REFRESH_TOKEN=${refreshToken}`;
  const current = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8') : '';
  const next = /^SPOTIFY_REFRESH_TOKEN=.*$/m.test(current)
    ? current.replace(/^SPOTIFY_REFRESH_TOKEN=.*$/m, line)
    : `${current.replace(/\n?$/, '\n')}${line}\n`;
  writeFileSync(ENV_PATH, next);
}

function finish(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(message);
  console.log(message);
  server.close();
}
