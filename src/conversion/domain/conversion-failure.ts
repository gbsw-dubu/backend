/** 작업이 만들어진 뒤 실패했을 때의 원인 코드 (명세 '작업 실패' 표) */
export const FailureCode = {
  VIDEO_UNAVAILABLE: 'VIDEO_UNAVAILABLE',
  NO_TRACKS_FOUND: 'NO_TRACKS_FOUND',
  NO_TRACKS_MATCHED: 'NO_TRACKS_MATCHED',
  ACRCLOUD_FAILED: 'ACRCLOUD_FAILED',
  SPOTIFY_FAILED: 'SPOTIFY_FAILED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;
export type FailureCode = (typeof FailureCode)[keyof typeof FailureCode];

/**
 * 변환 작업 실패. retryable이면 같은 URL로 다시 요청했을 때 새로 처리한다.
 * retryable이 아니면 다시 해도 결과가 같으므로 24시간 동안 이 실패를 그대로 돌려준다.
 */
export class ConversionFailure extends Error {
  private constructor(
    readonly code: FailureCode,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }

  static videoUnavailable(): ConversionFailure {
    return new ConversionFailure(FailureCode.VIDEO_UNAVAILABLE, '삭제되었거나 비공개인 영상입니다.', false);
  }

  static noTracksFound(): ConversionFailure {
    return new ConversionFailure(
      FailureCode.NO_TRACKS_FOUND,
      '설명란, 댓글, 음원 인식 모두에서 곡을 찾지 못했습니다.',
      false,
    );
  }

  static noTracksMatched(): ConversionFailure {
    return new ConversionFailure(
      FailureCode.NO_TRACKS_MATCHED,
      'Spotify에서 한 곡도 찾지 못했습니다.',
      false,
    );
  }

  static acrcloudFailed(message: string): ConversionFailure {
    return new ConversionFailure(FailureCode.ACRCLOUD_FAILED, message, true);
  }

  static spotifyFailed(message: string): ConversionFailure {
    return new ConversionFailure(FailureCode.SPOTIFY_FAILED, message, true);
  }

  static internal(message: string): ConversionFailure {
    return new ConversionFailure(FailureCode.INTERNAL_ERROR, message, true);
  }

  static interruptedByRestart(): ConversionFailure {
    return ConversionFailure.internal('서버 재시작으로 작업이 중단되었습니다.');
  }
}
