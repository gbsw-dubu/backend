import { Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { PostRateLimitGuard } from '../common/guard/post-rate-limit.guard.js';
import {
  type LeaderboardResponse,
  type RefreshResponse,
  toLeaderboardResponse,
  toRefreshResponse,
} from './dto/leaderboard.response.js';
import { nextUpdateAt, parsePeriod } from './leaderboard-period.js';
import { LeaderboardService } from './leaderboard.service.js';

@Controller('api/v1/leaderboards')
export class LeaderboardController {
  constructor(private readonly leaderboardService: LeaderboardService) {}

  /** 테스트용. 네 기간을 바로 다시 계산한다. */
  @Post('refresh')
  @HttpCode(200)
  @UseGuards(PostRateLimitGuard)
  async refresh(): Promise<RefreshResponse> {
    const result = await this.leaderboardService.refreshAll();
    return toRefreshResponse(result, nextUpdateAt(new Date()));
  }

  @Get(':period')
  async findOne(@Param('period') periodPath: string): Promise<LeaderboardResponse> {
    const period = parsePeriod(periodPath);
    let snapshot = await this.leaderboardService.getSnapshot(period);
    if (!snapshot) {
      // 부팅 계산이 끝나기 전에는 요청이 올 수 없지만, 계산이 실패했을 때를 위한 안전장치
      await this.leaderboardService.refreshAll();
      snapshot = await this.leaderboardService.getSnapshot(period);
    }
    if (!snapshot) throw new Error(`리더보드 스냅샷이 없습니다: ${period}`);
    return toLeaderboardResponse(snapshot, nextUpdateAt(new Date()));
  }
}
