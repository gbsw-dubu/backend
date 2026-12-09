import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecognitionError } from '../../src/recognition/recognition.client.js';
import { YtDlpAudioDownloader } from '../../src/recognition/youtube-audio.downloader.js';

// yt-dlp를 실제로 돌리지 않는다. --output 경로에 파일을 만들고 duration·filepath를 출력하는 것처럼 흉내 낸다.
const ytDlp = vi.hoisted(() => ({ run: async (_args: string[]): Promise<{ stdout: string }> => ({ stdout: '' }) }));
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const execFile = Object.assign(() => undefined, {
    [promisify.custom]: (_cmd: string, args: string[]) => ytDlp.run(args),
  });
  return { ...actual, execFile };
});

describe('YtDlpAudioDownloader', () => {
  let root: string;
  let workDir: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'dubu-downloader-test-'));
    workDir = join(root, 'audio');
    ytDlp.run = async (args) => {
      const path = String(args[args.indexOf('--output') + 1]).replace('%(id)s.%(ext)s', 'abc.webm');
      await writeFile(path, 'audio');
      return { stdout: `125\n${path}\n` };
    };
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('만들 때 작업 폴더에 남아 있던 파일을 지운다', async () => {
    await mkdir(join(workDir, 'dubu-audio-old'), { recursive: true });
    await writeFile(join(workDir, 'dubu-audio-old', 'left.webm'), 'audio');

    new YtDlpAudioDownloader(workDir);

    expect(existsSync(workDir)).toBe(false);
  });

  it('작업 폴더 아래에 받고, remove하면 그 임시 폴더만 지운다', async () => {
    const downloader = new YtDlpAudioDownloader(workDir);

    const audio = await downloader.download('abc');

    expect(audio.path.startsWith(join(workDir, 'dubu-audio-'))).toBe(true);
    expect(audio.durationSec).toBe(125);
    expect(existsSync(audio.path)).toBe(true);

    await audio.remove();
    expect(await readdir(workDir)).toEqual([]);
  });

  it('받다가 실패하면 임시 폴더를 지우고 RecognitionError를 던진다', async () => {
    ytDlp.run = async () => {
      throw Object.assign(new Error('failed'), { stderr: 'ERROR: unable to write data: [Errno 28] No space left on device' });
    };
    const downloader = new YtDlpAudioDownloader(workDir);

    await expect(downloader.download('abc')).rejects.toThrow(RecognitionError);
    expect(await readdir(workDir)).toEqual([]);
  });
});
