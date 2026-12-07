import { Logger } from '@nestjs/common';
import type { AcrcloudCredentials } from '../common/config/app-config.js';
import { fetchWithRetry, sleep, UpstreamUnreachableError } from '../common/http/fetch-with-retry.js';
import { type RecognitionClient, RecognitionError, type RecognizedSong } from './recognition.client.js';

/** 50분 영상이 약 3분 걸렸다(2026-12 실측). 시작 후 영상 길이를 알기까지 10~20초 걸린다. */
const POLL_INTERVAL_MS = 10_000;
const BASE_TIMEOUT_MS = 2 * 60_000;
const TIMEOUT_MS_PER_VIDEO_SEC = 200;
const MAX_TIMEOUT_MS = 30 * 60_000;

/** 잠깐 스친 배경음·전환 효과를 거르는 값. 실측 근거가 부족한 추정치다. */
const MIN_SCORE = 70;
const MIN_PLAYED_SEC = 20;

/** 컨테이너에는 스캔 중인 파일만 남으므로 첫 페이지만 본다. */
const LOOKUP_PAGE_SIZE = 100;

const FileState = {
  PROCESSING: 0,
  READY: 1,
  NO_RESULT: -1,
} as const;

interface ScanFile {
  id: string;
  /** youtube:video:{videoId}. 등록할 때 준 이름은 ACRCloud가 영상 제목으로 덮어써서 이 값으로 찾는다. */
  uri: string;
  state: number;
  duration: number;
  results: { music?: MusicHit[] } | null;
}

interface MusicHit {
  offset: number;
  played_duration: number;
  result: {
    title: string;
    artists?: { name: string }[];
    score: number;
    external_metadata?: { spotify?: { track?: { id?: string } } };
  };
}

interface ApiResponse<T> {
  data: T;
}

interface PollOptions {
  pollIntervalMs?: number;
  baseTimeoutMs?: number;
}

/**
 * ACRCloud File Scanning API.
 * YouTube 주소를 컨테이너에 등록하면 ACRCloud가 음원을 받아 처음부터 끝까지 훑는다. 끝날 때까지 상태를 폴링한다.
 *
 * 스캔한 음원 길이에 계정 단위 한도가 있다(체험판은 약 100분, 파일을 지워도 돌아오지 않음).
 * 결과를 읽으면 파일을 지우고, 결과는 우리 DB가 dedupKey로 캐시한다.
 * 서버가 스캔 도중 꺼져 남은 파일은 다음 요청이 이어받는다.
 */
export class AcrcloudApiClient implements RecognitionClient {
  private readonly logger = new Logger(AcrcloudApiClient.name);
  private readonly filesUrl: string;
  private readonly pollIntervalMs: number;
  private readonly baseTimeoutMs: number;

  constructor(
    private readonly credentials: AcrcloudCredentials,
    { pollIntervalMs = POLL_INTERVAL_MS, baseTimeoutMs = BASE_TIMEOUT_MS }: PollOptions = {},
  ) {
    const { region, containerId } = credentials;
    this.filesUrl = `https://api-${region}.acrcloud.com/api/fs-containers/${containerId}/files`;
    this.pollIntervalMs = pollIntervalMs;
    this.baseTimeoutMs = baseTimeoutMs;
  }

  async recognize(videoId: string): Promise<RecognizedSong[]> {
    const file = (await this.findScan(videoId)) ?? (await this.register(videoId));
    try {
      const scanned = await this.waitForScan(file);
      return (scanned.results?.music ?? []).filter(isConfident).map(toRecognizedSong);
    } finally {
      await this.deleteFile(file.id);
    }
  }

