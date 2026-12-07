import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { AppConfig } from './common/config/app-config.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApp(app);
  app.enableShutdownHooks();

  const config = app.get(AppConfig);
  await app.listen(config.port);

  const logger = new Logger('Bootstrap');
  logger.log(`http://localhost:${config.port} (테스트 페이지), API: /api/v1`);
  logger.log(
    `YouTube=${config.youtubeDriver}, Spotify=${config.spotifyDriver}, 음원 인식=${config.recognitionDriver}`,
  );
}

await bootstrap();
