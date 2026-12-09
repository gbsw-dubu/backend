# 리더보드 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 변환 요청을 기록하고, 3시간마다 기간별(1일·1주·이번달·올해) 상위 20개 영상을 계산해 저장한 뒤 조회 API로 돌려준다.

**Architecture:** `POST /conversions`가 받아들인 요청을 `conversion_requests`에 남긴다(IP당 영상당 KST 하루 1건). 새 `src/leaderboard/` 모듈이 스냅샷을 계산해 `leaderboard_snapshots`·`leaderboard_entries`에 저장한다. 계산은 부팅 때 한 번 하고, 그 뒤로는 3시간 경계마다 `setTimeout`으로 다시 한다. 테스트용 refresh API로도 바로 계산할 수 있다. 기간 계산과 순위 매기기는 프레임워크와 무관한 순수 함수로 둔다.

**Tech Stack:** NestJS 12(ESM) · Prisma 7 + SQLite(better-sqlite3) · vitest(swc) + supertest · Node ≥ 24

**Spec:** `docs/leaderboard.md` (구현하는 사람은 이 계획과 같이 읽는다)

## Global Constraints

- 사용자에게 보이는 글(응답 메시지, 로그 메시지, 문서)은 한국어로 쓴다.
- `docs/PLAN.md`는 고치지 않는다.
- 테스트 실행(`npm test`, `npm run test:unit`, `npm run test:e2e`, `npx vitest ...`)은 매번 사용자 허락을 받는다. 예상 외부 요청 수는 0회다(테스트는 mock 드라이버와 `test.db`로 고정됨). typecheck·lint는 묻지 않아도 된다.
- 커밋은 사용자에게 따로 묻고 한다. push·배포·서버 재시작은 이 계획의 범위가 아니다.
- 새 npm 패키지를 추가하지 않는다(`@nestjs/schedule` 쓰지 않음).
- Prisma는 `*.repository.ts`에서만 쓴다.
- 시각 응답 형식: 밀리초 없는 ISO 8601 UTC `2026-12-09T03:00:00Z`.
- 에러 본문: `{ "error": { "code", "message", "details"? } }`. 잘못된 period → 400 `INVALID_REQUEST`, `details.field: "period"`.
- 경로의 period 값: `day` · `week` · `month` · `year`. DB enum: `DAY` · `WEEK` · `MONTH` · `YEAR`.
- 순위는 최대 20개(`LEADERBOARD_SIZE = 20`). 계산 주기는 3시간(UTC 0·3·6·…·21시 = KST 같은 시각들).
- 날짜 경계(이번 달 1일, 올해 1월 1일, 요청일)는 KST(UTC+9 고정, 서머타임 없음).

## Review Focus

1. **운영에서 IP 헤더가 없는 경우**: `TRUST_PROXY=0`이면 `X-Real-IP`를 무시하고 `req.ip`를 쓴다. IP를 못 얻으면 `'unknown'`으로 기록하고 경고 로그를 남긴다. 변환 응답은 그대로 나간다 → Task 3 단위 테스트.
2. **요청 기록 실패**: DB 쓰기에서 예외가 나도 `POST /conversions`는 정상 응답(202/200)한다 → Task 3 e2e.
3. **같은 영상의 변환 행이 여러 개인 경우**: 실패 행과 완료 행에 나뉜 요청이 한 항목으로 합쳐지고, 항목은 완료 행을 가리킨다 → Task 5 e2e.
4. **KST 연말 경계**: `now = 2026-12-31T15:00:00Z`(KST 1월 1일 0시)이면 YEAR 구간은 `2026-12-31T15:00:00Z`에서 시작한다 → Task 2 단위 테스트.
5. **refresh 동시 호출**: 두 번 겹쳐 불러도 `(period, rank)` UNIQUE 위반 없이 둘 다 성공한다 → Task 4 e2e.
6. **영상 정보 없이 완료된 변환**: YouTube 장애로 `videoTitle` 등이 null인 완료 변환도 순위에 들고, `video: null`로 나간다 → Task 4·5 e2e.

---

