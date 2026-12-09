import { describe, expect, it } from 'vitest';
import { kstDay } from '../../src/common/time/kst.js';

describe('kst', () => {
  it('kstDay는 KST 날짜', () => {
    expect(kstDay(new Date('2026-12-09T14:59:59Z'))).toBe('2026-12-09');
    expect(kstDay(new Date('2026-12-09T15:00:00Z'))).toBe('2026-12-10');
  });
});
