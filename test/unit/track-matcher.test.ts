import { describe, expect, it, vi } from 'vitest';
import {
  findBestMatch,
  type SearchQuery,
  splitArtists,
  type TrackCandidate,
} from '../../src/track/track-matcher.js';

function candidate(name: string, artists: string[]): TrackCandidate {
  const id = `${artists.join('_')}_${name}`.replace(/\W/g, '');
  return { id, uri: `spotify:track:${id}`, name, artists, url: `https://open.spotify.com/track/${id}` };
}

/** (제목, 첫 아티스트) 조합마다 정해 둔 검색 결과를 돌려주는 가짜 검색 */
function fakeSearch(results: Record<string, TrackCandidate[]>) {
  return vi.fn(async ({ title, artist }: SearchQuery) => results[`${title}|${artist ?? ''}`] ?? []);
}

describe('findBestMatch', () => {
  it('아티스트 - 제목 순서면 그대로 찾는다', async () => {
    const search = fakeSearch({ '밤편지|아이유': [candidate('밤편지', ['아이유'])] });
    const match = await findBestMatch(search, { title: '밤편지', artist: '아이유' });

    expect(match).toMatchObject({ candidate: { name: '밤편지' }, swapped: false });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('제목 - 아티스트 순서로 적혀 있으면 뒤집어 찾고 swapped로 알린다', async () => {
    // 파서는 "시차 - 우원재"를 아티스트=시차, 제목=우원재로 읽는다.
    const search = fakeSearch({ '시차|우원재': [candidate('시차', ['우원재'])] });
    const match = await findBestMatch(search, { title: '우원재', artist: '시차' });

    expect(match).toMatchObject({ candidate: { name: '시차', artists: ['우원재'] }, swapped: true });
  });

  it('아티스트로 못 찾으면 제목만으로 찾는다', async () => {
    const search = fakeSearch({ 'Hype Boy|': [candidate('Hype Boy', ['NewJeans'])] });
    const match = await findBestMatch(search, { title: 'Hype Boy', artist: '뉴진스' });

    expect(match).toMatchObject({ candidate: { name: 'Hype Boy' }, swapped: false });
    expect(search).toHaveBeenCalledTimes(3);
  });

  it('allowSwap이 false면 뒤집어서 찾지 않는다', async () => {
    const search = fakeSearch({ '시차|우원재': [candidate('시차', ['우원재'])] });
    const match = await findBestMatch(search, { title: '우원재', artist: '시차' }, { allowSwap: false });

    expect(match).toBeNull();
    expect(search).toHaveBeenCalledTimes(2);
    expect(search).not.toHaveBeenCalledWith({ title: '시차', artist: '우원재' });
  });

  it('제목이 비슷하지 않으면 매칭하지 않는다', async () => {
    const search = fakeSearch({ '밤편지|아이유': [candidate('Blueming', ['아이유'])] });
    expect(await findBestMatch(search, { title: '밤편지', artist: '아이유' })).toBeNull();
  });

  it('원곡보다 반주·커버 버전에 낮은 점수를 준다', async () => {
    const search = fakeSearch({
      '자니|프라이머리': [
        candidate('자니 (Instrumental)', ['프라이머리']),
        candidate('자니', ['프라이머리', 'Dynamic Duo']),
      ],
    });
    const match = await findBestMatch(search, { title: '자니', artist: '프라이머리' });
    expect(match?.candidate.name).toBe('자니');
  });

  it('찾는 곡 자체가 반주 버전이면 깎지 않는다', async () => {
    const search = fakeSearch({
      '자니 Instrumental|프라이머리': [candidate('자니 Instrumental', ['프라이머리'])],
    });
    const match = await findBestMatch(search, { title: '자니 Instrumental', artist: '프라이머리' });
    expect(match?.candidate.name).toBe('자니 Instrumental');
  });

  it('여러 명 적힌 아티스트는 첫 번째로 검색하고 전원과 비교한다', async () => {
    const search = fakeSearch({ '바코드|빈첸': [candidate('바코드', ['김하온', '빈첸'])] });
    const match = await findBestMatch(search, { title: '바코드', artist: '빈첸, 김하온' });

    expect(search).toHaveBeenCalledWith({ title: '바코드', artist: '빈첸' });
    expect(match?.candidate.name).toBe('바코드');
  });

  it('requireArtist면 제목이 같아도 아티스트가 다른 곡은 받지 않는다', async () => {
    const search = fakeSearch({
      'Rusty Sky|matryoshka': [candidate('Rusty Sky', ['r300k'])],
      'Rusty Sky|': [candidate('Rusty Sky', ['r300k'])],
    });
    const track = { title: 'Rusty Sky', artist: 'matryoshka' };

    expect(await findBestMatch(search, track)).not.toBeNull();
    expect(await findBestMatch(search, track, { requireArtist: true })).toBeNull();
  });

  it('requireArtist여도 이름 순서만 다른 아티스트는 받는다', async () => {
    const search = fakeSearch({ 'Kyojin|Hiroyuki Sawano': [candidate('Kyojin', ['Sawano Hiroyuki'])] });
    const match = await findBestMatch(
      search,
      { title: 'Kyojin', artist: 'Hiroyuki Sawano' },
      { requireArtist: true },
    );

    expect(match?.candidate.artists).toEqual(['Sawano Hiroyuki']);
  });

  it('검색어에서 끝의 [태그]를 뺀다', async () => {
    const search = fakeSearch({
      '나의 사춘기에게|볼빨간사춘기': [candidate('나의 사춘기에게', ['볼빨간사춘기'])],
    });
    await findBestMatch(search, { title: '나의 사춘기에게 [220603 방송]', artist: '볼빨간사춘기' });
    expect(search).toHaveBeenCalledWith({ title: '나의 사춘기에게', artist: '볼빨간사춘기' });
  });
});

describe('splitArtists', () => {
  it.each([
    ['아이유', ['아이유']],
    ['빈첸, 김하온', ['빈첸', '김하온']],
    ['Cosmic Koala x Lucid Keys x Paul Indigo', ['Cosmic Koala', 'Lucid Keys', 'Paul Indigo']],
    ['A & B', ['A', 'B']],
    ['A feat. B', ['A', 'B']],
    ['A ft B', ['A', 'B']],
    ['A / B', ['A', 'B']],
  ])('%s', (artist, expected) => {
    expect(splitArtists(artist)).toEqual(expected);
  });
});
