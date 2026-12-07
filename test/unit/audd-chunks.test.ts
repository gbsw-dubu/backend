import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type AuddChunk, mergeChunks } from '../../src/recognition/audd-chunks.js';

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/audd/hgBHLdWayus.json', import.meta.url), 'utf8'),
) as { result: AuddChunk[] };

describe('mergeChunks', () => {
  it('실제 AudD 응답에서 영상의 15곡을 순서대로 뽑는다', () => {
    const songs = mergeChunks(fixture.result);

    expect(songs.map((song) => [song.artists[0], song.title, song.offsetSec])).toEqual([
      ['Woo', 'We Are', 0],
      ['Zico', 'Actually', 240],
      ['Primary', '? (물음표) (feat. 최자 of 다이나믹듀오, Zion.T)', 420],
      ['Beenzino', 'Aqua Man', 600],
      ['GongGongGoo009', 'Walk', 840],
      ['george', 'Boat', 1080],
      ['Loco', 'It Takes Time (Feat. Colde)', 1260],
      ['HAON', 'Bar Code (Prod. GroovyRoom)', 1500],
      ['Dynamic Duo', '자니 (feat. Dynamicduo)', 1740],
      ['Changmo', 'METEOR', 1920],
      ['Layone', 'Slow Heartbeat (feat. Ja Mezz)', 2160],
      ['Mc Mong', 'Scandal (feat.The channels)', 2280],
      ['Lil tachi', 'Snow', 2520],
      ['Zion.T', 'No Make Up', 2700],
      ['YS Block', 'U Da Best', 2880],
    ]);
    expect(songs.every((song) => song.searchLocale === 'en' && song.spotifyTrackId === null)).toBe(true);
  });

  it('한 조각에만 잡힌 곡은 버린다', () => {
    const songs = mergeChunks([
      { offset: '00:00', songs: [{ artist: 'A', title: 'Noise' }] },
      { offset: '01:00', songs: [{ artist: 'B', title: 'Real' }] },
      { offset: '02:00', songs: [{ artist: 'B', title: 'Real' }] },
    ]);

    expect(songs.map((song) => song.title)).toEqual(['Real']);
    expect(songs[0]?.offsetSec).toBe(60);
  });

  it('늘 먼저 나온 곡과 같은 조각에서만 잡힌 다른 이름은 같은 곡으로 본다', () => {
    const chunk = (offset: string) => ({
      offset,
      songs: [
        { artist: 'Dynamic Duo', title: '자니' },
        { artist: 'Primary', title: 'Johnny' },
      ],
    });

    expect(mergeChunks([chunk('00:00'), chunk('01:00')]).map((song) => song.title)).toEqual(['자니']);
  });

  it('조각이 없으면 빈 목록이다', () => {
    expect(mergeChunks([])).toEqual([]);
  });
});
