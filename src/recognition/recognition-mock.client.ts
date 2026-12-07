import { sleep } from '../common/http/fetch-with-retry.js';
import { type RecognitionClient, RecognitionError, type RecognizedSong } from './recognition.client.js';

const song = (title: string, artist: string, offsetSec: number): RecognizedSong => ({
  title,
  artists: [artist],
  offsetSec,
  spotifyTrackId: null,
  searchLocale: null,
});

/** 고정된 인식 결과를 돌려준다. videoId가 none으로 시작하면 아무것도 못 찾은 것으로 친다. */
export class RecognitionMockClient implements RecognitionClient {
  constructor(private readonly delayMs: number) {}

  async recognize(videoId: string): Promise<RecognizedSong[]> {
    await sleep(this.delayMs);
    if (videoId.startsWith('none')) return [];
    return [
      song('Love wins all', 'IU', 0),
      song('Love wins all', 'IU', 60),
      song('Hype Boy', 'NewJeans', 300),
      song('Spicy', 'aespa', 480),
    ];
  }
}

/** RECOGNITION_DRIVER=off, 또는 실제 Spotify에 mock 인식 결과가 들어가지 않도록 꺼 둔 경우 */
export class RecognitionDisabledClient implements RecognitionClient {
  async recognize(): Promise<RecognizedSong[]> {
    throw new RecognitionError('음원 인식이 꺼져 있습니다.');
  }
}
