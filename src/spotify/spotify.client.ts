import type { SearchQuery, TrackCandidate } from '../track/track-matcher.js';

export const SPOTIFY_CLIENT = Symbol('SPOTIFY_CLIENT');

export interface CreatedPlaylist {
  id: string;
  url: string;
}

export interface SpotifyClient {
  /** locale을 주면 그 언어로 검색한다. 검색 결과의 곡·아티스트 이름도 그 언어로 온다. 기본은 SPOTIFY_LOCALE. */
  searchTracks(query: SearchQuery, locale?: string): Promise<TrackCandidate[]>;
  /** ID로 곡을 가져온다. 없는 곡(삭제·잘못된 ID)이면 null. */
  getTrack(trackId: string): Promise<TrackCandidate | null>;
  /** 서비스 계정에 공개 플레이리스트를 만든다. */
  createPlaylist(name: string, description: string): Promise<CreatedPlaylist>;
  /** imageUrls 중 처음 받아지는 이미지를 정사각형으로 잘라 표지로 올린다. */
  uploadCover(playlistId: string, imageUrls: string[]): Promise<void>;
  /** 플레이리스트의 곡을 정확히 이 목록으로 바꾼다. 같은 목록으로 다시 불러도 결과가 같다. */
  replaceTracks(playlistId: string, trackUris: string[]): Promise<void>;
}

/** 토큰 갱신·검색·생성·곡 추가 중 하나라도 실패하면 던진다. */
export class SpotifyError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}
