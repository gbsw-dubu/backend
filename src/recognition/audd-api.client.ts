import { openAsBlob } from 'node:fs';
import { basename } from 'node:path';
import { countApiCall, countApiUsage } from '../common/http/api-usage.js';
import { type AuddChunk, mergeChunks } from './audd-chunks.js';
import { type RecognitionClient, RecognitionError, type RecognizedSong } from './recognition.client.js';
import { type AudioDownloader, MAX_VIDEO_SEC } from './youtube-audio.downloader.js';

const ENDPOINT = 'https://enterprise.audd.io/';
/**
 * AudD는 12초 조각 하나를 1요청으로 센다. 1조각 인식 후 4조각(48초) 건너뛰어 1분에 1요청만 쓴다.
 * 50분 영상이 50요청, 12초 걸렸다(2026-12 실측).
 */
const EVERY_CHUNKS = 1;
const SKIP_CHUNKS = 4;
const MAX_CHUNKS = MAX_VIDEO_SEC / 60;
const REQUEST_TIMEOUT_MS = 10 * 60_000;

interface AuddResponse {
  status: 'success' | 'error';
  result?: AuddChunk[] | null;
  error?: { error_code: number; error_message: string };
}

/**
 * AudD enterprise 엔드포인트. 긴 파일을 받아 조각마다 곡을 찾아 한 번에 돌려준다.
 * 주소로 넘기는 방식은 유료 플랜 전용이라, 음원을 직접 내려받아 파일로 올린다.
 * 응답에는 Spotify ID가 없고 이름이 영문 메타데이터라 searchLocale을 en으로 둔다.
 */
export class AuddApiClient implements RecognitionClient {
  constructor(
    private readonly apiToken: string,
    private readonly downloader: AudioDownloader,
  ) {}

  async recognize(videoId: string): Promise<RecognizedSong[]> {
    const audio = await this.downloader.download(videoId);
    try {
      const chunks = await this.scan(audio.path);
      countApiUsage('auddUnits', auddUnits(audio.durationSec));
      return mergeChunks(chunks);
    } finally {
      await audio.remove();
    }
  }

  /** 다시 보내면 요청 수가 또 차감되므로 재시도하지 않는다. */
  private async scan(path: string): Promise<AuddChunk[]> {
    const form = new FormData();
    form.set('api_token', this.apiToken);
    form.set('every', String(EVERY_CHUNKS));
    form.set('skip', String(SKIP_CHUNKS));
    form.set('limit', String(MAX_CHUNKS));
    form.set('file', await openAsBlob(path), basename(path));

    let response: Response;
    try {
      countApiCall(ENDPOINT);
      response = await fetch(ENDPOINT, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new RecognitionError(`AudD 요청 실패: ${(error as Error).message}`);
    }

    const body = (await response.json().catch(() => null)) as AuddResponse | null;
    if (!response.ok || !body) throw new RecognitionError(`AudD 응답 오류 (HTTP ${response.status})`);
    if (body.status !== 'success') {
      throw new RecognitionError(`AudD 오류 #${body.error?.error_code}: ${body.error?.error_message}`);
    }
    return body.result ?? [];
  }
}

/** AudD가 차감하는 요청 수. 12초 조각을 EVERY_CHUNKS개 듣고 SKIP_CHUNKS개 건너뛰므로 1분에 1요청이다. */
function auddUnits(durationSec: number): number {
  const cycleSec = 12 * (EVERY_CHUNKS + SKIP_CHUNKS);
  return Math.min(MAX_CHUNKS, Math.ceil(durationSec / cycleSec) * EVERY_CHUNKS);
}
