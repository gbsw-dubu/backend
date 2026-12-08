import { countApiCall } from './api-usage.js';

/** 재시도 간격: 1초, 2초, 4초 */
const RETRY_DELAYS_MS = [1000, 2000, 4000];
const REQUEST_TIMEOUT_MS = 15_000;

/** 재시도를 다 써도 응답을 받지 못했을 때 */
export class UpstreamUnreachableError extends Error {}

interface RetryOptions {
  /** 이 응답이면 재시도한다. 기본은 5xx. */
  shouldRetry?: (response: Response) => boolean;
  /** 테스트에서 대기 시간을 줄일 때 */
  delaysMs?: number[];
}

/**
 * 네트워크 오류·타임아웃·(기본) 5xx를 1·2·4초 간격으로 최대 3번 재시도한다.
 * 그 밖의 응답은 상태 코드와 상관없이 그대로 돌려준다.
 */
export async function fetchWithRetry(
  url: string | URL,
  init: RequestInit = {},
  { shouldRetry = (response) => response.status >= 500, delaysMs = RETRY_DELAYS_MS }: RetryOptions = {},
): Promise<Response> {
  let lastFailure = '';

  for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
    if (attempt > 0) await sleep(delaysMs[attempt - 1] ?? 0);

    try {
      countApiCall(url);
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!shouldRetry(response)) return response;
      lastFailure = `HTTP ${response.status}`;
    } catch (error) {
      lastFailure = describeNetworkError(error);
    }
  }

  throw new UpstreamUnreachableError(
    `${new URL(url).host} 응답 없음 (재시도 ${delaysMs.length}회): ${lastFailure}`,
  );
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** fetch 실패는 "fetch failed"만 보이고 실제 원인(ETIMEDOUT 등)은 cause에 들어 있다. */
function describeNetworkError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause as { code?: string } | undefined;
  return cause?.code ?? error.message;
}
