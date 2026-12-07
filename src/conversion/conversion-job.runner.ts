import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConversionProcessor } from './conversion.processor.js';
import { ConversionRepository } from './conversion.repository.js';
import { ConversionFailure } from './domain/conversion-failure.js';

/**
 * 변환 작업을 응답과 분리해 백그라운드로 돌린다. (Spring의 @Async 역할)
 *
 * 작업은 이 프로세스 메모리에서만 돈다. 서버가 처리 도중 꺼지면 그 작업은 "처리 중"으로 남으므로,
 * 부팅할 때 남은 작업을 다시 시도할 수 있는 실패로 닫는다.
 */
@Injectable()
export class ConversionJobRunner implements OnApplicationBootstrap {
  private readonly logger = new Logger(ConversionJobRunner.name);
  private readonly running = new Set<Promise<void>>();

  constructor(
    private readonly processor: ConversionProcessor,
    private readonly repository: ConversionRepository,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const count = await this.repository.failInterrupted(ConversionFailure.interruptedByRestart());
    if (count > 0) {
      this.logger.warn(`중단된 작업 ${count}건을 FAILED(INTERNAL_ERROR, retryable)로 정리했습니다.`);
    }
  }

  enqueue(conversionId: string): void {
    const job = new Promise<void>((resolve) => setImmediate(resolve))
      .then(() => this.processor.process(conversionId))
      .catch((error: unknown) => this.logger.error(`${conversionId} 처리 중 예외`, error))
      .finally(() => this.running.delete(job));
    this.running.add(job);
  }

  /** 지금 돌고 있는 작업이 모두 끝날 때까지 기다린다. 테스트와 종료 처리용. */
  async whenIdle(): Promise<void> {
    while (this.running.size > 0) await Promise.all(this.running);
  }
}
