# dubu 백엔드 개발 계획 (v0.1 명세 기준)

- 대상: `YouTube 플리 → Spotify 변환 API` 명세서 v0.1 초안 (2026-12-07)
- 범위: Express + MySQL 백엔드. Flutter 앱은 범위 밖(명세의 응답 계약만 보장)
- 작성 목적: 구현 착수 전 합의용. 이 문서가 승인되면 M0부터 코드를 쓴다.

---

## 0. 한 장 요약

| 항목 | 결정 |
| --- | --- |
| 언어/런타임 | TypeScript 5.9 + Node 24 (ESM) |
| 웹 | Express 5.3 |
| DB | MySQL 8.4 (Docker), Prisma 7.10 + `@prisma/adapter-mariadb` |
| 프로세스 | `api` 1개 + `worker` 1개 (같은 코드베이스, 엔트리만 다름) |
| 큐 | 별도 브로커 없이 DB 테이블 + `FOR UPDATE SKIP LOCKED` + lease |
| 중복 제거 | `Conversion.dedupKey`(nullable, UNIQUE) = videoId |
| 외부 연동 | 포트/어댑터. `*_DRIVER=mock|real` 로 키 없는 API만 목킹 |
| 검증 | zod (요청) + 자체 URL 정규화기 |
| 테스트 | vitest + supertest, 실제 MySQL 컨테이너 사용 |
| 예상 공수 | 약 9~12일 (1인 기준, 실측 스파이크 포함) |

---

## 1. 전제와 범위

### 1.1 확정된 것
- 명세 v0.1의 엔드포인트 2개(`POST /conversions`, `GET /conversions/{id}`) + `GET /health`를 구현한다.
- v0.1에서는 ACRCloud 콜백(`POST /internal/acrcloud/callback`)을 만들지 않는다. 결과는 워커가 폴링한다.
- 인증 없음. IP 기준 요청 제한만 둔다.
- 응답은 항상 UTF-8 JSON, 필드명 camelCase, 시간은 ISO 8601 UTC(`...Z`).

### 1.2 이번 범위에서 뺀 것
- Flutter 앱, 관리자 페이지, 사용자 계정.
- 못 찾은 곡 수정(`PATCH .../tracks/{position}`) — 명세의 미결 사항이라 v0.2 후보로 남긴다.
- 다중 인스턴스 수평 확장(설계는 열어두되 검증하지 않음).
- Spotify 외 음원 서비스, 다국어 응답 메시지.

### 1.3 개발 환경 현황
- Node v24.21.0 / npm 11.19.0 확인.
- Docker Desktop 설치됨, 현재 **미실행** → MySQL 컨테이너는 `open -a Docker` 후 기동.
- 로컬 `mysql`/`mariadb` 바이너리 없음 → DB는 컨테이너만 사용.
- 기존 `package.json`은 CommonJS + `main: index.js` + express/nodemon만 있는 상태 → ESM/TS로 개조 필요(14장 M0).

---

## 2. 기술 결정과 근거

| # | 결정 | 대안 | 근거 |
| --- | --- | --- | --- |
| D1 | TypeScript **5.9.3** | TS 7.0.2(네이티브 포팅) | Prisma 7 공식 권장이 5.9.x. TS7은 신규 런타임이라 툴체인 리스크를 v0.1에 끌고 오지 않는다. |
| D2 | ESM(`"type":"module"`) | CJS | Prisma 7의 `prisma-client` 생성기는 ESM/CJS 둘 다 되지만, 생성 코드가 `import.meta.url`을 쓰므로 ESM이 자연스럽다. `moduleFormat: "esm"`으로 고정. |
| D3 | Prisma **7.10.1** + driver adapter(`@prisma/adapter-mariadb`) | Prisma 8 RC, raw SQL | 8은 RC(`8.0.0-rc.40`). 7은 Rust 쿼리 엔진이 없어져 배포가 가볍고, 어댑터가 사실상 필수라 `mariadb` 드라이버를 쓴다. |
| D4 | Prisma Client 출력을 `src/generated/prisma`로 | `node_modules` 기본 경로, 프로젝트 루트 `generated/` | 7은 `output`이 **필수**. `src` 밖에 두면 `tsconfig.build.json`의 `rootDir: src`와 충돌해 빌드가 깨진다(실측 확인). |
| D5 | 큐를 DB로 | BullMQ/Redis | 작업량이 적고(하루 수천), 이미 MySQL이 있다. 상태 머신과 큐를 한 테이블에 두면 "재시작 후 복구"가 단순해진다. |
| D6 | API/워커 프로세스 분리 | 한 프로세스에서 `setImmediate` | 명세가 "응답 먼저, 처리는 백그라운드"를 요구. API 재시작이 작업을 죽이지 않게 하고, 장시간 ACRCloud 폴링이 HTTP 이벤트 루프를 붙잡지 않게 한다. |
| D7 | `FOR UPDATE SKIP LOCKED` | 애플리케이션 레벨 락 | MySQL 8.0+ 지원. 워커 2개가 같은 작업을 집지 않는다. |
| D8 | 검증은 zod, 라우터 앞단 | express-validator | 타입 추론이 그대로 DTO로 이어져 보일러플레이트가 적다. |
| D9 | 로깅 pino (+pino-http) | winston | 구조화 로그, 저오버헤드. `conversionId`를 바인딩해 단계별 소요를 남긴다. |
| D10 | 레이트리밋 자체 구현(메모리) | express-rate-limit | 60줄 수준이고 IP+Retry-After 동작을 명세 그대로 맞추기 쉽다. 다중 인스턴스 시 Redis로 교체. |
| D11 | 상태 전이는 CAS(`updateMany where status=from`) | read-then-write | 워커 재시도/중복 실행 시 전이 충돌을 조용히 무시하지 않고 감지한다. |
| D12 | `dedupKey`는 nullable UNIQUE | videoId UNIQUE 전역 | 실패(retryable) 후 재요청을 허용해야 하는데 MySQL엔 부분 유니크 인덱스가 없다. NULL 다중 허용을 이용해 "지금 이 영상을 점유한 행"만 유일하게 만든다. |

### 2.1 설치할 패키지 (레지스트리에서 버전 확인 완료)

```
dependencies:     express@5.3.0  @prisma/client@7.10.1  @prisma/adapter-mariadb@7.10.1
                  mariadb@3.5.5  zod@4.6.7  pino@10.4.0  pino-http@11.0.0
                  dotenv@18.0.10  helmet@8.3.0
devDependencies:  typescript@5.9.3  prisma@7.10.1  tsx@4.23.15  vitest@5.1.2
                  supertest@7.3.2  @types/supertest@7.2.1  @types/express@5.0.6
                  @types/node@24.19.4  concurrently@10.1.0
                  eslint@10.16.0  typescript-eslint@8.74.0  prettier@3.10.2
```

- `typescript-eslint@8.74.0`의 peer는 `typescript >=4.8.4 <6.1.0`이라 **TS 5.9.3 선택과 정합**한다(TS 7을 골랐다면 린트가 깨졌다).
- eslint는 M0에서 `eslint.config.js`(flat config) + `typescript-eslint`의 `recommendedTypeChecked` 없이 `recommended`만 켠다. 타입 기반 룰은 빌드가 안정된 M2 이후에 켠다(초기 노이즈 감소).

- `dotenv`는 **앱 런타임이 아니라 `prisma.config.ts`와 스크립트용**이다(Prisma 7 생성 클라이언트는 `.env`를 자동으로 읽지 않는다). 앱은 `process.env`를 그대로 쓰고 `.env` 로드는 `src/index.ts`·`src/worker.ts` 첫 줄에서 `dotenv/config`를 import.
- `nodemon`은 `tsx watch`로 대체하고 제거한다.
- Prisma 7은 `prisma-client` 생성기를 쓰므로 `@prisma/client`는 **런타임만** 필요하고, import는 생성된 경로(`src/generated/prisma/client.js`)에서 한다.
- npm 11의 install-scripts 정책 때문에 `prisma`/`@prisma/engines` postinstall이 차단될 수 있다. 그 경우 `npm install-scripts approve prisma @prisma/engines` 또는 `npm i --foreground-scripts`를 쓴다(실측: 스크립트가 막혀도 `prisma generate`는 동작하지만, 안전하게 승인한다).
- npm 캐시 권한 문제(`~/.npm` 내 root 소유 파일)가 있어 설치 시 `npm --cache /tmp/npm-cache-dubu install` 같은 우회가 필요할 수 있다. 근본 해결은 `sudo chown -R 501:20 ~/.npm`(사용자 승인 필요).

