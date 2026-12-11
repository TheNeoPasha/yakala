/**
 * Yakala's own updates in the window (src/renderer/src/features/update).
 *  - what the buttons ask the main process for, against an injected API (node);
 *  - the banner, the windows and Settings › Hakkında in the browser preview with the mock API
 *    (`?update=…`, src/renderer/src/mock/update.ts; Playwright Chromium; skipped without it).
 */
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize, resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { build } from 'vite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUpdateStatus } from '../../src/shared/app-update'
import type { YakalaAPI } from '../../src/shared/types'
import { setApi } from '../../src/renderer/src/api'
import { longDate, windowsName } from '../../src/renderer/src/features/update/names'
import { updates, useUpdateUi } from '../../src/renderer/src/features/update/store'
import { updateEn } from '../../src/renderer/src/i18n/update.en'
import { updateTr } from '../../src/renderer/src/i18n/update.tr'
import { useData } from '../../src/renderer/src/state/data'
import { handleIntent } from '../../src/renderer/src/state/sync'
import { useToasts } from '../../src/renderer/src/state/toasts'

describe('names', () => {
  it('a Windows version as people know it', () => {
    expect(windowsName('10.0.22000')).toBe('11')
    expect(windowsName('10.0.26100')).toBe('11 (26100)')
    expect(windowsName('10.0.19045')).toBe('10 (19045)')
    expect(windowsName(undefined)).toBe('')
  })

  it('the day of a release, on every computer the same', () => {
    expect(longDate('2026-12-15', 'tr')).toBe('15 Aralık 2026')
    expect(longDate('2026-12-15', 'en')).toBe('December 15, 2026')
    expect(longDate('', 'tr')).toBe('')
  })
})

describe('the buttons', () => {
  const idle: AppUpdateStatus = { phase: 'idle', installed: { version: '1.0.7', date: '2026-12-15', notes: { tr: ['a'], en: ['b'] } } }
  let asked: string[] = []
  let answer: AppUpdateStatus = idle
  beforeEach(() => {
    asked = []
    answer = idle
    const api = new Proxy({}, { get: (_t, name: string) => async (arg?: string) => (asked.push([name, arg].filter(Boolean).join(' ')), answer) })
    setApi(api as YakalaAPI)
  })
  afterEach(() => {
    setApi(null)
    useUpdateUi.setState({ status: null, open: null })
    useToasts.setState({ toasts: [] })
    useData.setState({ stats: { ...useData.getState().stats, active: 0, queued: 0 } })
  })

  it('"Güncelle" starts at once; when downloads run or wait it first asks what to do with them', () => {
    updates.go()
    expect(asked).toEqual(['startAppUpdate idle'])
    useData.setState({ stats: { ...useData.getState().stats, active: 0, queued: 3 } })
    updates.go()
    expect(asked).toHaveLength(1)
    expect(useUpdateUi.getState().open).toBe('offer')
    updates.start('now')
    expect(asked.at(-1)).toBe('startAppUpdate now')
    expect(useUpdateUi.getState().open).toBeNull()
  })

  it('"Güncelle" for a version that Yakala cannot install itself: the window that says what to do, not nothing', () => {
    const offer = { version: '1.0.8', date: '2026-12-20', notes: { tr: ['a'], en: ['b'] }, size: 1, page: 'https://example.com/x' }
    for (const blocked of ['by-hand', 'windows'] as const) {
      useUpdateUi.setState({ status: { ...idle, offer: { ...offer, blocked } }, open: null })
      updates.go()
      expect(useUpdateUi.getState().open, blocked).toBe('offer')
    }
    expect(asked).toEqual([])
  })

  it('"Sonra" and × say what is put away', () => {
    updates.hide('offer')
    updates.hide('problem')
    expect(asked).toEqual(['hideAppUpdate offer', 'hideAppUpdate problem'])
  })

  it('after an update it says so once, and tells the main process that it was said', async () => {
    answer = { ...idle, news: { from: '1.0.6' } }
    await updates.check()
    await updates.check()
    expect(useToasts.getState().toasts.map((t) => t.title)).toEqual([updateTr.news.title('1.0.7')])
    expect(asked).toEqual(['checkAppUpdate', 'hideAppUpdate news', 'checkAppUpdate'])
  })
})

it('the click on Windows’ notification after an update opens the list of what is new', () => {
  handleIntent({ type: 'show' })
  expect(useUpdateUi.getState().open).toBeNull()
  handleIntent({ type: 'show', notes: true })
  expect(useUpdateUi.getState().open).toBe('installed')
  useUpdateUi.setState({ open: null })
})

