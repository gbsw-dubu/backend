import { Module } from '@nestjs/common';
import { RecognitionModule } from '../recognition/recognition.module.js';
import { PostRateLimitGuard } from '../common/guard/post-rate-limit.guard.js';
import { SpotifyModule } from '../spotify/spotify.module.js';
import { YoutubeModule } from '../youtube/youtube.module.js';
import { ConversionJobRunner } from './conversion-job.runner.js';
import { ConversionController } from './conversion.controller.js';
import { ConversionProcessor } from './conversion.processor.js';
import { ConversionRepository } from './conversion.repository.js';
import { ConversionService } from './conversion.service.js';

@Module({
  imports: [YoutubeModule, SpotifyModule, RecognitionModule],
  controllers: [ConversionController],
  providers: [
    ConversionService,
    ConversionRepository,
    ConversionProcessor,
    ConversionJobRunner,
    PostRateLimitGuard,
  ],
})
export class ConversionModule {}