### 2.2 툴체인 사전 검증 결과 (실측)

플랜을 쓰기 전에 `/tmp`의 임시 프로젝트에서 Prisma 7.10.1 조합을 실제로 돌려 확인했다:

| 확인 항목 | 결과 |
| --- | --- |
| `prisma generate` + `provider="prisma-client"` | ✅ `src/generated/prisma/{client,enums,models}.ts` 생성 |
| `moduleFormat="esm"` + `importFileExtension="js"` | ✅ 생성 코드가 `./enums.js` 형태로 import |
| `PrismaClient` + `new PrismaMariaDb({host,port,user,password,database,connectionLimit})` 타입체크 | ✅ `tsc --noEmit` 통과 |
| `tsc -p tsconfig.build.json`(rootDir=src) → `dist/` | ✅ 생성 클라이언트가 `src` 안에 있으면 정상 emit |
| 생성 클라이언트를 `dist`에서 런타임 import | ✅ `node -e "import('./dist/db.js')"` 성공 |
| 전체 스키마 초안 `prisma validate` | ✅ 통과 (enum은 **한 줄에 쓰면 안 되고 줄바꿈 필수** — 실측에서 걸림) |
| `migrate diff --script`로 DDL 추출 | ✅ `prisma.config.ts`에 `datasource.url`이 **있어야** 동작 |
| `migrate diff` 플래그 | 7에서는 `--to-schema` (구 `--to-schema-datamodel` 아님) |
| `new PrismaMariaDb("mysql://...")` 문자열 인자 | ✅ 지원. 어댑터가 내부에서 `protocol`을 `mysql:`→`mariadb:`로 바꿔 넘긴다(`rewriteConnectionString`) |
| `?connectionLimit=10` 쿼리 파라미터 | ✅ `mariadb`의 `PoolOptions`가 문자열을 파싱해 정수 변환까지 처리 |

이 검증 덕분에 M0에서 "Prisma 7이 안 붙는" 리스크는 이미 제거됐다. 남은 리스크는 MySQL 컨테이너 기동과 실제 마이그레이션 적용뿐이다.

---

## 3. 저장소 구조

```
backend/
├─ package.json                 # type: module, scripts
├─ tsconfig.json                # typecheck용 (src + test)
├─ tsconfig.build.json          # build용 (src만, rootDir=src)
├─ vitest.config.ts
├─ prisma.config.ts             # Prisma 7 설정(datasource url)
├─ docker-compose.yml           # mysql:8.4
├─ .env.example
├─ .gitignore
├─ README.md
├─ docs/PLAN.md                 # 이 문서
├─ prisma/
│  ├─ schema.prisma
│  └─ migrations/
├─ src/
│  ├─ index.ts                  # API 엔트리: 설정검증 → DB연결 → listen → graceful shutdown
│  ├─ worker.ts                 # 워커 엔트리: 설정검증 → loop 시작 → SIGTERM 시 현재 작업 완료 후 종료
│  ├─ app.ts                    # createApp(deps) — 테스트에서 어댑터/시계 주입
│  ├─ config/
│  │  ├─ env.ts                 # zod로 process.env 파싱. 누락 시 부팅 실패
│  │  └─ constants.ts           # POLL_MS, MAX_TRACKS, 임계값
│  ├─ http/
│  │  ├─ routes/conversions.ts
│  │  ├─ routes/health.ts
│  │  ├─ middleware/requestId.ts
│  │  ├─ middleware/rateLimit.ts
│  │  ├─ middleware/errorHandler.ts   # HttpError → 명세 에러 본문
│  │  └─ dto/conversionDto.ts         # DB row → Conversion JSON
│  ├─ domain/
│  │  ├─ status.ts              # 전이표, isTerminal, pollAfterMs
│  │  ├─ errors.ts              # JobErrorCode + retryable 표
│  │  └─ types.ts               # VideoInfo, ParsedTrack, SpotifyTrack …
│  ├─ lib/
│  │  ├─ youtubeUrl.ts          # URL → videoId 정규화 (순수 함수)
│  │  ├─ trackParser.ts         # 설명란/댓글 텍스트 → ParsedTrack[]
│  │  ├─ matcher.ts             # 후보 점수화
│  │  ├─ clock.ts               # now() 주입 (테스트용)
│  │  ├─ id.ts                  # randomUUID
│  │  ├─ logger.ts
│  │  └─ mutex.ts               # in-process async mutex (quota 직렬화)
│  ├─ db/
│  │  ├─ prisma.ts              # PrismaClient + mariadb 어댑터
│  │  ├─ conversions.repo.ts    # transition(), claimNext(), countCompleted() …
│  │  └─ tracks.repo.ts
│  ├─ services/
│  │  ├─ createConversion.ts    # POST 유스케이스(중복/캐시/실패캐시)
│  │  ├─ getConversion.ts
│  │  └─ playlistQuota.ts       # MAX_PLAYLISTS 정리
│  ├─ worker/
│  │  ├─ loop.ts                # claim → runConversion → 반복, 유휴 시 backoff
│  │  ├─ run.ts                 # 파이프라인 조립 + 단계별 예외 → FAILED 매핑
│  │  ├─ lease.ts               # heartbeat
│  │  ├─ reaper.ts              # 만료 lease 정리
│  │  └─ steps/{fetchYoutube,parse,recognize,match,createPlaylist}.ts
│  └─ adapters/
│     ├─ index.ts               # env에 따라 real/mock 선택
│     ├─ youtube/{types.ts,real.ts,mock.ts}
│     ├─ acrcloud/{types.ts,real.ts,mock.ts}
│     └─ spotify/{types.ts,real.ts,mock.ts,token.ts}
├─ scripts/
│  ├─ init-test-db.sql          # compose 최초 기동 시 dubu_test 스키마 생성
│  ├─ acrcloud-setup.ts         # 컨테이너 생성 + policy 설정 (1회 수동)
│  ├─ quota-check.ts            # Spotify 실제 개수 vs DB count 대조
│  └─ smoke-live.ts             # 실제 키로 1건 변환 (수동)
└─ test/
   ├─ setup.ts                  # env 고정, DB 연결 헬퍼, TRUNCATE
   ├─ unit/{youtubeUrl,trackParser,matcher,dto,status,rateLimit}.test.ts
   ├─ integration/{postConversions,getConversion,dedup,rateLimit,health}.test.ts
   ├─ worker/{pipeline,eviction,failures}.test.ts
   └─ fixtures/{youtube,acrcloud,spotify}/*.json
```

의존 방향: `http → services → db / adapters`, `worker → steps → db / adapters`. `lib`은 아무것도 import하지 않는다(순수 함수).

- `src/generated/prisma/`는 **git에 커밋하지 않는다**(`.gitignore`). `postinstall`과 `build` 전에 `prisma generate`를 돌린다. 파일이 없으면 타입체크가 실패하므로 CI 순서는 `npm ci → prisma generate → typecheck → test`다.
- `prisma.config.ts`는 루트에 두고 `migrations.path`를 명시한다(7의 기본값에 의존하지 않는다).
- `src/app.ts`는 `createApp({ prisma, clock, adapters, config })` 형태로 **의존성만 받는다**. `listen`은 `index.ts`에서만 호출하므로 supertest가 포트 없이 테스트할 수 있다.

### 3.1 툴체인 설정 (M0에서 그대로 사용)

`package.json` (핵심 부분):

```json
{
  "name": "dubu-backend",
  "private": true,
  "type": "module",
  "engines": { "node": ">=24" },
  "scripts": {
    "dev": "concurrently -n api,worker -c blue,magenta \"npm:dev:api\" \"npm:dev:worker\"",
    "dev:api": "tsx watch src/index.ts",
    "dev:worker": "tsx watch src/worker.ts",
    "build": "prisma generate && tsc -p tsconfig.build.json",
    "start:api": "node dist/index.js",
    "start:worker": "node dist/worker.js",
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "format": "prettier --write .",
    "test": "vitest run",
    "test:unit": "vitest run test/unit",
    "test:watch": "vitest",
    "db:migrate": "prisma migrate dev",
    "db:deploy": "prisma migrate deploy",
    "db:studio": "prisma studio",
    "db:reset": "prisma migrate reset --force",
    "ops:quota-check": "tsx scripts/quota-check.ts",
    "acrcloud:setup": "tsx scripts/acrcloud-setup.ts",
    "smoke:live": "tsx scripts/smoke-live.ts",
    "postinstall": "prisma generate"
  }
}
```

