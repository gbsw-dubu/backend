-- CreateTable
CREATE TABLE "conversion_requests" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "videoId" TEXT NOT NULL,
    "conversionId" TEXT,
    "ipHash" TEXT NOT NULL,
    "requestDay" TEXT NOT NULL,
    "requestedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "conversion_requests_conversionId_fkey" FOREIGN KEY ("conversionId") REFERENCES "conversions" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "leaderboard_snapshots" (
    "period" TEXT NOT NULL PRIMARY KEY,
    "rangeStart" DATETIME NOT NULL,
    "rangeEnd" DATETIME NOT NULL,
    "computedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "leaderboard_entries" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "period" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "videoId" TEXT NOT NULL,
    "conversionId" TEXT NOT NULL,
    "requestCount" INTEGER NOT NULL,
    "lastRequestedAt" DATETIME NOT NULL,
    CONSTRAINT "leaderboard_entries_period_fkey" FOREIGN KEY ("period") REFERENCES "leaderboard_snapshots" ("period") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "leaderboard_entries_conversionId_fkey" FOREIGN KEY ("conversionId") REFERENCES "conversions" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "conversion_requests_requestedAt_idx" ON "conversion_requests"("requestedAt");

-- CreateIndex
CREATE UNIQUE INDEX "conversion_requests_videoId_ipHash_requestDay_key" ON "conversion_requests"("videoId", "ipHash", "requestDay");

-- CreateIndex
CREATE UNIQUE INDEX "leaderboard_entries_period_rank_key" ON "leaderboard_entries"("period", "rank");
