import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['{server/test,web/src,deploy}/**/*.test.ts'],
    globalSetup: './server/test/database.ts',
  },
})
