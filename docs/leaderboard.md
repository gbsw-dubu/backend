# 리더보드 설계 (API 명세 + DB 구조)

- 작성: 2026-12-09
- 상태: 초안. 승인 전에는 `schema.prisma`·마이그레이션·코드를 건드리지 않는다.
- 원본 ERD: Obsidian `보관/무제.canvas`의 노란 카드 `requests`

## 1. 무엇을, 왜

사람들이 많이 변환한 플리 영상을 순위로 보여 준다. 기간은 4개(1일·1주·이번달·올해)이고 기간마다 20위까지 보여 준다.

순위는 요청이 들어올 때마다 계산하지 않는다. 서버가 3시간마다 계산해 저장해 두고, 앱이 요청하면 저장된 결과를 돌려준다. 3시간을 기다리지 않고 바로 다시 계산하는 테스트용 API도 하나 둔다.

### 목표

- 기간별 상위 20개 영상, 영상마다 요청 수·영상 정보·Spotify 플레이리스트를 보여 준다.
- 한 사람이 같은 영상을 반복 요청해 순위를 올리지 못하게 한다(IP당 영상당 하루 1번).
- 순위 조회는 DB 조회 한 번으로 끝난다(외부 API 호출 0회).

### 하지 않는 것

- 사용자 계정·로그인. 지금 API처럼 인증 없이 간다.
- 기존 운영 데이터 채우기. 배포한 순간부터 쌓인 요청만 센다(처음 며칠은 순위가 비어 있을 수 있다).
- 오래된 요청 기록 삭제. 한 해 동안 쌓여도 SQLite에 부담이 없는 크기라 이번에는 두지 않는다.
- 순위 변동(▲2 같은 표시), 지난 기간 순위 보관.

### 실패로 볼 것

- 처리에 실패했거나 아직 처리 중인 영상이 순위에 나와 눌러도 플레이리스트가 없는 경우.
- mock 데이터로 만든 가짜 플리가 운영 순위에 섞이는 경우.
- 같은 영상이 변환 행 여러 개로 나뉘어 요청 수가 쪼개지는 경우(2.1 참고).

## 2. DB 구조

### 2.1 ERD에서 바꾼 점과 이유

| ERD 초안 | 바꾼 것 | 이유 |
| --- | --- | --- |
| `requests` | `conversion_requests` (`ConversionRequest`) | 무엇의 요청인지 이름에서 보이게 |
| `requestAt DateTime?` | `requestedAt DateTime @default(now())` NOT NULL | 시각 없는 요청은 어느 기간에도 못 들어간다 |
| `conversionId`로 집계 | **`videoId`를 직접 저장하고 그 값으로 집계** | 영상 하나에 `conversions` 행이 여러 개 생긴다. 재시도할 수 있는 실패나 24시간 지난 실패는 `replace()`가 새 행을 만든다. 로컬 `dubu.db`도 5개 영상에 13행이다. `conversionId`로 세면 같은 영상의 요청 수가 나뉜다 |
| `conversionId` FK Cascade | FK는 두되 `onDelete: SetNull`, nullable | `conversionId`는 "어느 작업이 응답했는지"만 남긴다. 나중에 오래된 변환 행을 정리해도 요청 기록은 남는다 |
| (없음) | `ipHash`, `requestDay` + UNIQUE | IP당 영상당 하루 1번만 세기 위해 |
| (없음) | 순위 저장 테이블 2개 | 3시간마다 계산한 결과를 저장한다. 배포할 때마다 서버가 재시작되므로 메모리에만 두면 매번 사라진다 |

### 2.2 Prisma 모델 (초안)

