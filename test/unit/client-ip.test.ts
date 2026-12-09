import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { clientIp, hashClientIp } from '../../src/common/http/client-ip.js';

const req = (ip: string | undefined, headers: Record<string, string> = {}) =>
  ({ ip, headers }) as unknown as Request;

describe('clientIp', () => {
  it('프록시 뒤면 X-Real-IP를 쓴다', () => {
    expect(clientIp(req('10.0.0.1', { 'x-real-ip': '1.2.3.4' }), true)).toBe('1.2.3.4');
  });

  it('프록시 뒤가 아니면 X-Real-IP를 믿지 않는다', () => {
    expect(clientIp(req('10.0.0.1', { 'x-real-ip': '1.2.3.4' }), false)).toBe('10.0.0.1');
  });

  it('IP를 못 얻으면 unknown', () => {
    expect(clientIp(req(undefined), false)).toBe('unknown');
  });
});

describe('hashClientIp', () => {
  it('같은 IP라도 날짜가 다르면 해시가 다르다', () => {
    expect(hashClientIp('1.2.3.4', '2026-12-09')).not.toBe(hashClientIp('1.2.3.4', '2026-12-10'));
    expect(hashClientIp('1.2.3.4', '2026-12-09')).toMatch(/^[0-9a-f]{64}$/);
  });
});
