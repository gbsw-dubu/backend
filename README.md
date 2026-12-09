# dubu backend

YouTube 플리 영상 URL → Spotify 플레이리스트 변환 API. NestJS + Prisma + SQLite, TypeScript.

## 실행

```bash
cp .env.example .env      # 처음 한 번
npm install               # prisma generate까지 같이 돈다
npm run db:deploy         # SQLite 파일(dubu.db) 만들고 마이그레이션 적용
npm run dev               # http://localhost:3000
```

- 테스트 페이지: `http://localhost:3000/` (`public/index.html`. 앱 대신 API를 눌러 보는 용도)
- API: `POST /api/v1/conversions`, `GET /api/v1/conversions/{id}`, `GET /api/v1/leaderboards/{day|week|month|year}`, `POST /api/v1/leaderboards/refresh`(테스트용), `GET /api/v1/health`
- Spotify refresh token 발급: `npm run spotify:auth` (`.env`에 client id/secret을 먼저 넣는다). 권한은 `playlist-modify-public playlist-modify-private ugc-image-upload`이고, 권한을 바꾸면 다시 받아야 한다.
- 음원 인식(AudD): `.env`에 `RECOGNITION_DRIVER=audd`와 `AUDD_API_TOKEN`(https://dashboard.audd.io)을 넣는다. 영상 음원을 내려받으려면 `yt-dlp`가 필요하다(`brew install yt-dlp`).
- 음원 인식(ACRCloud, 예비): `RECOGNITION_DRIVER=acrcloud`. 컨테이너는 `npm run acrcloud:setup`으로 만든다(`.env`에 `ACRCLOUD_TOKEN`을 먼저 넣는다. 콘솔 Account → Developer Settings에서 File Scanning 권한으로 발급)

| 명령                 | 하는 일                                            |
| -------------------- | -------------------------------------------------- |
| `npm test`           | 단위 + e2e 테스트 (e2e는 `test.db`, mock 드라이버) |
| `npm run test:unit`  | 파서·매처·URL·응답 변환 단위 테스트만 (DB 불필요)  |
| `npm run typecheck`  | src·test·scripts 타입 검사                         |
| `npm run lint`       | ESLint                                             |
| `npm run build`      | `dist/`로 빌드, `npm start`로 실행                 |
| `npm run db:migrate` | 스키마 바꾼 뒤 마이그레이션 생성·적용              |

## 배포 (weirdhost, https://api.choies.kr)

서버는 Git 저장소를 받아 `npm ci` → `npm run build` → `npm start` 순으로 돈다.

- `npm run build`: Linux 서버에 yt-dlp가 없으면 공식 단일 실행 파일을 `bin/yt-dlp`로 받고 빌드한다.
- `npm start`: 마이그레이션을 적용(`dubu.db`가 없으면 만든다)한 뒤 서버를 띄운다.
- 게이트웨이가 HTTPS를 처리하고 `PORT` 환경 변수로 포트를 준다. `.env`에 `PORT`를 적지 않는다.
- 서버의 `.env`는 패널 파일관리에서 직접 만든다. `.env.example`을 바탕으로 키를 넣고 `TRUST_PROXY=1`로 둔다(게이트웨이가 준 `X-Real-IP`로 요청 수를 센다).
- CORS는 모든 출처에 열려 있다. 쿠키·인증을 쓰지 않는 API라서다.
- YouTube는 서버(데이터센터) IP의 다운로드를 "봇 확인"으로 막는다. 맨 위 폴더에 `youtube-cookies.txt`(로그인된 브라우저에서 내보낸 Netscape 형식 쿠키)가 있으면 yt-dlp가 그 쿠키로 받는다. 본계정 대신 부계정을 쓰고, 막히면(로그에 "봇으로 막았습니다") 새로 내보내 올린다. 쿠키가 없거나 막혀도 변환은 설명란·댓글 곡 목록으로 계속된다.

## 구조 (Spring Boot에 대응시키면)

```
src/
├── main.ts                      부트스트랩 (SpringApplication.run)
├── app.module.ts                루트 모듈
├── app.setup.ts                 전역 필터·파이프·정적 파일. main과 e2e 테스트가 같이 쓴다
├── common/
│   ├── config/                  AppConfig: env 검증 (@ConfigurationProperties)
│   ├── prisma/                  PrismaService (DataSource)
│   ├── error/                   ApiException + 전역 예외 필터 (@ControllerAdvice)
│   ├── guard/                   POST 요청 수 제한 (HandlerInterceptor)
│   └── http/                    fetchWithRetry (RestClient + 재시도)
├── conversion/                  변환 기능
│   ├── conversion.controller.ts @RestController
│   ├── conversion.service.ts    @Service: 중복 요청 처리, 작업 생성
│   ├── conversion.repository.ts @Repository: Prisma 쿼리는 여기서만
│   ├── conversion.processor.ts  파이프라인 (영상 → 곡 목록 → 매칭 → 플레이리스트)
│   ├── conversion-job.runner.ts 백그라운드 실행 (@Async) + 부팅 시 중단 작업 정리
│   ├── domain/                  상태, 실패 코드, URL 파싱 (프레임워크 무관)
│   └── dto/                     요청 DTO (class-validator = Bean Validation), 응답 변환
├── track/                       곡 목록 파서, Spotify 매처 (순수 함수)
├── youtube/ spotify/            외부 API 클라이언트. 인터페이스 + real/mock 구현
├── recognition/                 음원 인식. AudD(yt-dlp로 내려받아 업로드) / ACRCloud / mock
└── health/
```

| Spring                                    | 여기                                                                |
| ----------------------------------------- | ------------------------------------------------------------------- |
| `@Configuration` + `@Bean`                | `@Module({ providers })`                                            |
| `@ConditionalOnProperty`로 구현체 고르기  | 모듈의 `useFactory` (`YOUTUBE_DRIVER=real/mock`)                    |
| 인터페이스 타입으로 주입                  | `@Inject(YOUTUBE_CLIENT)` (TS 인터페이스는 런타임에 없어 토큰을 씀) |
| `@Valid @RequestBody`                     | `@Body() request: CreateConversionRequest` + 전역 `ValidationPipe`  |
| `@ControllerAdvice` + `@ExceptionHandler` | `ApiExceptionFilter` (`@Catch()`)                                   |
| `ResponseEntity.status(202).location()`   | `@Res({ passthrough: true })`로 상태·헤더만 바꾸고 본문은 return    |
| JPA Entity / Flyway                       | `prisma/schema.prisma` / `prisma/migrations`                        |
| `@SpringBootTest` + MockMvc               | `Test.createTestingModule` + supertest (`test/e2e/test-app.ts`)     |

## 처리 흐름

```
POST → QUEUED → FETCHING_YOUTUBE → PARSING / RECOGNIZING → MATCHING → CREATING_PLAYLIST → COMPLETED
                         (어느 단계에서든) ↘ FAILED
```

1. **곡 목록 찾기**
   - `RECOGNITION_DRIVER=audd`(또는 `acrcloud`): 설명란·댓글 곡 목록과 음원 인식을 둘 다 하고 시각으로 합친다(`src/track/track-merge.ts`). 한쪽만 있으면 그쪽을 쓴다.
     - 적힌 곡 하나의 구간은 그 곡 시작부터 다음 곡 시작까지다. 구간 안에서 인식된 곡이 있으면 그 이름으로 먼저 검색하고(아티스트가 다른 곡은 받지 않음), 못 찾으면 적힌 이름으로 찾는다. 화면에 보이는 곡 이름은 적힌 그대로다.
     - 인식이 놓친 구간(짧은 곡, 속도를 바꾼 곡)은 적힌 이름으로만 찾는다. 목록에 없는데 인식된 곡은 따로 한 곡으로 넣는다.
     - 시각 없이 번호만 적힌 목록은 맞출 수 없어 인식 결과만 쓴다.
     - yt-dlp로 음원만 내려받아(50분 영상 약 26MB, 16초) AudD enterprise 엔드포인트에 올린다. 무료 플랜은 주소로 넘기는 방식을 못 쓴다.
     - 1분마다 12초 조각 하나만 인식한다. 1분 = 1요청이라 50분 영상이 50요청, 12초 걸린다. 3시간 넘는 영상은 내려받지 않는다.
     - 조각 결과는 괄호를 뗀 제목으로 묶고, 두 조각 이상 잡힌 곡만 남긴다. 그래서 2분이 안 되는 곡은 놓칠 수 있다.
     - AudD는 Spotify 곡 ID를 주지 않고 이름이 영문이라, Spotify 검색을 영문 표기로 먼저 하고 못 찾으면 `SPOTIFY_LOCALE`로 다시 한다.
     - YouTube 약관은 다운로드를 허용하지 않는다. 클라우드 서버 IP는 YouTube가 봇으로 막기 쉽다.
   - `RECOGNITION_DRIVER=acrcloud`: ACRCloud File Scanning. 50분 영상에 3분쯤 걸리고 Spotify 곡 ID까지 준다. 체험판은 계정 전체 누적 약 100분에서 등록이 400으로 막히고, 파일을 지워도 풀리지 않는다.
   - 그 밖: 설명란 → 업로더 댓글 → 나머지 상위 댓글. 셋 다 없거나 YouTube가 일시 장애면 음원 인식.
2. **매칭**: 음원 인식이 Spotify 곡 ID를 알려 줬으면 그 곡을 바로 쓴다(`GET /tracks/{id}`로 아직 있는 곡인지만 확인). 없으면 곡마다 Spotify 검색. "아티스트 - 제목" → 뒤집은 "제목 - 아티스트" → 제목만 순으로 찾고, 제목·아티스트 유사도로 고른다. 반주·커버·라이브 버전은 점수를 깎는다.
3. **플레이리스트**: 매칭된 곡을 중복 없이 넣는다. 한 곡도 못 찾으면 `NO_TRACKS_MATCHED`. 플레이리스트를 만든 뒤 실패했다면 다음 요청이 그 플레이리스트를 다시 쓰고 곡 목록을 통째로 바꾼다.

같은 영상 요청은 `dedupKey`(= videoId) UNIQUE 제약으로 하나로 묶는다.

| 기존 작업                      | 새 요청 응답                       |
| ------------------------------ | ---------------------------------- |
| 처리 중                        | 202, 같은 작업                     |
| 완료                           | 200 `cached: true`, 같은 작업      |
| 재시도 불가 실패, 24시간 이내  | 200 `cached: true`, 같은 실패      |
| 재시도 불가 실패, 24시간 지남  | 202, 새 작업                       |
| 재시도 가능 실패               | 202, 새 작업 (실패할 때 키를 비움) |
| mock 결과인데 지금은 실제 모드 | 202, 새 작업 (반대도 같음)         |

## 곡 목록 파서가 읽는 형식

`test/fixtures/tracklists/`의 실제 영상 17개와 `test/unit/track-parser.test.ts`의 줄 단위 사례로 확인한다.

- 시각 위치: `00:00 곡`, `1:02:03 곡`, `곡 03:21`, `[03:21]`, `(3:21)`, `【3:21】`, 구간 `0:00~4:45`·`0:00 - 4:45`, 두 번 적은 `0:00 0:00 곡`, 번호 목록 `1. 곡`
- 꾸밈 제거: 글머리표·이모지(`▶ ♪ 🎵`), 줄 전체를 감싼 괄호·따옴표(`[ 시차 - 우원재 ]`, `「…」`), 끝의 `[220603 방송]`·`[MV]` 태그, 전각 문자(`００：００`)
- 건너뜀: `intro`·`플레이리스트` 같은 머리말, `(24:22~24:48 ending)` 같은 메모, 곡 줄이 3줄 미만인 텍스트(일반 댓글의 `3:21 여기 좋음`)
- 구분자: `-` `–` `—` `ㅡ` `|`, 붙여 쓴 `아이유-밤편지`, `제목 / 아티스트`, 여러 언어 표기 `스킵 / スキップ / Skip`
- "제목 - 아티스트" 순서여도 파서는 그대로 두고, 매칭 단계에서 뒤집어 검색한 뒤 저장할 때 바로잡는다.

## 외부 API 키 없이 돌리기 (mock)

`.env`의 `*_DRIVER=mock`(기본값)이면 외부 호출 없이 전체 흐름이 돈다. `real`인데 키가 비어 있으면 mock으로 동작한다.
mock YouTube는 videoId 앞글자로 시나리오를 고른다(테스트 페이지에 버튼 있음).

| videoId 시작 | 결과                                                      |
| ------------ | --------------------------------------------------------- |
| (그 외)      | 설명란 곡 목록 → `COMPLETED` (1곡 `NOT_FOUND`)            |
| `cmt`        | 업로더 댓글 곡 목록 → `COMPLETED`, source `COMMENT`       |
| `acr`        | 곡 목록 없음 → 음원 인식(mock) → source `ACRCLOUD`        |
| `none`       | 어디서도 못 찾음 → `FAILED` `NO_TRACKS_FOUND`             |
| `gone`       | `FAILED` `VIDEO_UNAVAILABLE`                              |
| `ytdn`       | YouTube 장애 → 음원 인식(mock)으로 넘어감, `video`는 null |

## docs/PLAN.md와 다른 점

- **별도 워커·DB 큐 없음**: lease·`SKIP LOCKED` 대신 API 프로세스 안에서 바로 실행한다. 서버가 처리 도중 꺼지면 부팅할 때 남은 작업을 `FAILED`(`INTERNAL_ERROR`, retryable)로 닫는다. 서버를 여러 대 띄우려면 큐가 필요하다.
- **요청 수 제한은 메모리**: 서버 한 대 기준.
- **음원 인식 우선**: PLAN은 곡 목록이 없을 때만 음원 인식을 쓰지만, 실제 인식(AudD·ACRCloud)을 켜면 먼저 인식한다. 설명란 문자열 매칭은 엉뚱한 곡을 골라도 알아챌 방법이 없다. 대가는 처리 시간과 인식 요금이다(AudD 무료 300요청 = 50분 영상 약 6개).
- **음원 인식 공급자는 AudD**: 명세의 이름(source `ACRCLOUD`, 실패 코드 `ACRCLOUD_FAILED`)은 그대로 두고 "음원 인식"이라는 뜻으로 쓴다.
- **mock 음원 인식과 실제 Spotify는 같이 못 쓴다**: Spotify가 real이면 가짜 곡이 실제 플레이리스트에 들어가지 않도록 mock 대신 off가 된다. off면 음원 인식 단계가 `ACRCLOUD_FAILED`(retryable)로 끝난다.
- **플레이리스트 표지 = 영상 썸네일**: 새로 만든 플레이리스트에만 썸네일(maxresdefault → hqdefault)을 검은 띠를 잘라 640px 정사각형 JPEG로 올린다(`PUT /playlists/{id}/images`, Spotify 요청 +1). refresh token에 `ugc-image-upload` 권한이 있어야 하고, 실패해도 변환은 `COMPLETED`로 끝난다. 재사용한 플레이리스트의 표지는 건드리지 않는다.
- **공개 보정**: 만들 때 `public: true`를 보내도 비공개로 저장되고, 생성 응답은 공개라고 오기도 한다. 그래서 만든 뒤 항상 `PUT /playlists/{id}`로 공개로 바꾼다(Spotify 요청 +1). 비공개 플리를 바꾸는 것이라 `playlist-modify-private` 권한이 필요하다.
- **플레이리스트 한도 정리(`MAX_PLAYLISTS`) 없음**: `lastRequestedAt` 컬럼과 갱신만 있다.
- 로거는 Nest 기본 Logger (pino 아님).
- **리더보드**: 요청 기록(IP당 영상당 하루 1건)과 3시간마다 계산하는 순위 스냅샷. 설계는 `docs/leaderboard.md`.
