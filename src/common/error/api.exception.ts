import { HttpStatus } from '@nestjs/common';

/** 요청 단계에서 거절할 때 응답하는 에러 코드 (명세 '에러 응답' 절) */
export const ApiErrorCode = {
  INVALID_REQUEST: 'INVALID_REQUEST',
  INVALID_YOUTUBE_URL: 'INVALID_YOUTUBE_URL',
  UNSUPPORTED_URL: 'UNSUPPORTED_URL',
  CONVERSION_NOT_FOUND: 'CONVERSION_NOT_FOUND',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;
export type ApiErrorCode = (typeof ApiErrorCode)[keyof typeof ApiErrorCode];

export type ApiErrorDetails = Record<string, unknown>;

/** 명세 형식의 에러 응답으로 바뀌는 예외. 전역 필터가 `{ error: { code, message, details } }`로 내보낸다. */
export class ApiException extends Error {
  constructor(
    readonly status: HttpStatus,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: ApiErrorDetails,
  ) {
    super(message);
  }

  static invalidRequest(message: string, details?: ApiErrorDetails): ApiException {
    return new ApiException(HttpStatus.BAD_REQUEST, ApiErrorCode.INVALID_REQUEST, message, details);
  }

  static invalidYoutubeUrl(): ApiException {
    return new ApiException(
      HttpStatus.BAD_REQUEST,
      ApiErrorCode.INVALID_YOUTUBE_URL,
      'URL에서 YouTube 영상 ID를 찾을 수 없습니다.',
      { field: 'youtubeUrl' },
    );
  }

  static unsupportedUrl(): ApiException {
    return new ApiException(
      HttpStatus.BAD_REQUEST,
      ApiErrorCode.UNSUPPORTED_URL,
      '재생목록·채널 URL은 지원하지 않습니다. 단일 영상 URL을 넣어 주세요.',
      { field: 'youtubeUrl' },
    );
  }

  static conversionNotFound(): ApiException {
    return new ApiException(
      HttpStatus.NOT_FOUND,
      ApiErrorCode.CONVERSION_NOT_FOUND,
      '변환 작업을 찾을 수 없습니다.',
    );
  }

  static rateLimited(retryAfterSec: number): ApiException {
    return new ApiException(
      HttpStatus.TOO_MANY_REQUESTS,
      ApiErrorCode.RATE_LIMITED,
      `요청이 너무 많습니다. ${retryAfterSec}초 뒤에 다시 시도해 주세요.`,
      { retryAfterSec },
    );
  }

  static internal(): ApiException {
    return new ApiException(
      HttpStatus.INTERNAL_SERVER_ERROR,
      ApiErrorCode.INTERNAL_ERROR,
      '서버 내부 오류가 발생했습니다.',
    );
  }
}