`tsconfig.json` (타입체크용, 테스트 포함):

```json
{
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "types": ["node"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "exactOptionalPropertyTypes": false,
    "verbatimModuleSyntax": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["src/**/*.ts", "test/**/*.ts", "prisma.config.ts", "vitest.config.ts"]
}
```

`tsconfig.build.json` (emit용, `src`만):

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": { "noEmit": false, "rootDir": "src", "outDir": "dist", "sourceMap": true },
  "include": ["src/**/*.ts"],
  "exclude": ["src/**/*.test.ts", "src/generated/**/*.test.ts"]
}
```

- `verbatimModuleSyntax: true`라서 타입만 가져올 때 `import type`을 써야 한다. 생성 코드가 `import * as`를 쓰므로 ESM에서 안전.
- `module: NodeNext` + `importFileExtension: "js"` 조합이 실측에서 통과했다. 생성 클라이언트를 `src` 안에 두는 이유가 여기 있다(`rootDir` 위반 방지).
- 테스트에서 `.ts` 확장자 import는 `vitest`가 처리하므로 tsconfig의 `allowImportingTsExtensions`는 켜지 않는다(빌드와 충돌).

`vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: false,
    environment: "node",
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
    fileParallelism: false,   // DB를 공유하는 통합 테스트의 TRUNCATE 충돌 방지
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
```

`fileParallelism: false`는 통합 테스트가 같은 스키마를 TRUNCATE하기 때문이다. 단위 테스트만 돌릴 때는 `vitest run test/unit`으로 병렬 실행해도 된다.


---

## 4. DB 설계

### 4.1 Prisma 스키마 (초안)

```prisma
generator client {
  provider            = "prisma-client"
  output              = "../src/generated/prisma"  // src 안이어야 build rootDir에 포함된다
  moduleFormat        = "esm"                      // ESM 프로젝트 필수
  importFileExtension = "js"                       // 생성 코드가 .js 확장자로 import
}

datasource db {
  provider = "mysql"
  // url은 prisma.config.ts에서 주입 (Prisma 7 방식)
}

enum ConversionStatus {
  QUEUED
  FETCHING_YOUTUBE
  PARSING
  RECOGNIZING
  MATCHING
  CREATING_PLAYLIST
  COMPLETED
  FAILED
}

enum TrackSource {
  DESCRIPTION
  COMMENT
  ACRCLOUD
}

enum MatchStatus {
  PENDING
  MATCHED
  NOT_FOUND
}

model Conversion {
  id       String           @id @default(uuid(4)) @db.Char(36)
  videoId  String           @db.VarChar(11)
  // 활성/캐시 상태에서만 videoId가 들어간다. NULL이면 같은 영상의 새 작업 허용.
  dedupKey String?          @unique @db.VarChar(11)
  status   ConversionStatus @default(QUEUED)
  source   TrackSource?

  videoTitle   String? @db.VarChar(500)
  channelTitle String? @db.VarChar(255)
  thumbnailUrl String? @db.VarChar(500)
  channelId    String? @db.VarChar(64)
  // 재개(resume) 시 YouTube를 다시 부르지 않기 위해 설명란 원문을 보관한다. 최대 5,000자.
  description  String? @db.Text

  playlistSpotifyId String? @db.VarChar(64)
  playlistUrl       String? @db.VarChar(255)
  playlistName      String? @db.VarChar(255)

  errorCode      String?  @db.VarChar(40)
  errorMessage   String?  @db.VarChar(500)
  errorRetryable Boolean?

  acrcloudFileId String? @db.VarChar(64)

  // 워커 lease
  lockedBy    String?   @db.VarChar(64)
  lockedUntil DateTime?
  leaseCount  Int       @default(0)

  // 캐시 정책
  lastRequestedAt DateTime @default(now())
  requestCount    Int      @default(1)

  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt
  completedAt DateTime?

  tracks Track[]

  @@index([status, createdAt])        // 큐 claim
  @@index([status, lastRequestedAt])  // 정리 대상 조회
  @@index([videoId, completedAt])     // 캐시 조회/디버깅
}

model Track {
  id           String     @id @default(uuid(4)) @db.Char(36)
  conversionId String     @db.Char(36)
  conversion   Conversion @relation(fields: [conversionId], references: [id], onDelete: Cascade)

  position    Int
  startSec    Int?
  rawText     String @db.VarChar(500)
  title       String @db.VarChar(255)
  artist      String? @db.VarChar(255)
  matchStatus MatchStatus @default(PENDING)

  spotifyTrackId String? @db.VarChar(64)
  spotifyUri     String? @db.VarChar(80)
  spotifyTitle   String? @db.VarChar(255)
  spotifyArtists Json?
  spotifyUrl     String? @db.VarChar(255)

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@unique([conversionId, position])
}
```

`prisma.config.ts`:

```ts
import "dotenv/config";                    // Prisma CLI는 .env를 자동으로 읽지 않는다
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: env("DATABASE_URL") },
});
```

`src/db/prisma.ts`:

```ts
import { PrismaClient } from "../generated/prisma/client.js";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import type { Env } from "../config/env.js";

export function createPrisma(env: Env) {
  // 문자열을 그대로 넘기면 mariadb 풀이 connection string을 파싱한다.
  // 풀 크기는 URL 쿼리로: mysql://u:p@host:3306/dubu?connectionLimit=10
  const adapter = new PrismaMariaDb(env.DATABASE_URL);
  return new PrismaClient({ adapter });
}
export type Db = ReturnType<typeof createPrisma>;
```

- 연결 정보의 **단일 출처는 `DATABASE_URL`** 하나로 둔다. CLI(`prisma.config.ts`)와 런타임(`createPrisma`)이 같은 문자열을 읽으므로 둘이 어긋날 여지가 없다.
- 풀 크기·타임아웃은 쿼리 파라미터로 조정한다(`?connectionLimit=10&connectTimeout=5000`). 객체 설정이 필요해지면 `new PrismaMariaDb({ host, ... })`로 바꾸면 되고, 이때도 타입은 동일하다(실측 확인).
- `PrismaMariaDb`는 기존 `mariadb.Pool` 인스턴스도 받는다. 트랜잭션 격리수준을 직접 다뤄야 할 때만 이 경로를 쓴다.

**실측 DDL 주의점** (`migrate diff --script`로 확인한 실제 출력):

```sql
`updatedAt` DATETIME(3) NOT NULL,                                    -- DEFAULT/ON UPDATE 없음
`createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;          -- 테이블 단위로 명시됨
```

- `updatedAt`은 **DB가 채워주지 않는다**. Prisma 쿼리 API만 값을 넣으므로, raw SQL `UPDATE`에서는 반드시 `updatedAt = ?`를 직접 넣어야 한다(6.1 참고).
- Prisma가 테이블마다 `COLLATE utf8mb4_unicode_ci`를 명시하므로, docker-compose의 서버 기본값(`utf8mb4_0900_ai_ci`)과 **테이블 콜레이션이 다르다**. 비교 쿼리는 테이블 콜레이션을 따르므로 동작엔 문제가 없지만, 혼동을 피하려고 compose의 `--collation-server`는 `utf8mb4_unicode_ci`로 맞춘다.

### 4.2 설계 포인트

- **`dedupKey`**: 작업이 살아 있는 동안(=QUEUED~CREATING_PLAYLIST), 또는 종료 후 캐시로 남아 있는 동안(COMPLETED, FAILED non-retryable 24h) videoId를 유지한다. `FAILED` + `retryable:true`가 되면 즉시 `NULL`로 풀어 재요청이 새 작업을 만들게 한다. MySQL UNIQUE는 NULL을 여러 개 허용하므로 "동시에 같은 영상 1개" 제약을 만족한다.
- **외부 식별자 저장**: videoId, spotifyPlid 둘 다 char/varchar. Spotify ID는 22자지만 변경 가능성 대비 64로 여유.
- **tracks는 항상 저장**: POST 200 캐시 응답에서 `tracks`를 채울지 여부는 16장 결정사항 D-1. 저장은 항상 한다.
- **progress 미저장**: MATCHING 중 `processedTracks`는 `matchStatus != PENDING` 카운트로 계산. 중복 저장으로 인한 불일치를 없앤다.
- **timezone**: 서버·DB 모두 UTC. lease 만료 비교는 `NOW()` 대신 **JS에서 만든 Date를 파라미터로** 넘겨 컨테이너 TZ 영향을 제거한다.
- **삭제**: 정리(eviction)된 플레이리스트는 행 삭제 → GET 404(명세와 일치). 그 외 FAILED(retryable) 행은 7일 뒤 스위퍼가 삭제(로 디버깅 로그 역할).

