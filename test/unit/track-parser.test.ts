import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_TRACKS, parseLine, parseTrackList, splitArtistTitle } from '../../src/track/track-parser.js';

type Expected = [startSec: number | null, artist: string | null, title: string];

function line(text: string): Expected | null {
  const track = parseLine(text);
  return track && [track.startSec, track.artist, track.title];
}

describe('parseLine: 타임스탬프 위치', () => {
  it.each<[string, Expected]>([
    ['00:00 아이유 - 밤편지', [0, '아이유', '밤편지']],
    ['1:02:03 아이유 - 밤편지', [3723, '아이유', '밤편지']],
    ['[03:21] 아이유 - 밤편지', [201, '아이유', '밤편지']],
    ['(3:21) 아이유 - 밤편지', [201, '아이유', '밤편지']],
    ['【3:21】 아이유 - 밤편지', [201, '아이유', '밤편지']],
    ['3:21 - 아이유 - 밤편지', [201, '아이유', '밤편지']],
    ['3:21 | 아이유 - 밤편지', [201, '아이유', '밤편지']],
    ['아이유 - 밤편지 3:21', [201, '아이유', '밤편지']],
    ['아이유 - 밤편지 (3:21)', [201, '아이유', '밤편지']],
  ])('%s', (text, expected) => {
    expect(line(text)).toEqual(expected);
  });

  it.each<[string, Expected]>([
    ['0:00~4:45 hans zimmer - Day One', [0, 'hans zimmer', 'Day One']],
    ['0:00 ~ 4:45 hans zimmer - Day One', [0, 'hans zimmer', 'Day One']],
    ['0:00 - 4:45 hans zimmer - Day One', [0, 'hans zimmer', 'Day One']],
    ['[0:00~4:45] hans zimmer - Day One', [0, 'hans zimmer', 'Day One']],
  ])('시간 구간은 시작 시각만 쓴다: %s', (text, expected) => {
    expect(line(text)).toEqual(expected);
  });

  it.each<[string, Expected]>([
    ['(0:00) 아이유 - 밤편지 (Live)', [0, '아이유', '밤편지 (Live)']],
    ['(3:21) IVE - All Night(Feat. Saweetie)', [201, 'IVE', 'All Night(Feat. Saweetie)']],
  ])('괄호로 감싼 시각과 괄호로 끝나는 곡: %s', (text, expected) => {
    expect(line(text)).toEqual(expected);
  });

  it('같은 시각을 두 번 적어도 아티스트에 시각이 남지 않는다', () => {
    expect(line('0:00 0:00 Muse Petal - Lovely Mystery')).toEqual([0, 'Muse Petal', 'Lovely Mystery']);
  });

  it('번호 목록은 시각 없이 읽는다', () => {
    expect(line('1. 아이유 - 밤편지')).toEqual([null, '아이유', '밤편지']);
    expect(line('12) 아이유 - 밤편지')).toEqual([null, '아이유', '밤편지']);
  });

  it('시각 뒤의 트랙 번호는 지운다', () => {
    expect(line('00:00 01. 아이유 - 밤편지')).toEqual([0, '아이유', '밤편지']);
  });
});

describe('parseLine: 꾸밈 제거', () => {
  it.each<[string, Expected]>([
    ['▶ 00:00 아이유 - 밤편지', [0, '아이유', '밤편지']],
    ['🎵 00:00 아이유 - 밤편지', [0, '아이유', '밤편지']],
    ['00:00 ♪ 아이유 - 밤편지', [0, '아이유', '밤편지']],
    ['00:00 [ 시차 - 우원재 ]', [0, '시차', '우원재']],
    ['00:00 「아이유 - 밤편지」', [0, '아이유', '밤편지']],
    ['00:00 "아이유 - 밤편지"', [0, '아이유', '밤편지']],
    ['00:00 나의 사춘기에게 - 볼빨간사춘기 [220603 방송]', [0, '나의 사춘기에게', '볼빨간사춘기']],
    ['00:00 아이유 - 밤편지 [MV] [Live]', [0, '아이유', '밤편지']],
    ['００：００ 아이유 － 밤편지', [0, '아이유', '밤편지']],
  ])('%s', (text, expected) => {
    expect(line(text)).toEqual(expected);
  });

  it('곡 이름 안의 괄호는 남긴다', () => {
    expect(line('02:31 IVE(아이브) - All Night(Feat. Saweetie)')).toEqual([
      151,
      'IVE(아이브)',
      'All Night(Feat. Saweetie)',
    ]);
    expect(line('00:00 (여자)아이들 - (Feat. 누구) 곡')).toEqual([0, '(여자)아이들', '(Feat. 누구) 곡']);
  });
});

