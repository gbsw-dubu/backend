import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type RecognitionClient,
  RecognitionError,
  type RecognizedSong,
} from '../../src/recognition/recognition.client.js';
import { ConversionRepository } from '../../src/conversion/conversion.repository.js';
import { SpotifyMockClient } from '../../src/spotify/spotify-mock.client.js';
import { SpotifyError } from '../../src/spotify/spotify.client.js';
import { clearDatabase, createTestApp, mockVideoId, type TestApp, youtubeUrl } from './test-app.js';

/** 명세 'Conversion' 객체의 필드 순서 (POST 응답) */
const POST_FIELDS = [
  'conversionId',
  'status',
  'cached',
  'video',
  'source',
  'progress',
  'playlist',
  'stats',
  'tracks',
  'error',
  'pollAfterMs',
  'createdAt',
  'updatedAt',
  'completedAt',
  'apiUsage',
];
const GET_FIELDS = POST_FIELDS.filter((field) => field !== 'cached');
const ISO_SECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DAY_MS = 24 * 60 * 60 * 1000;

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
  await clearDatabase(t.prisma);
});

afterAll(async () => {
  await t.runner.whenIdle();
  await t.app.close();
});

/** 변환을 요청하고 처리가 끝날 때까지 기다린 뒤 조회 결과를 돌려준다. */
async function convert(videoId: string) {
  const created = await t
    .http()
    .post('/api/v1/conversions')
    .send({ youtubeUrl: youtubeUrl(videoId) });
  await t.runner.whenIdle();
  const found = await t.http().get(`/api/v1/conversions/${created.body.conversionId}`);
  return { created, found };
}

describe('GET /api/v1/health', () => {
  it('DB가 살아 있으면 200', async () => {
    const response = await t.http().get('/api/v1/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', database: 'up' });
  });
});