---

## 5. 상태 머신과 파이프라인

### 5.1 허용 전이표 (`domain/status.ts`에 상수로 고정)

| From | To | 트리거 |
| --- | --- | --- |
| QUEUED | FETCHING_YOUTUBE | 워커 claim |
| FETCHING_YOUTUBE | PARSING | 영상 정보 확보 |
| FETCHING_YOUTUBE | RECOGNIZING | 재시도 3회 실패 / quotaExceeded |
| FETCHING_YOUTUBE | FAILED(`VIDEO_UNAVAILABLE`) | videos.list 결과 없음 |
| PARSING | MATCHING | 곡 줄 ≥ 3 |
| PARSING | RECOGNIZING | 곡 줄 < 3 |
| RECOGNIZING | MATCHING | ACRCloud 완료 |
| RECOGNIZING | FAILED(`ACRCLOUD_FAILED`) | 등록/인식 오류, state=-3, 타임아웃 |
| MATCHING | CREATING_PLAYLIST | matched ≥ 1 |
| MATCHING | FAILED(`NO_TRACKS_MATCHED`) | matched = 0 |
| CREATING_PLAYLIST | COMPLETED | 추가 완료 |
| CREATING_PLAYLIST | FAILED(`SPOTIFY_FAILED`) | 토큰/생성/추가 실패 |
| 임의 진행 상태 | FAILED(`INTERNAL_ERROR`) | 그 밖의 예외 |

- `transition(id, from, to, patch)`는 `updateMany({ where: { id, status: from }, data })` 후 `count === 1`을 검사. 0이면 `StaleTransitionError`로 로그만 남기고 작업을 버린다(중복 실행 방어).
- `source`는 곡 목록을 확정한 단계에서 1회 기록(`DESCRIPTION`/`COMMENT`/`ACRCLOUD`).
- `completedAt`, `errorCode/errorMessage/errorRetryable`는 종료 시 한 번에 기록.
- **재개 시 YouTube 재호출 금지**: `fetchYoutube`는 `videoTitle != null`이면 이미 끝난 것으로 보고 건너뛴다. 댓글도 파싱에 필요한 만큼만 쓰고, 재개 지점이 `PARSING` 이후라면 설명란만으로 파싱을 다시 돌린다(결정적 함수라 결과가 같다). 이 때문에 `description`을 DB에 남긴다.
- **`leaseCount`의 의미**: claim마다 +1. reaper가 `leaseCount < 2`일 때만 재큐하므로 "최초 실행 + 1회 재시도"가 상한이다. 재큐 시 `leaseCount`를 0으로 되돌리면 무한 재시도가 되므로 **되돌리지 않는다**.

### 5.2 단계별 책임

| 단계 | 입력 | 출력 | 저장 |
| --- | --- | --- | --- |
| fetchYoutube | videoId | `VideoInfo{title, channelTitle, thumbnailUrl, channelId, description}` + comments | videoTitle/channelTitle/thumbnailUrl/channelId/description |
| parse | description, comments(업로더 우선) | `ParsedTrack[]` | tracks 일괄 생성(PENDING), source |
| recognize | videoId | `ParsedTrack[]`(ACRCloud) | tracks 일괄 생성(PENDING), source=ACRCLOUD, acrcloudFileId |
| match | tracks | 각 track에 spotify 필드 | track 단건 업데이트, 10곡마다 heartbeat |
| createPlaylist | matched tracks | playlist 정보 | playlist*, COMPLETED |

- 설명란에서 곡을 못 찾으면 그때만 댓글을 조회한다(명세 324행). 댓글 조회가 `commentsDisabled`(403)면 "댓글 없음"으로 간주하고 계속.
- `videos.list`가 빈 배열이면 ACRCloud로 넘기지 않고 바로 `VIDEO_UNAVAILABLE`.
- YouTube 재시도: 1s/2s/4s, 3회. 대상은 네트워크 오류·타임아웃·5xx. 4xx(quota 제외)는 재시도하지 않는다.
- ACRCloud 폴링: 10초 간격, 최대 15분(설정값). 초과 시 `ACRCLOUD_FAILED`(retryable).

---

## 6. 큐/워커 설계

### 6.1 claim (2단계, 트랜잭션)

claim은 "QUEUED 중 가장 오래된 1건을 골라(FOR UPDATE SKIP LOCKED) 즉시 점유"하는 두 문장이다.

```sql
-- 1) 후보 선택 (같은 트랜잭션 안에서)
SELECT id FROM Conversion
WHERE status = 'QUEUED'
  AND (lockedUntil IS NULL OR lockedUntil < ?)
ORDER BY createdAt ASC
LIMIT 1
FOR UPDATE SKIP LOCKED;

-- 2) 점유
UPDATE Conversion
SET status = 'FETCHING_YOUTUBE', lockedBy = ?, lockedUntil = ?,
    leaseCount = leaseCount + 1, updatedAt = ?
WHERE id = ?;
```

- 워커 ID: `${hostname}:${pid}`.
- lease 120초, heartbeat 30초(`lockedUntil` 갱신). MATCHING은 곡마다 갱신하므로 10곡 배치마다 갱신.
- 유휴 시 1초 → 최대 5초 지수 backoff 폴링(`WORKER_IDLE_MS`).
- 동시성 `WORKER_CONCURRENCY`(기본 2). ACRCloud 대기는 슬롯을 오래 잡으므로 2로 시작.

**Prisma에서의 구현**: `FOR UPDATE SKIP LOCKED`는 Prisma 쿼리 API에 없으므로 claim만 raw SQL로 쓴다. **두 문장을 하나의 트랜잭션**으로 묶는 것이 핵심이다.