describe('parseLine: 곡이 아닌 줄', () => {
  it.each([
    '',
    '   ',
    '구독과 좋아요 부탁드려요',
    '00:00 intro',
    '00:00 Intro / Outro',
    '0:00 플레이리스트',
    '00:00 ✨✨✨',
    '(24:22~24:48 ending)',
    '(00:00~00:13 intro)',
    '#플레이리스트 #새벽감성',
  ])('%j', (text) => {
    expect(parseLine(text)).toBeNull();
  });
});

describe('splitArtistTitle', () => {
  it.each<[string, { artist: string | null; title: string }]>([
    ['아이유 - 밤편지', { artist: '아이유', title: '밤편지' }],
    ['아이유 – 밤편지', { artist: '아이유', title: '밤편지' }],
    ['아이유 ㅡ 밤편지', { artist: '아이유', title: '밤편지' }],
    ['아이유 | 밤편지', { artist: '아이유', title: '밤편지' }],
    ['Jay-Z - Empire State of Mind', { artist: 'Jay-Z', title: 'Empire State of Mind' }],
    ['아이유-밤편지', { artist: '아이유', title: '밤편지' }],
    ['G-DRAGON-삐딱하게', { artist: 'G-DRAGON', title: '삐딱하게' }],
    ['I-LAND2 : N/a-IWALY', { artist: 'I-LAND2 : N/a', title: 'IWALY' }],
    ['밤편지 / 아이유', { artist: '아이유', title: '밤편지' }],
    ['스킵 / スキップ / Skip', { artist: null, title: '스킵' }],
    ['AC/DC', { artist: null, title: 'AC/DC' }],
    ['Shared Earphones', { artist: null, title: 'Shared Earphones' }],
  ])('%s', (info, expected) => {
    expect(splitArtistTitle(info)).toEqual(expected);
  });
});

describe('parseTrackList', () => {
  it('곡 줄이 3줄보다 적으면 곡 목록으로 보지 않는다', () => {
    expect(parseTrackList('3:21 여기 좋음\n5:00 이 부분 최고')).toBeNull();
    expect(parseTrackList(null)).toBeNull();
    expect(parseTrackList('')).toBeNull();
  });

  it('같은 줄을 두 번 적은 목록은 한 번만 센다 (대소문자 무시)', () => {
    const text = ['0:00 A - a', '3:00 B - b', '6:00 C - c', '0:00 A - a', '3:00 b - B'].join('\n');
    expect(parseTrackList(text)?.map((track) => track.title)).toEqual(['a', 'b', 'c']);
  });

  it('같은 곡이라도 시각이 다르면 따로 센다', () => {
    const text = ['0:00 A - a', '3:00 B - b', '6:00 A - a'].join('\n');
    expect(parseTrackList(text)).toHaveLength(3);
  });

  it('원문 줄을 rawText로 남긴다', () => {
    const tracks = parseTrackList('▶ 0:00 A - a\n3:00 B - b\n6:00 C - c');
    expect(tracks?.[0]?.rawText).toBe('▶ 0:00 A - a');
  });

  it(`최대 ${MAX_TRACKS}곡까지만 읽는다`, () => {
    const timestamp = (i: number) => `${Math.floor(i / 60)}:${String(i % 60).padStart(2, '0')}:00`;
    const text = Array.from(
      { length: MAX_TRACKS + 50 },
      (_, i) => `${timestamp(i)} artist ${i} - title ${i}`,
    ).join('\n');
    expect(parseTrackList(text)).toHaveLength(MAX_TRACKS);
  });
});

/**
 * 실제 영상 설명란·댓글. 줄 단위 사례만으로는 놓치는 조합(머리말, 해시태그, 여러 언어 표기 등)을 잡는다.
 * 기대값은 사람이 원문과 대조해 확인한 값이다. [첫 곡, 마지막 곡]
 */