describe('POST /api/v1/conversions → GET 폴링', () => {
  it('새 작업은 202와 Location을 돌려주고, 끝나면 COMPLETED가 된다', async () => {
    const videoId = mockVideoId('dft');
    const { created, found } = await convert(videoId);

    expect(created.status).toBe(202);
    expect(created.headers.location).toBe(`/api/v1/conversions/${created.body.conversionId}`);
    expect(Object.keys(created.body)).toEqual(POST_FIELDS);
    expect(created.body).toMatchObject({
      status: 'QUEUED',
      cached: false,
      video: null,
      source: null,
      progress: null,
      playlist: null,
      stats: null,
      tracks: [],
      error: null,
      pollAfterMs: 2000,
      completedAt: null,
      apiUsage: null,
    });
    expect(created.body.createdAt).toMatch(ISO_SECONDS);

    expect(found.status).toBe(200);
    expect(Object.keys(found.body)).toEqual(GET_FIELDS);
    expect(found.body).toMatchObject({
      status: 'COMPLETED',
      video: { videoId, title: '새벽 감성 플레이리스트', channelTitle: 'playlist channel' },
      source: 'DESCRIPTION',
      progress: null,
      playlist: { name: '새벽 감성 플레이리스트', trackCount: 7 },
      stats: { totalTracks: 8, matchedTracks: 7, unmatchedTracks: 1 },
      error: null,
      pollAfterMs: null,
    });
    expect(found.body.completedAt).toMatch(ISO_SECONDS);
    expect(found.body.playlist.url).toMatch(/^https:\/\/open\.spotify\.com\/playlist\//);
    // mock 드라이버는 외부로 요청을 보내지 않는다.
    expect(found.body.apiUsage).toEqual({
      youtube: 0,
      youtubeDownload: 0,
      spotify: 0,
      audd: 0,
      auddUnits: 0,
      acrcloud: 0,
    });
  });

  it('곡마다 매칭 결과를 돌려준다. 못 찾은 곡은 spotify가 null', async () => {
    const { found } = await convert(mockVideoId('dft'));
    const [first] = found.body.tracks;
    const notFound = found.body.tracks.find(
      (track: { matchStatus: string }) => track.matchStatus === 'NOT_FOUND',
    );

    expect(first).toEqual({
      position: 1,
      startSec: 0,
      rawText: '00:00 아이유 - 밤편지',
      title: '밤편지',
      artist: '아이유',
      matchStatus: 'MATCHED',
      spotify: {
        trackId: expect.any(String),
        uri: expect.stringMatching(/^spotify:track:/),
        title: '밤편지',
        artists: ['아이유'],
        url: expect.stringMatching(/^https:\/\/open\.spotify\.com\/track\//),
      },
    });
    expect(notFound).toMatchObject({ title: '아무도 모르는 노래', spotify: null });
  });

  it('설명란에 없으면 업로더 댓글에서 찾는다', async () => {
    const { found } = await convert(mockVideoId('cmt'));
    expect(found.body).toMatchObject({ status: 'COMPLETED', source: 'COMMENT', stats: { totalTracks: 8 } });
  });

  it('곡 목록이 없으면 음원 인식으로 찾고, 연속으로 잡힌 같은 곡은 합친다', async () => {
    const { found } = await convert(mockVideoId('acr'));
    expect(found.body).toMatchObject({ status: 'COMPLETED', source: 'ACRCLOUD', stats: { totalTracks: 3 } });
    expect(found.body.tracks.map((track: { title: string }) => track.title)).toEqual([
      'Love wins all',
      'Hype Boy',
      'Spicy',
    ]);
  });

  it('YouTube 장애면 영상 정보 없이 음원 인식으로 진행한다', async () => {
    const videoId = mockVideoId('ytdn');
    const { found } = await convert(videoId);
    expect(found.body).toMatchObject({
      status: 'COMPLETED',
      video: null,
      source: 'ACRCLOUD',
      playlist: { name: `YouTube ${videoId}` },
    });
  });
});

describe('작업 실패', () => {
  it('삭제된 영상은 VIDEO_UNAVAILABLE', async () => {
    const { found } = await convert(mockVideoId('gone'));
    expect(found.body).toMatchObject({
      status: 'FAILED',
      error: { code: 'VIDEO_UNAVAILABLE', retryable: false },
      pollAfterMs: null,
      playlist: null,
      stats: null,
    });
  });

  it('어디서도 곡을 못 찾으면 NO_TRACKS_FOUND', async () => {
    const { found } = await convert(mockVideoId('none'));
    expect(found.body.error).toMatchObject({ code: 'NO_TRACKS_FOUND', retryable: false });
  });
});

describe('같은 영상 중복 요청', () => {
  it('완료된 영상은 200 cached:true로 같은 작업을 돌려준다. updatedAt은 그대로다', async () => {
    const videoId = mockVideoId('dft');
    const { created } = await convert(videoId);
    const before = await t.prisma.conversion.findUniqueOrThrow({ where: { id: created.body.conversionId } });

    const again = await t
      .http()
      .post('/api/v1/conversions')
      .send({ youtubeUrl: `https://youtu.be/${videoId}` });
    const after = await t.prisma.conversion.findUniqueOrThrow({ where: { id: created.body.conversionId } });

    expect(again.status).toBe(200);
    expect(again.headers.location).toBeUndefined();
    expect(again.body).toMatchObject({
      conversionId: created.body.conversionId,
      status: 'COMPLETED',
      cached: true,
    });
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(after.lastRequestedAt.getTime()).toBeGreaterThanOrEqual(before.lastRequestedAt.getTime());
  });

  it('처리 중인 영상은 202 cached:false로 같은 작업을 돌려준다', async () => {
    const url = youtubeUrl(mockVideoId('dft'));
    const first = await t.http().post('/api/v1/conversions').send({ youtubeUrl: url });
    const second = await t.http().post('/api/v1/conversions').send({ youtubeUrl: url });
    await t.runner.whenIdle();

    expect(second.status).toBe(202);
    expect(second.body).toMatchObject({ conversionId: first.body.conversionId, cached: false });
  });

  it('동시에 들어온 요청도 작업을 하나만 만든다', async () => {
    const videoId = mockVideoId('dft');
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        t
          .http()
          .post('/api/v1/conversions')
          .send({ youtubeUrl: youtubeUrl(videoId) }),
      ),
    );
    await t.runner.whenIdle();

    const ids = new Set(responses.map((response) => response.body.conversionId));
    expect(ids.size).toBe(1);
    expect(await t.prisma.conversion.count({ where: { videoId } })).toBe(1);
  });

  it('재시도할 수 없는 실패는 24시간 동안 그대로 돌려준다', async () => {
    const videoId = mockVideoId('none');
    const { created } = await convert(videoId);

    const again = await t
      .http()
      .post('/api/v1/conversions')
      .send({ youtubeUrl: youtubeUrl(videoId) });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({
      conversionId: created.body.conversionId,
      status: 'FAILED',
      cached: true,
    });
  });

  it('24시간이 지난 실패는 새로 처리한다', async () => {
    const videoId = mockVideoId('none');
    const { created } = await convert(videoId);
    await t.prisma.conversion.update({
      where: { id: created.body.conversionId },
      data: { completedAt: new Date(Date.now() - DAY_MS - 60_000) },
    });

    const again = await t
      .http()
      .post('/api/v1/conversions')
      .send({ youtubeUrl: youtubeUrl(videoId) });
    await t.runner.whenIdle();
    const stale = await t.prisma.conversion.findUniqueOrThrow({ where: { id: created.body.conversionId } });

    expect(again.status).toBe(202);
    expect(again.body.conversionId).not.toBe(created.body.conversionId);
    expect(stale.dedupKey).toBeNull();
  });

  it('mock 데이터로 만든 결과는 실제 요청에 재사용하지 않는다 (반대도 마찬가지)', async () => {
    const videoId = mockVideoId('dft');
    const { created } = await convert(videoId);
    await t.prisma.conversion.update({ where: { id: created.body.conversionId }, data: { isMock: false } });

    const again = await t
      .http()
      .post('/api/v1/conversions')
      .send({ youtubeUrl: youtubeUrl(videoId) });
    await t.runner.whenIdle();

    expect(again.status).toBe(202);
    expect(again.body.conversionId).not.toBe(created.body.conversionId);
  });
});

