import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../common/config/app-config.js';
import { ApiException } from '../common/error/api.exception.js';
import { hashClientIp } from '../common/http/client-ip.js';
import { kstDay } from '../leaderboard/leaderboard-period.js';
import { ConversionJobRunner } from './conversion-job.runner.js';
import {
  type ConversionWithTracks,
  ConversionRepository,
  DuplicateConversionError,
} from './conversion.repository.js';
import { ConversionStatus, isTerminal } from './domain/conversion-status.js';
import { extractVideoId } from './domain/youtube-url.js';

/** 다시 시도해도 결과가 같은 실패는 이 시간 동안 새로 처리하지 않고 그대로 돌려준다. */
const FAILURE_CACHE_MS = 24 * 60 * 60 * 1000;
/** 동시 요청끼리 dedupKey를 다툴 때 다시 시도하는 횟수 */
const MAX_DEDUP_ATTEMPTS = 3;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * - CREATED: 새 작업을 만들었다.
 * - IN_PROGRESS: 같은 영상의 작업이 이미 처리 중이라 그 작업을 돌려준다.
 * - CACHED: 끝난 작업(완료, 또는 24시간 안의 재시도 불가 실패)을 그대로 돌려준다.
 */
export type RequestOutcome = 'CREATED' | 'IN_PROGRESS' | 'CACHED';

export interface ConversionRequestResult {
  conversion: ConversionWithTracks;
  outcome: RequestOutcome;
}

@Injectable()
export class ConversionService {
  private readonly logger = new Logger(ConversionService.name);

  constructor(
    private readonly repository: ConversionRepository,
    private readonly runner: ConversionJobRunner,
    private readonly config: AppConfig,
  ) {}

  /** 결과를 정한 뒤 요청을 기록한다. 기록이 실패해도 변환 응답은 막지 않는다. */
  async requestConversion(youtubeUrl: string, clientIp: string): Promise<ConversionRequestResult> {
    const result = await this.processRequest(youtubeUrl);
    await this.recordRequest(result, clientIp);
    return result;
  }

  private async recordRequest({ conversion }: ConversionRequestResult, clientIp: string): Promise<void> {
    if (clientIp === 'unknown') this.logger.warn('클라이언트 IP를 알 수 없어 "unknown"으로 기록합니다.');
    try {
      const requestedAt = new Date();
      const requestDay = kstDay(requestedAt);
      await this.repository.recordRequest({
        videoId: conversion.videoId,
        conversionId: conversion.id,
        ipHash: hashClientIp(clientIp, requestDay),
        requestDay,
        requestedAt,
      });
    } catch (error) {
      this.logger.error(
        `변환 요청 기록에 실패했습니다: ${conversion.videoId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /**
   * 같은 영상은 한 번만 처리한다.
   * dedupKey(=videoId) UNIQUE 제약이 동시 요청을 막고, 경쟁에서 진 요청은 이긴 쪽 작업을 다시 읽는다.
   */
  private async processRequest(youtubeUrl: string): Promise<ConversionRequestResult> {
    const videoId = extractVideoId(youtubeUrl);
    const isMock = this.config.usesMockData;

    for (let attempt = 1; attempt <= MAX_DEDUP_ATTEMPTS; attempt++) {
      const existing = await this.repository.findByDedupKey(videoId);
      const reused = existing && (await this.reuse(existing, isMock));
      if (reused) return reused;

      try {
        const conversion = existing
          ? await this.repository.replace(existing.id, { videoId, isMock })
          : await this.repository.create({ videoId, isMock });
        this.runner.enqueue(conversion.id);
        return { conversion, outcome: 'CREATED' };
      } catch (error) {
        if (!(error instanceof DuplicateConversionError)) throw error;
      }
    }
    throw new Error(`dedupKey 경쟁이 ${MAX_DEDUP_ATTEMPTS}번 연속 실패했습니다: ${videoId}`);
  }

  async getConversion(conversionId: string): Promise<ConversionWithTracks> {
    if (!UUID_PATTERN.test(conversionId)) throw ApiException.conversionNotFound();

    const conversion = await this.repository.findById(conversionId);
    if (!conversion) throw ApiException.conversionNotFound();
    return conversion;
  }

  /** 기존 작업을 그대로 돌려줄 수 있으면 결과를, 새로 처리해야 하면 null을 돌려준다. */
  private async reuse(
    existing: ConversionWithTracks,
    isMock: boolean,
  ): Promise<ConversionRequestResult | null> {
    if (!isTerminal(existing.status)) return { conversion: existing, outcome: 'IN_PROGRESS' };

    // mock 데이터로 만든 결과를 실제 요청에 돌려주거나 그 반대가 되지 않게 한다.
    if (existing.isMock !== isMock) return null;

    if (existing.status === ConversionStatus.COMPLETED) {
      await this.repository.touchLastRequested(existing.id);
      return { conversion: existing, outcome: 'CACHED' };
    }

    // dedupKey가 남아 있는 FAILED는 재시도 불가 실패뿐이다. (재시도 가능 실패는 dedupKey를 비운다)
    const failedAt = existing.completedAt ?? existing.updatedAt;
    const withinCachePeriod = Date.now() - failedAt.getTime() < FAILURE_CACHE_MS;
    return withinCachePeriod ? { conversion: existing, outcome: 'CACHED' } : null;
  }
}
