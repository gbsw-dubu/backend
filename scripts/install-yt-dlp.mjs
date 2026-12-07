// 서버(Linux)에 yt-dlp가 없으면 공식 단일 실행 파일을 bin/yt-dlp로 받는다. 파이썬이 필요 없다.
// macOS 개발 환경은 brew install yt-dlp를 쓰므로 건너뛴다. 받지 못해도 빌드는 계속한다(음원 인식만 실패).
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';

const hasYtDlp = () => {
  try {
    execFileSync('yt-dlp', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

if (process.platform === 'linux' && !hasYtDlp()) {
  const arch = { x64: 'linux', arm64: 'linux_aarch64' }[process.arch];
  const isMusl = !process.report.getReport().header.glibcVersionRuntime;
  const asset = arch && `yt-dlp_${isMusl ? arch.replace('linux', 'musllinux') : arch}`;

  try {
    if (!asset) throw new Error(`지원하지 않는 CPU ${process.arch}`);
    const response = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    mkdirSync('bin', { recursive: true });
    writeFileSync('bin/yt-dlp.tmp', Buffer.from(await response.arrayBuffer()));
    chmodSync('bin/yt-dlp.tmp', 0o755);
    renameSync('bin/yt-dlp.tmp', 'bin/yt-dlp');
    console.log(`yt-dlp ${execFileSync('bin/yt-dlp', ['--version']).toString().trim()} (${asset})`);
  } catch (error) {
    console.warn(`yt-dlp를 받지 못했습니다. 음원 인식 없이 동작합니다: ${error.message}`);
  }
}
