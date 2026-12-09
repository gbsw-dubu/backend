import { Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ConversionStatus } from '../generated/prisma/enums.js';
import type { LeaderboardPeriod } from '../generated/prisma/enums.js';
import type { RankedEntry, VideoRequestCount } from './leaderboard-ranking.js';
import type { PeriodRange } from './leaderboard-period.js';

export type SnapshotWithEntries = Prisma.LeaderboardSnapshotGetPayload<{
  include: { entries: { include: { conversion: true } } };
}>;

export interface NewSnapshot {
  period: LeaderboardPeriod;
  range: PeriodRange;
  computedAt: Date;
  entries: RankedEntry[];
}

@Injectable()
export class LeaderboardRepository {
  constructor(private readonly prisma: PrismaService) {}

  async countRequests(range: PeriodRange): Promise<VideoRequestCount[]> {
    const rows = await this.prisma.conversionRequest.groupBy({
      by: ['videoId'],
      where: { requestedAt: { gte: range.start, lt: range.end } },
      _count: { _all: true },
      _max: { requestedAt: true },
    });
    return rows.map((row) => ({
      videoId: row.videoId,
      requestCount: row._count._all,
      lastRequestedAt: row._max.requestedAt!,
    }));
  }

  async findDisplayableConversions(
    videoIds: string[],
    isMock: boolean,
  ): Promise<Map<string, string>> {
    if (videoIds.length === 0) return new Map();
    const rows = await this.prisma.conversion.findMany({
      where: {
        dedupKey: { in: videoIds },
        status: ConversionStatus.COMPLETED,
        isMock,
        playlistSpotifyId: { not: null },
      },
      select: { id: true, dedupKey: true },
    });
    return new Map(rows.map((row) => [row.dedupKey!, row.id]));
  }

  async replaceSnapshot(snapshot: NewSnapshot): Promise<void> {
    const { period, range, computedAt, entries } = snapshot;
    const data = { rangeStart: range.start, rangeEnd: range.end, computedAt };
    await this.prisma.$transaction([
      this.prisma.leaderboardEntry.deleteMany({ where: { period } }),
      this.prisma.leaderboardSnapshot.upsert({
        where: { period },
        create: { period, ...data },
        update: data,
      }),
      this.prisma.leaderboardEntry.createMany({
        data: entries.map((entry) => ({
          period,
          rank: entry.rank,
          videoId: entry.videoId,
          conversionId: entry.conversionId,
          requestCount: entry.requestCount,
          lastRequestedAt: entry.lastRequestedAt,
        })),
      }),
    ]);
  }

  findSnapshot(period: LeaderboardPeriod): Promise<SnapshotWithEntries | null> {
    return this.prisma.leaderboardSnapshot.findUnique({
      where: { period },
      include: { entries: { orderBy: { rank: 'asc' }, include: { conversion: true } } },
    });
  }
}
