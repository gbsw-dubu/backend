import { Injectable } from '@nestjs/common';
import { AppConfig } from '../common/config/app-config.js';
import type { LeaderboardPeriod } from '../generated/prisma/enums.js';
import { LEADERBOARD_PERIODS, LEADERBOARD_SIZE, periodRange } from './leaderboard-period.js';
import { rankEntries } from './leaderboard-ranking.js';
import { LeaderboardRepository, type SnapshotWithEntries } from './leaderboard.repository.js';

export interface RefreshResult {
  computedAt: Date;
  periods: { period: LeaderboardPeriod; entryCount: number }[];
}

@Injectable()
export class LeaderboardService {
  private running: Promise<RefreshResult> | null = null;

  constructor(
    private readonly repository: LeaderboardRepository,
    private readonly config: AppConfig,
  ) {}

  /** 계산이 이미 돌고 있으면 새로 돌리지 않고 그 결과를 기다린다. */
  refreshAll(now: Date = new Date()): Promise<RefreshResult> {
    if (this.running) return this.running;
    this.running = this.compute(now).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  getSnapshot(period: LeaderboardPeriod): Promise<SnapshotWithEntries | null> {
    return this.repository.findSnapshot(period);
  }

  private async compute(now: Date): Promise<RefreshResult> {
    const periods: RefreshResult['periods'] = [];
    for (const period of LEADERBOARD_PERIODS) {
      const range = periodRange(period, now);
      const counts = await this.repository.countRequests(range);
      const displayable = await this.repository.findDisplayableConversions(
        counts.map((c) => c.videoId),
        this.config.usesMockData,
      );
      const entries = rankEntries(counts, displayable, LEADERBOARD_SIZE);
      await this.repository.replaceSnapshot({ period, range, computedAt: now, entries });
      periods.push({ period, entryCount: entries.length });
    }
    return { computedAt: now, periods };
  }
}
