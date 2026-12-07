import { sleep } from '../common/http/fetch-with-retry.js';
import { type VideoComment, type VideoInfo, type YoutubeClient, YoutubeError } from './youtube.client.js';

/**
 * 외부 호출 없이 전체 흐름을 확인하기 위한 가짜 YouTube.
 * videoId 앞글자로 시나리오를 고른다.
 *
 * | 시작   | 시나리오                                  |
 * | ------ | ----------------------------------------- |
 * | (기본) | 설명란에 곡 목록                          |
 * | cmt    | 설명란 없음, 업로더 댓글에 곡 목록        |
 * | acr    | 곡 목록 없음 → 음원 인식                  |
 * | none   | 곡 목록 없음, 음원 인식도 실패            |
 * | gone   | 삭제된 영상                               |
 * | ytdn   | YouTube 장애 → 음원 인식                  |
 */
export class YoutubeMockClient implements YoutubeClient {
  private static readonly CHANNEL_ID = 'UCmockchannel000000000';

  constructor(private readonly delayMs: number) {}

  async getVideo(videoId: string): Promise<VideoInfo | null> {
    await sleep(this.delayMs);
    if (videoId.startsWith('gone')) return null;
    if (videoId.startsWith('ytdn')) throw new YoutubeError('UNREACHABLE', 'mock: YouTube 503');

    const hasTrackList = !/^(cmt|acr|none)/.test(videoId);
    return {
      videoId,
      title: hasTrackList ? '새벽 감성 플레이리스트' : `mock 영상 ${videoId}`,
      channelTitle: 'playlist channel',
      channelId: YoutubeMockClient.CHANNEL_ID,
      thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      description: hasTrackList ? MOCK_TRACK_LIST : '구독과 좋아요 부탁드려요',
    };
  }

  async getComments(videoId: string): Promise<VideoComment[]> {
    await sleep(this.delayMs);
    const comments: VideoComment[] = [{ text: '3:21 여기 좋음', authorChannelId: 'UCsomeone' }];
    if (videoId.startsWith('cmt')) {
      comments.push({ text: MOCK_TRACK_LIST, authorChannelId: YoutubeMockClient.CHANNEL_ID });
    }
    return comments;
  }
}

const MOCK_TRACK_LIST = `새벽에 듣기 좋은 노래 모음 🌙

00:00 아이유 - 밤편지
03:52 잔나비 - 주저하는 연인들을 위해
08:12 10cm - 스토커
12:01 성시경 - 너의 모든 순간
16:30 폴킴 - 모든 날, 모든 순간
20:15 미발매 - 아무도 모르는 노래
24:02 볼빨간사춘기 - 우주를 줄게
27:40 악뮤 - 어떻게 이별까지 사랑하겠어, 널 사랑하는 거지

#플레이리스트 #새벽감성`;
