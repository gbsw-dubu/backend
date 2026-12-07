/**
 * YouTube 설명란·댓글 텍스트에서 곡 목록을 뽑는다. Nest에 의존하지 않는 순수 함수.
 *
 * 한 줄은 다음 순서로 처리한다.
 *   1. 위치 찾기: 타임스탬프(구간 포함) 또는 "1." 같은 번호로 곡 줄인지 판단
 *   2. 꾸밈 제거: 글머리표·이모지·감싼 괄호·끝의 [방송 정보] 태그 등을 걷어냄
 *   3. 분리: 아티스트와 제목을 나눔
 */

export interface ParsedTrack {
  /** 영상 안 시작 시각(초). 번호 목록이면 null */
  startSec: number | null;
  /** 원문 한 줄 (꾸밈 제거 전) */
  rawText: string;
  title: string;
  artist: string | null;
}

/** 이 줄 수보다 적으면 곡 목록으로 보지 않는다. "3:21 여기 좋음" 같은 댓글을 곡으로 오인하지 않기 위해서. */
export const MIN_TRACK_LINES = 3;
export const MAX_TRACKS = 200;

export function parseTrackList(text: string | null | undefined): ParsedTrack[] | null {
  if (!text) return null;

  const tracks: ParsedTrack[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const track = parseLine(line);
    if (!track) continue;

    // 같은 곡 줄을 두 번씩 적은 텍스트가 있다.
    const key = `${track.startSec}|${track.artist}|${track.title}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    tracks.push(track);
    if (tracks.length === MAX_TRACKS) break;
  }
  return tracks.length >= MIN_TRACK_LINES ? tracks : null;
}

export function parseLine(rawLine: string): ParsedTrack | null {
  const rawText = rawLine.trim();
  if (!rawText) return null;

  // NFKC: 𝐏𝐥𝐚𝐲𝐥𝐢𝐬𝐭 같은 장식 글자와 전각 문자(－, ～)를 보통 글자로 바꾼다.
  const line = stripLeadingDecoration(rawText.normalize('NFKC'));
  if (isParentheticalNote(line)) return null;
  const located = locateByTimestamp(line) ?? locateByNumbering(line);
  if (!located) return null;

  const info = cleanSongInfo(located.info);
  if (isNoise(info)) return null;

  return { startSec: located.startSec, rawText, ...splitArtistTitle(info) };
}

// ---------------------------------------------------------------------------
// 1. 위치 찾기
// ---------------------------------------------------------------------------

interface LocatedLine {
  startSec: number | null;
  info: string;
}

const TIMESTAMP = String.raw`(?:\d{1,2}:)?\d{1,2}:\d{2}`;
/** "0:00~4:45", "0:00 - 4:45"의 끝 시각 부분. 끝 시각은 쓰지 않는다. */
const RANGE_END = String.raw`(?:\s*[~〜\-–—]\s*${TIMESTAMP})?`;
/** "[00:00]", "(0:00~4:45)"처럼 괄호로 감싼 경우까지 포함한 타임스탬프 */
const WRAPPED_TIMESTAMP = String.raw`[\[(【]?\s*(${TIMESTAMP})${RANGE_END}\s*[\])】]?`;

const LEADING_TIMESTAMP = new RegExp(
  String.raw`^${WRAPPED_TIMESTAMP}` +
    String.raw`(?:\s*${TIMESTAMP})?` + // "0:00 0:00 곡" 처럼 같은 시각을 두 번 적은 경우
    String.raw`[\s\-–—|:.)]*(.+)$`,
);
const TRAILING_TIMESTAMP = new RegExp(String.raw`^(.+?)[\s\-–—|]*${WRAPPED_TIMESTAMP}$`);
const NUMBERING = /^\d{1,3}[.)]\s+(.+)$/;

function locateByTimestamp(line: string): LocatedLine | null {
  const leading = line.match(LEADING_TIMESTAMP);
  if (leading?.[1] && leading[2]) return { startSec: toSeconds(leading[1]), info: leading[2] };

  const trailing = line.match(TRAILING_TIMESTAMP);
  if (trailing?.[1] && trailing[2]) return { startSec: toSeconds(trailing[2]), info: trailing[1] };

  return null;
}

function locateByNumbering(line: string): LocatedLine | null {
  const numbered = line.match(NUMBERING);
  return numbered?.[1] ? { startSec: null, info: numbered[1] } : null;
}

function toSeconds(timestamp: string): number {
  return timestamp.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

// ---------------------------------------------------------------------------
// 2. 꾸밈 제거
// ---------------------------------------------------------------------------

const BRACKET_PAIRS: Record<string, string> = {
  '[': ']',
  '(': ')',
  '【': '】',
  '「': '」',
  '『': '』',
  '"': '"',
  "'": "'",
  '“': '”',
  '‘': '’',
};

/** 줄 앞의 글머리표·화살표·이모지 (▶ ♪ 🎵 • ⇾ -). 타임스탬프를 감싸는 여는 괄호는 남긴다. */
function stripLeadingDecoration(text: string): string {
  return text.replace(/^[^\p{L}\p{N}[(【「『"'“‘]+/u, '');
}

function cleanSongInfo(info: string): string {
  let text = stripLeadingDecoration(info.trim());
  text = text.replace(/^\d{1,3}[.)]\s+/, ''); // "00:00 01. 곡"의 트랙 번호
  text = unwrapBrackets(text); // "[ 시차 - 우원재 ]"
  text = text.replace(/(?:\s*\[[^\]]*\])+$/, ''); // 끝의 "[220603 방송]" 같은 태그
  text = dropUnmatchedClosingBracket(text); // "(0:00~0:13 intro)"에서 남은 ")"
  return text.replace(/\s+/g, ' ').trim();
}

/** 텍스트 전체가 한 쌍의 괄호·따옴표로 감싸져 있으면 벗긴다. 여러 겹이면 모두 벗긴다. */
function unwrapBrackets(text: string): string {
  let current = text;
  while (isWrappedByOnePair(current)) current = current.slice(1, -1).trim();
  return current;
}

function isWrappedByOnePair(text: string): boolean {
  const closing = BRACKET_PAIRS[text[0] ?? ''];
  if (!closing || text.length < 2 || !text.endsWith(closing)) return false;
  // "(A) - (B)"는 앞뒤 괄호가 서로 다른 쌍이므로 벗기지 않는다.
  return !text.slice(1, -1).includes(closing);
}

function dropUnmatchedClosingBracket(text: string): string {
  const last = text.at(-1) ?? '';
  const opening = Object.keys(BRACKET_PAIRS).find((key) => key !== last && BRACKET_PAIRS[key] === last);
  if (opening === undefined || text.includes(opening)) return text;
  return text.slice(0, -1);
}

const NOISE_WORDS = [
  'playlist',
  'tracklist',
  'track list',
  'timeline',
  'intro',
  'outro',
  '플레이리스트',
  '트랙리스트',
  '타임라인',
  '인트로',
  '아웃트로',
];

/** "(00:00~00:13 intro)", "(24:22~24:48 ending)"처럼 줄 전체를 소괄호로 감싼 메모 */
function isParentheticalNote(line: string): boolean {
  return line.startsWith('(') && isWrappedByOnePair(line);
}

/** 곡이 아닌 줄: 빈 줄, 기호뿐인 줄, "Playlist Timeline" / "intro" 같은 머리말 */
function isNoise(info: string): boolean {
  const words = info
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!words) return true;

  let rest = words;
  for (const noise of NOISE_WORDS) rest = rest.replaceAll(noise, ' ');
  return rest.trim() === '';
}

// ---------------------------------------------------------------------------
// 3. 아티스트 / 제목 분리
// ---------------------------------------------------------------------------

interface ArtistTitle {
  artist: string | null;
  title: string;
}

/** 공백으로 둘러싼 구분자. "Jay-Z"처럼 이름 안의 하이픈보다 먼저 본다. */
const SPACED_DASH = /\s[-–—―ㅡ|]\s/;
/** 붙여 쓴 대시는 마지막 것으로 나눈다. "G-DRAGON-삐딱하게"처럼 이름 안에 하이픈이 든 아티스트가 많다. */
const LAST_BARE_DASH = /[-–—―](?=[^-–—―]*$)/;
const SLASH = /\s*\/\s*/;

/**
 * 기본은 "아티스트 - 제목". 순서가 반대인 목록도 많지만, 매칭 단계에서 두 순서를 모두 검색해 바로잡는다.
 * 슬래시는 "제목 / 아티스트"로 쓰는 경우가 대부분이고, 세 조각 이상이면 제목을 여러 언어로 적은 것이다.
 */
export function splitArtistTitle(info: string): ArtistTitle {
  const spaced = splitOnce(info, SPACED_DASH);
  if (spaced) return { artist: spaced[0], title: spaced[1] };

  const slashParts = info.split(SLASH).filter(Boolean);
  if (slashParts.length >= 3) return { artist: null, title: slashParts[0] ?? info };
  if (slashParts.length === 2 && /\s\/\s/.test(info)) {
    return { artist: slashParts[1] ?? null, title: slashParts[0] ?? info };
  }

  const bare = splitOnce(info, LAST_BARE_DASH);
  if (bare) return { artist: bare[0], title: bare[1] };

  return { artist: null, title: info };
}

function splitOnce(text: string, separator: RegExp): [string, string] | null {
  const match = separator.exec(text);
  if (!match) return null;
  const left = text.slice(0, match.index).trim();
  const right = text.slice(match.index + match[0].length).trim();
  return left && right ? [left, right] : null;
}
