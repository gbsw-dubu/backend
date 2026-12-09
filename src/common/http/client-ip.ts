import { createHash } from 'node:crypto';
import type { Request } from 'express';

/** 게이트웨이(weirdhost 등)는 방문자 IP를 X-Real-IP에 담아 준다. 프록시 뒤가 아니면 위조할 수 있으니 믿지 않는다. */
export function clientIp(request: Request, behindProxy: boolean): string {
  const realIp = behindProxy ? request.headers['x-real-ip'] : undefined;
  return (typeof realIp === 'string' && realIp) || request.ip || 'unknown';
}

/** IP 원본을 저장하지 않도록 날짜와 묶어 해시한다. 날짜가 다르면 같은 IP도 다른 값이 된다. */
export function hashClientIp(ip: string, day: string): string {
  return createHash('sha256').update(`${day}:${ip}`).digest('hex');
}
