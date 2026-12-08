import sharp from 'sharp';

/** Spotify 표지 업로드 한도. base64로 바꾼 뒤 길이 기준이다. */
export const MAX_COVER_BASE64_LENGTH = 256 * 1024;
const COVER_SIZE = 640;
const QUALITIES = [85, 70, 55, 40];

/**
 * 썸네일을 Spotify 표지용 정사각형 JPEG(base64)로 바꾼다.
 * hqdefault 같은 4:3 썸네일은 위아래에 검은 띠가 있어서 먼저 잘라 내고, 가운데를 정사각형으로 자른다.
 * 한도를 넘으면 화질을 낮춰 다시 만든다.
 */
export async function toCoverBase64(image: Buffer): Promise<string> {
  const square = await sharp(image)
    .trim({ background: '#000000', threshold: 20 })
    .resize(COVER_SIZE, COVER_SIZE, { fit: 'cover' })
    .toBuffer();

  for (const quality of QUALITIES) {
    const base64 = (await sharp(square).jpeg({ quality }).toBuffer()).toString('base64');
    if (base64.length <= MAX_COVER_BASE64_LENGTH) return base64;
  }
  throw new Error('표지 이미지가 256KB를 넘습니다.');
}
