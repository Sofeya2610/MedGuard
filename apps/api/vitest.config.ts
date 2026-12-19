import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    testTimeout: 20000,
    coverage: {
      provider: 'v8',
      reportsDirectory: '../../docs/tests/results/coverage-api',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.ts'],
      exclude: ['**/*.test.ts', 'dist/**', 'src/cli/**', 'src/server.ts', 'src/db/*-cli.ts'],
    },
  },
});
