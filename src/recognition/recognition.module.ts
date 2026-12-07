import { Module } from '@nestjs/common';
import { AppConfig } from '../common/config/app-config.js';
import { AcrcloudApiClient } from './acrcloud-api.client.js';
import { AuddApiClient } from './audd-api.client.js';
import { RecognitionDisabledClient, RecognitionMockClient } from './recognition-mock.client.js';
import { RECOGNITION_CLIENT, type RecognitionClient } from './recognition.client.js';
import { YtDlpAudioDownloader } from './youtube-audio.downloader.js';

@Module({
  providers: [
    {
      provide: RECOGNITION_CLIENT,
      inject: [AppConfig],
      useFactory: (config: AppConfig): RecognitionClient => {
        const { recognitionDriver, auddApiToken, acrcloudCredentials, mockStepDelayMs } = config;
        if (recognitionDriver === 'audd' && auddApiToken) {
          return new AuddApiClient(auddApiToken, new YtDlpAudioDownloader());
        }
        if (recognitionDriver === 'acrcloud' && acrcloudCredentials) {
          return new AcrcloudApiClient(acrcloudCredentials);
        }
        if (recognitionDriver === 'mock') return new RecognitionMockClient(mockStepDelayMs * 3);
        return new RecognitionDisabledClient();
      },
    },
  ],
  exports: [RECOGNITION_CLIENT],
})
export class RecognitionModule {}
