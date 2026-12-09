import { Module } from '@nestjs/common';
import { PostRateLimitGuard } from '../common/guard/post-rate-limit.guard.js';
import { LeaderboardController } from './leaderboard.controller.js';
import { LeaderboardRepository } from './leaderboard.repository.js';
import { LeaderboardScheduler } from './leaderboard.scheduler.js';
import { LeaderboardService } from './leaderboard.service.js';

@Module({
  controllers: [LeaderboardController],
  providers: [LeaderboardService, LeaderboardRepository, LeaderboardScheduler, PostRateLimitGuard],
  exports: [LeaderboardService],
})
export class LeaderboardModule {}