describe('재시도할 수 있는 실패', () => {
  let off: TestApp;
  beforeAll(async () => {
    off = await createTestApp({ env: { RECOGNITION_DRIVER: 'off' } });
  });
  afterAll(async () => {
    await off.runner.whenIdle();
    await off.app.close();
  });

  it('dedupKey를 비워 같은 영상의 다음 요청을 새로 처리한다', async () => {
    const url = youtubeUrl(mockVideoId('acr'));
    const first = await off.http().post('/api/v1/conversions').send({ youtubeUrl: url });
    await off.runner.whenIdle();
    const failed = await off.http().get(`/api/v1/conversions/${first.body.conversionId}`);

    expect(failed.body.error).toMatchObject({ code: 'ACRCLOUD_FAILED', retryable: true });

    const retry = await off.http().post('/api/v1/conversions').send({ youtubeUrl: url });
    await off.runner.whenIdle();
    expect(retry.status).toBe(202);
    expect(retry.body.conversionId).not.toBe(first.body.conversionId);
  });
});

describe('플레이리스트를 만든 뒤 실패', () => {
  class FlakySpotify extends SpotifyMockClient {
    readonly createdPlaylistIds: string[] = [];
    private failuresLeft = 1;

    constructor() {
      super(0);
    }

    override async createPlaylist(name: string, description: string) {
      const playlist = await super.createPlaylist(name, description);
      this.createdPlaylistIds.push(playlist.id);
      return playlist;
    }

    override async replaceTracks(playlistId: string, trackUris: string[]) {
      if (this.failuresLeft-- > 0) throw new SpotifyError('mock: 곡 추가 실패');
      return super.replaceTracks(playlistId, trackUris);
    }
  }

  let spotify: FlakySpotify;
  let flaky: TestApp;
  beforeAll(async () => {
    spotify = new FlakySpotify();
    flaky = await createTestApp({ spotify });
  });
  afterAll(async () => {
    await flaky.runner.whenIdle();
    await flaky.app.close();
  });

  it('다시 요청하면 새로 만들지 않고 먼저 만든 플레이리스트를 쓴다', async () => {
    const url = youtubeUrl(mockVideoId('dft'));
    const first = await flaky.http().post('/api/v1/conversions').send({ youtubeUrl: url });
    await flaky.runner.whenIdle();
    const failed = await flaky.http().get(`/api/v1/conversions/${first.body.conversionId}`);
    expect(failed.body.error).toMatchObject({ code: 'SPOTIFY_FAILED', retryable: true });

    const retry = await flaky.http().post('/api/v1/conversions').send({ youtubeUrl: url });
    await flaky.runner.whenIdle();
    const completed = await flaky.http().get(`/api/v1/conversions/${retry.body.conversionId}`);

    expect(spotify.createdPlaylistIds).toHaveLength(1);
    expect(completed.body).toMatchObject({
      status: 'COMPLETED',
      playlist: { spotifyPlaylistId: spotify.createdPlaylistIds[0], trackCount: 7 },
    });
  });
});