```prisma
enum LeaderboardPeriod {
  DAY   // 최근 24시간
  WEEK  // 최근 7일
  MONTH // 이번 달 1일 0시(KST)부터
  YEAR  // 올해 1월 1일 0시(KST)부터
}

/// 변환 요청 기록. POST /conversions가 받아들인 요청마다 1행.
/// 같은 IP가 같은 영상을 같은 날(KST) 다시 요청하면 새 행을 만들지 않는다.
model ConversionRequest {
  id           Int         @id @default(autoincrement())
  videoId      String
  /// 이 요청에 응답한 작업. 변환 행이 지워져도 요청 기록은 남는다.
  conversionId String?
  conversion   Conversion? @relation(fields: [conversionId], references: [id], onDelete: SetNull)
  /// 클라이언트 IP의 해시. 실제 IP는 저장하지 않는다.
  ipHash       String
  /// KST 날짜 "2026-12-09". 하루 1번 제한의 기준.
  requestDay   String
  requestedAt  DateTime    @default(now())

  @@unique([videoId, ipHash, requestDay])
  @@index([requestedAt])
  @@map("conversion_requests")
}

/// 기간별 마지막 계산 결과. 기간마다 1행이고, 다시 계산하면 통째로 바꾼다.
model LeaderboardSnapshot {
  period     LeaderboardPeriod @id
  /// 집계 구간 [rangeStart, rangeEnd)
  rangeStart DateTime
  rangeEnd   DateTime
  computedAt DateTime

  entries LeaderboardEntry[]

  @@map("leaderboard_snapshots")
}

/// 순위 한 줄. 1~20위.
model LeaderboardEntry {
  id              Int                 @id @default(autoincrement())
  period          LeaderboardPeriod
  snapshot        LeaderboardSnapshot @relation(fields: [period], references: [period], onDelete: Cascade)
  rank            Int
  videoId         String
  /// 화면에 보여 줄 완료된 변환. 영상·플레이리스트 정보는 조회할 때 이 행에서 읽는다.
  conversionId    String
  conversion      Conversion          @relation(fields: [conversionId], references: [id], onDelete: Cascade)
  requestCount    Int
  /// 동점일 때 순서를 정한 값(구간 안 마지막 요청 시각)
  lastRequestedAt DateTime

  @@unique([period, rank])
  @@map("leaderboard_entries")
}
```

`Conversion` 모델에는 역방향 관계 두 줄만 추가한다.

```prisma
  requests           ConversionRequest[]
  leaderboardEntries LeaderboardEntry[]
```

기존 `conversions`·`tracks` 컬럼은 바꾸지 않는다. 마이그레이션은 테이블 3개 생성뿐이고 기존 데이터는 건드리지 않는다.

### 2.3 테이블 관계

```
conversions 1 ─── N conversion_requests   (conversionId, SetNull)
conversions 1 ─── N leaderboard_entries   (conversionId, Cascade)
leaderboard_snapshots 1 ─── N leaderboard_entries (period, Cascade)
```

## 3. 동작 규칙

### 3.1 요청을 기록하는 때

`ConversionService.requestConversion`이 결과를 돌려주기 직전에 1건 기록한다. 결과가 새 작업(CREATED)이든, 이미 처리 중(IN_PROGRESS)이든, 캐시(CACHED)든 모두 센다. "플리 요청 → DB에 있으면 기존 것, 없으면 새로 만들어서 → 요청 기록"이라는 원래 정의와 같다.

- 세지 않는 것: 잘못된 URL(400), 요청 수 제한 초과(429). 이 요청들은 서비스까지 오지 않는다.
- 하루 1번 제한: `(videoId, ipHash, requestDay)` UNIQUE에 걸리면 조용히 넘어간다. 변환 응답은 그대로 나간다.
- 기록이 실패해도 변환 응답은 실패시키지 않는다. 로그만 남긴다.
- IP는 요청 수 제한 가드와 같은 방법으로 얻는다(`TRUST_PROXY>0`이면 `X-Real-IP`, 아니면 `req.ip`).
- `requestDay`는 KST 날짜다. 그래서 "하루 1번"은 KST 자정에 초기화된다. 1일 순위는 최근 24시간이라, 23:59와 00:01에 한 요청은 둘 다 1일 순위에 들어간다. 이 정도 차이는 받아들인다.