```ts
// db/conversions.repo.ts
export async function claimNext(db: Db, workerId: string, now: Date, leaseMs: number) {
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM Conversion
      WHERE status = 'QUEUED'
        AND (lockedUntil IS NULL OR lockedUntil < ${now})
      ORDER BY createdAt ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `;
    const picked = rows[0];
    if (!picked) return null;

    await tx.$executeRaw`
      UPDATE Conversion
      SET status = 'FETCHING_YOUTUBE',
          lockedBy = ${workerId},
          lockedUntil = ${new Date(now.getTime() + leaseMs)},
          leaseCount = leaseCount + 1,
          updatedAt = ${now}
      WHERE id = ${picked.id}
    `;
    return tx.conversion.findUniqueOrThrow({ where: { id: picked.id } });
  });
}
```

- MySQL은 `SELECT ... FOR UPDATE`의 락을 **트랜잭션 커밋까지** 유지하므로 반드시 `$transaction` 안에서 `SELECT` → `UPDATE`를 이어야 한다. 트랜잭션 밖에서 돌리면 락이 문장 단위로 풀려 두 워커가 같은 행을 집는다.
- `$queryRaw`는 템플릿 태그라 `${now}`가 **파라미터로 바인딩**된다(문자열 보간 아님). 테이블명은 Prisma 모델명(`Conversion`)이며 `@@map`을 쓰지 않는다.
- **raw SQL에서는 `updatedAt`을 직접 넣어야 한다.** 실측한 DDL은 `updatedAt DATETIME(3) NOT NULL`로 `DEFAULT`/`ON UPDATE` 절이 없다(`@updatedAt`은 Prisma 쿼리 API가 값을 채우는 방식). 따라서 raw `UPDATE`에서 `updatedAt = ?`를 빠뜨리면 `NOT NULL` 위반이 난다. claim·heartbeat·`lastRequestedAt` 갱신 등 raw 경로는 모두 이 값을 명시한다.

### 6.2 lease 만료 복구 (`reaper.ts`)

- 진행 상태 + `lockedUntil < now` 인 행:
  - `leaseCount < 2` → `status='QUEUED'`, lock 해제 (재시도 1회 허용)
  - 그 외 → `FAILED` + `INTERNAL_ERROR`(retryable), `dedupKey=NULL`
- 30초마다 실행. 이유: 배포/크래시로 진행 중 작업이 영구히 멈추는 것을 막는다. 단계가 재개 가능하도록 각 step은 "이미 저장된 결과가 있으면 건너뛴다"(tracks 존재 시 parse/recognition 스킵, playlist 존재 시 create 스킵).

### 6.3 종료 처리
- SIGTERM: 새 claim 중단 → 진행 중 작업은 최대 25초 대기 → 남으면 lease 만료로 reaper가 회수.
- `unhandledRejection`/`uncaughtException`은 로그 후 exit 1 (프로세스 매니저가 재기동).

---

## 7. API 구현 상세

### 7.1 `POST /api/v1/conversions` 처리 순서

1. `Content-Type: application/json` 확인 → zod `{ youtubeUrl: z.string().min(1).max(2048) }` 파싱 실패 시 `INVALID_REQUEST`(`details.field: "youtubeUrl"`). 길이 검사를 zod에 두면 정규화보다 먼저 걸러진다.
2. `normalizeYoutubeUrl()`(7.2) → `INVALID_YOUTUBE_URL` / `UNSUPPORTED_URL`.
3. **중복 확인은 `SELECT ... FOR UPDATE`가 아니라 UNIQUE 제약 + 재조회로 처리**한다. 존재하지 않는 행은 `FOR UPDATE`로 잠글 수 없어 갭락에 의존하게 되는데, 이식성이 나쁘고 데드락 위험이 있다.

   ```ts
   // 1) 캐시/진행 중 조회
   const existing = await db.conversion.findUnique({ where: { dedupKey: videoId } });
   if (existing) return respondExisting(db, existing, now);   // 아래 표

   // 2) 새 작업 생성 시도
   try {
     const created = await db.conversion.create({ data: { videoId, dedupKey: videoId } });
     return { http: 202, body: toDto(created), location: `/api/v1/conversions/${created.id}` };
   } catch (e) {
     // 3) 경쟁에서 짐 → 상대가 만든 행을 다시 읽어 기존 응답 경로로
     if (isUniqueViolation(e)) {
       const winner = await db.conversion.findUniqueOrThrow({ where: { dedupKey: videoId } });
       return respondExisting(db, winner, now);
     }
     throw e;
   }
   ```

   | 기존 행 상태 | 응답 |
   | --- | --- |
   | 진행 중(QUEUED~CREATING_PLAYLIST) | `202` + 기존 `conversionId` + `Location`. `lastRequestedAt=now`, `requestCount++` |
   | `COMPLETED` | `200` + `cached:true`. `lastRequestedAt=now`, `requestCount++` (정리 순서 보존) |
   | `FAILED` + `retryable:false` + `completedAt > now-24h` | `200` + `cached:true` (같은 실패를 그대로) |
   | `FAILED` + `retryable:false` + 24h 경과 | 트랜잭션: 기존 행 `dedupKey=null` → 새 행 생성 → `202` |
   | `FAILED` + `retryable:true` | (정상 흐름에선 이미 `dedupKey=null`이라 여기 오지 않음) 새 행 생성 → `202` |

   - `lastRequestedAt` 갱신은 **raw SQL로** 한다. Prisma의 `update`/`updateMany`를 쓰면 `@updatedAt`이 함께 갱신되어 `updatedAt`이 `completedAt`보다 뒤로 밀리고, 이는 계약 체크 C14("종료 상태에서 `updatedAt === completedAt`")를 깬다.

     ```ts
     await db.$executeRaw`
       UPDATE Conversion
       SET lastRequestedAt = ${now}, requestCount = requestCount + 1
       WHERE id = ${existing.id}
     `;
     ```

     즉 `updatedAt`은 **상태가 바뀐 시각**이라는 의미로만 쓴다. 캐시 히트는 상태 변화가 아니므로 건드리지 않는다.
   - MySQL UNIQUE는 NULL을 여러 개 허용하므로, `dedupKey=null`인 과거 실패 행이 여러 개 쌓여도 문제 없다. 이 성질이 D12의 근거다.
   - `P2002` 판별은 `Prisma.PrismaClientKnownRequestError`의 `code === "P2002"`로 한다(생성 클라이언트에서 `Prisma` 네임스페이스를 import).
   - `FAILED` + 24h 경과 경로는 `db.$transaction([...])`로 묶는다. 기존 행 `dedupKey=null`과 새 행 생성이 분리되면, 그 사이 다른 요청이 끼어들어 같은 영상의 작업이 2개 생길 수 있다.


### 7.2 URL 정규화 (`lib/youtubeUrl.ts`)

- 스킴 없으면 `https://`를 붙여 파싱(붙여도 실패하면 `INVALID_YOUTUBE_URL`).
- 허용 호스트: `youtube.com`, `www.youtube.com`, `m.youtube.com`, `music.youtube.com`, `youtu.be`. 대소문자 무시, 그 외 → `INVALID_YOUTUBE_URL`.
- 경로 패턴:
  - `youtu.be/{id}`
  - `/watch?v={id}`
  - `/shorts/{id}`, `/live/{id}`, `/embed/{id}`
- `id`는 `^[A-Za-z0-9_-]{11}$`. 불일치 → `INVALID_YOUTUBE_URL`.
- `v`가 없고 `list`만 있음 → `UNSUPPORTED_URL`. `/@handle`, `/channel/`, `/playlist` → `UNSUPPORTED_URL`.
- 쿼리 파라미터 `t`, `si`, `feature`, `pp` 등은 무시. `watch?v=..&list=..`는 영상 ID가 있으므로 허용(명세 82행).
- 반환: `{ videoId }`. 순수 함수라 테이블 기반 단위 테스트 대상.

### 7.3 `GET /api/v1/conversions/{id}`

- UUID 형식 검증 실패도 `CONVERSION_NOT_FOUND` 404(정보 노출 최소화, 명세의 404 단일화와 일치).
- tracks는 `position` 오름차순. 항상 전체 반환(최대 곡 수 상한 `MAX_TRACKS=200`).

### 7.4 에러 매핑 (`middleware/errorHandler.ts`)

| 상황 | HTTP | code |
| --- | --- | --- |
| JSON 파싱 실패 / 본문 없음 / `youtubeUrl` 누락·타입 오류 | 400 | `INVALID_REQUEST` |
| 허용 호스트 아님, ID 추출 실패 | 400 | `INVALID_YOUTUBE_URL` |
| 재생목록 전용/채널 URL | 400 | `UNSUPPORTED_URL` |
| ID 없음(정리로 삭제 포함) | 404 | `CONVERSION_NOT_FOUND` |
| 분당 10회 초과 | 429 | `RATE_LIMITED` + `Retry-After` |
| 그 외 | 500 | `INTERNAL_ERROR` |

본문 형태: `{ "error": { "code", "message", "details"? } }`. 500일 때 `message`에 내부 예외 메시지를 넣지 않는다(로그에만).
미정의 경로는 404 + `INVALID_REQUEST`(명세 외 보완, 16장 D-4).

### 7.5 레이트리밋

- **POST에만 적용**, IP당 10회/60초 슬라이딩 윈도우. (GET 폴링은 2초 간격이면 분당 30회이므로 POST 한도에 포함하면 정상 사용이 막힌다. GET은 별도 120회/분으로 느슨하게 둔다.)
- 초과 시 `Retry-After: <남은 초>`(정수, 최소 1).
- IP: `app.set('trust proxy', env.TRUST_PROXY)` 후 `req.ip`. 로컬 개발은 기본 1홉.
- 메모리 Map + 60초마다 만료 정리. 다중 인스턴스 전환 시 Redis 구현으로 교체할 수 있게 `RateLimiter` 인터페이스로 분리.

### 7.6 응답 DTO (`http/dto/conversionDto.ts`)

- 공통: `conversionId, status, video, source, progress, playlist, stats, tracks, error, pollAfterMs, createdAt, updatedAt, completedAt`.
- `cached`는 **POST 응답에만** 넣는다(GET은 키 자체를 생략).
- `progress`: `status === 'MATCHING'`일 때만 `{processedTracks, totalTracks}`, 그 외 `null`.
- `stats`: `COMPLETED`일 때만 `{totalTracks, matchedTracks, unmatchedTracks}`.
- `playlist`: `COMPLETED`일 때만. `trackCount` = 실제 추가된 곡 수.
- `pollAfterMs`: `RECOGNIZING` 5000, 그 외 진행 중 2000, 종료 상태 `null`.
- 시간: `toISOString()`은 밀리초를 포함하므로(`...:03.123Z`) 명세 예시(`...:03Z`)에 맞추려면 밀리초를 잘라낸다. `toISOString().replace(/\.\d{3}Z$/, "Z")`를 쓰는 이유는 DB가 `DATETIME(3)`으로 밀리초까지 저장하기 때문이다. **초 단위로 절단해 저장**하면 이 변환이 없어도 되지만, 같은 초에 발생한 두 이벤트의 순서를 잃는다. 여기서는 절단 후 포맷이 단순하다.
- `tracks[].spotify.artists`는 DB `Json` → `string[]`. `$queryRaw` 결과가 아니라 Prisma 모델을 거치면 이미 `string[]` 타입이지만, `null`이 섞일 수 있으므로 DTO에서 `Array.isArray(x) ? x.filter(v => typeof v === "string") : []`로 좁힌다.
- **필드 순서**도 명세 예시와 맞춘다(스냅샷 테스트가 안정된다): `conversionId, status, cached?, video, source, progress, playlist, stats, tracks, error, pollAfterMs, createdAt, updatedAt, completedAt`.
- DTO는 **DB row를 그대로 스프레드하지 않는다**. `lockedBy`, `dedupKey`, `errorRetryable`, `acrcloudFileId` 같은 내부 필드가 새어 나가면 안 되며, 이는 열거형 필드가 늘 때마다 재발하는 문제다. 필드를 하나씩 명시적으로 매핑한다.

