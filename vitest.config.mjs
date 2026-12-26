import dotenv from 'dotenv';
import { defineConfig } from 'vitest/config';

dotenv.config({ path: '.env.test', override: true });

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/validation.test.js', 'tests/routes.test.js'],
    globalSetup: ['./tests/setup/reset-test-db.js'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000
  }
});
