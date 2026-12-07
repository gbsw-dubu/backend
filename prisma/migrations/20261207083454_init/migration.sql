-- CreateTable
CREATE TABLE "conversions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "videoId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "source" TEXT,
    "dedupKey" TEXT,
    "isMock" BOOLEAN NOT NULL,
    "videoTitle" TEXT,
    "channelTitle" TEXT,
    "thumbnailUrl" TEXT,
    "playlistSpotifyId" TEXT,
    "playlistUrl" TEXT,
    "playlistName" TEXT,
    "playlistTrackCount" INTEGER,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "errorRetryable" BOOLEAN,
    "lastRequestedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "completedAt" DATETIME
);

-- CreateTable
CREATE TABLE "tracks" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "startSec" INTEGER,
    "rawText" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "artist" TEXT,
    "matchStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "spotifyTrackId" TEXT,
    "spotifyUri" TEXT,
    "spotifyTitle" TEXT,
    "spotifyArtists" JSONB,
    "spotifyUrl" TEXT,
    CONSTRAINT "tracks_conversionId_fkey" FOREIGN KEY ("conversionId") REFERENCES "conversions" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "conversions_dedupKey_key" ON "conversions"("dedupKey");

-- CreateIndex
CREATE INDEX "conversions_videoId_idx" ON "conversions"("videoId");

-- CreateIndex
CREATE INDEX "conversions_status_idx" ON "conversions"("status");

-- CreateIndex
CREATE UNIQUE INDEX "tracks_conversionId_position_key" ON "tracks"("conversionId", "position");
