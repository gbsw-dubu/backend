import { describe, expect, it } from 'vitest';
import type { ConversionWithTracks } from '../../src/conversion/conversion.repository.js';
import { playlistName } from '../../src/conversion/conversion.processor.js';
import { toConversionResponse } from '../../src/conversion/dto/conversion.response.js';
import type { Track } from '../../src/generated/prisma/client.js';
import type { VideoInfo } from '../../src/youtube/youtube.client.js';

const createdAt = new Date('2026-12-07T01:02:03.456Z');

function conversion(overrides: Partial<ConversionWithTracks> = {}): ConversionWithTracks {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    videoId: 'hgBHLdWayus',
    status: 'QUEUED',
    source: null,
    dedupKey: 'hgBHLdWayus',
    isMock: false,
    videoTitle: null,
    channelTitle: null,
    thumbnailUrl: null,
    playlistSpotifyId: null,
    playlistUrl: null,
    playlistName: null,
    playlistTrackCount: null,
    errorCode: null,
    errorMessage: null,
    errorRetryable: null,
    apiUsage: null,
    lastRequestedAt: createdAt,
    createdAt,
    updatedAt: createdAt,
    completedAt: null,
    tracks: [],
    ...overrides,
  };
}

function track(position: number, matchStatus: Track['matchStatus']): Track {
  return {
    id: `track-${position}`,
    conversionId: '11111111-1111-4111-8111-111111111111',
    position,
    startSec: position * 60,
    rawText: `${position}:00 A - a`,
    title: 'a',
    artist: 'A',
    matchStatus,
    spotifyTrackId: null,
    spotifyUri: null,
    spotifyTitle: null,
    spotifyArtists: null,
    spotifyUrl: null,
  };
}

describe('toConversionResponse', () => {
  it('시각은 밀리초 없이 내보낸다', () => {
    expect(toConversionResponse(conversion()).createdAt).toBe('2026-12-07T01:02:03Z');
  });

  it('cached는 넘겼을 때만 들어간다', () => {
    expect(toConversionResponse(conversion())).not.toHaveProperty('cached');
    expect(toConversionResponse(conversion(), { cached: false })).toHaveProperty('cached', false);
  });

  it('MATCHING일 때만 처리한 곡 수로 progress를 계산한다', () => {
    const tracks = [track(1, 'MATCHED'), track(2, 'NOT_FOUND'), track(3, 'PENDING')];

    expect(toConversionResponse(conversion({ status: 'MATCHING', tracks })).progress).toEqual({
      processedTracks: 2,
      totalTracks: 3,
    });
    expect(toConversionResponse(conversion({ status: 'CREATING_PLAYLIST', tracks })).progress).toBeNull();
  });

  it('음원 인식 중에는 폴링 간격을 늘린다', () => {
    expect(toConversionResponse(conversion({ status: 'RECOGNIZING' })).pollAfterMs).toBe(5000);
    expect(toConversionResponse(conversion({ status: 'PARSING' })).pollAfterMs).toBe(2000);
  });

  it('내부 컬럼은 내보내지 않는다', () => {
    const body = toConversionResponse(conversion());
    expect(body).not.toHaveProperty('dedupKey');
    expect(body).not.toHaveProperty('isMock');
    expect(body).not.toHaveProperty('lastRequestedAt');
  });
});

describe('playlistName', () => {
  const video = (title: string) => ({ title }) as VideoInfo;

  it('영상 제목을 그대로 쓴다', () => {
    expect(playlistName(video('새벽 감성 플레이리스트'), 'hgBHLdWayus')).toBe('새벽 감성 플레이리스트');
  });

  it('글자·숫자가 없는 제목이면 기본 이름을 쓴다', () => {
    expect(playlistName(video('‭‬ '), 'hgBHLdWayus')).toBe('YouTube hgBHLdWayus');
    expect(playlistName(null, 'hgBHLdWayus')).toBe('YouTube hgBHLdWayus');
  });

  it('100자로 자른다', () => {
    expect(playlistName(video('가'.repeat(150)), 'hgBHLdWayus')).toHaveLength(100);
  });
});