describe('이전 변환에서 찾은 곡', () => {
  class CountingSpotify extends SpotifyMockClient {
    readonly searches: string[] = [];
    constructor() {
      super(0);
    }
    override async searchTracks(query: { title: string; artist: string | null }) {
      this.searches.push(`${query.artist ?? ''} - ${query.title}`);
      return super.searchTracks(query);
    }
  }

  const spotify = new CountingSpotify();
  let counting: TestApp;
  beforeAll(async () => {
    counting = await createTestApp({ spotify });
  });
  afterAll(async () => {
    await counting.runner.whenIdle();
    await counting.app.close();
  });

  async function convertWithCounting(videoId: string) {
    const created = await counting
      .http()
      .post('/api/v1/conversions')
      .send({ youtubeUrl: youtubeUrl(videoId) });
    await counting.runner.whenIdle();
    return (await counting.http().get(`/api/v1/conversions/${created.body.conversionId}`)).body;
  }

  it('다시 검색하지 않고 그대로 쓴다. 못 찾았던 곡만 다시 검색한다', async () => {
    const first = await convertWithCounting(mockVideoId('dft'));
    spotify.searches.length = 0;
    const second = await convertWithCounting(mockVideoId('dft'));

    expect(second.stats).toEqual(first.stats);
    expect(second.tracks.map((track: { spotify: unknown }) => track.spotify)).toEqual(
      first.tracks.map((track: { spotify: unknown }) => track.spotify),
    );
    expect(spotify.searches.length).toBeGreaterThan(0);
    expect(spotify.searches.every((query) => query.includes('모르는'))).toBe(true);
  });

  it('"제목 - 아티스트"로 뒤집혀 저장된 곡도 찾고 swapped로 알린다', async () => {
    const conversion = await counting.prisma.conversion.create({
      data: { videoId: 'swapReuse01', isMock: true, status: 'COMPLETED' },
    });
    await counting.prisma.track.create({
      data: {
        conversionId: conversion.id,
        position: 1,
        rawText: '우원재 - 시차',
        title: '시차',
        artist: '우원재',
        matchStatus: 'MATCHED',
        spotifyTrackId: 'swap1',
        spotifyUri: 'spotify:track:swap1',
        spotifyTitle: '시차 (We Are)',
        spotifyArtists: ['우원재'],
        spotifyUrl: 'https://open.spotify.com/track/swap1',
      },
    });
    const repository = counting.app.get(ConversionRepository);

    expect(await repository.findPreviousMatch('우원재', '시차', true)).toMatchObject({
      candidate: { id: 'swap1', artists: ['우원재'] },
      swapped: true,
    });
    expect(await repository.findPreviousMatch('시차', '우원재', true)).toMatchObject({ swapped: false });
    expect(await repository.findPreviousMatch('시차', '우원재', false)).toBeNull();
  });
});

