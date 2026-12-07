import { describe, expect, it } from 'vitest';
import { ApiException } from '../../src/common/error/api.exception.js';
import { extractVideoId } from '../../src/conversion/domain/youtube-url.js';

describe('extractVideoId', () => {
  it.each([
    'https://www.youtube.com/watch?v=hgBHLdWayus',
    'https://youtube.com/watch?v=hgBHLdWayus&t=120s',
    'https://m.youtube.com/watch?v=hgBHLdWayus',
    'https://music.youtube.com/watch?v=hgBHLdWayus',
    'https://www.youtube.com/watch?v=hgBHLdWayus&list=PL1234567890&index=7',
    'https://youtu.be/hgBHLdWayus',
    'https://youtu.be/hgBHLdWayus?si=zUwPSQ_W80dtuwJS',
    'https://www.youtube.com/shorts/hgBHLdWayus',
    'https://www.youtube.com/live/hgBHLdWayus?feature=share',
    'https://www.youtube.com/embed/hgBHLdWayus',
    '  https://youtu.be/hgBHLdWayus  ',
    'http://youtu.be/hgBHLdWayus',
  ])('%s', (url) => {
    expect(extractVideoId(url)).toBe('hgBHLdWayus');
  });

  it.each([
    'hgBHLdWayus',
    'not a url',
    'https://vimeo.com/123456',
    'https://youtube.com.evil.example/watch?v=hgBHLdWayus',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch',
    'https://youtu.be/',
    'ftp://youtu.be/hgBHLdWayus',
  ])('INVALID_YOUTUBE_URL: %s', (url) => {
    expect(() => extractVideoId(url)).toThrow(expect.objectContaining({ code: 'INVALID_YOUTUBE_URL' }));
  });

  it.each([
    'https://www.youtube.com/playlist?list=PL1234567890',
    'https://www.youtube.com/watch?list=PL1234567890',
    'https://www.youtube.com/@someone',
    'https://www.youtube.com/channel/UC1234567890',
  ])('UNSUPPORTED_URL: %s', (url) => {
    expect(() => extractVideoId(url)).toThrow(ApiException);
    expect(() => extractVideoId(url)).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_URL' }));
  });
});