describe('the texts', () => {
  it('nothing is promised that Yakala does not do: every problem says what to do or that nothing is to be done', () => {
    for (const t of [updateTr, updateEn]) {
      for (const [code, text] of Object.entries(t.problems)) {
        expect(text.title.length, code).toBeGreaterThan(5)
        expect(text.hint.length, code).toBeGreaterThan(20)
        expect(text.title.length, code).toBeLessThanOrEqual(60)
        expect(text.hint, code).toMatch(/[.]$/)
        // An update that went wrong is not tried again by itself.
        expect(text.hint, code).not.toMatch(/dener\.|bakar\.|Yakala will/)
      }
      // The release page has a button next to these.
      for (const code of ['cannot-write', 'gone', 'start-failed', 'install-failed'] as const) expect(t.problems[code].hint, code).toMatch(/sürüm sayfasından|release page/)
    }
  })

  it('are for people who do not know what a signature is', () => {
    const all = (v: unknown): string[] => (typeof v === 'string' ? [v] : typeof v === 'object' && v ? Object.values(v).flatMap(all) : [])
    for (const text of [...all(updateTr), ...all(updateEn)]) expect(text).not.toMatch(/imza|derleme|SHA|paket|manifest|\bsign(?:ed|ature)\b|package/i)
  })

  it('say what GitHub sees', () => {
    expect(updateTr.about.autoHint).toContain('IP adresini görür')
    expect(updateEn.about.autoHint).toContain('IP address')
  })
})

const root = resolve(__dirname, '../..')
const outDir = join(root, 'test-output', `ui-update-dist-${process.pid}`)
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

