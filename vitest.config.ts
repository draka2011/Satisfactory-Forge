import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['etl/__tests__/**/*.test.ts', 'src/**/*.test.ts'],
    testTimeout: 30000,
  },
});
