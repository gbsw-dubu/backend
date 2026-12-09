import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfig } from '../config/app-config.js';
import { ApiException } from '../error/api.exception.js';
import { clientIp } from '../http/client-ip.js';

const WINDOW_MS = 60_000;

interface Window {
  startedAt: number;
  count: number;
}

/**
 * IP별 분당 요청 수 제한 (고정 1분 창, 메모리 보관).
 * 서버를 여러 대 띄우면 Redis 같은 공유 저장소로 바꿔야 한다.
 */
@Injectable()
export class PostRateLimitGuard implements CanActivate {
  private readonly windows = new Map<string, Window>();
  private readonly limit: number;
  private readonly behindProxy: boolean;

  constructor(config: AppConfig) {
    this.limit = config.postRateLimitPerMinute;
    this.behindProxy = config.trustProxy > 0;
    setInterval(() => this.removeExpiredWindows(), WINDOW_MS).unref();
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const window = this.currentWindow(clientIp(request, this.behindProxy));
    window.count += 1;
    if (window.count <= this.limit) return true;

    const retryAfterSec = Math.max(1, Math.ceil((window.startedAt + WINDOW_MS - Date.now()) / 1000));
    context.switchToHttp().getResponse<Response>().setHeader('Retry-After', String(retryAfterSec));
    throw ApiException.rateLimited(retryAfterSec);
  }

  private currentWindow(ip: string): Window {
    const now = Date.now();
    const existing = this.windows.get(ip);
    if (existing && now - existing.startedAt < WINDOW_MS) return existing;

    const fresh = { startedAt: now, count: 0 };
    this.windows.set(ip, fresh);
    return fresh;
  }

  private removeExpiredWindows(): void {
    const now = Date.now();
    for (const [ip, window] of this.windows) {
      if (now - window.startedAt >= WINDOW_MS) this.windows.delete(ip);
    }
  }
}
