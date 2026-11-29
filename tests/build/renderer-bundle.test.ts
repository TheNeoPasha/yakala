/**
 * The installed app's renderer carries no mock API. The demo list, its made-up paths and installMock
 * belong to the browser preview (npm run web, the UI tests): src/renderer/src/main.tsx imports the mock
 * only when __YAKALA_WEB__ (vite.web.config.ts) or a development build says so. This builds the
 * renderer the way `npm run dist` does (electron.vite.config.ts) into a private folder.
 */
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const root = resolve(__dirname, '..', '..')
const outDir = join(root, 'test-output', `renderer-bundle-${process.pid}`)

describe('Electron renderer bundle', () => {
  afterAll(() => rmSync(outDir, { recursive: true, force: true }))

  it('has no mock chunk and none of the demo data', async () => {
    const nodeEnv = process.env.NODE_ENV
    try {
      const { resolveConfig } = await import('electron-vite')
      const { build } = await import('vite')
      const { config } = await resolveConfig({ root, logLevel: 'error', build: { outDir } }, 'build', 'production')
      expect(config?.renderer).toBeTruthy()
      await build(config!.renderer!)
    } finally {
      process.env.NODE_ENV = nodeEnv
    }
    const assets = join(outDir, 'renderer', 'assets')
    expect(existsSync(join(outDir, 'renderer', 'index.html'))).toBe(true)
    const scripts = readdirSync(assets).filter((f) => f.endsWith('.js'))
    expect(scripts.some((f) => /^index-.+\.js$/.test(f))).toBe(true)
    expect(scripts.filter((f) => /^mock/i.test(f))).toEqual([])
    for (const f of scripts) {
      const js = readFileSync(join(assets, f), 'utf8')
      // A demo title and a mock path from src/renderer/src/mock/api.ts, and the installer itself.
      expect(js, f).not.toContain('Kapadokya Üzerinde')
      expect(js, f).not.toContain('Users\\\\Kullanici')
      expect(js, f).not.toContain('installMock')
    }
  }, 180_000)
})
