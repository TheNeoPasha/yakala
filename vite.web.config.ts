/**
 * Browser-only preview of the renderer (no Electron): `npm run web` → http://localhost:5174
 * The renderer detects that window.yakala is missing and installs its mock API
 * (src/renderer/src/mock/, a separate lazily loaded chunk), so every screen can be developed
 * and screenshotted in a browser. URL parameters set up scenarios, e.g.
 *   /?scenario=empty  /?onboarding=1  /?theme=light  /?lang=en  /?view=settings
 *   /?probe=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dx  /?engine=updating  /?freeze=1
 * (see src/renderer/src/mock/index.ts).
 */
import { resolve } from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  plugins: [react(), tailwindcss()],
  // The browser preview loads the mock API (src/renderer/src/main.tsx); Electron's build leaves it out.
  define: { __YAKALA_WEB__: 'true' },
  server: { port: 5174, strictPort: true },
  // `vite build --config vite.web.config.ts` (static preview build) must not write into src/.
  build: { outDir: resolve(__dirname, 'out/web'), emptyOutDir: true }
})