### 3.2 순위 계산

기간별 집계 구간은 계산 시각(`now`)을 기준으로 정한다. 날짜 경계는 모두 KST다.

| 기간 | 구간 |
| --- | --- |
| DAY | `now - 24시간` ~ `now` |
| WEEK | `now - 7일` ~ `now` |
| MONTH | 이번 달 1일 00:00 KST ~ `now` |
| YEAR | 올해 1월 1일 00:00 KST ~ `now` |

계산 순서:

1. 구간 안의 `conversion_requests`를 `videoId`별로 센다(요청 수, 마지막 요청 시각).
2. 화면에 보여 줄 변환이 있는 영상만 남긴다. 조건은 `dedupKey = videoId`, `status = COMPLETED`, `isMock = 지금 모드(AppConfig.usesMockData)`인 변환이다. 처리 중·실패한 영상과 mock 결과는 빠진다.
3. 요청 수 내림차순 → 마지막 요청 시각 내림차순으로 정렬해 20개를 자른다. 순위는 1~20을 빈 번호 없이 매긴다(공동 순위 없음).
4. 기간 하나의 스냅샷과 항목을 트랜잭션 하나로 통째로 바꾼다(기존 항목 삭제 → 스냅샷 upsert → 항목 생성).

네 기간을 한 번에 계산하고, 네 기간 모두 같은 `computedAt`을 쓴다.

### 3.3 언제 계산하는가

- 매일 00·03·06·09·12·15·18·21시(KST)에 계산한다. KST는 UTC+9라 UTC 기준으로도 3시간 배수 시각이다.
- 서버가 뜰 때 한 번 계산한다. 배포할 때마다 재시작되므로 그 사이 놓친 갱신을 메운다. 앱이 요청을 받기 전에 끝나므로 순위가 비어 있는 순간이 없다.
- 테스트용 갱신 API(4.2)를 부르면 바로 계산한다. 정해진 계산 시각은 바뀌지 않는다.
- 계산이 이미 돌고 있을 때 또 불리면 새로 돌리지 않고 진행 중인 계산이 끝나기를 기다린다.

## 4. API 명세

공통 규칙은 기존 API와 같다. UTF-8 JSON, 필드명 camelCase, 시각은 밀리초 없는 ISO 8601 UTC(`2026-12-09T03:00:00Z`), 에러 본문은 `{ "error": { "code", "message", "details"? } }`.

### 4.1 리더보드 조회

```
GET /api/v1/leaderboards/{period}
```

| 경로 변수 | 값 |
| --- | --- |
| `period` | `day` · `week` · `month` · `year` |

응답 `200`:

```json
{
  "period": "day",
  "range": {
    "from": "2026-12-08T03:00:00Z",
    "to": "2026-12-09T03:00:00Z"
  },
  "computedAt": "2026-12-09T03:00:00Z",
  "nextUpdateAt": "2026-12-09T06:00:00Z",
  "entries": [
    {
      "rank": 1,
      "requestCount": 42,
      "conversionId": "8f1c2a4e-....",
      "video": {
        "videoId": "hgBHLdWayus",
        "title": "[Playlist] 새벽에 듣기 좋은 노래",
        "channelTitle": "채널 이름",
        "thumbnailUrl": "https://i.ytimg.com/vi/hgBHLdWayus/hqdefault.jpg"
      },
      "playlist": {
        "spotifyPlaylistId": "37i9dQZF1DXcBWIGoYBM5M",
        "url": "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M",
        "name": "[Playlist] 새벽에 듣기 좋은 노래",
        "trackCount": 18
      }
    }
  ]
}
```

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `period` | string | 요청한 기간 |
| `range.from`, `range.to` | string | 집계 구간 `[from, to)` |
| `computedAt` | string | 이 순위를 계산한 시각 |
| `nextUpdateAt` | string | 다음 정기 계산 시각. 테스트용 갱신과는 상관없다 |
| `entries` | Entry[] | 1위부터 최대 20개. 요청이 없으면 `[]` |
| `entries[].rank` | number | 1~20, 빈 번호 없음 |
| `entries[].requestCount` | number | 구간 안 요청 수(IP당 영상당 하루 1번) |
| `entries[].conversionId` | string | `GET /api/v1/conversions/{id}`로 곡 목록까지 볼 수 있다 |
| `entries[].video` | Video \| null | 변환 응답의 `video`와 같은 모양. YouTube 장애로 영상 정보 없이 완료된 변환이면 null |
| `entries[].playlist` | Playlist | 변환 응답의 `playlist`와 같은 모양 |

