/**
 * ACRCloud File Scanning 컨테이너를 만들고 ACRCLOUD_CONTAINER_ID를 .env에 저장한다.
 * 같은 이름의 컨테이너가 이미 있으면 새로 만들지 않고 그 ID를 쓴다.
 *
 *   npm run acrcloud:setup
 *
 * 사전 조건
 *   - .env에 ACRCLOUD_TOKEN (콘솔 Account → Developer Settings에서 filescanning 권한으로 발급)
 *   - 선택: ACRCLOUD_REGION (기본 ap-southeast-1)
 *
 * Node 24는 타입만 지워서 바로 실행하므로 빌드 없이 돈다. (타입 전용 문법만 쓸 것)
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CONTAINER_NAME = 'dubu';
const ENV_PATH = join(import.meta.dirname, '..', '.env');

interface Container {
  id: number;
  name: string;
  region: string;
}

const token = process.env.ACRCLOUD_TOKEN;
const region = process.env.ACRCLOUD_REGION ?? 'ap-southeast-1';
if (!token) {
  console.error('.env에 ACRCLOUD_TOKEN을 먼저 넣어 주세요.');
  process.exit(1);
}

const container = (await findContainer()) ?? (await createContainer());
saveEnv('ACRCLOUD_REGION', region);
saveEnv('ACRCLOUD_CONTAINER_ID', String(container.id));
console.log(
  `완료: 컨테이너 ${container.name} (id ${container.id}, ${container.region})를 .env에 저장했습니다.`,
);

async function findContainer(): Promise<Container | null> {
  const { data } = await request<{ data: Container[] }>('GET', '/api/fs-containers?per_page=100');
  return data.find((item) => item.name === CONTAINER_NAME && item.region === region) ?? null;
}

async function createContainer(): Promise<Container> {
  const { data } = await request<{ data: Container }>('POST', '/api/fs-containers', {
    name: CONTAINER_NAME,
    region,
    audio_type: 'linein',
    buckets: ['ACRCloud Music'],
    engine: 1,
    policy: { type: 'traverse', interval: 0, rec_length: 10 },
  });
  return data;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`https://api-v2.acrcloud.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) {
    console.error(`${method} ${path} 실패 (${response.status}): ${text.slice(0, 500)}`);
    process.exit(1);
  }
  return JSON.parse(text) as T;
}

function saveEnv(key: string, value: string): void {
  const line = `${key}=${value}`;
  const pattern = new RegExp(`^${key}=.*$`, 'm');
  const current = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8') : '';
  const next = pattern.test(current)
    ? current.replace(pattern, line)
    : `${current.replace(/\n?$/, '\n')}${line}\n`;
  writeFileSync(ENV_PATH, next);
}
