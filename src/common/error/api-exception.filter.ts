import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiException } from './api.exception.js';

/**
 * 모든 예외를 명세의 에러 본문 `{ error: { code, message, details? } }`로 바꾼다.
 * (Spring의 @ControllerAdvice 역할)
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const error = this.toApiException(exception, request);
    response.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        ...(error.details && { details: error.details }),
      },
    });
  }

  private toApiException(exception: unknown, request: Request): ApiException {
    if (exception instanceof ApiException) return exception;

    if (isBodyParseError(exception)) {
      return ApiException.invalidRequest('요청 본문이 올바른 JSON이 아닙니다.');
    }

    if (exception instanceof HttpException && exception.getStatus() === HttpStatus.NOT_FOUND) {
      return new ApiException(
        HttpStatus.NOT_FOUND,
        'INVALID_REQUEST',
        `${request.method} ${request.path} 경로가 없습니다.`,
      );
    }

    if (exception instanceof HttpException && exception.getStatus() < 500) {
      return new ApiException(exception.getStatus(), 'INVALID_REQUEST', exception.message);
    }

    // 내부 오류 내용은 응답에 담지 않고 로그로만 남긴다.
    this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    return ApiException.internal();
  }
}

/** express.json()이 잘못된 JSON을 만났을 때 던지는 에러 */
function isBodyParseError(exception: unknown): boolean {
  const type = (exception as { type?: unknown } | null)?.type;
  const cause = (exception as { cause?: { type?: unknown } } | null)?.cause?.type;
  return type === 'entity.parse.failed' || cause === 'entity.parse.failed';
}
