import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { AppConfig } from '../../src/common/config/app-config.js';
import { PrismaService } from '../../src/common/prisma/prisma.service.js';
import { ConversionJobRunner } from '../../src/conversion/conversion-job.runner.js';
import { RECOGNITION_CLIENT, type RecognitionClient } from '../../src/recognition/recognition.client.js';
import { SPOTIFY_CLIENT, type SpotifyClient } from '../../src/spotify/spotify.client.js';

export interface TestApp {
  app: NestExpressApplication;
  http: () => ReturnType<typeof request>;
  runner: ConversionJobRunner;
  prisma: PrismaService;
}

interface TestAppOptions {
  env?: Record<string, string>;
  spotify?: SpotifyClient;
  recognition?: RecognitionClient;
}

/** main.ts와 같은 설정으로 앱을 띄운다. */
export async function createTestApp({
  env = {},
  spotify,
  recognition,
}: TestAppOptions = {}): Promise<TestApp> {
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AppConfig)
    .useValue(new AppConfig({ ...process.env, ...env }));
  if (spotify) builder = builder.overrideProvider(SPOTIFY_CLIENT).useValue(spotify);
  if (recognition) builder = builder.overrideProvider(RECOGNITION_CLIENT).useValue(recognition);
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app);
  await app.init();

  return {
    app,
    http: () => request(app.getHttpServer()),
    runner: app.get(ConversionJobRunner),
    prisma: app.get(PrismaService),
  };
}

/**
 * mock YouTube 시나리오를 고르는 11자리 videoId. 테스트끼리 겹치지 않게 뒤를 무작위로 채운다.
 * prefix: dft(설명란) · cmt(댓글) · acr(음원 인식) · none(곡 없음) · gone(삭제됨) · ytdn(YouTube 장애)
 */
export function mockVideoId(prefix: 'dft' | 'cmt' | 'acr' | 'none' | 'gone' | 'ytdn'): string {
  return (prefix + randomUUID().replaceAll('-', '')).slice(0, 11);
}

export function youtubeUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export async function clearDatabase(prisma: PrismaService): Promise<void> {
  await prisma.leaderboardEntry.deleteMany();
  await prisma.leaderboardSnapshot.deleteMany();
  await prisma.conversionRequest.deleteMany();
  await prisma.track.deleteMany();
  await prisma.conversion.deleteMany();
}
