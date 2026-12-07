-- CreateTable
CREATE TABLE `conversions` (
    `id` CHAR(36) NOT NULL,
    `videoId` VARCHAR(11) NOT NULL,
    `status` ENUM('QUEUED', 'FETCHING_YOUTUBE', 'PARSING', 'RECOGNIZING', 'MATCHING', 'CREATING_PLAYLIST', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'QUEUED',
    `source` ENUM('DESCRIPTION', 'COMMENT', 'ACRCLOUD') NULL,
    `dedupKey` VARCHAR(11) NULL,
    `isMock` BOOLEAN NOT NULL,
    `videoTitle` VARCHAR(500) NULL,
    `channelTitle` VARCHAR(255) NULL,
    `thumbnailUrl` VARCHAR(500) NULL,
    `playlistSpotifyId` VARCHAR(64) NULL,
    `playlistUrl` VARCHAR(255) NULL,
    `playlistName` VARCHAR(255) NULL,
    `playlistTrackCount` INTEGER NULL,
    `errorCode` VARCHAR(40) NULL,
    `errorMessage` VARCHAR(500) NULL,
    `errorRetryable` BOOLEAN NULL,
    `lastRequestedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `completedAt` DATETIME(3) NULL,

    UNIQUE INDEX `conversions_dedupKey_key`(`dedupKey`),
    INDEX `conversions_videoId_idx`(`videoId`),
    INDEX `conversions_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tracks` (
    `id` CHAR(36) NOT NULL,
    `conversionId` CHAR(36) NOT NULL,
    `position` INTEGER NOT NULL,
    `startSec` INTEGER NULL,
    `rawText` VARCHAR(500) NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `artist` VARCHAR(255) NULL,
    `matchStatus` ENUM('PENDING', 'MATCHED', 'NOT_FOUND') NOT NULL DEFAULT 'PENDING',
    `spotifyTrackId` VARCHAR(64) NULL,
    `spotifyUri` VARCHAR(80) NULL,
    `spotifyTitle` VARCHAR(255) NULL,
    `spotifyArtists` JSON NULL,
    `spotifyUrl` VARCHAR(255) NULL,

    UNIQUE INDEX `tracks_conversionId_position_key`(`conversionId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `tracks` ADD CONSTRAINT `tracks_conversionId_fkey` FOREIGN KEY (`conversionId`) REFERENCES `conversions`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
