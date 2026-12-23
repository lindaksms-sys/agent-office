import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { senderScript } from './scripts/sender-plugin'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin(), senderScript()],
    resolve: { alias: { '@shared': resolve('src/shared') } },
    // Two ways in: the desktop app, and the same brain with no window for a computer that stays on.
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), server: resolve('src/server/index.ts') } } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': resolve('src/shared') } }
  },
  renderer: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    plugins: [react()]
  }
})
