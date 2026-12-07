import { Module } from '@nestjs/common';
import { AppConfig } from '../common/config/app-config.js';
import { SpotifyAccessToken } from './spotify-access-token.js';
import { SpotifyApiClient } from './spotify-api.client.js';
import { SpotifyMockClient } from './spotify-mock.client.js';
import { SPOTIFY_CLIENT, type SpotifyClient } from './spotify.client.js';

@Module({
  providers: [
    {
      provide: SPOTIFY_CLIENT,
      inject: [AppConfig],
      useFactory: (config: AppConfig): SpotifyClient =>
        config.spotifyDriver === 'real' && config.spotifyCredentials
          ? new SpotifyApiClient(new SpotifyAccessToken(config.spotifyCredentials), config.spotifyLocale)
          : new SpotifyMockClient(config.mockStepDelayMs / 4),
    },
  ],
  exports: [SPOTIFY_CLIENT],
})
export class SpotifyModule {}