  /** 이미 등록된 같은 영상. 음원을 못 가져와 실패한 것(state -2, -3)은 다시 등록한다. */
  private async findScan(videoId: string): Promise<ScanFile | null> {
    const uri = `youtube:video:${videoId}`;
    const { data } = await this.request<ScanFile[]>('GET', `?per_page=${LOOKUP_PAGE_SIZE}`);
    // 목록 응답에는 인식 결과가 빠져 있어 파일을 따로 조회한다.
    const found = data.find((file) => file.uri === uri && file.state >= FileState.NO_RESULT);
    return found ? this.fetchFile(found.id) : null;
  }

  private async register(videoId: string): Promise<ScanFile> {
    const { data } = await this.request<ScanFile>('POST', '', {
      data_type: 'platforms',
      url: `https://www.youtube.com/watch?v=${videoId}`,
    });
    return data;
  }

  private async waitForScan(registered: ScanFile): Promise<ScanFile> {
    const startedAt = Date.now();
    let file = registered;

    while (file.state === FileState.PROCESSING) {
      const timeoutMs = Math.min(
        this.baseTimeoutMs + file.duration * TIMEOUT_MS_PER_VIDEO_SEC,
        MAX_TIMEOUT_MS,
      );
      if (Date.now() - startedAt > timeoutMs) {
        throw new RecognitionError(`음원 인식이 ${Math.round(timeoutMs / 1000)}초 안에 끝나지 않았습니다.`);
      }
      await sleep(this.pollIntervalMs);
      file = await this.fetchFile(file.id);
    }

    if (file.state === FileState.READY || file.state === FileState.NO_RESULT) return file;
    throw new RecognitionError(`ACRCloud가 영상 음원을 가져오지 못했습니다 (state ${file.state}).`);
  }

  private async fetchFile(fileId: string): Promise<ScanFile> {
    const { data } = await this.request<ScanFile | ScanFile[]>('GET', `/${fileId}`);
    const file = Array.isArray(data) ? data[0] : data;
    if (!file) throw new RecognitionError(`ACRCloud 파일 ${fileId}이 사라졌습니다.`);
    return file;
  }

  /** 지우지 못해도 인식 결과는 쓸 수 있으므로 실패는 로그만 남긴다. */
  private async deleteFile(fileId: string): Promise<void> {
    try {
      await this.request('DELETE', `/${fileId}`);
    } catch (error) {
      this.logger.warn(`ACRCloud 파일 ${fileId} 삭제 실패: ${(error as Error).message}`);
    }
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<ApiResponse<T>> {
    let response: Response;
    try {
      response = await fetchWithRetry(
        this.filesUrl + path,
        {
          method,
          headers: {
            Authorization: `Bearer ${this.credentials.token}`,
            Accept: 'application/json',
            ...(body !== undefined && { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
        { shouldRetry: (res) => res.status === 429 || res.status >= 500 },
      );
    } catch (error) {
      if (error instanceof UpstreamUnreachableError) throw new RecognitionError(error.message);
      throw error;
    }

    const text = await response.text();
    if (!response.ok) {
      throw new RecognitionError(
        `ACRCloud ${method} files${path} 실패 (${response.status}): ${errorMessage(text)}`,
      );
    }
    return (text ? JSON.parse(text) : { data: undefined }) as ApiResponse<T>;
  }
}

/** 오류 응답은 {"error":"..."} 모양이다. */
function errorMessage(body: string): string {
  try {
    const { error } = JSON.parse(body) as { error?: unknown };
    if (typeof error === 'string') return error;
  } catch {
    // JSON이 아니면 본문 앞부분을 그대로 쓴다.
  }
  return body.slice(0, 200);
}

function isConfident(hit: MusicHit): boolean {
  return hit.result.score >= MIN_SCORE && hit.played_duration >= MIN_PLAYED_SEC;
}

function toRecognizedSong({ offset, result }: MusicHit): RecognizedSong {
  return {
    title: result.title,
    artists: (result.artists ?? []).map((artist) => artist.name),
    offsetSec: offset,
    spotifyTrackId: result.external_metadata?.spotify?.track?.id ?? null,
    searchLocale: null,
  };
}