describe('실제 음원 인식을 쓰면 인식이 먼저', () => {
  class FakeRecognition implements RecognitionClient {
    result: RecognizedSong[] | Error = [];
    async recognize(): Promise<RecognizedSong[]> {
      if (this.result instanceof Error) throw this.result;
      return this.result;
    }
  }

  /** 검색할 때 쓴 언어를 기록한다. */
  class LocaleRecordingSpotify extends SpotifyMockClient {
    readonly searches: { title: string; locale: string | undefined }[] = [];
    constructor() {
      super(0);
    }
    override async searchTracks(query: { title: string; artist: string | null }, locale?: string) {
      this.searches.push({ title: query.title, locale });
      return super.searchTracks(query);
    }
  }

  const song = (title: string, artist: string, extra: Partial<RecognizedSong> = {}): RecognizedSong => ({
    title,
    artists: [artist],
    offsetSec: 0,
    spotifyTrackId: null,
    searchLocale: null,
    ...extra,
  });

  const recognition = new FakeRecognition();
  const spotify = new LocaleRecordingSpotify();
  let real: TestApp;
  beforeAll(async () => {
    real = await createTestApp({
      env: { RECOGNITION_DRIVER: 'audd', AUDD_API_TOKEN: 'token' },
      recognition,
      spotify,
    });
  });
  afterAll(async () => {
    await real.runner.whenIdle();
    await real.app.close();
  });

  async function convertWith(result: RecognizedSong[] | Error, videoId: string) {
    recognition.result = result;
    const created = await real
      .http()
      .post('/api/v1/conversions')
      .send({ youtubeUrl: youtubeUrl(videoId) });
    await real.runner.whenIdle();
    return (await real.http().get(`/api/v1/conversions/${created.body.conversionId}`)).body;
  }

  it('설명란 곡 목록과 인식 결과를 시각으로 합친다', async () => {
    const body = await convertWith(
      [
        song('Through the Night', 'IU', { offsetSec: 60, spotifyTrackId: 'recognized1' }),
        song('스토커', '10cm', { offsetSec: 500 }),
        song('Hidden Track', 'Secret', { offsetSec: 600 }),
        song('Unknown Song', 'Ghost', { offsetSec: 1250 }),
      ],
      mockVideoId('dft'),
    );

    // 설명란 8곡 + 설명란에 없던 1곡. 설명란 이름으로는 못 찾던 곡도 인식된 이름으로 찾는다.
    expect(body).toMatchObject({
      status: 'COMPLETED',
      source: 'DESCRIPTION',
      stats: { totalTracks: 9, matchedTracks: 9 },
    });
    expect(body.tracks[0]).toMatchObject({ title: '밤편지', spotify: { trackId: 'recognized1' } });
    expect(body.tracks[3]).toMatchObject({ title: 'Hidden Track', artist: 'Secret', startSec: 600 });
    expect(body.tracks[6]).toMatchObject({ title: '아무도 모르는 노래', spotify: { title: 'Unknown Song' } });
  });

  it('곡 목록이 없으면 인식 결과만 쓰고, 인식이 알려 준 Spotify 곡을 검색 없이 쓴다', async () => {
    const body = await convertWith(
      [
        song('시차 (We Are)', '우원재', { spotifyTrackId: 'recognized1' }),
        song('걘 아니야', '지코', { offsetSec: 200, spotifyTrackId: 'missing1' }),
        song('눈', 'Lil tachi', { offsetSec: 400 }),
      ],
      mockVideoId('acr'),
    );

    expect(body).toMatchObject({ status: 'COMPLETED', source: 'ACRCLOUD', stats: { matchedTracks: 3 } });
    const [direct, missing, noId] = body.tracks;
    expect(direct).toMatchObject({
      title: '시차 (We Are)',
      artist: '우원재',
      spotify: { trackId: 'recognized1', title: 'Spotify recognized1' },
    });
    // Spotify에 없는 ID거나 ID가 없으면 제목·아티스트로 검색한다.
    expect(missing.spotify).toMatchObject({ title: '걘 아니야', artists: ['지코'] });
    expect(noId.spotify).toMatchObject({ title: '눈' });
  });

  it('인식 결과의 이름이 영문이면 영문으로 먼저 검색한다', async () => {
    spotify.searches.length = 0;
    const body = await convertWith([song('We Are', 'Woo', { searchLocale: 'en' })], mockVideoId('dft'));

    expect(body).toMatchObject({ status: 'COMPLETED', source: 'DESCRIPTION' });
    expect(spotify.searches[0]).toEqual({ title: 'We Are', locale: 'en' });
  });

  it.each([
    ['인식이 실패하면', new RecognitionError('quota exceeded')],
    ['아무것도 인식하지 못하면', []],
  ])('%s 설명란 곡 목록으로 진행한다', async (_, result) => {
    const body = await convertWith(result, mockVideoId('dft'));
    expect(body).toMatchObject({ status: 'COMPLETED', source: 'DESCRIPTION' });
  });

  it('인식도 실패하고 설명란·댓글에도 곡 목록이 없으면 ACRCLOUD_FAILED', async () => {
    const body = await convertWith(new RecognitionError('quota exceeded'), mockVideoId('acr'));
    expect(body.error).toMatchObject({ code: 'ACRCLOUD_FAILED', retryable: true });
  });
});

