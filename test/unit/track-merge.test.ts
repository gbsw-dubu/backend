import { describe, expect, it } from 'vitest';
import type { RecognizedSong } from '../../src/recognition/recognition.client.js';
import { mergeWithRecognition } from '../../src/track/track-merge.js';
import { parseTrackList } from '../../src/track/track-parser.js';

const song = (offsetSec: number, artist: string, title: string): RecognizedSong => ({
  title,
  artists: [artist],
  offsetSec,
  spotifyTrackId: null,
  searchLocale: 'en',
});

describe('mergeWithRecognition', () => {
  it('yBYZkJGKFyA: 댓글 14곡 + AudD 12곡 → 빠진 곡 없이 15곡', () => {
    const comment = parseTrackList(
      [
        '1:00 Komm, süßer Tod',
        '8:45 황혼의 새',
        '13:52 Your New Home',
        '14:55 Quelconque 56 avec A4 (2 pianos plus) =3EM21=',
        '18:27 From Beethoven 9 =3EM27=',
        '21:26 날개를 주세요 (하야시바라 메구미 Ver.)',
        '26:17 황혼의 새 (slowed ver)',
        '32:03 attack音D (edited ver)',
        '34:56 Jesus Bleibet Meine Freude (엔드 오브 에반게리온 Ver.)',
        '39:48 Quatre Mains (à quatre mains) =3EM16=',
        '42:16 Your Eyes',
        '44:25 Eye water (guitar Ver.)',
        '46:53 Sacred Play Secret Place',
        '52:11 Rusty Sky',
      ].join('\n'),
    )!;
    const audd = [
      song(60, 'Arianne', "KOMM, SUSSER TOD (M-10 Director's Edit Version)"),
      song(540, 'ghxztr', 'espelho'),
      song(900, 'Shiro Sagisu', 'Quelconque 56 avec A4 (2 pianos plus) =3EM21='),
      song(1140, 'Shiro Sagisu', '3EM27_Beethoven9_Orch+Cho'),
      song(1320, 'Megumi Hayashibara', 'TSUBASA WO KUDASAI'),
      song(2100, 'Original Soundtrack', 'Jesus bleibet meine Freude'),
      song(2400, 'Shiro SAGISU', 'Quatre Mains (à quatre mains) =3EM16='),
      song(2580, 'Antent', 'Your Eyes'),
      song(2700, 'Hiroyuki Sawano', 'Shingeki Gt 20130218 Kyojin'),
      song(2820, 'matryoshka', 'Sacred Play Secret Place'),
      song(3180, 'matryoshka', 'Rusty Sky'),
      song(3480, 'Travis Jervon Carter', 'U'),
    ];

    const merged = mergeWithRecognition(comment, audd)!;

    expect(merged.map((track) => [track.startSec, track.title, track.recognized?.title ?? null])).toEqual([
      [60, 'Komm, süßer Tod', "KOMM, SUSSER TOD (M-10 Director's Edit Version)"],
      [525, '황혼의 새', 'espelho'],
      [832, 'Your New Home', null],
      [895, 'Quelconque 56 avec A4 (2 pianos plus) =3EM21=', 'Quelconque 56 avec A4 (2 pianos plus) =3EM21='],
      [1107, 'From Beethoven 9 =3EM27=', '3EM27_Beethoven9_Orch+Cho'],
      [1286, '날개를 주세요 (하야시바라 메구미 Ver.)', 'TSUBASA WO KUDASAI'],
      [1577, '황혼의 새 (slowed ver)', null],
      [1923, 'attack音D (edited ver)', null],
      [2096, 'Jesus Bleibet Meine Freude (엔드 오브 에반게리온 Ver.)', 'Jesus bleibet meine Freude'],
      [2388, 'Quatre Mains (à quatre mains) =3EM16=', 'Quatre Mains (à quatre mains) =3EM16='],
      [2536, 'Your Eyes', 'Your Eyes'],
      [2665, 'Eye water (guitar Ver.)', 'Shingeki Gt 20130218 Kyojin'],
      [2813, 'Sacred Play Secret Place', 'Sacred Play Secret Place'],
      [3131, 'Rusty Sky', 'Rusty Sky'],
      [3480, 'U', 'U'],
    ]);
    expect(merged.at(-1)).toMatchObject({
      artist: 'Travis Jervon Carter',
      rawText: 'Travis Jervon Carter - U',
    });
  });

  it('V0mzAQ7z3D0: 곡 시작보다 몇 초 이른 조각 시각도 그 곡 구간으로 본다', () => {
    const description = parseTrackList('00:00 house\n04:03 Do it\n08:01 mojito (모히또)\n12:08 Romance')!;
    const audd = [
      song(0, 'House Rulez', '집 Home (feat. 유미 Youme)'),
      song(240, 'House Rulez', 'Do it! (feat. 이윤정 Lee YoonJung)'),
      song(480, 'House Rulez', 'Mojito (feat. 허인창 Huh InChang & 이채 Lee Chae)'),
      song(720, 'House Rulez', 'Romance (feat. Yujin)'),
    ];

    const merged = mergeWithRecognition(description, audd)!;

    expect(merged.map((track) => [track.title, track.recognized?.title])).toEqual([
      ['house', '집 Home (feat. 유미 Youme)'],
      ['Do it', 'Do it! (feat. 이윤정 Lee YoonJung)'],
      ['mojito (모히또)', 'Mojito (feat. 허인창 Huh InChang & 이채 Lee Chae)'],
      ['Romance', 'Romance (feat. Yujin)'],
    ]);
  });

  it('한 구간에 여러 곡이 잡히면 적힌 제목과 비슷한 곡을 고르고 나머지는 따로 둔다', () => {
    const parsed = parseTrackList('0:00 A - Intro\n3:00 B - Real Song\n6:00 C - Outro')!;
    const merged = mergeWithRecognition(parsed, [song(200, 'X', 'Other'), song(260, 'B', 'Real Song')])!;

    expect(merged.map((track) => [track.title, track.recognized?.title ?? null])).toEqual([
      ['Intro', null],
      ['Real Song', 'Real Song'],
      ['Other', 'Other'],
      ['Outro', null],
    ]);
  });

  it('첫 곡보다 앞에서 잡힌 곡은 맨 앞에 둔다', () => {
    const parsed = parseTrackList('1:00 A - One\n4:00 B - Two\n7:00 C - Three')!;
    const merged = mergeWithRecognition(parsed, [song(0, 'Z', 'Opening')])!;

    expect(merged.map((track) => track.title)).toEqual(['Opening', 'One', 'Two', 'Three']);
  });

  it('시각 없이 번호만 적힌 목록은 맞출 수 없다', () => {
    const parsed = parseTrackList('1. A - One\n2. B - Two\n3. C - Three')!;
    expect(mergeWithRecognition(parsed, [song(0, 'A', 'One')])).toBeNull();
  });
});
