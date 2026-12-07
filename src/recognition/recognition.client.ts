export const RECOGNITION_CLIENT = Symbol('RECOGNITION_CLIENT');

/** 음원 인식으로 찾은 곡 한 건. 같은 곡이 연속으로 여러 번 잡힐 수 있다. */
export interface RecognizedSong {
  title: string;
  artists: string[];
  offsetSec: number;
  /** 인식 서비스가 함께 알려 준 Spotify 곡 ID(ACRCloud). 있으면 문자열 검색 없이 이 곡을 쓴다. */
  spotifyTrackId: string | null;
  /**
   * 곡 이름이 어느 언어로 적혀 있는지(AudD는 영문 메타데이터). Spotify 검색을 이 언어로 해야 맞는다.
   * 한국어 설정으로 "Woo - We Are"를 찾으면 우원재 대신 ONE OK ROCK의 We Are가 걸린다.
   */
  searchLocale: string | null;
}

/** 영상 음원에서 곡을 찾는 서비스(ACRCloud, AudD). */
export interface RecognitionClient {
  /** 영상 음원을 훑어 곡을 찾는다. 아무것도 못 찾으면 빈 배열. */
  recognize(videoId: string): Promise<RecognizedSong[]>;
}

export class RecognitionError extends Error {}
