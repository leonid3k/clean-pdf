import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // e2e используют общий Chromium — не распараллеливаем файлы
    fileParallelism: false,
  },
});
