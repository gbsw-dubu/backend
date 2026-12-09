import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { nextUpdateAt } from './leaderboard-period.js';
import { LeaderboardService } from './leaderboard.service.js';

/** 부팅할 때 한 번, 그 뒤로는 3시간 배수 시각(UTC)마다 순위를 계산한다. */
@Injectable()
export class LeaderboardScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(LeaderboardScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(private readonly leaderboardService: LeaderboardService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.run();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async run(): Promise<void> {
    try {
      const result = await this.leaderboardService.refreshAll();
      this.logger.log(
        `리더보드 계산 완료: ${result.periods.map((p) => `${p.period} ${p.entryCount}건`).join(', ')}`,
      );
    } catch (error) {
      this.logger.error('리더보드 계산에 실패했습니다.', error instanceof Error ? error.stack : String(error));
    }
    this.scheduleNext();
  }

  private scheduleNext(): void {
    if (this.stopped) return;
    const now = new Date();
    const delay = nextUpdateAt(now).getTime() - now.getTime();
    this.timer = setTimeout(() => void this.run(), delay);
    this.timer.unref();
  }
}
