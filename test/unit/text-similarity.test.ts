import { describe, expect, it } from 'vitest';
import { textSimilarity } from '../../src/track/text-similarity.js';

describe('textSimilarity', () => {
  it.each([
    ['밤편지', '밤편지'],
    ['Aqua man', 'Aqua Man'],
    ['시차', '시차 (We Are)'],
    ['자각몽 (Lucid Dream)', '자각몽 Lucid Dream'],
    ['?(물음표)', '? (물음표) (Feat. 최자 Of 다이나믹듀오, Zion.T)'],
    ['자니', '자니 (Feat. Dynamicduo)'],
    ['바코드', '바코드 (Prod. GroovyRoom)'],
    ['눈', '눈 (Feat. 누구)'],
  ])('같은 곡: %s ↔ %s', (a, b) => {
    expect(textSimilarity(a, b)).toBeGreaterThanOrEqual(0.9);
  });

  it.each([
    ['눈', '눈이 오던 날 (Feat. SOLE)'],
    ['밤편지', 'Blueming'],
    ['?', 'Who Am I ?'],
  ])('다른 곡: %s ↔ %s', (a, b) => {
    expect(textSimilarity(a, b)).toBeLessThan(0.5);
  });
});