- `playlist`는 순위에 오른 영상이 모두 완료된 변환이라 null이 아니다. `video`는 null일 수 있다. YouTube가 일시 장애일 때 음원 인식만으로 완료된 변환은 영상 정보가 없고, 변환 응답에서도 `video: null`이다. 플레이리스트는 있으므로 순위에서 빼지 않는다.
- 항목이 가리키는 변환 행이 지워지면 항목도 같이 지워진다(Cascade). 다음 계산 전까지는 그 순위 번호가 비어 있을 수 있다.
- `nextUpdateAt`은 응답하는 시각 기준의 다음 정기 계산 시각이다.
- 외부 API를 부르지 않으므로 요청 수 제한을 두지 않는다.

에러:

| 상황 | HTTP | code |
| --- | --- | --- |
| `period`가 4개 값이 아님 | 400 | `INVALID_REQUEST` (`details.field: "period"`) |

### 4.2 리더보드 바로 갱신 (테스트용)

```
POST /api/v1/leaderboards/refresh
```

본문 없음. 네 기간을 바로 다시 계산하고, 끝나면 응답한다.

응답 `200`:

```json
{
  "computedAt": "2026-12-09T04:12:30Z",
  "nextUpdateAt": "2026-12-09T06:00:00Z",
  "periods": [
    { "period": "day", "entryCount": 12 },
    { "period": "week", "entryCount": 20 },
    { "period": "month", "entryCount": 20 },
    { "period": "year", "entryCount": 20 }
  ]
}
```

- 누구나 부를 수 있다. 테스트가 끝나면 지울 API다.
- 무한 호출로 서버를 붙잡지 못하게 기존 POST 요청 수 제한 가드(IP당 분당 `RATE_LIMIT_POST_PER_MIN`)를 건다. 초과하면 기존과 같이 `429 RATE_LIMITED` + `Retry-After`.

### 4.3 기존 API에 생기는 변화

- `POST /api/v1/conversions`: 응답 모양은 그대로다. 받아들인 요청이 `conversion_requests`에 기록된다는 점만 달라진다.
- `GET /api/v1/conversions/{id}`: 변화 없음.

## 5. 고려한 방식

| 방식 | 장점 | 단점 | 결정 |
| --- | --- | --- | --- |
| **A. 3시간마다 계산해 DB에 저장** | 재시작해도 남는다. 조회는 단순한 읽기 | 테이블 2개 추가 | **채택.** 3시간 주기라는 요구와 맞고, 배포 때마다 재시작되는 환경이라 |
| B. 3시간마다 계산해 메모리에만 보관 | 테이블이 필요 없다 | 재시작마다 사라진다. 지금 구조라면 부팅 때 다시 계산하면 되긴 하지만 "DB에서 확인"이 안 된다 | 기각 |
| C. 조회할 때마다 바로 집계 | 항상 최신 | "3시간마다 갱신"이라는 요구와 다르다. 조회마다 집계 쿼리 | 기각 |

하루 1번 제한도 두 방식을 비교했다.

- UNIQUE 제약으로 중복 행을 막는 방식(채택): 동시에 들어온 요청도 DB가 막아 준다.
- 요청은 모두 저장하고 집계할 때 중복을 거르는 방식(기각): 원본은 남지만 집계 쿼리가 복잡하고 행이 늘어난다.

