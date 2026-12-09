export interface VideoRequestCount {
  videoId: string;
  requestCount: number;
  lastRequestedAt: Date;
}

export interface RankedEntry extends VideoRequestCount {
  rank: number;
  conversionId: string;
}

/** displayable은 videoId → 보여 줄 conversionId. 거기 없는 영상은 버린다. */
export function rankEntries(
  counts: VideoRequestCount[],
  displayable: Map<string, string>,
  limit: number,
): RankedEntry[] {
  return counts
    .filter((c) => displayable.has(c.videoId))
    .sort(
      (a, b) =>
        b.requestCount - a.requestCount ||
        b.lastRequestedAt.getTime() - a.lastRequestedAt.getTime(),
    )
    .slice(0, limit)
    .map((c, i) => ({
      ...c,
      rank: i + 1,
      conversionId: displayable.get(c.videoId)!,
    }));
}
