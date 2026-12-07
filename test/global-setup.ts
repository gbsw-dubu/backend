import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';

/** 테스트 DB(SQLite 파일)를 비우고 마이그레이션을 적용한다. */
export default function setup(): void {
  const databaseUrl = process.env.TEST_DATABASE_URL ?? 'file:./test.db';
  rmSync(databaseUrl.replace(/^file:/, ''), { force: true });
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });
}
