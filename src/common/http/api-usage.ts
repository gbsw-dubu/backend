import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * 변환 하나가 외부 서비스에 실제로 보낸 HTTP 요청 수. 재시도·토큰 갱신도 한 번씩 센다.
 * auddUnits는 AudD가 차감한 요청 수다. 파일 하나를 올려도 영상 1분마다 1요청이 빠진다.
 */
export interface ApiUsage {
  youtube: number;
  /** yt-dlp로 음원을 내려받은 횟수. YouTube Data API 할당량은 쓰지 않는다. */
  youtubeDownload: number;
  spotify: number;
  audd: number;
  auddUnits: number;
  acrcloud: number;
}

type CountedApi = Exclude<keyof ApiUsage, 'auddUnits'>;

const HOSTS: [suffix: string, api: CountedApi][] = [
  ['googleapis.com', 'youtube'],
  ['spotify.com', 'spotify'],
  ['audd.io', 'audd'],
  ['acrcloud.com', 'acrcloud'],
];

const storage = new AsyncLocalStorage<ApiUsage>();

export function emptyApiUsage(): ApiUsage {
  return { youtube: 0, youtubeDownload: 0, spotify: 0, audd: 0, auddUnits: 0, acrcloud: 0 };
}

/** fn 안에서 보낸 요청을 usage에 센다. 작업이 동시에 돌아도 서로 섞이지 않는다. */
export function runWithApiUsage<T>(usage: ApiUsage, fn: () => Promise<T>): Promise<T> {
  return storage.run(usage, fn);
}

/** 요청을 보내기 직전에 부른다. 세는 중이 아니거나 모르는 주소면 아무것도 하지 않는다. */
export function countApiCall(url: string | URL): void {
  const usage = storage.getStore();
  if (!usage) return;
  const host = new URL(url).hostname;
  const api = HOSTS.find(([suffix]) => host === suffix || host.endsWith(`.${suffix}`))?.[1];
  if (api) usage[api]++;
}

export function countApiUsage(key: 'youtubeDownload' | 'auddUnits', amount = 1): void {
  const usage = storage.getStore();
  if (usage) usage[key] += amount;
}
