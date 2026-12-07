import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Nest DI와 class-validator는 데코레이터 메타데이터가 필요하다. esbuild는 이를 만들지 않으므로 swc로 변환한다.
const plugins = [swc.vite({ module: { type: 'es6' } })];

export default defineConfig({
  test: {
    setupFiles: ['test/setup.ts'],
    testTimeout: 20_000,
    projects: [
      { plugins, extends: true, test: { name: 'unit', include: ['test/unit/**/*.test.ts'] } },
      {
        plugins,
        extends: true,
        test: {
          name: 'e2e',
          include: ['test/e2e/**/*.test.ts'],
          // 테스트 DB에 마이그레이션을 적용한다. 단위 테스트는 DB 없이 돈다.
          globalSetup: ['test/global-setup.ts'],
          fileParallelism: false,
        },
      },
    ],
  },
});