---

## 8. 외부 연동 어댑터

### 8.1 포트 정의

```ts
// youtube
interface YouTubePort {
  getVideo(videoId: string): Promise<VideoInfo | null>;        // null = 삭제/비공개
  getComments(videoId: string, channelId: string): Promise<CommentItem[]>;
}

// acrcloud
interface AcrCloudPort {
  createFile(videoId: string): Promise<{ fileId: string }>;
  getResult(fileId: string): Promise<{ state: 0 | 1 | -3; tracks: RecognizedTrack[] }>;
}

// spotify
interface SpotifyPort {
  searchTrack(title: string, artist: string | null): Promise<SpotifyTrack | null>;
  createPlaylist(name: string, description?: string): Promise<{ id: string }>;
  addTracks(playlistId: string, uris: string[]): Promise<void>;
  removeFromLibrary(playlistId: string): Promise<void>;
  countPlaylists(): Promise<number>; // 가끔 대조용
}
```

- 오류는 어댑터에서 의미 단위로 변환해 던진다: `RetryableUpstreamError`, `QuotaExceededError`, `VideoUnavailableError`, `AuthError`, `RateLimitedError(retryAfterMs)`.
- `adapters/index.ts`가 `YOUTUBE_DRIVER`, `ACRCLOUD_DRIVER`, `SPOTIFY_DRIVER`를 읽어 real/mock을 조립. **키가 일부만 있어도 부팅 가능**(없는 드라이버는 mock 강제 + 경고 로그).

### 8.2 YouTube (`real.ts`)
- `GET https://www.googleapis.com/youtube/v3/videos?part=snippet&id={id}&key=...`
- `GET .../commentThreads?part=snippet&videoId=...&order=relevance&maxResults=100&textFormat=plainText`
- `authorChannelId.value === channelId`인 댓글을 업로더 댓글로 표시, 파서가 우선 사용.
- 403 `quotaExceeded` → `QuotaExceededError` / 403 `commentsDisabled` → 빈 배열 / 404·빈 items → `null`.
- 타임아웃 8초(`AbortSignal.timeout`).

### 8.3 ACRCloud (`real.ts`)
- 컨테이너 ID는 `.env`(`ACRCLOUD_CONTAINER_ID`). 최초 1회 `scripts/acrcloud-setup.ts`로 생성하고 출력값을 넣는다(정책: Traverse, interval/rec_length는 15장 스파이크에서 확정).
- 등록: `POST https://api-{region}.acrcloud.com/api/fs-containers/{id}/files` body `{"data_type":"platforms","url":"https://www.youtube.com/watch?v={videoId}"}`.
- 결과: `GET .../files/{fileId}` → `state` 0/1/-3.
- 결과 정규화: `results.music[]`를 `offset` 정렬 → 연속 동일 곡 병합 → `{position, startSec: offset, rawText: `${artist} - ${title}`, title, artist}`.
- 인증 헤더/서명 방식은 콘솔 API 문서 값(`Authorization: Bearer <access token>`, `POST /api/v1/access-tokens` 또는 콘솔에서 발급한 토큰) 중 계정에서 실제로 되는 것을 스파이크에서 확정. 이 부분만 `ACRCLOUD_TOKEN` 환경변수로 주입해 두면 구현 변경이 국소화된다.

### 8.4 Spotify (`real.ts` + `token.ts`)
- 토큰: `refresh_token` 그랜트, `scope=playlist-modify-public`. access token을 메모리에 캐시(만료 60초 전 갱신), 동시 갱신은 single-flight.
- 검색: `q=track:{title} artist:{artist}` → 결과 없으면 `artist` 제거 → 그래도 없으면 원문 전체. `limit=5`.
- 429 → `Retry-After` 대기 후 1회 재시도. 401 → 토큰 강제 갱신 후 1회 재시도.
- 플레이리스트 생성: `POST /v1/me/playlists` `{name, public: true, description}`. 이름은 영상 제목 100자 절단, 없으면 `YouTube {videoId}`.
- 곡 추가: `POST /v1/playlists/{id}/items` `{uris}` 100개 배치 순차.
- 정리: `DELETE /me/library?uris=spotify:playlist:{id}`.

### 8.5 mock 어댑터
- `test/fixtures/`의 JSON을 반환. videoId별 시나리오 키를 지원: `ok`, `noDescription`, `commentOnly`, `empty`, `quota`, `unavailable`, `spotifyFail`, `acrTimeout`.
- `MOCK_SCENARIO` 환경변수 또는 테스트에서 주입. 지연은 0ms 기본, `MOCK_LATENCY_MS`로 폴링 동작 재현.

---

## 9. 파싱/매칭

### 9.1 파서 규칙 (`lib/trackParser.ts`)
- 후보 줄: 타임스탬프(`(?:\d{1,2}:)?\d{1,2}:\d{2}`) + 텍스트, 또는 번호(`^\s*\d{1,2}[.)]\s+`) + 텍스트.
- 구분자: `-`, `–`, `|` 중 **첫 번째**로 아티스트/제목 분리. 없으면 제목만.
- 타임스탬프가 있으면 `startSec` 계산, 정렬 기준은 타임스탬프(없으면 문서 순서).
- 인정 조건: 유효 줄 **3줄 이상**. 3줄 미만이면 빈 배열 반환(→ ACRCloud).
- 노이즈 제거: 텍스트가 1자 이하, `구독`, `좋아요`, URL, `#해시태그`만 있는 줄 제외. 같은 제목 중복은 인접한 경우만 병합.
- `position`은 1부터. 최대 `MAX_TRACKS`(200) 초과분은 잘라낸다.
- 설명란 → 없으면 업로더 댓글 → 없으면 상위 댓글(최대 100개) 순으로 시도하고, **처음으로 3줄 이상 나온 소스**를 채택.

### 9.2 매처 (`lib/matcher.ts`)
- 제목/아티스트 정규화: 소문자, 괄호 부가정보(`(feat. ...)`, `[Official]`) 제거, 공백·특수문자 축약.
- 후보 점수 = `0.7 * titleSim + 0.3 * artistSim`. `titleSim`은 정규화 토큰 자카드 + 부분 문자열 보너스.
- `artist`가 null이면 titleSim만 사용.
- "제목 - 아티스트" 순서 영상 대비: 검색을 두 순서로 시도하고 높은 점수 채택.
- 채택 임계값 `0.62`(설정값). 미달이면 `NOT_FOUND`.
- 상위 5개 후보를 모두 점수화하고, 동점이면 API 응답 순서 우선. `popularity`가 없으므로 사용하지 않는다.

---

## 10. 플레이리스트 한도 관리

- 새 플레이리스트를 만들기 **직전**에 실행(워커 내부, in-process mutex로 직렬화):
  1. `count(COMPLETED)` ≥ `MAX_PLAYLISTS`(기본 9000)이면 `lastRequestedAt` 오름차순으로 대상 조회.
  2. `DELETE /me/library` 호출 성공 → DB 행 삭제. 실패하면 중단하고 `SPOTIFY_FAILED`.
  3. 개수가 `MAX_PLAYLISTS - 1`이 될 때까지 반복(한 번에 1개씩, 최대 50개 루프 가드).
- 캐시 히트(200 응답)마다 `lastRequestedAt`을 갱신해야 정리 순서가 "최근에 쓴 것 보존"이 된다(명세 427행 권고 채택).
- 주 1회 `GET /me/playlists` 총 개수와 DB count를 비교하는 점검 스크립트(수동 실행 `npm run ops:quota-check`).
- eviction으로 삭제된 conversionId는 GET 404 → 앱은 같은 URL 재POST(명세 410행).

