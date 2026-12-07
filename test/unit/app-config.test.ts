import { describe, expect, it } from 'vitest';
import { AppConfig } from '../../src/common/config/app-config.js';

const base = { DATABASE_URL: 'file:./test.db' };
const realSpotify = {
  SPOTIFY_DRIVER: 'real',
  SPOTIFY_CLIENT_ID: 'id',
  SPOTIFY_CLIENT_SECRET: 'secret',
  SPOTIFY_REFRESH_TOKEN: 'token',
};

describe('AppConfig', () => {
  it('real을 골라도 키가 없으면 mock으로 동작한다', () => {
    const config = new AppConfig({ ...base, YOUTUBE_DRIVER: 'real', SPOTIFY_DRIVER: 'real' });
    expect(config.youtubeDriver).toBe('mock');
    expect(config.spotifyDriver).toBe('mock');
    expect(config.usesMockData).toBe(true);
  });

  it('모두 mock이면 음원 인식도 mock', () => {
    const config = new AppConfig(base);
    expect(config.recognitionDriver).toBe('mock');
    expect(config.usesRealRecognition).toBe(false);
  });

  it('Spotify가 real이면 mock 음원 인식을 끈다 (가짜 곡이 실제 플레이리스트에 들어가지 않게)', () => {
    const config = new AppConfig({ ...base, ...realSpotify, RECOGNITION_DRIVER: 'mock' });
    expect(config.spotifyDriver).toBe('real');
    expect(config.recognitionDriver).toBe('off');
  });

  it('AudD 토큰이 있으면 AudD로 인식한다', () => {
    const config = new AppConfig({
      ...base,
      ...realSpotify,
      RECOGNITION_DRIVER: 'audd',
      AUDD_API_TOKEN: 't',
    });
    expect(config.recognitionDriver).toBe('audd');
    expect(config.usesRealRecognition).toBe(true);
  });

  it('ACRCloud 키가 있으면 ACRCloud로 인식한다', () => {
    const config = new AppConfig({
      ...base,
      ...realSpotify,
      RECOGNITION_DRIVER: 'acrcloud',
      ACRCLOUD_TOKEN: 'token',
      ACRCLOUD_CONTAINER_ID: '1',
    });
    expect(config.recognitionDriver).toBe('acrcloud');
    expect(config.acrcloudCredentials).toEqual({
      token: 'token',
      region: 'ap-southeast-1',
      containerId: '1',
    });
  });

  it('실제 인식 서비스를 골랐는데 키가 없으면 Spotify에 따라 mock이나 off', () => {
    expect(new AppConfig({ ...base, RECOGNITION_DRIVER: 'audd' }).recognitionDriver).toBe('mock');
    expect(new AppConfig({ ...base, ...realSpotify, RECOGNITION_DRIVER: 'audd' }).recognitionDriver).toBe(
      'off',
    );
  });

  it('값이 잘못되면 부팅 단계에서 실패한다', () => {
    expect(() => new AppConfig({ RECOGNITION_DRIVER: 'shazam' })).toThrow();
  });

  it('DB 주소가 없으면 기본 SQLite 파일을 쓴다', () => {
    expect(new AppConfig({}).databaseUrl).toBe('file:./dubu.db');
  });
});
