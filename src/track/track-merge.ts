import type { RecognizedSong } from '../recognition/recognition.client.js';
import { textSimilarity } from './text-similarity.js';
import type { ParsedTrack } from './track-parser.js';

/** 곡 목록의 한 곡. recognized가 있으면 그 구간에서 음원 인식이 잡은 곡이다. */
export interface FoundTrack extends ParsedTrack {
  recognized?: RecognizedSong;
}

/** 한 구간에서 여러 곡이 잡히면, 적힌 제목과 이만큼 비슷한 곡을 그 구간의 곡으로 본다. */
const SAME_TITLE = 0.5;
/**
 * 인식 시각은 곡이 처음 잡힌 조각의 시작이라 곡 시작보다 조금 이를 수 있다.
 * 4:03에 시작하는 곡은 4:00~4:12 조각에서 잡혀 240초로 온다. AudD 조각 길이(12초)에 적힌 시각의 오차를 더한 만큼 늦춰 본다.
 */
const SLOT_LEAD_SEC = 15;

/**
 * 설명란·댓글 곡 목록과 음원 인식 결과를 시각으로 합친다.
 * 적힌 곡 하나의 구간은 그 곡 시작부터 다음 곡 시작까지다.
 * - 구간 안에서 인식된 곡은 그 곡의 단서(recognized)가 된다. 이름은 적힌 그대로 두고, 검색은 인식된 이름으로 먼저 한다.
 * - 인식된 곡이 없는 구간은 적힌 곡만 남는다. 짧은 곡, 속도를 바꾼 곡은 인식이 놓치기 쉽다.
 * - 구간에 남는 인식 곡, 첫 곡 앞의 인식 곡은 따로 한 곡이 된다. 목록에 빠진 곡이다.
 * 시각 없이 번호만 적힌 목록은 맞출 수 없어 null.
 */
export function mergeWithRecognition(parsed: ParsedTrack[], songs: RecognizedSong[]): FoundTrack[] | null {
  if (parsed.some((track) => track.startSec === null)) return null;

  const tracks = [...parsed].sort((a, b) => (a.startSec ?? 0) - (b.startSec ?? 0));
  const remaining = [...songs].sort((a, b) => a.offsetSec - b.offsetSec);
  const takeUntil = (endSec: number) => {
    const taken = remaining.filter((song) => song.offsetSec + SLOT_LEAD_SEC < endSec);
    remaining.splice(0, taken.length);
    return taken;
  };

  const merged: FoundTrack[] = takeUntil(tracks[0]?.startSec ?? Infinity).map(fromRecognized);
  tracks.forEach((track, index) => {
    const inSlot = takeUntil(tracks[index + 1]?.startSec ?? Infinity);
    const recognized =
      inSlot.find((song) => textSimilarity(song.title, track.title) >= SAME_TITLE) ?? inSlot[0];

    merged.push(recognized ? { ...track, recognized } : track);
    merged.push(...inSlot.filter((song) => song !== recognized).map(fromRecognized));
  });
  return merged;
}

export function fromRecognized(song: RecognizedSong): FoundTrack {
  const artist = song.artists.join(', ') || null;
  return {
    startSec: song.offsetSec,
    rawText: artist ? `${artist} - ${song.title}` : song.title,
    title: song.title,
    artist,
    recognized: song,
  };
}