---

## 11. 설정과 DB 인프라

`.env.example` (전 항목 zod 검증):

```ini
NODE_ENV=development
PORT=3000
TRUST_PROXY=1
LOG_LEVEL=info

# CLI(prisma.config.ts)와 런타임이 함께 읽는 단일 연결 문자열
DATABASE_URL=mysql://dubu:dubu@localhost:3306/dubu?connectionLimit=10
# 통합 테스트 전용 스키마 (없으면 통합 테스트를 skip)
DATABASE_URL_TEST=mysql://dubu:dubu@localhost:3306/dubu_test?connectionLimit=10
TESTCONTAINERS=0

# 드라이버 선택: real | mock
YOUTUBE_DRIVER=mock
ACRCLOUD_DRIVER=mock
SPOTIFY_DRIVER=mock

YOUTUBE_API_KEY=
SPOTIFY_CLIENT_ID=
SPOTIFY_CLIENT_SECRET=
SPOTIFY_REFRESH_TOKEN=
ACRCLOUD_HOST=api.eu-west-1.acrcloud.com
ACRCLOUD_CONTAINER_ID=
ACRCLOUD_TOKEN=

MAX_PLAYLISTS=9000
RATE_LIMIT_POST_PER_MIN=10
RATE_LIMIT_GET_PER_MIN=120
WORKER_CONCURRENCY=2
WORKER_LEASE_MS=120000
WORKER_HEARTBEAT_MS=30000
WORKER_IDLE_MS=1000
ACRCLOUD_POLL_MS=10000
ACRCLOUD_TIMEOUT_MS=900000
MATCH_THRESHOLD=0.62
MAX_TRACKS=200
FAILURE_CACHE_MS=86400000
PLAYLIST_NAME_MAX=100
```

규칙: `*_DRIVER=real`인데 필요한 키가 비면 **부팅 실패**(개발 편의를 위해 `ALLOW_MISSING_KEYS=1`이면 mock으로 강등 + 경고).

### 11.1 docker-compose.yml

```yaml
services:
  mysql:
    image: mysql:8.4          # arm64 이미지 확인됨(8.4 = 현재 8.4.13.1)
    container_name: dubu-mysql
    ports: ["3306:3306"]
    environment:
      MYSQL_ROOT_PASSWORD: root
      MYSQL_DATABASE: dubu
      MYSQL_USER: dubu
      MYSQL_PASSWORD: dubu
      TZ: UTC
    command:
      - --character-set-server=utf8mb4
      - --collation-server=utf8mb4_unicode_ci   # Prisma가 테이블에 붙이는 콜레이션과 일치시킨다
      - --default-time-zone=+00:00
    volumes:
      - dubu-mysql:/var/lib/mysql
      - ./scripts/init-test-db.sql:/docker-entrypoint-initdb.d/01-test-db.sql:ro
    healthcheck:
      test: ["CMD", "mysqladmin", "ping", "-h", "127.0.0.1", "-udubu", "-pdubu"]
      interval: 5s
      timeout: 3s
      retries: 20
volumes:
  dubu-mysql:
```

`scripts/init-test-db.sql`:

```sql
CREATE DATABASE IF NOT EXISTS dubu_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON dubu_test.* TO 'dubu'@'%';
FLUSH PRIVILEGES;
```

- `TZ=UTC` + `default-time-zone=+00:00`으로 두는 이유: `DATETIME(3)`은 타임존을 저장하지 않으므로 **앱·DB·컨테이너를 모두 UTC로 고정**해야 `completedAt` 같은 값이 어긋나지 않는다.
- Docker Desktop이 꺼져 있으면 `open -a Docker` → `docker compose up -d mysql`. `healthcheck`가 `healthy`가 된 뒤에 `npm run db:migrate`를 실행한다.
- Docker를 쓸 수 없는 상황의 폴백: `brew install mysql@8.4` 후 같은 포트/계정으로 로컬 기동. compose 파일은 그대로 두고 `DATABASE_URL`만 로컬로 바꾼다.

---

## 12. 로깅/운영

- pino JSON 로그. 요청 로그: `method, path, status, durationMs, ip, requestId`.
- 워커 로그: `conversionId, videoId, from→to, stepDurationMs, attempt`. 단계 실패 시 `err.code`와 스택.
- `GET /api/v1/health`: `SELECT 1` 1초 타임아웃 → 200 `{"status":"ok"}`, 실패 시 503 `{"status":"error"}`(명세는 정상 응답만 규정).
- Graceful shutdown: API는 keep-alive 소켓 종료, 워커는 현재 작업 완료 대기(최대 25초).
- 마이그레이션은 배포 전 `prisma migrate deploy`로만 적용(개발은 `migrate dev`).

---

## 13. 테스트 전략

### 13.1 계층
| 계층 | 도구 | 대상 |
| --- | --- | --- |
| 단위 | vitest | URL 정규화 표, 파서(한국어 플리 20케이스), 매처 점수, DTO 매핑, 상태 전이표 |
| 통합 | vitest + supertest + 실제 MySQL | POST/GET 계약, 에러 코드, 레이트리밋, 동시 중복 요청 |
| 워커 | vitest (in-process loop 1 tick) | 정상 파이프라인, 실패 분기 7종, lease 회수, eviction |
| 계약(선택) | 스크립트 | 실제 키가 있을 때 1회 라이브 스모크(`npm run smoke:live`) |

- DB는 `docker compose up -d mysql` 후 `DATABASE_URL_TEST`로 별도 스키마(`dubu_test`) 사용. 테스트마다 TRUNCATE.
- 시간은 `clock` 주입으로 고정. 외부 HTTP는 mock 어댑터만 사용(CI에서 네트워크 금지).

### 13.2 명세 계약 체크리스트 (각 항목 = 테스트 1개 이상)
| ID | 검증 내용 |
| --- | --- |
| C01 | `youtu.be/ID`, `watch?v=ID`, `shorts`, `live`, `embed`, `music.youtube.com` 모두 같은 videoId |
| C02 | 재생목록 전용 URL → 400 `UNSUPPORTED_URL` |
| C03 | 12자/10자 ID, 잘못된 호스트 → 400 `INVALID_YOUTUBE_URL` |
| C04 | JSON 아님/필드 누락 → 400 `INVALID_REQUEST` |
| C05 | 2,048자 초과 → 400 |
| C06 | 신규 → 202 + `Location` + `pollAfterMs=2000` + `tracks: []` |
| C07 | 같은 영상 동시 10회 → conversionId 1개, 나머지 202 |
| C08 | 완료 후 재요청 → 200 + `cached:true` + `pollAfterMs:null` |
| C09 | 진행 중 재요청 → 202, 새 행 없음, `lastRequestedAt` 갱신 |
| C10 | 없는 ID → 404 `CONVERSION_NOT_FOUND` |
| C11 | 429 + `Retry-After`, 60초 후 회복 |
| C12 | 상태별 `progress`/`stats`/`playlist`/`pollAfterMs` 노출 규칙 |
| C13 | `RECOGNIZING`이면 `pollAfterMs=5000` |
| C14 | 종료 상태에서 `updatedAt === completedAt`(±동일) |
| C15 | 설명란에 곡 있으면 댓글 API 호출 안 함(mock 호출 카운터) |
| C16 | 곡 3줄 미만 → ACRCloud 경로 |
| C17 | `videos.list` 빈 결과 → `VIDEO_UNAVAILABLE`, ACRCloud 호출 없음 |
| C18 | YouTube 5xx 3회 → ACRCloud 경로(작업 실패 아님) |
| C19 | quota 403 → 재시도 없이 ACRCloud |
| C20 | commentsDisabled → 진행 |
| C21 | ACRCloud state -3 → `ACRCLOUD_FAILED` retryable |
| C22 | 0곡 매칭 → `NO_TRACKS_MATCHED`, 플레이리스트 생성 안 함 |
| C23 | 부분 매칭 → `COMPLETED`, `NOT_FOUND` 곡 유지, `stats` 일치 |
| C24 | retryable 실패 후 재POST → 새 conversionId, 202 |
| C25 | non-retryable 실패 24h 내 재POST → 200 + 같은 실패 |
| C26 | 24h 경과 후 재POST → 새 작업 |
| C27 | 100곡 초과 → 100개 배치로 분할 호출 |
| C28 | `MAX_PLAYLISTS` 도달 → 가장 오래된 것부터 삭제 후 생성 |
| C29 | lease 만료 → QUEUED 복귀 1회, 이후 `INTERNAL_ERROR` |
| C30 | `Location` 헤더가 `/api/v1/conversions/{id}` 형식 |