### Task 1: 스키마와 마이그레이션

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_leaderboard/migration.sql` (자동 생성)
- Modify: `test/e2e/test-app.ts` (`clearDatabase`)

**Interfaces:**
- Produces: Prisma 모델 `ConversionRequest`, `LeaderboardSnapshot`, `LeaderboardEntry`, enum `LeaderboardPeriod`(`src/generated/prisma/enums.js`에서 import). `Conversion.requests`, `Conversion.leaderboardEntries` 관계.

- [ ] **Step 1: `schema.prisma`에 모델 추가**

spec 2.2의 Prisma 블록을 그대로 옮긴다. `Conversion` 모델에는 역방향 관계 두 줄(`requests ConversionRequest[]`, `leaderboardEntries LeaderboardEntry[]`)만 추가한다. 기존 컬럼은 건드리지 않는다.

- [ ] **Step 2: 마이그레이션 생성·적용 (로컬 `dubu.db`)**

Run: `npm run db:migrate -- --name leaderboard`
Expected: `prisma/migrations/*_leaderboard/migration.sql`이 생기고, 그 안에 `CREATE TABLE "conversion_requests"`, `"leaderboard_snapshots"`, `"leaderboard_entries"`와 UNIQUE 인덱스 `conversion_requests_videoId_ipHash_requestDay_key`, `leaderboard_entries_period_rank_key`가 있다. 기존 테이블의 `ALTER`·`DROP`은 없어야 한다.

- [ ] **Step 3: `clearDatabase`가 새 테이블도 지우게 수정**

순서: `leaderboardEntry` → `leaderboardSnapshot` → `conversionRequest` → `track` → `conversion`.

- [ ] **Step 4: 타입 검사**

Run: `npm run typecheck`
Expected: 에러 없음.

- [ ] **Step 5: 커밋 (사용자 허락 후)**

```bash
git add prisma/schema.prisma prisma/migrations test/e2e/test-app.ts
git commit -m "리더보드 테이블 추가: 변환 요청 기록, 순위 스냅샷"
```

---

### Task 2: 기간·시각 계산 (순수 함수)

**Files:**
- Create: `src/leaderboard/leaderboard-period.ts`
- Test: `test/unit/leaderboard-period.test.ts`

**Interfaces:**
- Consumes: `LeaderboardPeriod` (Task 1), `ApiException.invalidRequest` (기존)
- Produces:
  - `type PeriodPath = 'day' | 'week' | 'month' | 'year'`
  - `parsePeriod(value: string): LeaderboardPeriod`: 4개 값 밖이면 `ApiException.invalidRequest('period는 day, week, month, year 중 하나여야 합니다.', { field: 'period' })`를 던진다.
  - `toPeriodPath(period: LeaderboardPeriod): PeriodPath`
  - `interface PeriodRange { start: Date; end: Date }`
  - `periodRange(period: LeaderboardPeriod, now: Date): PeriodRange`: `end`는 항상 `now`
  - `nextUpdateAt(now: Date): Date`: `now`보다 엄격히 뒤인 첫 UTC 3시간 경계
  - `kstDay(date: Date): string`: `'YYYY-MM-DD'`
  - `const LEADERBOARD_PERIODS: readonly LeaderboardPeriod[]`: `[DAY, WEEK, MONTH, YEAR]` 순서
  - `const UPDATE_INTERVAL_MS = 3 * 60 * 60 * 1000`
  - `const LEADERBOARD_SIZE = 20`

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
const now = new Date('2026-12-09T04:12:30Z'); // KST 12-09 13:12:30

it('DAY·WEEK는 최근 24시간·7일', () => {
  expect(periodRange('DAY', now)).toEqual({ start: new Date('2026-12-08T04:12:30Z'), end: now });
  expect(periodRange('WEEK', now).start).toEqual(new Date('2026-12-02T04:12:30Z'));
});
it('MONTH·YEAR는 KST 달력 기준', () => {
  expect(periodRange('MONTH', now).start).toEqual(new Date('2026-11-30T15:00:00Z'));
  expect(periodRange('YEAR', now).start).toEqual(new Date('2025-12-31T15:00:00Z'));
});
it('KST로 해가 바뀐 직후면 YEAR·MONTH는 새해 0시부터', () => {
  const newYear = new Date('2026-12-31T15:00:00Z');
  expect(periodRange('YEAR', newYear).start).toEqual(newYear);
  expect(periodRange('MONTH', newYear).start).toEqual(newYear);
});
it('nextUpdateAt은 다음 3시간 경계, 경계 시각이면 그다음', () => {
  expect(nextUpdateAt(now)).toEqual(new Date('2026-12-09T06:00:00Z'));
  expect(nextUpdateAt(new Date('2026-12-09T06:00:00Z'))).toEqual(new Date('2026-12-09T09:00:00Z'));
  expect(nextUpdateAt(new Date('2026-12-09T22:59:59Z'))).toEqual(new Date('2026-12-10T00:00:00Z'));
});
it('kstDay는 KST 날짜', () => {
  expect(kstDay(new Date('2026-12-09T14:59:59Z'))).toBe('2026-12-09');
  expect(kstDay(new Date('2026-12-09T15:00:00Z'))).toBe('2026-12-10');
});
it('parsePeriod는 소문자 4개만 받는다', () => {
  expect(parsePeriod('week')).toBe('WEEK');
  expect(() => parsePeriod('DAY')).toThrow(ApiException);
  expect(() => parsePeriod('hour')).toThrow(ApiException);
});
```

- [ ] **Step 2: 실패 확인 (허락 후)**

Run: `npx vitest run test/unit/leaderboard-period.test.ts`
Expected: FAIL (모듈 없음)

- [ ] **Step 3: `leaderboard-period.ts` 구현**

KST 경계는 `now + 9h`의 UTC 연·월로 자정 시각을 만든 뒤 9시간을 뺀다. `Date.UTC`만 쓰고, 로컬 시간대 API(`getMonth` 등)는 쓰지 않는다.

- [ ] **Step 4: 통과 확인 (허락 후)**

Run: `npx vitest run test/unit/leaderboard-period.test.ts`
Expected: PASS

- [ ] **Step 5: 커밋 (사용자 허락 후)**

```bash
git add src/leaderboard/leaderboard-period.ts test/unit/leaderboard-period.test.ts
git commit -m "리더보드 기간 구간과 갱신 시각 계산"
```

---

### Task 3: 변환 요청 기록

**Files:**
- Create: `src/common/http/client-ip.ts`
- Modify: `src/common/guard/post-rate-limit.guard.ts` (IP 코드를 공용 함수로 교체)
- Modify: `src/conversion/conversion.controller.ts`, `src/conversion/conversion.service.ts`, `src/conversion/conversion.repository.ts`
- Test: `test/unit/client-ip.test.ts`, `test/e2e/conversion-requests.e2e.test.ts`

**Interfaces:**
- Consumes: `kstDay` (Task 2), `ConversionRequest` 모델 (Task 1)
- Produces:
  - `clientIp(request: Request, behindProxy: boolean): string`: 지금 가드의 `clientIp`와 같은 규칙. 못 얻으면 `'unknown'`
  - `hashClientIp(ip: string, day: string): string`: `sha256("{day}:{ip}")`의 hex
  - `ConversionRepository.recordRequest(request: NewConversionRequest): Promise<void>`
    - `interface NewConversionRequest { videoId: string; conversionId: string; ipHash: string; requestDay: string; requestedAt: Date }`
    - P2002(같은 IP·영상·날)는 조용히 넘긴다. 다른 예외는 던진다.
  - `ConversionService.requestConversion(youtubeUrl: string, clientIp: string): Promise<ConversionRequestResult>`: 결과를 정한 뒤 반환 직전에 기록한다. 기록 예외는 잡아서 `logger.error`만 하고, `clientIp === 'unknown'`이면 `logger.warn`을 남긴다.
  - 컨트롤러는 `AppConfig`를 주입받아 `clientIp(request, config.trustProxy > 0)`를 서비스에 넘긴다.

- [ ] **Step 1: 실패하는 단위 테스트 작성** (`test/unit/client-ip.test.ts`)

```ts
const req = (ip: string | undefined, headers: Record<string, string> = {}) =>
  ({ ip, headers }) as unknown as Request;

it('프록시 뒤면 X-Real-IP를 쓴다', () => {
  expect(clientIp(req('10.0.0.1', { 'x-real-ip': '1.2.3.4' }), true)).toBe('1.2.3.4');
});
it('프록시 뒤가 아니면 X-Real-IP를 믿지 않는다', () => {
  expect(clientIp(req('10.0.0.1', { 'x-real-ip': '1.2.3.4' }), false)).toBe('10.0.0.1');
});
it('IP를 못 얻으면 unknown', () => {
  expect(clientIp(req(undefined), false)).toBe('unknown');
});
it('같은 IP라도 날짜가 다르면 해시가 다르다', () => {
  expect(hashClientIp('1.2.3.4', '2026-12-09')).not.toBe(hashClientIp('1.2.3.4', '2026-12-10'));
  expect(hashClientIp('1.2.3.4', '2026-12-09')).toMatch(/^[0-9a-f]{64}$/);
});
```

- [ ] **Step 2: 실패하는 e2e 테스트 작성** (`test/e2e/conversion-requests.e2e.test.ts`)

`createTestApp({ env: { TRUST_PROXY: '1' } })`로 띄우고 `X-Real-IP` 헤더로 IP를 바꾼다. 각 테스트는 `mockVideoId('dft')`로 새 영상을 쓴다.

```ts
it('받아들인 요청마다 videoId·conversionId·KST 날짜를 기록한다', async () => {
  const res = await post(videoId, '1.1.1.1'); // 202
  const rows = await t.prisma.conversionRequest.findMany({ where: { videoId } });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ conversionId: res.body.conversionId, requestDay: kstDay(rows[0].requestedAt) });
  expect(rows[0].ipHash).not.toContain('1.1.1.1');
});
it('같은 IP가 같은 영상을 다시 요청하면(처리 중·캐시 응답 포함) 1건만 남는다', ...);  // 3번 POST, whenIdle 사이에 끼워 CACHED까지 → rows 1개
it('다른 IP면 따로 센다', ...);  // 1.1.1.1, 2.2.2.2 → rows 2개
it('잘못된 URL은 기록하지 않는다', ...);  // youtubeUrl: 'not a url' → 400, conversionRequest.count() 그대로
it('기록이 실패해도 변환 응답은 나간다', async () => {
  vi.spyOn(t.app.get(ConversionRepository), 'recordRequest').mockRejectedValueOnce(new Error('db down'));
  expect((await post(videoId, '3.3.3.3')).status).toBe(202);
});
```

- [ ] **Step 3: 실패 확인 (허락 후)**

Run: `npx vitest run test/unit/client-ip.test.ts test/e2e/conversion-requests.e2e.test.ts`
Expected: FAIL

- [ ] **Step 4: `client-ip.ts` 구현 + 가드가 그 함수를 쓰게 교체**

가드 동작은 바뀌지 않아야 한다. 기존 e2e "요청 수 제한" 테스트가 그대로 통과해야 한다.

- [ ] **Step 5: repository·service·controller 구현**

`requestedAt = new Date()` 한 값으로 `requestDay = kstDay(requestedAt)`와 `ipHash = hashClientIp(ip, requestDay)`를 만든다. 서비스 루프의 세 반환 지점(CACHED/IN_PROGRESS, CREATED)이 모두 기록을 거치도록, 기존 로직은 private 메서드로 옮기고 public 메서드에서 기록한 뒤 반환한다.

- [ ] **Step 6: 통과 확인 (허락 후)**

Run: `npm test`
Expected: 새 테스트와 기존 테스트 모두 PASS. 기존 `conversions.e2e.test.ts`의 응답 필드 목록은 바뀌지 않는다.

- [ ] **Step 7: 커밋 (사용자 허락 후)**

```bash
git add src/common src/conversion test/unit/client-ip.test.ts test/e2e/conversion-requests.e2e.test.ts
git commit -m "변환 요청 기록: IP당 영상당 하루 1건"
```

---

### Task 4: 순위 계산과 스냅샷 저장

**Files:**
- Create: `src/leaderboard/leaderboard-ranking.ts` (순수 함수)
- Create: `src/leaderboard/leaderboard.repository.ts`
- Create: `src/leaderboard/leaderboard.service.ts`
- Create: `src/leaderboard/leaderboard.module.ts`
- Modify: `src/app.module.ts` (`LeaderboardModule` 등록)
- Test: `test/unit/leaderboard-ranking.test.ts`, `test/e2e/leaderboard.e2e.test.ts` (계산 부분)

**Interfaces:**
- Consumes: `periodRange`, `LEADERBOARD_PERIODS`, `LEADERBOARD_SIZE`, `nextUpdateAt` (Task 2), `AppConfig.usesMockData` (기존)
- Produces:
  - `leaderboard-ranking.ts`
    - `interface VideoRequestCount { videoId: string; requestCount: number; lastRequestedAt: Date }`
    - `interface RankedEntry extends VideoRequestCount { rank: number; conversionId: string }`
    - `rankEntries(counts: VideoRequestCount[], displayable: Map<string, string>, limit: number): RankedEntry[]`: `displayable`은 videoId → 보여 줄 conversionId. 거기 없는 영상은 버린다. 요청 수 내림차순 → `lastRequestedAt` 내림차순으로 정렬하고 → 1부터 순위를 매겨 `limit`개를 자른다.
  - `LeaderboardRepository`
    - `countRequests(range: PeriodRange): Promise<VideoRequestCount[]>`: Prisma `conversionRequest.groupBy({ by: ['videoId'], where: { requestedAt: { gte: start, lt: end } }, _count: { _all: true }, _max: { requestedAt: true } })`. raw SQL은 쓰지 않는다(SQLite DateTime 문자열 형식 문제).
    - `findDisplayableConversions(videoIds: string[], isMock: boolean): Promise<Map<string, string>>`: `dedupKey in videoIds`, `status COMPLETED`, `isMock`, `playlistSpotifyId not null`
    - `replaceSnapshot(snapshot: NewSnapshot): Promise<void>`: 트랜잭션 하나로 해당 period의 entries 삭제 → snapshot upsert → entries createMany
      - `interface NewSnapshot { period: LeaderboardPeriod; range: PeriodRange; computedAt: Date; entries: RankedEntry[] }`
    - `findSnapshot(period: LeaderboardPeriod): Promise<SnapshotWithEntries | null>`: entries를 rank 오름차순으로, 각 entry에 `conversion`을 포함해 읽는다
  - `LeaderboardService`
    - `refreshAll(now?: Date): Promise<RefreshResult>`: 네 기간을 같은 `computedAt = now`로 계산·저장한다. 계산이 이미 돌고 있으면 그 Promise를 돌려준다.
      - `interface RefreshResult { computedAt: Date; periods: { period: LeaderboardPeriod; entryCount: number }[] }`
    - `getSnapshot(period: LeaderboardPeriod): Promise<SnapshotWithEntries | null>`

- [ ] **Step 1: 실패하는 단위 테스트 작성** (`test/unit/leaderboard-ranking.test.ts`)

```ts
const at = (iso: string) => new Date(iso);
it('요청 수 내림차순, 같으면 최근 요청이 위', () => {
  const ranked = rankEntries(
    [
      { videoId: 'a', requestCount: 2, lastRequestedAt: at('2026-12-09T01:00:00Z') },
      { videoId: 'b', requestCount: 5, lastRequestedAt: at('2026-12-09T00:00:00Z') },
      { videoId: 'c', requestCount: 2, lastRequestedAt: at('2026-12-09T02:00:00Z') },
    ],
    new Map([['a', 'ca'], ['b', 'cb'], ['c', 'cc']]),
    20,
  );
  expect(ranked.map((e) => [e.rank, e.videoId, e.conversionId])).toEqual([[1, 'b', 'cb'], [2, 'c', 'cc'], [3, 'a', 'ca']]);
});
it('보여 줄 변환이 없는 영상은 빼고 순위를 빈 번호 없이 매긴다', ...); // 'b' 없는 map → [[1,'c'],[2,'a']]
it('limit개까지만', ...); // 25개 입력, limit 20 → 길이 20, 마지막 rank 20
```

- [ ] **Step 2: 실패하는 e2e 테스트 작성** (`test/e2e/leaderboard.e2e.test.ts`, 계산 부분)

이 파일은 실행 시각과 다른 테스트 파일에 영향받지 않게 만든다.
- `beforeEach`에서 `clearDatabase`를 부른다. e2e 파일들은 `test.db` 하나를 같이 쓰고, 다른 파일이 남긴 행이 순위에 섞이면 안 된다.
- 변환은 POST로 만들지 않는다. POST하면 실제 현재 시각으로 요청 행이 생기기 때문이다. 대신 파일 안의 helper로 DB에 바로 만든다.
  - `completedConversion(videoId, overrides?)`: `t.prisma.conversion.create`로 `dedupKey: videoId`, `isMock: true`, `status: 'COMPLETED'`, 영상 3필드(`videoTitle`·`channelTitle`·`thumbnailUrl`), 플레이리스트 4필드(`playlistSpotifyId`·`playlistUrl`·`playlistName`·`playlistTrackCount`)를 채운다.
  - `addRequests(videoId, conversionId, requestedAt[])`: 시각마다 `ipHash`를 서로 다르게(`'ip-' + i`) 넣는다.
- 요청 시각은 `refreshAll(now)`에 넘기는 고정 `now`를 기준으로 정한다.

```ts
it('DAY는 24시간 넘은 요청을 빼고 WEEK는 넣는다', ...);
it('실패한 변환, 처리 중인 변환, isMock이 지금 모드와 다른 변환은 순위에 없다', ...);
  // completedConversion(id, { status: 'FAILED' }) / { status: 'MATCHING' } / { isMock: false } 에 각각 요청을 넣는다
it('영상 정보 없이 완료된 변환(video 필드 null)도 플레이리스트가 있으면 순위에 든다', ...);
  // completedConversion(id, { videoTitle: null, channelTitle: null, thumbnailUrl: null })
it('refreshAll을 동시에 두 번 불러도 둘 다 성공하고 항목이 중복되지 않는다', async () => {
  const [a, b] = await Promise.all([service.refreshAll(now), service.refreshAll(now)]);
  expect(a).toEqual(b);
  const entries = await t.prisma.leaderboardEntry.findMany({ where: { period: 'DAY' } });
  expect(new Set(entries.map((e) => e.rank)).size).toBe(entries.length);
});
```

- [ ] **Step 3: 실패 확인 (허락 후)**

Run: `npx vitest run test/unit/leaderboard-ranking.test.ts test/e2e/leaderboard.e2e.test.ts`
Expected: FAIL

- [ ] **Step 4: ranking·repository·service 구현**

`LeaderboardModule`(providers: Service, Repository)을 만들어 `AppModule`에 등록해야 e2e에서 `t.app.get(LeaderboardService)`가 된다. 컨트롤러·스케줄러는 Task 5에서 추가한다.

- [ ] **Step 5: 통과 확인 (허락 후)**

Run: `npx vitest run test/unit/leaderboard-ranking.test.ts test/e2e/leaderboard.e2e.test.ts`
Expected: PASS

- [ ] **Step 6: 커밋 (사용자 허락 후)**

```bash
git add src/leaderboard src/app.module.ts test/unit/leaderboard-ranking.test.ts test/e2e/leaderboard.e2e.test.ts
git commit -m "리더보드 순위 계산과 스냅샷 저장"
```

---

### Task 5: 조회·갱신 API, 스케줄러, 문서

**Files:**
- Create: `src/leaderboard/leaderboard.controller.ts`, `src/leaderboard/leaderboard.scheduler.ts`, `src/leaderboard/dto/leaderboard.response.ts`
- Modify: `src/leaderboard/leaderboard.module.ts` (controller, scheduler, `PostRateLimitGuard` 추가)
- Modify: `src/conversion/dto/conversion.response.ts` (`toVideo`, `toPlaylist`, `toIsoSeconds`를 export)
- Modify: `README.md`, `public/index.html`
- Test: `test/e2e/leaderboard.e2e.test.ts` (API 부분 추가)

**Interfaces:**
- Consumes: `LeaderboardService` (Task 4), `parsePeriod`, `toPeriodPath`, `nextUpdateAt` (Task 2), `toVideo`/`toPlaylist`/`toIsoSeconds`
- Produces:
  - `GET /api/v1/leaderboards/:period` → spec 4.1의 응답. 필드 순서: `period, range{from,to}, computedAt, nextUpdateAt, entries[]`. entry 필드 순서: `rank, requestCount, conversionId, video, playlist`. `video`는 `toVideo` 결과라 null일 수 있다. `nextUpdateAt`은 `computedAt`이 아니라 응답하는 순간의 `nextUpdateAt(new Date())`다(정기 계산을 놓친 뒤에도 지난 시각이 나오지 않게). 스냅샷이 아직 없으면 `computedAt`·`range`·`nextUpdateAt`은 `refreshAll`을 한 번 돌린 결과로 채운다(부팅 계산 전에 요청이 올 일은 없지만 안전장치).
  - `POST /api/v1/leaderboards/refresh` → spec 4.2의 응답, 200(Nest POST 기본값 201을 `@HttpCode(200)`으로 바꾼다), `@UseGuards(PostRateLimitGuard)`
  - `toLeaderboardResponse(snapshot: SnapshotWithEntries): LeaderboardResponse`
  - `LeaderboardScheduler implements OnApplicationBootstrap, OnModuleDestroy`: 부팅 때 `await refreshAll()`, 그 뒤 `nextUpdateAt(now) - now`만큼 `setTimeout(...).unref()`하고, 실행할 때마다 다시 예약한다. 계산 예외는 `logger.error`만 하고 예약은 이어 간다. destroy 때 타이머를 해제한다.

- [ ] **Step 1: 실패하는 e2e 테스트 추가**

```ts
const BOARD_FIELDS = ['period', 'range', 'computedAt', 'nextUpdateAt', 'entries'];
const ENTRY_FIELDS = ['rank', 'requestCount', 'conversionId', 'video', 'playlist'];

// Task 4의 beforeEach(clearDatabase)와 helper(completedConversion, addRequests)를 그대로 쓴다.
// refresh API는 실제 현재 시각으로 계산하므로, 요청 시각은 Date.now() 기준 몇 분 전으로 넣는다.
it('GET /leaderboards/day는 필드 순서대로, entry마다 영상·플레이리스트를 준다', async () => {
  // completedConversion 하나 + addRequests 2건(서로 다른 ipHash, 10분 전·5분 전) → POST /leaderboards/refresh → GET
  expect(Object.keys(res.body)).toEqual(BOARD_FIELDS);
  expect(Object.keys(res.body.entries[0])).toEqual(ENTRY_FIELDS);
  expect(res.body.entries[0]).toMatchObject({ rank: 1, requestCount: 2 });
  expect(res.body.computedAt).toMatch(ISO_SECONDS);
  expect(res.body.entries[0].playlist.url).toEqual(expect.any(String));
});
it('같은 영상의 실패 행과 완료 행에 나뉜 요청을 합치고, 완료 행을 가리킨다', ...);
  // 같은 videoId로 실패 행(status FAILED, dedupKey null)을 만들어 그 conversionId로 요청 1건, 완료 행으로 요청 1건 → requestCount 2, conversionId = 완료 행
it('영상 정보 없이 완료된 변환은 video: null, playlist는 채워서 준다', ...);
it('요청이 없으면 entries는 []', ...);
it('잘못된 period는 400 INVALID_REQUEST, details.field = period', async () => {
  const res = await t.http().get('/api/v1/leaderboards/hour');
  expect(res.status).toBe(400);
  expect(res.body.error).toMatchObject({ code: 'INVALID_REQUEST', details: { field: 'period' } });
});
it('POST /leaderboards/refresh는 200과 네 기간의 항목 수를 준다', async () => {
  expect(res.status).toBe(200);
  expect(res.body.periods.map((p) => p.period)).toEqual(['day', 'week', 'month', 'year']);
});
```

- [ ] **Step 2: 실패 확인 (허락 후)**

Run: `npx vitest run test/e2e/leaderboard.e2e.test.ts`
Expected: 새 테스트 FAIL

- [ ] **Step 3: DTO·controller·scheduler 구현, module 연결**

controller 경로는 `api/v1/leaderboards`다. `refresh` 라우트를 `:period`보다 먼저 선언한다. 둘은 메서드가 달라 충돌하지 않지만 읽기 쉽게 하려는 것이다.

- [ ] **Step 4: 통과 확인 (허락 후)**

Run: `npm test`
Expected: 전체 PASS. 스케줄러 타이머 때문에 테스트 프로세스가 끝나지 않는 일이 없어야 한다(`unref` 확인).

- [ ] **Step 5: lint·typecheck**

Run: `npm run lint && npm run typecheck`
Expected: 에러 없음

- [ ] **Step 6: 문서·테스트 페이지**

- README "실행" 절의 API 목록에 `GET /api/v1/leaderboards/{day|week|month|year}`, `POST /api/v1/leaderboards/refresh`(테스트용)를 추가한다.
- README "docs/PLAN.md와 다른 점"에 한 줄 추가: "리더보드: 요청 기록(IP당 영상당 하루 1건)과 3시간마다 계산하는 순위 스냅샷. 설계는 `docs/leaderboard.md`".
- `public/index.html`에 기간 버튼 4개와 "지금 갱신" 버튼을 넣고, 결과 JSON을 기존 출력 영역에 보여 준다.

- [ ] **Step 7: 커밋 (사용자 허락 후)**

```bash
git add src/leaderboard src/conversion/dto/conversion.response.ts README.md public/index.html test/e2e/leaderboard.e2e.test.ts
git commit -m "리더보드 조회·갱신 API와 3시간 주기 스케줄러"
```
