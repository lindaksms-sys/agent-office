import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'src/shared') } },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The sign-in tests listen on the same fixed local ports the app uses, so two files can't run at once.
    fileParallelism: false
  }
})
