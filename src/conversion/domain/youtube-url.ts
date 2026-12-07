import { ApiException } from '../../common/error/api.exception.js';

const ALLOWED_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const EMBEDDED_PATH = /^\/(?:shorts|live|embed)\/([^/]+)/;
const CHANNEL_PATH = /^\/(?:@|channel\/|c\/|user\/)/;

/**
 * 여러 모양의 YouTube URL에서 11자리 videoId를 뽑는다.
 *   youtu.be/ID, /watch?v=ID, /shorts/ID, /live/ID, /embed/ID (t, si, list 같은 다른 파라미터는 무시)
 *
 * @throws ApiException INVALID_YOUTUBE_URL — YouTube 주소가 아니거나 ID가 없음
 * @throws ApiException UNSUPPORTED_URL — 재생목록·채널 주소
 */
export function extractVideoId(input: string): string {
  const url = parseUrl(input.trim());
  if (!url || !ALLOWED_HOSTS.has(url.hostname.toLowerCase())) throw ApiException.invalidYoutubeUrl();

  const videoId = url.hostname === 'youtu.be' ? url.pathname.split('/')[1] : videoIdFromYoutubePath(url);
  if (!videoId || !VIDEO_ID.test(videoId)) throw ApiException.invalidYoutubeUrl();
  return videoId;
}

function parseUrl(input: string): URL | null {
  try {
    const url = new URL(input);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

function videoIdFromYoutubePath(url: URL): string | null {
  if (url.pathname === '/watch') {
    const videoId = url.searchParams.get('v');
    if (!videoId && url.searchParams.has('list')) throw ApiException.unsupportedUrl();
    return videoId;
  }
  if (url.pathname === '/playlist' || CHANNEL_PATH.test(url.pathname)) throw ApiException.unsupportedUrl();
  return url.pathname.match(EMBEDDED_PATH)?.[1] ?? null;
}
