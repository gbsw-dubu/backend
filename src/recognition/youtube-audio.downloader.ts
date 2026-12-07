import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { RecognitionError } from './recognition.client.js';

const execFileAsync = promisify(execFile);

/** 음원 인식에는 음질이 필요 없다. 50분 영상이 약 26MB(Opus 약 70kbps), 16초 걸렸다(2026-12 실측). */
const FORMAT = 'bestaudio[abr<=80]/bestaudio';
/** 이보다 긴 영상은 내려받지 않는다. AudD 요청 수 한도(MAX_CHUNKS)와 맞춘 값. */
export const MAX_VIDEO_SEC = 3 * 60 * 60;
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
/** 서버는 scripts/install-yt-dlp.sh가 받은 bin/yt-dlp를, 개발 환경은 PATH의 yt-dlp를 쓴다. */
const YT_DLP = existsSync('bin/yt-dlp') ? resolve('bin/yt-dlp') : 'yt-dlp';

export interface AudioFile {
  path: string;
  remove(): Promise<void>;
}

export interface AudioDownloader {
  download(videoId: string): Promise<AudioFile>;
}

/**
 * yt-dlp로 YouTube 영상의 음원만 임시 폴더에 내려받는다. 서버에 yt-dlp가 설치되어 있어야 한다.
 * YouTube 약관은 다운로드를 허용하지 않고, 클라우드 서버 IP는 봇으로 막히기 쉽다.
 */
export class YtDlpAudioDownloader implements AudioDownloader {
  async download(videoId: string): Promise<AudioFile> {
    const dir = await mkdtemp(join(tmpdir(), 'dubu-audio-'));
    const remove = () => rm(dir, { recursive: true, force: true });

    try {
      const { stdout } = await execFileAsync(
        YT_DLP,
        [
          // YouTube의 JS 검증을 풀 런타임. 이 서버를 돌리는 Node를 그대로 쓴다.
          '--js-runtimes',
          `node:${process.execPath}`,
          '--no-playlist',
          '--quiet',
          '--no-warnings',
          '--no-progress',
          '--match-filter',
          `duration <= ${MAX_VIDEO_SEC}`,
          '--format',
          FORMAT,
          '--output',
          join(dir, '%(id)s.%(ext)s'),
          '--print',
          'after_move:filepath',
          '--',
          `https://www.youtube.com/watch?v=${videoId}`,
        ],
        { timeout: DOWNLOAD_TIMEOUT_MS },
      );
      const path = stdout.trim().split('\n').at(-1);
      // --match-filter에 걸리면 오류 없이 아무것도 받지 않는다.
      if (!path)
        throw new RecognitionError(`영상이 ${MAX_VIDEO_SEC / 3600}시간보다 길어 음원 인식을 하지 않습니다.`);
      return { path, remove };
    } catch (error) {
      await remove();
      if (error instanceof RecognitionError) throw error;
      throw new RecognitionError(`영상 음원을 내려받지 못했습니다: ${describe(error)}`);
    }
  }
}

function describe(error: unknown): string {
  const { code, stderr, message } = error as { code?: string; stderr?: string; message?: string };
  if (code === 'ENOENT') return 'yt-dlp가 설치되어 있지 않습니다.';
  return (stderr?.trim() || message || String(error)).slice(0, 300);
}
