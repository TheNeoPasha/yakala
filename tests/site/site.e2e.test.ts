/**
 * The site and its live demo in Playwright's Chromium, served as GitHub Pages serves them: nothing reaches another
 * host, nothing overflows, the download row says what comes next, and the demo stays on its page.
 * Skipped when Playwright's Chromium is not installed.
 */
import { existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { dicts } from '../../src/renderer/src/i18n'
import { CHAPTERS } from '../../src/renderer/src/mock/showcase'
import { LANGS } from '../../src/shared/languages'
// @ts-expect-error no type declarations
import { buildSite, thisRelease } from '../../scripts/build-site.mjs'
// @ts-expect-error no type declarations
import { serveSite } from '../../scripts/lib/site.mjs'
// @ts-expect-error no type declarations
import { pathOf } from '../../site/page.mjs'
// @ts-expect-error no type declarations
import { TEXTS } from '../../site/text/index.mjs'

const root = resolve(__dirname, '..', '..')
const out = join(root, 'test-output', `site-e2e-${process.pid}`)
const REPO = 'https://github.com/TheNeoPasha/yakala'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
const hasChromium = (() => {
  try {
    return existsSync(chromium.executablePath())
  } catch {
    return false
  }
})()

let browser: Browser
let server: { origin: string; url: string; close(): Promise<void> }

/** A page with what it must not have: requests to other hosts, errors and warnings. */
async function open(path: string, o: BrowserContextOptions = {}): Promise<{ page: Page; problems: string[]; close(): Promise<void> }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, userAgent: WINDOWS, colorScheme: 'dark', ...o })
  const page = await context.newPage()
  const problems: string[] = []
  // The only way out are links to GitHub, and no test follows them.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort())
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(server.origin)) problems.push(`asks ${r.url()}`)
  })
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) problems.push(`${m.type()}: ${m.text()}`)
  })
  await page.goto(server.url + path)
  return { page, problems, close: () => context.close() }
}

/** A link pasted into the demo, as with Ctrl+V. */
const paste = (page: Page, link: string): Promise<unknown> =>
  page.evaluate(`{
    const data = new DataTransfer()
    data.setData('text/plain', ${JSON.stringify(link)})
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }`)

/** The demo in each language, with the app's own words: its third chapter runs from 1:20 to 1:50. */
const demos = LANGS.map((lang) => ({ lang, t: dicts[lang], part: [CHAPTERS[lang][2], '1:20–1:50'] }))
/** The site's pages, from its root: '' (Turkish), 'en/', 'pt-br/' … */
const pages = (TEXTS as { lang: string; name: string }[]).map((t) => ({ path: pathOf(t.lang) as string, ...t }))

