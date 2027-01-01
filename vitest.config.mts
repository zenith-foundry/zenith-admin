import { defineConfig } from 'vitest/config';

// 根目录聚合配置：`pnpm exec vitest run` 从仓库根目录统一发现各包测试项目。
// 各包自己的测试以包内 vitest.config.ts 为准，新增或调整 project 时同步在此登记。
export default defineConfig({
  test: {
    projects: [
      'packages/shared/vitest.config.ts',
      'packages/workflow-engine/vitest.config.ts',
      'packages/server/vitest.config.ts',
      'packages/web/vitest.app.config.ts',
    ],
  },
});