describe('요청 오류', () => {
  it.each([
    ['본문이 깨진 JSON', '{"youtubeUrl":', 'INVALID_REQUEST'],
    ['youtubeUrl 없음', {}, 'INVALID_REQUEST'],
    ['youtubeUrl이 문자열이 아님', { youtubeUrl: 123 }, 'INVALID_REQUEST'],
    ['빈 문자열', { youtubeUrl: '' }, 'INVALID_REQUEST'],
    ['YouTube 주소가 아님', { youtubeUrl: 'https://vimeo.com/1' }, 'INVALID_YOUTUBE_URL'],
    ['재생목록 주소', { youtubeUrl: 'https://www.youtube.com/playlist?list=PL123' }, 'UNSUPPORTED_URL'],
  ])('%s → 400 %s', async (_, body, code) => {
    const response = await t
      .http()
      .post('/api/v1/conversions')
      .set('Content-Type', 'application/json')
      .send(typeof body === 'string' ? body : JSON.stringify(body));

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe(code);
    expect(response.body.error.message).toEqual(expect.any(String));
  });

  it('검증 오류는 어느 필드인지 알려준다', async () => {
    const response = await t.http().post('/api/v1/conversions').send({});
    expect(response.body.error.details).toEqual({ field: 'youtubeUrl' });
  });

  it.each([
    ['UUID가 아닌 id', 'not-a-uuid'],
    ['없는 id', '00000000-0000-4000-8000-000000000000'],
  ])('%s → 404 CONVERSION_NOT_FOUND', async (_, id) => {
    const response = await t.http().get(`/api/v1/conversions/${id}`);
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: { code: 'CONVERSION_NOT_FOUND', message: expect.any(String) } });
  });

  it('없는 경로 → 404 INVALID_REQUEST', async () => {
    const response = await t.http().delete('/api/v1/conversions');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('INVALID_REQUEST');
  });
});

describe('요청 수 제한', () => {
  let limited: TestApp;
  beforeAll(async () => {
    limited = await createTestApp({ env: { RATE_LIMIT_POST_PER_MIN: '3' } });
  });
  afterAll(async () => {
    await limited.runner.whenIdle();
    await limited.app.close();
  });

  it('POST는 분당 제한을 넘으면 429와 Retry-After, GET은 제한하지 않는다', async () => {
    const post = () => limited.http().post('/api/v1/conversions').send({ youtubeUrl: 'not a url' });
    for (let i = 0; i < 3; i++) expect((await post()).status).toBe(400);

    const rejected = await post();
    expect(rejected.status).toBe(429);
    expect(rejected.body.error.code).toBe('RATE_LIMITED');
    expect(Number(rejected.headers['retry-after'])).toBeGreaterThan(0);

    const read = await limited.http().get('/api/v1/conversions/00000000-0000-4000-8000-000000000000');
    expect(read.status).toBe(404);
  });
});

describe('서버 재시작', () => {
  it('처리 중에 꺼진 작업은 부팅할 때 재시도할 수 있는 실패로 닫는다', async () => {
    await t.runner.whenIdle();
    const videoId = mockVideoId('dft');
    const interrupted = await t.prisma.conversion.create({
      data: { videoId, dedupKey: videoId, isMock: true, status: 'MATCHING' },
    });

    const restarted = await createTestApp();
    try {
      const found = await restarted.prisma.conversion.findUniqueOrThrow({ where: { id: interrupted.id } });
      expect(found).toMatchObject({
        status: 'FAILED',
        errorCode: 'INTERNAL_ERROR',
        errorRetryable: true,
        dedupKey: null,
      });
    } finally {
      await restarted.app.close();
    }
  });
});
