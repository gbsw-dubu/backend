/** YoutubeClient 구현체를 주입받을 때 쓰는 토큰. 인터페이스는 런타임에 남지 않으므로 별도 토큰이 필요하다. */
export const YOUTUBE_CLIENT = Symbol('YOUTUBE_CLIENT');

export interface VideoInfo {
  videoId: string;
  title: string;
  channelTitle: string;
  /** 업로더 댓글을 가려낼 때 쓴다. */
  channelId: string;
  thumbnailUrl: string;
  description: string;
}

/** 화질 좋은 썸네일부터. maxresdefault는 없는 영상도 있다. */
export function thumbnailUrls(videoId: string): string[] {
  return ['maxresdefault', 'hqdefault'].map((name) => `https://i.ytimg.com/vi/${videoId}/${name}.jpg`);
}

export interface VideoComment {
  text: string;
  authorChannelId: string | null;
}

export interface YoutubeClient {
  /** 삭제·비공개 영상이면 null */
  getVideo(videoId: string): Promise<VideoInfo | null>;
  /** 관련도 순 상위 댓글. 댓글을 막아 둔 영상이면 빈 배열 */
  getComments(videoId: string): Promise<VideoComment[]>;
}

/**
 * - QUOTA_EXCEEDED: 하루 할당량 소진
 * - UNREACHABLE: 네트워크 오류·5xx를 재시도해도 실패
 * - REQUEST_FAILED: 그 밖의 오류 응답 (API 키 오류 등)
 */
export type YoutubeErrorKind = 'QUOTA_EXCEEDED' | 'UNREACHABLE' | 'REQUEST_FAILED';

export class YoutubeError extends Error {
  constructor(
    readonly kind: YoutubeErrorKind,
    message: string,
  ) {
    super(message);
  }

  /** 이 경우엔 영상 정보 없이 음원 인식(ACRCloud)으로 넘어간다. */
  get isTemporary(): boolean {
    return this.kind === 'QUOTA_EXCEEDED' || this.kind === 'UNREACHABLE';
  }
}
