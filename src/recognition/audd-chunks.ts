import type { RecognizedSong } from './recognition.client.js';

/** AudD enterprise 응답의 12초 조각 하나. 한 조각에 후보 곡이 여러 개, 엉뚱한 곡도 섞여 온다. */
export interface AuddChunk {
  /** 영상 안 조각 시작 시각 "mm:ss" 또는 "hh:mm:ss" */
  offset: string;
  songs?: AuddSong[];
}

interface AuddSong {
  artist: string;
  title: string;
}

/** 한 조각에만 잡힌 곡은 잡음으로 본다. 1분에 한 조각씩 보므로 2분이 안 되는 곡은 놓칠 수 있다. */
const MIN_CHUNKS = 2;
const OTHER_VERSION = /\b(instrumental|inst|remix|version|ver|karaoke|live|sped up|slowed)\b/i;

interface SongGroup {
  firstChunk: number;
  offsetSec: number;
  chunks: Set<number>;
  /** 이 곡이 잡힌 이름들과 각 이름으로 잡힌 조각 수 */
  names: Map<string, { song: AuddSong; count: number }>;
}

/**
 * 조각별 후보를 곡 목록으로 합친다.
 * 1. 괄호를 뗀 제목으로 묶는다. "Snow", "Snow (Instrumental)", "Snow (… Version)"는 한 곡이다.
 * 2. 두 조각 이상에서 잡힌 곡만 남긴다.
 * 3. 먼저 나온 곡과 늘 같은 조각에서만 잡힌 곡은 같은 곡의 다른 이름으로 보고 뺀다. (자니 / Johnny)
 * 4. 이름은 버전 표기가 없는 것 중 가장 많이 잡힌 것을 쓴다.
 */
export function mergeChunks(chunks: AuddChunk[]): RecognizedSong[] {
  const groups = groupByTitle(chunks);
  const kept = [...groups.values()].filter((group) => group.chunks.size >= MIN_CHUNKS);
  const distinct = kept.filter(
    (group, index) => !kept.slice(0, index).some((earlier) => isSubset(group.chunks, earlier.chunks)),
  );

  return distinct
    .sort((a, b) => a.firstChunk - b.firstChunk)
    .map((group) => {
      const { artist, title } = pickName(group);
      return {
        title,
        artists: [artist],
        offsetSec: group.offsetSec,
        spotifyTrackId: null,
        searchLocale: 'en',
      };
    });
}

/** Map은 넣은 순서를 지키므로, 결과도 처음 잡힌 순서(조각 순, 같은 조각이면 AudD가 준 순서)다. */
function groupByTitle(chunks: AuddChunk[]): Map<string, SongGroup> {
  const groups = new Map<string, SongGroup>();

  chunks.forEach((chunk, index) => {
    const namesInChunk = new Set<string>();
    for (const song of chunk.songs ?? []) {
      const key = titleKey(song.title);
      let group = groups.get(key);
      if (!group) {
        group = {
          firstChunk: index,
          offsetSec: toSeconds(chunk.offset),
          chunks: new Set(),
          names: new Map(),
        };
        groups.set(key, group);
      }
      group.chunks.add(index);

      const name = JSON.stringify([song.artist, song.title]);
      if (namesInChunk.has(name)) continue;
      namesInChunk.add(name);
      const entry = group.names.get(name);
      if (entry) entry.count++;
      else group.names.set(name, { song, count: 1 });
    }
  });
  return groups;
}

function pickName(group: SongGroup): AuddSong {
  const byCount = [...group.names.values()].sort((a, b) => b.count - a.count).map((entry) => entry.song);
  return byCount.find((song) => !OTHER_VERSION.test(song.title)) ?? byCount[0] ?? { artist: '', title: '' };
}

function titleKey(title: string): string {
  const lower = title.toLowerCase();
  return lower.replace(/\s*[([][^)\]]*[)\]]/g, '').trim() || lower;
}

function isSubset(a: Set<number>, b: Set<number>): boolean {
  return [...a].every((item) => b.has(item));
}

function toSeconds(offset: string): number {
  return offset.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}
