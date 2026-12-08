import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { toCoverBase64 } from '../../src/spotify/playlist-cover.js';

/** hqdefault처럼 4:3 안에 16:9 영상이 들어가 위아래 45px씩 검은 띠가 있는 썸네일 */
async function letterboxedThumbnail(): Promise<Buffer> {
  const video = await sharp({ create: { width: 480, height: 270, channels: 3, background: '#ff0000' } })
    .png()
    .toBuffer();
  return sharp({ create: { width: 480, height: 360, channels: 3, background: '#000000' } })
    .composite([{ input: video, top: 45, left: 0 }])
    .jpeg()
    .toBuffer();
}

describe('toCoverBase64', () => {
  it('검은 띠를 잘라 내고 640px 정사각형 JPEG로 만든다', async () => {
    const cover = sharp(Buffer.from(await toCoverBase64(await letterboxedThumbnail()), 'base64'));

    expect(await cover.metadata()).toMatchObject({ format: 'jpeg', width: 640, height: 640 });
    const { data } = await cover.clone().extract({ left: 320, top: 0, width: 1, height: 1 }).raw().toBuffer({
      resolveWithObject: true,
    });
    expect(data[0]).toBeGreaterThan(200);
  });
});