---

## 14. 마일스톤

각 마일스톤은 "동작하는 상태"로 끝난다. 예상치는 1인 기준.

### M0. 부트스트랩 (0.5일)
- `package.json` ESM 전환, deps 설치, tsconfig 2종, vitest 설정, `.gitignore`, `.env.example`
- `src/config/env.ts`, `src/lib/logger.ts`, `src/app.ts`, `src/index.ts`, `GET /health`
- `docker-compose.yml`(mysql:8.4) + Prisma 초기화 + 첫 마이그레이션
- **DoD**: `npm run dev` 기동, `/api/v1/health` 200, `npm run typecheck`/`npm test` 통과, 커밋 1개

### M1. 스키마·도메인·DTO (0.5일)
- `schema.prisma` 전체, `domain/status.ts`, `domain/errors.ts`, `dto/conversionDto.ts`
- **DoD**: 전이표/에러표 단위 테스트, DTO 스냅샷 테스트(명세 예시 3개와 동일 JSON)

### M2. HTTP 계약 (1.5일)
- URL 정규화, POST/GET 라우트, dedup 트랜잭션, 에러 핸들러, 레이트리밋
- **DoD**: C01~C14, C30 통과. 워커 없이 QUEUED 상태로 남는 것까지 확인

### M3. 워커 골격 + 파서 + mock 파이프라인 (2일)
- claim/lease/reaper, `run.ts`, 5단계, `trackParser`, mock 어댑터 3종
- **DoD**: mock 시나리오로 QUEUED→COMPLETED 전 구간, 실패 분기 C15~C21, C24~C26, C29

### M4. Spotify 실연동 + 매칭 (1.5일)
- 토큰 매니저, 검색/점수화, 플레이리스트 생성·추가, 100배치
- **DoD**: 실제 계정으로 영상 1건 변환 성공(수동 스모크), C22/C23/C27

### M5. ACRCloud 실연동 + 한도 정리 (2일)
- 컨테이너 셋업 스크립트, 등록/폴링/정규화, eviction, quota-check 스크립트
- **DoD**: ACRCloud 경로 실측 1건(15장 스파이크 결과 반영), C28

### M6. 하드닝·문서 (1~1.5일)
- 부하 확인(POST 50rps 오버킬 없이 429 동작, GET 폴링 30/min), 로그 정리, README(실행법·환경변수·시나리오), 명세 대비 차이 문서(`docs/SPEC-DELTA.md`)
- **DoD**: CI에서 lint/typecheck/test 전부 green, 신규 개발자가 README만 보고 30분 내 기동

합계 약 **9~12일**. M0~M3까지가 앱 개발자에게 "목업으로 전체 플로우"를 넘겨줄 수 있는 지점이라, 그 시점에 Flutter 연동을 시작하는 걸 권한다.

---

## 15. 리스크와 실측 스파이크

| 리스크 | 영향 | 대응 |
| --- | --- | --- |
| Spotify Development Mode(개인·비상업) 정책 | 공개 서비스 운영 불가 | 해커톤/포트폴리오 범위 명시, README에 경고. 공개 전환 시 Spotify 심사·별도 구조 필요 |
| YouTube 10,000 units/일 | 개발 중 소진 시 하루 종일 테스트 불가 | 기본 드라이버 mock, 실호출은 스모크 1건. 쿼터 소진 시 ACRCloud 경로가 이미 있음 |
| ACRCloud `interval`/`rec_length` 단위 불명 | 인식 간격이 의도와 다름 | **스파이크 S1**: 3분 영상으로 10/50/60 조합 실험 → 결과 offset 간격으로 확정. 확정 전까지 코드는 설정값으로 |
| ACRCloud 1시간 영상 처리 시간 불명 | 폴링 타임아웃(15분) 부족 가능 | **스파이크 S2**: 30분/1시간 영상 각 1회 측정. 결과에 따라 `ACRCLOUD_TIMEOUT_MS` 상향, 앱의 10분 폴링 중단 안내와 별개로 서버는 계속 처리 |
| Spotify 10,000 한도 미검증, 언팔로우 후 링크/한도 | 정리 정책이 무의미해질 수 있음 | **스파이크 S3**: 테스트 계정에서 3개 만들어 언팔로우 → 링크 열림/`/me/playlists` 개수 확인. 결과를 `docs/SPEC-DELTA.md`에 기록 |
| Prisma 7 ESM/driver adapter 초기 마찰 | M0 지연 | M0에서 최소 앱으로 먼저 검증. 막히면 Prisma 6.19(`prisma@6.19.3`)로 폴백 결정(스키마는 동일) |
| 한국어 곡 매칭 정확도 | 결과 품질 | fixture 20곡으로 정확도 측정, 임계값 조정. 필요 시 `artist` 제거 재검색 규칙 추가 |
| 동시성: 워커 2개 + eviction | 한도 초과 생성 | quota 단계 mutex + 생성 직전 재확인 |
| 레이트리밋이 프록시 뒤에서 전체 IP로 뭉침 | 429 오탐 | `TRUST_PROXY` 설정 문서화, 배포 시 실제 홉 수 확인 |
| 정리로 삭제된 ID의 앱 재시도 폭주 | 쿼터 낭비 | POST의 24h 실패 캐시와 eviction 정책으로 완화, 로그에서 404 빈도 모니터링 |

스파이크는 S1~S3 모두 **M5 착수 전**에 끝내고 결과를 이 문서에 덧붙인다(각 0.5일 이내).

---

## 16. 명세 해석 — 승인 받을 것

| # | 쟁점 | 명세 | 제안 | 영향 |
| --- | --- | --- | --- | --- |
| D-1 | POST 200(캐시) 응답에 `tracks` 포함 여부 | 예시에 "tracks 생략" 주석, 스키마 표는 `Track[]`(non-null) | **항상 전체 포함**. 예시는 지면상 생략으로 해석 | 응답 크기(최대 200곡 ≈ 60KB). 앱이 결과 화면에서 못 찾은 곡 목록을 그리려면 필요 |
| D-2 | 실패 캐시(24h) 재요청의 HTTP 코드 | "그 실패를 그대로 반환"만 기술 | **200 + `cached:true`** (종료된 기록 재사용) | 앱의 "200이면 결과 화면" 흐름과 일치 |
| D-3 | `youtubeUrl` 타입 오류/2,048자 초과 코드 | `INVALID_REQUEST`는 "없음", `INVALID_YOUTUBE_URL`은 "ID 추출 불가" | **둘 다 `INVALID_REQUEST`** + `details.field` | 앱 문구 분기 |
| D-4 | 미정의 경로 404의 `error.code` | 미규정 | `INVALID_REQUEST` 재사용 | 낮음 |
| D-5 | GET 레이트리밋 | POST만 규정 | GET은 120회/분 별도 | 폴링 정상 동작 보장 |
| D-6 | lease 만료 시 재개 | 미규정 | 1회 자동 재큐, 이후 `INTERNAL_ERROR`(retryable) | 배포 중 작업 유실 최소화 |
| D-7 | `cached`를 GET에서 생략 | "POST 응답에만 있음" | **키 자체 생략**(null 아님) | 앱 모델에서 optional 처리 |
| D-8 | 못 찾은 곡 사용자 수정 | 미결(명세 426행) | v0.1 제외, v0.2에서 `PATCH /conversions/{id}/tracks/{position}` + 플레이리스트 재동기화 검토 | 공유 플레이리스트 모델과 충돌 |

추가로 명세가 요구하는 결정 2건은 그대로 채택한다: 정리 기준 `last_requested_at`(D-9), 공개 범위는 "해커톤/포트폴리오"로 한정(D-10).

---

## 17. 다음 액션

1. 이 문서의 16장 D-1~D-8 승인(또는 수정 지시).
2. 승인되면 **M0 착수**: 패키지 설치 → tsconfig/ESM → env/logger → `/health` → docker-compose + Prisma 첫 마이그레이션.
3. M0 완료 시점에 `npm run dev` 스크린샷과 `/health` 응답을 붙여 보고.
4. M2까지 끝나면 Flutter 담당자에게 "목업 서버로 붙여볼 수 있는 상태"를 공지(엔드포인트 2개 계약 고정).
