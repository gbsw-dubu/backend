import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma CLI는 .env를 자동으로 읽지 않는다. 이미 설정된 환경 변수는 덮어쓰지 않는다.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // 설치 단계(prisma generate)는 .env 없이도 돌아야 한다. 주소가 없으면 기본 SQLite 파일을 쓴다.
  datasource: { url: process.env.DATABASE_URL ?? 'file:./dubu.db' },
});