## 6. 사용자가 정한 것

- 1일·1주는 최근 24시간·7일, 이번달·올해는 KST 달력 기준
- 같은 IP·같은 영상은 KST 하루 1번만 센다
- 테스트용 갱신 API는 누구나 호출 가능, 나중에 없앤다
- 기존 운영 데이터는 채우지 않고 빈 상태로 시작한다
- 20위까지, 3시간 주기

## 7. 구현할 사람에게 맡기는 것 / 주의할 점

제 판단으로 정한 것(바꿔도 됨):

- **스케줄러는 `setTimeout`으로 직접 맞춘다.** 다음 3시간 경계까지 기다렸다가 계산하고 다시 예약한다. `@nestjs/schedule`을 쓰면 패키지가 늘어 서버가 `npm ci`를 다시 돈다. 둘 중 무엇을 써도 동작은 같다. 타이머는 `unref()`해서 테스트·종료를 막지 않게 한다.
- **IP 해시:** `sha256("{requestDay}:{ip}")`. 날짜를 섞어 같은 IP라도 날마다 다른 값이 된다. IPv4는 경우의 수가 적어 마음먹으면 되돌릴 수 있다는 점은 받아들인다.
- **IP 얻는 코드:** 지금 `PostRateLimitGuard.clientIp`에만 있다. 공용 함수로 빼서 가드와 요청 기록이 같이 쓴다. 컨트롤러가 IP를 서비스에 넘긴다. IP를 못 얻으면 지금처럼 `'unknown'`이 되는데, 그러면 모든 요청이 같은 해시라 영상당 하루 1번만 세진다. 이 경우는 경고 로그를 남긴다(운영에서 `TRUST_PROXY` 설정이 빠졌다는 신호).
- **모듈:** `src/leaderboard/`에 controller·service·repository·scheduler를 두고, 요청 기록 쓰기는 `ConversionRepository`에 둔다. Prisma는 repository에서만 쓴다는 규칙을 지킨다.
- **응답 변환:** `toVideo`·`toPlaylist`는 `conversion.response.ts`에서 꺼내 같이 쓴다.

주의할 점:

- **날짜 비교:** SQLite에 DateTime이 `2026-12-08T01:19:31.586+00:00` 같은 문자열로 저장된다. `$queryRaw`에 Date를 넘기면 다른 형식으로 바인딩되어 문자열 비교가 틀릴 수 있다. 집계는 Prisma 쿼리 API(`groupBy` + `findMany`)로 하거나, raw SQL을 쓰려면 저장 형식과 같은 문자열을 넘기는지 테스트로 확인한다.
- **KST 경계:** 서버 시계는 UTC일 수 있다. 이번 달 1일·올해 1월 1일 0시(KST)는 JS에서 UTC 시각으로 바꿔 계산하고(KST는 서머타임이 없어 +9시간 고정), 그 값을 쿼리에 넘긴다.
- **테스트 DB 정리:** `test/e2e/test-app.ts`의 `clearDatabase`가 새 테이블도 지워야 한다. 순서: `leaderboard_entries` → `leaderboard_snapshots` → `conversion_requests` → `tracks` → `conversions`.
- **e2e 테스트 추가:** 기간별 조회, 동점 순서, 하루 1번 제한, mock·실패·처리 중 영상 제외, 잘못된 `period` 400, 갱신 API. 시각이 걸린 테스트는 계산 함수에 `now`를 넘길 수 있게 만든다. 요청 기록이 생겼다고 기존 변환 e2e의 응답 필드 목록이 바뀌지는 않는다.
- **부팅 계산:** `onApplicationBootstrap`에서 계산한다. `ConversionJobRunner`도 같은 훅을 쓰지만 서로 의존하지 않는다.
- **문서:** README의 API 목록과 "docs/PLAN.md와 다른 점"에 리더보드를 추가한다. 테스트 페이지(`public/index.html`)에 순위 조회·갱신 버튼을 넣을지는 구현 때 정한다.
