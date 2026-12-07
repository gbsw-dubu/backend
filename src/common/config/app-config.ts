import { z } from 'zod';

const driver = z.enum(['real', 'mock']);
const optionalString = z
  .string()
  .optional()
  .transform((value) => value || undefined);

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1).default('file:./dubu.db'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),

  YOUTUBE_DRIVER: driver.default('mock'),
  YOUTUBE_API_KEY: optionalString,

  SPOTIFY_DRIVER: driver.default('mock'),
  SPOTIFY_CLIENT_ID: optionalString,
  SPOTIFY_CLIENT_SECRET: optionalString,
  SPOTIFY_REFRESH_TOKEN: optionalString,
  SPOTIFY_LOCALE: z.string().default('ko'),

  RECOGNITION_DRIVER: z.enum(['audd', 'acrcloud', 'mock', 'off']).default('mock'),
  AUDD_API_TOKEN: optionalString,
  ACRCLOUD_TOKEN: optionalString,
  ACRCLOUD_REGION: z.string().default('ap-southeast-1'),
  ACRCLOUD_CONTAINER_ID: optionalString,

  RATE_LIMIT_POST_PER_MIN: z.coerce.number().int().positive().default(10),
  MOCK_STEP_DELAY_MS: z.coerce.number().int().min(0).default(800),
});

export type DriverMode = 'real' | 'mock';
export type RecognitionDriver = 'audd' | 'acrcloud' | 'mock' | 'off';

export interface AcrcloudCredentials {
  token: string;
  region: string;
  containerId: string;
}

export interface SpotifyCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

/**
 * 환경 변수를 검증해 타입이 있는 설정 객체로 만든다. (Spring의 @ConfigurationProperties 역할)
 * 값이 잘못되면 부팅 단계에서 바로 실패한다.
 */
export class AppConfig {
  readonly port: number;
  readonly databaseUrl: string;
  readonly trustProxy: number;
  readonly youtubeDriver: DriverMode;
  readonly youtubeApiKey: string | undefined;
  readonly spotifyDriver: DriverMode;
  readonly spotifyCredentials: SpotifyCredentials | undefined;
  readonly spotifyLocale: string;
  readonly recognitionDriver: RecognitionDriver;
  readonly auddApiToken: string | undefined;
  readonly acrcloudCredentials: AcrcloudCredentials | undefined;
  readonly postRateLimitPerMinute: number;
  readonly mockStepDelayMs: number;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    const parsed = envSchema.parse(env);

    this.port = parsed.PORT;
    this.databaseUrl = parsed.DATABASE_URL;
    this.trustProxy = parsed.TRUST_PROXY;
    this.youtubeApiKey = parsed.YOUTUBE_API_KEY;
    this.spotifyCredentials = toSpotifyCredentials(parsed);
    this.spotifyLocale = parsed.SPOTIFY_LOCALE;
    this.auddApiToken = parsed.AUDD_API_TOKEN;
    this.acrcloudCredentials = toAcrcloudCredentials(parsed);
    this.postRateLimitPerMinute = parsed.RATE_LIMIT_POST_PER_MIN;
    this.mockStepDelayMs = parsed.MOCK_STEP_DELAY_MS;

    // real을 골랐어도 키가 없으면 mock으로 동작한다.
    this.youtubeDriver = parsed.YOUTUBE_DRIVER === 'real' && this.youtubeApiKey ? 'real' : 'mock';
    this.spotifyDriver = parsed.SPOTIFY_DRIVER === 'real' && this.spotifyCredentials ? 'real' : 'mock';

    this.recognitionDriver = this.chooseRecognitionDriver(parsed.RECOGNITION_DRIVER);
  }

  /** 실제 인식 서비스를 쓰는지. 이때는 설명란보다 음원 인식을 먼저 한다. */
  get usesRealRecognition(): boolean {
    return this.recognitionDriver === 'audd' || this.recognitionDriver === 'acrcloud';
  }

  /** YouTube나 Spotify 중 하나라도 mock이면 결과는 가짜 데이터다. */
  get usesMockData(): boolean {
    return this.youtubeDriver === 'mock' || this.spotifyDriver === 'mock';
  }

  /**
   * 실제 서비스를 골랐어도 키가 없으면 mock이다.
   * mock 음원 인식은 고정된 곡 목록을 돌려주므로, 실제 Spotify에 그 곡들이 들어가지 않도록
   * Spotify가 real이면 mock 대신 끈다.
   */
  private chooseRecognitionDriver(requested: RecognitionDriver): RecognitionDriver {
    if (requested === 'audd' && this.auddApiToken) return 'audd';
    if (requested === 'acrcloud' && this.acrcloudCredentials) return 'acrcloud';
    if (requested === 'off' || this.spotifyDriver === 'real') return 'off';
    return 'mock';
  }
}

function toSpotifyCredentials(env: z.infer<typeof envSchema>): SpotifyCredentials | undefined {
  const { SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, SPOTIFY_REFRESH_TOKEN } = env;
  if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET || !SPOTIFY_REFRESH_TOKEN) return undefined;
  return {
    clientId: SPOTIFY_CLIENT_ID,
    clientSecret: SPOTIFY_CLIENT_SECRET,
    refreshToken: SPOTIFY_REFRESH_TOKEN,
  };
}

function toAcrcloudCredentials(env: z.infer<typeof envSchema>): AcrcloudCredentials | undefined {
  const { ACRCLOUD_TOKEN, ACRCLOUD_REGION, ACRCLOUD_CONTAINER_ID } = env;
  if (!ACRCLOUD_TOKEN || !ACRCLOUD_CONTAINER_ID) return undefined;
  return { token: ACRCLOUD_TOKEN, region: ACRCLOUD_REGION, containerId: ACRCLOUD_CONTAINER_ID };
}
