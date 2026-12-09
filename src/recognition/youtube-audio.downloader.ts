import { execFile } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { countApiUsage } from '../common/http/api-usage.js';
import { RecognitionError } from './recognition.client.js';

const execFileAsync = promisify(execFile);

/** 음원 인식에는 음질이 필요 없다. 50분 영상이 약 26MB(Opus 약 70kbps), 16초 걸렸다(2026-12 실측). */
const FORMAT = 'bestaudio[abr<=80]/bestaudio';
/** 이보다 긴 영상은 내려받지 않는다. AudD 요청 수 한도(MAX_CHUNKS)와 맞춘 값. */
export const MAX_VIDEO_SEC = 3 * 60 * 60;
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
/** 서버는 scripts/install-yt-dlp.mjs가 받은 bin/yt-dlp를, 개발 환경은 PATH의 yt-dlp를 쓴다. */
const YT_DLP = existsSync('bin/yt-dlp') ? resolve('bin/yt-dlp') : 'yt-dlp';
/**
 * YouTube는 데이터센터 IP의 다운로드를 "봇 확인"으로 막는다. 로그인된 브라우저에서 내보낸 쿠키 파일(Netscape 형식)이
 * 있으면 그 쿠키로 받는다. 서버를 다시 띄우지 않아도 파일을 올리거나 바꾸면 다음 요청부터 쓴다.
 */
const COOKIES_FILE = resolve('youtube-cookies.txt');
/**
 * 음원을 받는 폴더. 서버의 /tmp는 100MB tmpfs라 1~2시간 영상이 "No space left on device"로 실패했다(2026-12).
 * 앱 폴더 디스크는 재시작해도 비워지지 않으므로, 받는 도중 재시작돼 남은 파일은 서버가 뜰 때 지운다.
 */
const WORK_DIR = resolve('.tmp/audio');

export interface AudioFile {
  path: string;
  durationSec: number;
  remove(): Promise<void>;
}

export interface AudioDownloader {
  download(videoId: string): Promise<AudioFile>;
}

/**
 * yt-dlp로 YouTube 영상의 음원만 작업 폴더 아래 임시 폴더에 내려받는다. 서버에 yt-dlp가 설치되어 있어야 한다.
 * YouTube 약관은 다운로드를 허용하지 않고, 클라우드 서버 IP는 봇으로 막히기 쉽다.
 */
export class YtDlpAudioDownloader implements AudioDownloader {
  constructor(private readonly workDir = WORK_DIR) {
    rmSync(workDir, { recursive: true, force: true });
  }

  async download(videoId: string): Promise<AudioFile> {
    await mkdir(this.workDir, { recursive: true });
    const dir = await mkdtemp(join(this.workDir, 'dubu-audio-'));
    const remove = () => rm(dir, { recursive: true, force: true });

    try {
      countApiUsage('youtubeDownload');
      const { stdout } = await execFileAsync(
        YT_DLP,
        [
          // YouTube의 JS 검증을 풀 런타임. 이 서버를 돌리는 Node를 그대로 쓴다.
          '--js-runtimes',
          `node:${process.execPath}`,
          ...(existsSync(COOKIES_FILE) ? ['--cookies', COOKIES_FILE] : []),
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
          'after_move:duration',
          '--print',
          'after_move:filepath',
          '--',
          `https://www.youtube.com/watch?v=${videoId}`,
        ],
        { timeout: DOWNLOAD_TIMEOUT_MS },
      );
      const [duration, path] = stdout.trim().split('\n').slice(-2);
      // --match-filter에 걸리면 오류 없이 아무것도 받지 않는다.
      if (!path)
        throw new RecognitionError(`영상이 ${MAX_VIDEO_SEC / 3600}시간보다 길어 음원 인식을 하지 않습니다.`);
      return { path, durationSec: Number(duration) || 0, remove };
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
  if (stderr && /confirm you.re not a bot/.test(stderr)) {
    return existsSync(COOKIES_FILE)
      ? 'YouTube가 봇으로 막았습니다. youtube-cookies.txt가 만료됐을 수 있으니 새로 내보내 올려 주세요.'
      : 'YouTube가 봇으로 막았습니다. 로그인된 브라우저의 쿠키를 youtube-cookies.txt로 올려 주세요.';
  }
  return (stderr?.trim() || message || String(error)).slice(0, 300);
}
