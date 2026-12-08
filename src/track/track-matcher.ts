import { textSimilarity } from './text-similarity.js';

/**
 * 파싱한 곡을 Spotify 검색 결과와 맞춰 가장 그럴듯한 곡을 고른다. Nest에 의존하지 않는 순수 로직.
 * Spotify가 popularity 필드를 없앴으므로 제목·아티스트 문자열 유사도로만 판단한다.
 */

export interface SearchQuery {
  title: string;
  artist: string | null;
}

export interface TrackCandidate {
  id: string;
  uri: string;
  name: string;
  artists: string[];
  url: string;
}

export type SearchTracks = (query: SearchQuery) => Promise<TrackCandidate[]>;

export interface MatchResult {
  candidate: TrackCandidate;
  /** "제목 - 아티스트" 순서로 적혀 있었다는 뜻. 호출한 쪽에서 제목과 아티스트를 바꿔 저장한다. */
  swapped: boolean;
}

/** 이 점수 이상이어야 같은 곡으로 본다. */
export const MATCH_THRESHOLD = 0.5;
/** 이 점수 이상이면 더 검색하지 않는다. */
const CONFIDENT_SCORE = 0.9;
/** 한글 아티스트명과 영문 표기(아이유/IU)는 유사도가 0이라 제목 비중을 크게 둔다. */
const TITLE_WEIGHT = 0.7;
/** 원곡을 찾는데 반주·커버 같은 다른 버전이 걸리면 점수를 깎는다. */
const OTHER_VERSION_PENALTY = 0.5;
/** requireArtist일 때 아티스트 유사도가 이보다 낮은 후보는 버린다. */
const MIN_ARTIST_SCORE = 0.5;

export interface MatchOptions {
  /**
   * 아티스트가 다른 후보를 받지 않는다. 음원 인식처럼 아티스트 이름을 믿을 수 있고 검색 결과와 같은 언어일 때 쓴다.
   * 사람이 적은 목록에는 쓰지 않는다. 한글 아티스트명과 영문 표기(아이유/IU)는 유사도가 0이다.
   */
  requireArtist?: boolean;
  /**
   * "제목 - 아티스트"로 뒤집어 적혔을 가능성을 보고 뒤집어서도 찾는다. 기본 true.
   * 음원 인식 결과는 제목과 아티스트가 따로 오므로 뒤집힐 일이 없다. 검색 한 번을 아낀다.
   */
  allowSwap?: boolean;
}

interface Attempt {
  query: SearchQuery;
  swapped: boolean;
}

export async function findBestMatch(
  search: SearchTracks,
  track: { title: string; artist: string | null },
  { requireArtist = false, allowSwap = true }: MatchOptions = {},
): Promise<MatchResult | null> {
  let best: { score: number; result: MatchResult } | null = null;
  const trackArtists = requireArtist && track.artist ? splitArtists(track.artist) : null;

  for (const attempt of buildAttempts(track, allowSwap)) {
    for (const candidate of await search(toSearchQuery(attempt.query))) {
      if (trackArtists && bestArtistSimilarity(trackArtists, candidate.artists) < MIN_ARTIST_SCORE) continue;
      const score = scoreCandidate(candidate, attempt.query);
      if (!best || score > best.score) best = { score, result: { candidate, swapped: attempt.swapped } };
    }
    if (best && best.score >= CONFIDENT_SCORE) break;
  }

  return best && best.score >= MATCH_THRESHOLD ? best.result : null;
}

/**
 * 검색 순서
 *   1. 아티스트 - 제목 (적힌 그대로)
 *   2. 제목 - 아티스트 (순서를 뒤집어서, allowSwap일 때만)
 *   3. 아티스트 없이 제목만
 */
function buildAttempts(track: { title: string; artist: string | null }, allowSwap: boolean): Attempt[] {
  const title = cleanForSearch(track.title);
  const artist = track.artist ? cleanForSearch(track.artist) : null;
  if (!artist) return [{ query: { title, artist: null }, swapped: false }];

  return [
    { query: { title, artist }, swapped: false },
    ...(allowSwap ? [{ query: { title: artist, artist: title }, swapped: true }] : []),
    { query: { title, artist: null }, swapped: false },
  ];
}

/** Spotify의 artist: 조건은 한 명일 때 잘 맞으므로 검색에는 첫 번째 아티스트만 쓴다. 점수는 전원과 비교한다. */
function toSearchQuery(query: SearchQuery): SearchQuery {
  return { title: query.title, artist: query.artist ? (splitArtists(query.artist)[0] ?? null) : null };
}

/** 검색에 방해되는 끝의 "[MV]", "[220603 방송]" 같은 태그를 지운다. */
function cleanForSearch(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/(?:\s*\[[^\]]*\])+$/, '')
    .trim();
}

function scoreCandidate(candidate: TrackCandidate, query: SearchQuery): number {
  const titleScore = textSimilarity(query.title, candidate.name);
  let score = titleScore;
  if (query.artist) {
    const artistScore = bestArtistSimilarity(splitArtists(query.artist), candidate.artists);
    score = titleScore * TITLE_WEIGHT + artistScore * (1 - TITLE_WEIGHT);
  }
  return isOtherVersion(candidate.name, query.title) ? score * OTHER_VERSION_PENALTY : score;
}

function bestArtistSimilarity(queryArtists: string[], candidateArtists: string[]): number {
  let best = 0;
  for (const queryArtist of queryArtists) {
    for (const candidateArtist of candidateArtists) {
      best = Math.max(best, textSimilarity(queryArtist, candidateArtist));
    }
  }
  return best;
}

/** "A x B", "A, B", "A & B", "A feat. B"처럼 여러 명 적힌 아티스트를 나눈다. */
export function splitArtists(artist: string): string[] {
  const parts = artist
    .split(/\s+(?:x|×|&|feat\.?|ft\.?|with)\s+|\s*[,/]\s*/i)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [artist];
}

const VERSION_WORDS = [
  'instrumental',
  'inst',
  'mr',
  'karaoke',
  'cover',
  'remix',
  'sped up',
  'slowed',
  'nightcore',
  '8d',
  'live',
];
const VERSION_WORDS_KO = ['반주', '커버', '라이브', '노래방'];

/** 후보 곡명에 버전 표기(반주·커버·리믹스·라이브 등)가 있는데 찾는 제목에는 없으면 다른 버전이다. */
function isOtherVersion(candidateName: string, queryTitle: string): boolean {
  const candidate = candidateName.toLowerCase();
  const query = queryTitle.toLowerCase();
  const hasWord = (text: string, word: string) => new RegExp(`\\b${word}\\b`).test(text);

  return (
    VERSION_WORDS.some((word) => hasWord(candidate, word) && !hasWord(query, word)) ||
    VERSION_WORDS_KO.some((word) => candidate.includes(word) && !query.includes(word))
  );
}
