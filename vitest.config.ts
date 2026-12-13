import path from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * Tests never touch a real database or a live provider API. The env values below satisfy src/config/env.ts so
 * modules can be imported; DATABASE_URI points at a closed local port and is never connected to.
 */
export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URI: 'mongodb://127.0.0.1:1/llc-test',
      JWT_ACCESS_SECRET: 'test-access-secret-test-access-secret-0123456789',
      JWT_REFRESH_SECRET: 'test-refresh-secret-test-refresh-secret-0123456789',
      GEMINI_API_KEY: '',
      SEARCH_API_KEY: '',
      BING_WEBMASTER_API_KEY: '',
      GSC_CLIENT_EMAIL: '',
      GSC_PRIVATE_KEY: '',
    },
  },
});
