import { execFileSync } from 'node:child_process';

/** 테스트 DB에 마이그레이션을 적용한다. (DB 생성 권한은 docker/mysql-init 참고) */
export default function setup(): void {
  const databaseUrl = process.env.TEST_DATABASE_URL ?? 'mysql://dubu:dubu@localhost:3306/dubu_test';
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });
}