describe('parseTrackList: 실제 곡 목록', () => {
  const fixtures: [file: string, count: number, first: Expected, last: Expected][] = [
    ['comment-EcP-scFCVPw', 6, [1, 'Cheek To Cheek', 'Louis Armstrong'], [997, 'My Way', 'Frank Sinatra']],
    ['comment-RQ9Wf1mmfL0', 11, [0, 'organ variation', 'hans zimmer'], [2076, 'Murph', 'hans zimmer']],
    [
      'desc--R0UYHS8A_A',
      13,
      [0, 'Cosmic Koala x Lucid Keys x Paul Indigo', 'The Player'],
      [1560, 'jaackson x lofty x whilst', 'moonbeams'],
    ],
    ['desc-186THrIzQFQ', 18, [0, 'ptr.', 'lost'], [2595, 'phlocalyst, ruck p', 'coastal view']],
    ['desc-3XeSSNs_2pQ', 6, [0, '리도어', '영원은 그렇듯'], [1181, 'wave to earth', '사랑으로']],
    ['desc-Ao45aVX61qw', 13, [0, null, 'スキップ'], [24336, null, '溺愛']],
    ['desc-BoW3OHT6g0s', 19, [0, 'CHEMISTRY', 'PIECES OF A DREAM'], [2639, '星野源', 'アイデア']],
    [
      'desc-EniIrzPISx4',
      34,
      [0, 'Muse Petal', 'Lovely Mystery'],
      [6231, 'Jeremy Passion, Jesse Barrera', 'Pretend'],
    ],
    ['desc-FOJVjNaY6nM', 8, [0, 'izna', 'Racecar'], [1305, 'BLACKPINK', 'Lovesick Girls']],
    ['desc-HbBjHIwtjlI', 14, [0, '나의 사춘기에게', '볼빨간사춘기'], [3421, '걱정말아요 그대', '이적']],
    ['desc-TK3Jf6IY8v0', 24, [0, 'First Love', '宇多田ヒカル'], [3519, 'TSUNAMI', 'サザンオールスターズ']],
    ['desc-cAmnZ14zoGo', 8, [0, 'izna(이즈나)', 'Racecar'], [1217, 'KiiiKiii(키키)', 'DANCING ALONE']],
    // cAmn의 "17:17 I-LAND2 : N/a-IWALY"(붙여 쓴 대시)는 아래 '곡 중간의 특이한 줄'에서 확인
    ['desc-hgBHLdWayus', 15, [0, '시차', '우원재'], [2886, '너가 최고야', 'YS Block']],
    ['desc-mEhdFDS_pOs', 18, [0, null, 'Shared Earphones'], [3208, null, 'Replay']],
    ['desc-mLB532Iq2Ac', 10, [0, null, 'オーディション'], [1589, null, 'ダークマター']],
    ['desc-vQmcplmmpKw', 17, [1, null, 'The Morning Coffee Ritual'], [3481, null, 'The Midnight Baker']],
    ['desc-x-kl7fzEmaY', 12, [0, null, '충돌 (Collision)'], [2229, null, 'Deep end']],
  ];

  const read = (file: string) =>
    parseTrackList(readFileSync(new URL(`../fixtures/tracklists/${file}.txt`, import.meta.url), 'utf8')) ??
    [];
  const summarize = (track: { startSec: number | null; artist: string | null; title: string } | undefined) =>
    track && [track.startSec, track.artist, track.title];

  it.each(fixtures)('%s', (file, count, first, last) => {
    const tracks = read(file);
    expect(tracks).toHaveLength(count);
    expect(summarize(tracks[0])).toEqual(first);
    expect(summarize(tracks.at(-1))).toEqual(last);
  });

  it('곡 중간의 특이한 줄', () => {
    expect(summarize(read('desc-FOJVjNaY6nM')[1])).toEqual([150, 'I-LAND2 : N/a', 'IWALY']);
    expect(summarize(read('desc-cAmnZ14zoGo')[6])).toEqual([1037, 'I-LAND2 : N/a', 'IWALY']);
    expect(summarize(read('desc-TK3Jf6IY8v0')[2])).toEqual([
      263,
      'あなたに逢いたくて~Missing You~',
      '松田聖子',
    ]);
    expect(summarize(read('desc-hgBHLdWayus')[8])).toEqual([1692, '자니', '프라이머리']);
  });
});
