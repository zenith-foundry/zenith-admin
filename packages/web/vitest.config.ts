import { defineConfig } from 'vitest/config';

/** web 测试入口；project 实体在 vitest.app.config.ts，由根聚合配置统一登记。 */
export default defineConfig({
  test: {
    projects: ['./vitest.app.config.ts'],
  },
});