describe.skipIf(!hasChromium)('in the browser preview', () => {
  let server: Server
  let browser: Browser
  let base = ''
  let errors: string[] = []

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

  /** The smallest window Yakala allows. */
  async function open(query: string): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 }, colorScheme: 'dark' })
    errors = []
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`)
    })
    await page.goto(`${base}/?clipboard=0&${query}`)
    await page.locator('main').first().waitFor({ timeout: 50_000 })
    return page
  }
  const banner = (page: Page): ReturnType<Page['locator']> => page.locator('[data-update-banner]')
  async function done(page: Page): Promise<void> {
    expect(await page.evaluate('document.documentElement.scrollWidth - window.innerWidth')).toBe(0)
    await page.close()
    expect(errors).toEqual([])
  }

  it('an offer: the list of what is new, and from "Güncelle" to the countdown, which Esc stops', async () => {
    const page = await open('lang=tr&scenario=empty&update=offer')
    await banner(page).getByText(updateTr.banner.offer('1.0.7')).waitFor()
    await banner(page).getByRole('button', { name: updateTr.whatsNew }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(updateTr.dialog.what).waitFor()
    expect(await dialog.locator('[data-release-notes] li').count()).toBeGreaterThan(1)
    expect(await dialog.getByText(longDate('2026-12-15', 'tr')).count()).toBe(1)
    await dialog.getByRole('button', { name: updateTr.update, exact: true }).click()
    await banner(page).getByText(updateTr.banner.downloading('1.0.7')).waitFor()
    await banner(page).getByRole('button', { name: updateTr.stop }).waitFor()
    await page.getByText(/^Yakala \d+ saniye içinde kapanıp güncellenecek$/).waitFor()
    await page.keyboard.press('Escape')
    await banner(page).getByText(updateTr.banner.offer('1.0.7')).waitFor()
    await done(page)
  })

  it('"Sonra" is the one word for not now: while it waits and in the countdown the offer is back', async () => {
    for (const mode of ['waiting', 'countdown']) {
      const page = await open(`lang=tr&scenario=empty&update=${mode}`)
      const place = mode === 'waiting' ? banner(page) : page.getByRole('dialog')
      await place.getByRole('button', { name: updateTr.later, exact: true }).click()
      await banner(page).getByText(updateTr.banner.offer('1.0.7')).waitFor()
      await done(page)
    }
  })

  it('downloads that run: "Güncelle" asks first, and the main way is to wait for them', async () => {
    const page = await open('lang=tr&update=offer')
    await banner(page).getByRole('button', { name: updateTr.update, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: updateTr.updateNow }).waitFor()
    await dialog.getByRole('button', { name: updateTr.updateWhenDone }).click()
    await banner(page).getByText(updateTr.banner.downloading('1.0.7')).waitFor()
    await done(page)
  })

  it('"Sonra" puts the banner away', async () => {
    const page = await open('lang=en&scenario=empty&update=offer')
    await banner(page).getByRole('button', { name: updateEn.later }).click()
    await banner(page).waitFor({ state: 'detached' })
    await done(page)
  })

  it('on the way to the new version a problem is said in the banner, and by hand is one way out', async () => {
    const page = await open('lang=tr&scenario=empty&update=start-failed')
    await banner(page).getByText(updateTr.problems['start-failed'].title).waitFor()
    expect(await banner(page).getAttribute('role')).toBe('alert')
    expect(await banner(page).getByRole('button', { name: updateTr.releasePage }).count()).toBe(1)
    await banner(page).getByRole('button', { name: 'Kapat' }).click()
    await banner(page).getByText(updateTr.banner.offer('1.0.7')).waitFor() // the offer is still there
    await done(page)
  })

  it('inside another app’s package the button starts Yakala again', async () => {
    const page = await open('lang=tr&scenario=empty&update=inside-package')
    await banner(page).getByRole('button', { name: updateTr.restart }).waitFor()
    expect(await banner(page).getByRole('button', { name: updateTr.update, exact: true }).count()).toBe(0)
    await done(page)
  })

  it('a look that failed is said in Hakkında only', async () => {
    const page = await open('lang=tr&scenario=empty&view=settings&update=unreachable')
    const row = page.locator('[data-about="updates"]')
    await row.getByText(updateTr.problems.unreachable.title).waitFor()
    expect(await banner(page).count()).toBe(0)
    await row.getByRole('button', { name: updateTr.about.check }).waitFor()
    await done(page)
  })

  it('Hakkında with an offer: it can be installed, and one can still look for a newer one (with the daily look off nothing else does)', async () => {
    const page = await open('lang=tr&scenario=empty&view=settings&update=offer')
    const row = page.locator('[data-about="updates"]')
    await row.getByText(updateTr.banner.offer('1.0.7')).waitFor()
    await row.getByRole('button', { name: updateTr.update, exact: true }).waitFor()
    await row.getByRole('button', { name: updateTr.about.check }).click()
    await row.getByText(updateTr.about.checking).waitFor()
    await row.getByText(updateTr.banner.offer('1.0.7')).waitFor()
    await done(page)
  })

  it('a version that has to be installed by hand: the button in Hakkında says so, and leads to the release page', async () => {
    const page = await open('lang=tr&scenario=empty&view=settings&update=by-hand')
    await page.locator('[data-about="updates"]').getByRole('button', { name: updateTr.update, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText(updateTr.blocked.byHand('1.0.7').title).waitFor()
    expect(await dialog.getByRole('button', { name: updateTr.releasePage }).count()).toBe(1)
    expect(await dialog.getByRole('button', { name: updateTr.update, exact: true }).count()).toBe(0)
    await done(page)
  })

  it('Hakkında: up to date, the list of this version, the look by hand, the switch', async () => {
    const page = await open('lang=en&scenario=empty&view=settings&update=none')
    const row = page.locator('[data-about="updates"]')
    await row.getByText(updateEn.about.upToDate).waitFor()
    await row.getByRole('button', { name: updateEn.whatsNew }).click()
    await page.getByRole('dialog').getByText(updateEn.dialog.list, { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await row.getByRole('button', { name: updateEn.about.check }).click()
    await row.getByText(updateEn.about.checking).waitFor()
    await row.getByText(updateEn.about.upToDate).waitFor()
    const toggle = page.getByRole('switch', { name: updateEn.about.auto })
    expect(await toggle.getAttribute('aria-checked')).toBe('true')
    await toggle.click()
    await expect.poll(() => toggle.getAttribute('aria-checked')).toBe('false')
    await done(page)
  })

  it('a build that never updates itself says why, without a button and a switch', async () => {
    const page = await open('lang=tr&scenario=empty&view=settings&update=off')
    const row = page.locator('[data-about="updates"]')
    await row.getByText(updateTr.about.off.development).waitFor()
    expect(await row.getByRole('button', { name: updateTr.about.check }).count()).toBe(0)
    expect(await page.getByRole('switch', { name: updateTr.about.auto }).count()).toBe(0)
    await done(page)
  })

  it('while Yakala closes, the window shows nothing else', async () => {
    const page = await open('lang=tr&update=installing')
    const screen = page.locator('[data-update-installing]')
    await screen.getByText(updateTr.installing.title).waitFor()
    const box = await screen.boundingBox()
    expect(box).toEqual({ x: 0, y: 0, width: 900, height: 600 })
    await done(page)
  })
})
