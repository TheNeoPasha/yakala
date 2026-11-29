import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const shared = { '@shared': resolve('src/shared') }

export default defineConfig({
  main: {
    resolve: { alias: shared }
  },
  preload: {
    resolve: { alias: shared }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        ...shared
      }
    },
    plugins: [react(), tailwindcss()],
    // No mock API in the app (src/renderer/src/main.tsx): only the browser preview and `npm run dev` load it.
    define: { __YAKALA_WEB__: 'false' },
    // electron-vite leaves the renderer unminified by default (≈1.8 MB); minify for a faster first paint.
    build: { minify: true }
  }
})
