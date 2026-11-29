/**
 * Settings › Hakkında: the copyright line, the GPL notice and the buttons for the licence text, the
 * third-party licences and the source code (hidden while its address is the OWNER placeholder).
 *  - the action against an injected API (node);
 *  - the section in the browser preview with the mock API (Playwright Chromium; skipped without it).
 */
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize, resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { build } from 'vite'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { COPYRIGHT, SOURCE_PUBLISHED } from '../../src/shared/constants'
import type { YakalaAPI } from '../../src/shared/types'
import { setApi } from '../../src/renderer/src/api'
import { en } from '../../src/renderer/src/i18n/en'
import { tr } from '../../src/renderer/src/i18n/tr'
import { actions } from '../../src/renderer/src/state/actions'
import { useToasts } from '../../src/renderer/src/state/toasts'

describe('actions.openLicenses', () => {
  afterEach(() => {
    setApi(null)
    useToasts.setState({ toasts: [] })
  })

  const inject = (answer: boolean | Error): string[] => {
    const asked: string[] = []
    setApi({
      openLicenses: async (what: 'text' | 'folder') => {
        asked.push(what)
        if (answer instanceof Error) throw answer
        return answer
      }
    } as unknown as YakalaAPI)
    return asked
  }

  it('asks the main process for the licence text or the folder, and says nothing when it opened', async () => {
    const asked = inject(true)
    await actions.openLicenses('text')
    await actions.openLicenses('folder')
    expect(asked).toEqual(['text', 'folder'])
    expect(useToasts.getState().toasts).toEqual([])
  })

  it('says so when the licence files are missing', async () => {
    inject(false)
    await actions.openLicenses('folder')
    expect(useToasts.getState().toasts.map((t) => [t.tone, t.title])).toEqual([['error', tr.settings.about.licensesMissing]])
  })

  it('the texts: GPL-3.0-or-later without warranty, in both languages', () => {
    expect(tr.settings.about.licenseText).toMatch(/^Yakala özgür yazılımdır: .*GNU Genel Kamu Lisansı’nın 3\. sürümü ya da \(dilersen\) daha sonraki/)
    expect(tr.settings.about.licenseText).toContain('HİÇBİR GARANTİ')
    expect(en.settings.about.licenseText).toMatch(/^Yakala is free software: .*either version 3 of the License, or \(at your option\) any later version\./)
    expect(en.settings.about.licenseText).toContain('WITHOUT ANY WARRANTY')
    expect([tr, en].map((d) => [d.settings.about.licenseFile, d.settings.about.thirdPartyLicenses, d.settings.about.sourceCode])).toEqual([
      ['Lisans metni', 'Üçüncü taraf lisansları', 'Kaynak kodu'],
      ['License text', 'Third-party licenses', 'Source code']
    ])
    expect(COPYRIGHT).toBe('Copyright © 2026 The Yakala Authors')
  })
})

const root = resolve(__dirname, '../..')
const outDir = join(root, 'test-output', `ui-about-dist-${process.pid}`)
const hasChromium = (() => {
  try {
    return existsSync(chromium.executablePath())
  } catch {
    return false
  }
})()
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png'
}

describe.skipIf(!hasChromium)('Settings › Hakkında in the browser preview', () => {
  let server: Server
  let browser: Browser
  let base = ''

  beforeAll(async () => {
    vi.setConfig({ expect: { poll: { timeout: 15_000, interval: 50 } } })
    await build({ configFile: join(root, 'vite.web.config.ts'), logLevel: 'error', build: { outDir, emptyOutDir: true } })
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x')
      let file = normalize(join(outDir, decodeURIComponent(url.pathname)))
      if (!file.startsWith(outDir)) {
        res.writeHead(403).end()
        return
      }
      if (!existsSync(file) || statSync(file).isDirectory()) file = join(outDir, 'index.html')
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' })
      res.end(readFileSync(file))
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    browser = await chromium.launch()
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()))
    rmSync(outDir, { recursive: true, force: true })
  })

  async function about(query: string): Promise<{ page: Page; errors: string[] }> {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`)
    })
    await page.goto(`${base}/?clipboard=0&view=settings&${query}`)
    await page.locator('#settings-about').waitFor({ timeout: 50_000 })
    // Count what the page asks for, then let the mock answer as before.
    await page.evaluate(() => {
      const w = globalThis as unknown as { yakala: YakalaAPI; __asked: string[] }
      const open = w.yakala.openLicenses.bind(w.yakala)
      w.__asked = []
      w.yakala.openLicenses = (what) => {
        w.__asked.push(what)
        return open(what)
      }
    })
    return { page, errors }
  }

  it('shows the copyright line, the GPL notice and the licence buttons; no source link while the address is a placeholder', async () => {
    const { page, errors } = await about('lang=tr')
    const section = page.locator('#settings-about')
    await section.getByText(COPYRIGHT, { exact: true }).waitFor()
    await section.getByText('Yakala özgür yazılımdır:', { exact: false }).waitFor()
    const buttons = section.locator('[data-about="license"]').getByRole('button')
    expect(await buttons.allTextContents()).toEqual(SOURCE_PUBLISHED ? ['Lisans metni', 'Üçüncü taraf lisansları', 'Kaynak kodu'] : ['Lisans metni', 'Üçüncü taraf lisansları'])
    await section.getByRole('button', { name: 'Lisans metni' }).click()
    await section.getByRole('button', { name: 'Üçüncü taraf lisansları' }).click()
    await expect.poll(() => page.evaluate(() => (globalThis as unknown as { __asked: string[] }).__asked)).toEqual(['text', 'folder'])
    await page.close()
    expect(errors).toEqual([])
  })

  it('in English', async () => {
    const { page, errors } = await about('lang=en')
    const section = page.locator('#settings-about')
    await section.getByText('Yakala is free software:', { exact: false }).waitFor()
    expect(await section.locator('[data-about="license"]').getByRole('button').allTextContents()).toEqual(
      SOURCE_PUBLISHED ? ['License text', 'Third-party licenses', 'Source code'] : ['License text', 'Third-party licenses']
    )
    await page.close()
    expect(errors).toEqual([])
  })
})
