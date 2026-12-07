import { fetchWithRetry, UpstreamUnreachableError } from '../common/http/fetch-with-retry.js';
import { type VideoComment, type VideoInfo, type YoutubeClient, YoutubeError } from './youtube.client.js';

const API_BASE = 'https://www.googleapis.com/youtube/v3';
const MAX_COMMENTS = 100;

interface ApiErrorBody {
  error?: { errors?: { reason?: string }[] };
}

interface VideoListResponse {
  items?: {
    snippet: {
      title: string;
      channelTitle: string;
      channelId: string;
      description?: string;
      thumbnails?: Record<string, { url: string } | undefined>;
    };
  }[];
}

interface CommentThreadListResponse {
  items?: {
    snippet: {
      topLevelComment: {
        snippet: { textDisplay?: string; textOriginal?: string; authorChannelId?: { value?: string } };
      };
    };
  }[];
}

/** YouTube Data API v3. 호출마다 할당량 1 unit을 쓴다(실패한 요청 포함). */
export class YoutubeApiClient implements YoutubeClient {
  constructor(private readonly apiKey: string) {}

  async getVideo(videoId: string): Promise<VideoInfo | null> {
    const response = await this.get<VideoListResponse>('videos', { part: 'snippet', id: videoId });
    const snippet = response.items?.[0]?.snippet;
    if (!snippet) return null;

    return {
      videoId,
      title: snippet.title,
      channelTitle: snippet.channelTitle,
      channelId: snippet.channelId,
      thumbnailUrl: pickThumbnail(snippet.thumbnails) ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      description: snippet.description ?? '',
    };
  }

  async getComments(videoId: string): Promise<VideoComment[]> {
    try {
      const response = await this.get<CommentThreadListResponse>('commentThreads', {
        part: 'snippet',
        videoId,
        order: 'relevance',
        maxResults: String(MAX_COMMENTS),
        textFormat: 'plainText',
      });
      return (response.items ?? []).map(({ snippet }) => {
        const comment = snippet.topLevelComment.snippet;
        return {
          text: comment.textDisplay ?? comment.textOriginal ?? '',
          authorChannelId: comment.authorChannelId?.value ?? null,
        };
      });
    } catch (error) {
      if (error instanceof CommentsDisabledError) return [];
      throw error;
    }
  }

  private async get<T>(resource: string, params: Record<string, string>): Promise<T> {
    const url = new URL(`${API_BASE}/${resource}`);
    for (const [key, value] of Object.entries({ ...params, key: this.apiKey })) {
      url.searchParams.set(key, value);
    }

    let response: Response;
    try {
      response = await fetchWithRetry(url);
    } catch (error) {
      if (error instanceof UpstreamUnreachableError) throw new YoutubeError('UNREACHABLE', error.message);
      throw error;
    }

    if (response.ok) return (await response.json()) as T;
    throw await toYoutubeError(response);
  }
}

class CommentsDisabledError extends Error {}

async function toYoutubeError(response: Response): Promise<Error> {
  const body = (await response.json().catch(() => ({}))) as ApiErrorBody;
  const reason = body.error?.errors?.[0]?.reason;

  if (response.status === 403 && reason === 'commentsDisabled') return new CommentsDisabledError();
  if (response.status === 403 && reason === 'quotaExceeded') {
    return new YoutubeError('QUOTA_EXCEEDED', 'YouTube API 할당량이 소진되었습니다.');
  }
  return new YoutubeError('REQUEST_FAILED', `YouTube API 오류: ${response.status} ${reason ?? ''}`.trim());
}

function pickThumbnail(thumbnails: Record<string, { url: string } | undefined> = {}): string | undefined {
  return (thumbnails.high ?? thumbnails.medium ?? thumbnails.default)?.url;
}