describe.skipIf(!hasChromium)('the site in a browser', () => {
  beforeAll(async () => {
    await buildSite({ outDir: out, release: { ...thisRelease(), version: '9.8.7', sizeMb: 123 }, vite: { logLevel: 'error' } })
    server = (await serveSite(out, { base: '/yakala/' })) as typeof server
    browser = await chromium.launch()
  }, 120_000)
  afterAll(async () => {
    await browser?.close()
    await server?.close()
    rmSync(out, { recursive: true, force: true })
  })

  it.each(
    [...pages.map((p) => p.path), 'demo/', ...LANGS.filter((l) => l !== 'tr').map((l) => `demo/?lang=${l}`)].flatMap((path) =>
      (['dark', 'light'] as const).map((colorScheme) => ({ path, colorScheme }))
    )
  )(
    '/$path, $colorScheme: quiet, and as wide as the window',
    async ({ path, colorScheme }) => {
      const { page, problems, close } = await open(path, { colorScheme })
      await page.waitForLoadState('networkidle')
      if (!path.startsWith('demo/')) {
        for (const width of [1440, 1024, 768, 390, 320]) {
          await page.setViewportSize({ width, height: 800 })
          expect(await page.evaluate<number>('document.documentElement.scrollWidth - innerWidth'), `${width} px`).toBeLessThanOrEqual(0)
        }
      }
      expect(problems).toEqual([])
      await close()
    }
  )

  it.each(pages.map((p) => p.path))('/%s: the first screen of a small laptop has the button and the edge of the picture', async (path) => {
    // 1366 × 768 with the browser's own bars.
    const { page, close } = await open(path, { viewport: { width: 1366, height: 657 } })
    const button = (await page.locator('[data-download]').first().boundingBox())!
    const picture = (await page.locator('[data-window]').boundingBox())!
    expect(button.y + button.height).toBeLessThan(657)
    expect(picture.y).toBeLessThan(657 - 24)
    await close()
  })

  it('after the click on the download it says what comes next', async () => {
    const { page, close } = await open('')
    const row = page.locator('#indir')
    const button = row.locator('[data-download]')
    expect(await button.getAttribute('href')).toBe(`${REPO}/releases/latest/download/Yakala-Setup.exe`)
    expect(await row.locator('[data-next]').isVisible()).toBe(false)
    await page.evaluate(`document.querySelectorAll('[data-download]').forEach((a) => a.addEventListener('click', (e) => e.preventDefault()))`)
    await button.click()
    await row.locator('[data-next]').waitFor()
    expect(await row.locator('[data-next] li').count()).toBe(3)
    expect(await row.locator('[data-next]').getAttribute('role')).toBe('status')
    await close()
  })

  it('where an .exe is of no use it offers to send the page instead', async () => {
    const { page, close } = await open('', { userAgent: IPHONE, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const row = page.locator('#indir')
    expect(await row.locator('[data-download]').isVisible()).toBe(false)
    expect(await row.locator('[data-send]').isVisible()).toBe(true)
    expect(await row.getByRole('link', { name: 'Dosyayı yine de indir' }).isVisible()).toBe(true)
    await close()
  })

  it('copies the line for PowerShell and the address of the page, and says so', async () => {
    /** Not the clipboard of the person at this computer. */
    const catchCopies = (page: Page): Promise<unknown> =>
      page.evaluate(`{
        window.copied = []
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => window.copied.push(t) } })
        Object.defineProperty(navigator, 'share', { value: undefined })
      }`)
    const { page, close } = await open('#guvenli-mi')
    await catchCopies(page)
    const copy = page.getByRole('button', { name: 'Kopyala' })
    await copy.click()
    expect(await page.evaluate('window.copied')).toEqual([await page.locator('.cmd code').textContent()])
    await page.getByRole('button', { name: 'Kopyalandı' }).waitFor()
    await page.getByRole('button', { name: 'Kopyala', exact: true }).waitFor()
    await close()

    const phone = await open('#indir', { userAgent: IPHONE, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    await catchCopies(phone.page)
    await phone.page.locator('#indir [data-send]').click()
    expect(await phone.page.evaluate('window.copied')).toEqual([server.url])
    await phone.page.getByRole('button', { name: 'Link kopyalandı' }).waitFor()
    await phone.close()
  })

  it('the demo takes the place of the picture where it fits, else it opens as a page', async () => {
    const wide = await open('')
    await wide.page.locator('[data-try]').click()
    const frame = wide.page.frameLocator('[data-window] iframe')
    await frame.locator('[role=row]').first().waitFor()
    expect(await frame.locator('[role=row]').count()).toBe(7)
    expect(wide.page.url()).toBe(server.url)
    expect(wide.problems).toEqual([])
    await wide.close()

    const narrow = await open('', { viewport: { width: 800, height: 900 } })
    await narrow.page.locator('[data-try]').click()
    await narrow.page.waitForURL(`${server.url}demo/`)
    await narrow.close()
  })

  it('stands still when people ask for less motion, and the film can be started', async () => {
    const { page, close } = await open('', { reducedMotion: 'reduce' })
    expect(await page.evaluate<number>('document.getAnimations().length')).toBe(0)
    const film = page.locator('[data-film]')
    await film.scrollIntoViewIfNeeded()
    const source = (): Promise<string> => film.evaluate((i) => (i as unknown as { currentSrc: string }).currentSrc)
    await expect.poll(source).toMatch(/film-tr\.still\.webp$/)
    await page.locator('[data-film-btn]').click()
    await expect.poll(source).toMatch(/film-tr\.webp$/)
    await close()
  })

  it('needs no JavaScript', async () => {
    const { page, close } = await open('en/', { javaScriptEnabled: false })
    expect(await page.locator('#download [data-download]').isVisible()).toBe(true)
    expect(await page.locator('#safe').innerText()).toContain('More info')
    expect(await page.locator('[data-try]').getAttribute('href')).toBe('../demo/?lang=en')
    await close()
  })

  it('every page leads to every other language through its menu, which closes like a menu', async () => {
    const { page, problems, close } = await open('de/')
    const menu = page.locator('[data-langs]')
    const summary = menu.locator('summary')
    expect(await summary.innerText()).toContain('Deutsch')
    expect(await menu.getByRole('link').count()).toBe(0)
    await summary.click()
    expect(await menu.getByRole('link').allInnerTexts()).toEqual(pages.map((p) => p.name))
    await page.keyboard.press('Escape')
    const isOpen = (): Promise<boolean> => menu.evaluate((d) => d.hasAttribute('open'))
    expect(await isOpen()).toBe(false)
    await summary.click()
    await page.locator('h1').click()
    expect(await isOpen()).toBe(false)
    await summary.click()
    await menu.getByRole('link', { name: 'Русский' }).click()
    await page.waitForURL(`${server.url}ru/`)
    expect(await page.locator('html').getAttribute('lang')).toBe('ru')
    expect(problems).toEqual([])
    await close()
  })

  it('an unknown address answers in every language and leads home', async () => {
    const context = await browser.newContext()
    const page = await context.newPage()
    const answer = await page.goto(`${server.url}olmayan/bir/sayfa`)
    expect(answer!.status()).toBe(404)
    expect(await page.locator('main').innerText()).toMatch(/Bu sayfa yok[\s\S]*There is no such page/)
    for (const t of TEXTS as { lang: string; notFound: { title: string } }[]) expect(await page.locator(`main [lang="${t.lang}"] h1`).innerText()).toBe(t.notFound.title)
    await page.getByRole('link', { name: 'Ana sayfaya dön' }).click()
    await page.waitForURL(server.url)
    await context.close()
  })

  it('the demo plays along and stays on its page', async () => {
    const { page, problems, close } = await open('demo/')
    const note = page.locator('#yk-demo p')
    expect(await note.innerText()).toMatch(/^Canlı demo\./)
    await page.locator('[role=row][data-status=completed]').first().dblclick({ position: { x: 400, y: 20 } })
    await expect.poll(() => note.innerText()).toMatch(/^Demoda gerçek bir dosya yok\./)

    // A link someone pastes is read by the mock and becomes a sample.
    await paste(page, 'https://www.youtube.com/watch?v=gizli')
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Örnek video: Kayalıklarda Gün Batımı').first().waitFor()
    await dialog.getByRole('button', { name: 'İndir', exact: true }).click()
    await expect.poll(() => page.locator('[role=row]').count()).toBe(8)

    // Connecting an AI app looks as in the app, and the bar says that it was only played.
    await page.getByRole('button', { name: 'Ayarlar' }).first().click()
    await page.getByRole('button', { name: 'Bağla', exact: true }).first().click()
    await expect.poll(() => note.innerText()).toMatch(/^Demo, bilgisayarında hiçbir şey açmaz/)
    expect(problems).toEqual([])
    await close()
  })

  it.each(demos)('the demo takes a part of a video ($lang)', async ({ lang, t, part: [chapter, range] }) => {
    const { page, problems, close } = await open(`demo/?lang=${lang}`)
    await paste(page, 'https://www.youtube.com/watch?v=gizli')
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: t.add.clip.open }).click()
    await dialog.getByRole('combobox', { name: t.add.clip.chapter }).click()
    await page.getByRole('option', { name: chapter }).click()
    const times = [t.add.clip.start, t.add.clip.end].map((name) => dialog.getByRole('textbox', { name }).inputValue())
    expect((await Promise.all(times)).join('–')).toBe(range)
    await dialog.getByRole('button', { name: t.add.download, exact: true }).click()
    const row = page.locator('[role=row]').first()
    await expect.poll(() => row.innerText()).toContain(range)
    await expect.poll(() => row.getAttribute('data-status'), { timeout: 20_000 }).toBe('completed')
    expect(problems).toEqual([])
    await close()
  })

  it.each(demos)('the demo is the newest Yakala, however often it is asked ($lang)', async ({ lang, t }) => {
    const { page, problems, close } = await open(`demo/?lang=${lang}`)
    await page.getByRole('button', { name: t.settings.title }).first().click()
    await page.getByRole('button', { name: t.settings.sections.about, exact: true }).click()
    expect(await page.getByText(/9\.8\.7/).first().isVisible()).toBe(true)
    const row = page.locator('[data-about=updates]')
    expect(await row.innerText()).toContain(t.update.about.upToDate)
    await row.getByRole('button', { name: t.update.about.check }).click()
    await expect.poll(() => row.innerText()).toContain(t.update.about.upToDate)
    expect(await row.getByRole('button', { name: t.update.update, exact: true }).count()).toBe(0)
    const daily = page.getByRole('switch', { name: t.update.about.auto })
    await daily.click()
    await expect.poll(() => daily.getAttribute('aria-checked')).toBe('false')
    expect(problems).toEqual([])
    await close()
  })

  it('a link to the demo chooses the language and the look, never what the window says', async () => {
    const { page, problems, close } = await open(
      'demo/?lang=en&theme=light&scenario=empty&onboarding=1&update=untrusted&engine=error&ai=fail&ext=connected&pair=1&view=settings&probe=https%3A%2F%2Fexample.com%2Fvideo'
    )
    await page.locator('[role=row]').first().waitFor()
    // Longer than mock/index.ts waits before it opens a view, a link or the pairing dialog.
    await page.waitForTimeout(700)
    expect(await page.locator('[role=row]').count()).toBe(7)
    expect(await page.getByRole('dialog').count()).toBe(0)
    expect(await page.locator('html').getAttribute('lang')).toBe('en')
    expect(await page.evaluate<string>('window.__yakalaMock.api.getAppUpdate().then((s) => JSON.stringify([s.phase, s.offer, s.problem]))')).toBe('["idle",null,null]')
    expect(await page.evaluate<boolean>('window.__yakalaMock.api.getExtensionStatus().then((s) => s.connected)')).toBe(false)
    expect(problems).toEqual([])
    await close()
  })

  it('the bar above the demo follows the language of the app', async () => {
    const { page, close } = await open('demo/?lang=en')
    expect(await page.locator('#yk-demo p').innerText()).toMatch(/^Live demo\./)
    expect(await page.locator('#yk-demo a').getAttribute('target')).toBe('_top')
    await page.evaluate(`window.__yakalaMock.api.updateSettings({ language: 'tr' })`)
    await expect.poll(() => page.locator('#yk-demo p').innerText()).toMatch(/^Canlı demo\./)
    // Each language's bar leads to its own page.
    for (const p of pages) {
      await page.evaluate(`window.__yakalaMock.api.updateSettings({ language: '${p.lang}' })`)
      await expect.poll(() => page.locator('#yk-demo a').getAttribute('href')).toBe(`../${p.path}`)
    }
    await close()
  })
})
