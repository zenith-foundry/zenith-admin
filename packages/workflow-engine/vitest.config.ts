import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    pool: 'vmForks',
    include: ['src/**/*.test.ts'],
    typecheck: { enabled: true, include: ['src/**/*.test.ts'] },
  },
});
