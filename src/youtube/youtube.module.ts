import { Module } from '@nestjs/common';
import { AppConfig } from '../common/config/app-config.js';
import { YoutubeApiClient } from './youtube-api.client.js';
import { YoutubeMockClient } from './youtube-mock.client.js';
import { YOUTUBE_CLIENT, type YoutubeClient } from './youtube.client.js';

@Module({
  providers: [
    {
      provide: YOUTUBE_CLIENT,
      inject: [AppConfig],
      useFactory: (config: AppConfig): YoutubeClient =>
        config.youtubeDriver === 'real' && config.youtubeApiKey
          ? new YoutubeApiClient(config.youtubeApiKey)
          : new YoutubeMockClient(config.mockStepDelayMs),
    },
  ],
  exports: [YOUTUBE_CLIENT],
})
export class YoutubeModule {}
