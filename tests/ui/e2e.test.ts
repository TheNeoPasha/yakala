/**
 * End-to-end tests of the renderer against the mock API: builds the production bundle with
 * vite.web.config.ts, serves it from a local HTTP server and drives it with Playwright Chromium.
 * Skipped when Playwright's Chromium is not installed.
 */
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize, resolve } from 'node:path'
import { chromium, type Browser, type Locator, type Page } from 'playwright'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { MOCK_AI_FAILURE } from '../../src/renderer/src/mock/api'

const root = resolve(__dirname, '../..')
// One folder per run: another vitest run at the same time (e.g. the full suite) must not empty
// the bundle this run is serving.
const outDir = join(root, 'test-output', `ui-e2e-dist-${process.pid}`)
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

let server: Server
let browser: Browser
let base = ''

async function open(query = '', size: { width: number; height: number } = { width: 1280, height: 800 }): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: size, colorScheme: 'dark' })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`)
  })
  await page.goto(`${base}/?clipboard=0&${query}`)
  // Patient: while the whole suite runs, the other files can keep the CPU busy for half a minute
  // (yt-dlp, ffmpeg, Electron, browsers). Still within the 60 s a test may take.
  // ?view=settings opens Settings 300 ms after the start (mock/index.ts): on a busy machine before the list ever showed.
  await page
    .getByRole('grid')
    .or(page.getByText('Henüz indirme yok'))
    .or(page.getByRole('dialog'))
    .or(page.getByRole('navigation', { name: /^(Ayarlar|Settings)$/ }))
    .first()
    .waitFor({ timeout: 50_000 })
  return { page, errors }
}

/** The rows of Settings › Bağlantılar, and one of them by its title. */
const connectionsRows = (page: Page): Locator => page.locator('#settings-connections > div > div')
const connectionsRow = (page: Page, title: string): Locator => connectionsRows(page).filter({ has: page.locator('label', { hasText: title }) })

/** Do the keys go there? Polled before anything is typed: on a busy computer the page is still behind the last action. */
const focused = (l: Locator): Promise<boolean> => l.evaluate((el) => el === (el.ownerDocument as unknown as { activeElement: unknown }).activeElement)

/** The two time fields of the part panel, and what they say. */
const partFields = (dialog: Locator): { start: Locator; end: Locator; times: () => Promise<string[]> } => {
  const start = dialog.getByRole('textbox', { name: 'Başlangıç' })
  const end = dialog.getByRole('textbox', { name: 'Bitiş' })
  return { start, end, times: () => Promise.all([start.inputValue(), end.inputValue()]) }
}

describe.skipIf(!hasChromium)('renderer e2e (mock API)', () => {
  beforeAll(async () => {
    // expect.poll gives up after 1 s by default. Other test files run in parallel and load the
    // CPU (yt-dlp, servers, browsers), so a busy machine must not turn a slow frame into a failure.
    // vi.setConfig is file-scoped: vitest resets it after this file.
    vi.setConfig({ expect: { poll: { timeout: 15_000, interval: 50 } } })
    await build({
      configFile: join(root, 'vite.web.config.ts'),
      logLevel: 'error',
      build: { outDir, emptyOutDir: true }
    })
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

  it('emits the mock as a separate chunk', () => {
    const html = readFileSync(join(outDir, 'index.html'), 'utf8')
    expect(html).toContain('Content-Security-Policy')
    const entry = /src="\/?assets\/(index-[^"]+\.js)"/.exec(html)?.[1]
    expect(entry).toBeTruthy()
    const entryJs = readFileSync(join(outDir, 'assets', entry!), 'utf8')
    // The demo titles live only in the lazily loaded mock chunk.
    expect(entryJs).not.toContain('Kapadokya Üzerinde')
  })

  it('boots without errors and shows the demo list', async () => {
    const { page, errors } = await open()
    const grid = page.getByRole('grid')
    await expect.poll(() => grid.getAttribute('aria-rowcount')).toBe('13')
    // Virtualised: only the rows in (and near) the viewport are in the DOM.
    const rendered = await page.getByRole('row').count()
    expect(rendered).toBeGreaterThanOrEqual(8)
    expect(rendered).toBeLessThanOrEqual(12)
    expect(await page.title()).toMatch(/^Yakala/)
    expect(await page.locator('html').getAttribute('data-theme')).toBe('dark')
    expect(await page.locator('html').getAttribute('lang')).toBe('tr')
    // Controls say what they do: the sort menu is "Sırala: …", the extension card is named
    // by its title (its hint is the description, not part of the name).
    expect(await page.getByRole('button', { name: 'Sırala: Yeni → eski' }).count()).toBe(1)
    expect(await page.locator('aside').getByRole('button', { name: 'Eklentiyi kur', exact: true }).count()).toBe(1)
    await page.close()
    expect(errors).toEqual([])
  })

  it('a part of the video: times, a chapter, what cannot be, and the row says which part', async () => {
    const { page, errors } = await open(`latency=100&probe=${encodeURIComponent('https://www.youtube.com/watch?v=Kapadokya4K')}`, { width: 900, height: 600 })
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: 'İndirmeye hazır' }).waitFor()
    const download = dialog.getByRole('button', { name: 'İndir', exact: true })
    const chosen = dialog.getByRole('radio', { checked: true }).first()
    const { start, end, times } = partFields(dialog)
    const items = (): Promise<number> => page.evaluate('window.__yakalaMock.items().length')
    // Closed: nothing of it but one button.
    expect(await dialog.getByRole('slider').count()).toBe(0)
    const whole = await chosen.textContent()
    const before = await items()
    await dialog.getByRole('button', { name: 'Bir kısmını indir' }).click()
    await expect.poll(() => focused(start)).toBe(true)
    expect(await times()).toEqual(['0:00', '12:34'])
    expect(await chosen.textContent()).toBe(whole)
    await dialog.getByText('Süre: 12 dk 34 sn').waitFor()

    // What people write, tidied up when the field is left; sizes follow.
    await page.keyboard.type('1.20')
    await page.keyboard.press('Tab')
    await expect.poll(() => focused(end)).toBe(true)
    await page.keyboard.type('110')
    await page.keyboard.press('Tab')
    await expect.poll(times).toEqual(['1:20', '1:50'])
    await expect.poll(() => dialog.getByRole('slider').nth(0).getAttribute('aria-valuetext')).toBe('1:20')
    await expect.poll(() => chosen.textContent()).not.toBe(whole)
    await dialog.getByText('1:20–1:50').waitFor()
    await dialog.getByText('Süre: 30 sn').waitFor()
    await dialog.getByText('Kalite bozulmasın diye video, seçtiğin andan birkaç saniye önce başlayabilir.').waitFor()

    // What cannot be: said at once, and nothing can be started, not with Enter either.
    for (const [value, message] of [['yarın', /1:20 ya da 1:02:03 gibi yaz/], ['1:10', /başlangıçtan sonra olmalı/], ['20:00', /Bu video 12:34 uzunluğunda/]] as const) {
      await end.fill(value)
      await dialog.getByRole('alert').getByText(message).waitFor()
      await expect.poll(() => download.isDisabled()).toBe(true)
    }
    await page.keyboard.press('Enter')

    // A chapter fills both fields.
    await dialog.getByRole('combobox', { name: 'Bölüm seç' }).click()
    await page.getByRole('option', { name: /Balonlar şişiriliyor/ }).click()
    await expect.poll(times).toEqual(['0:48', '1:20'])
    expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true)
    await download.click()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await page.getByRole('row').filter({ hasText: '0:48–1:20' }).first().waitFor()
    // One download: the Enter above started none.
    expect(await items()).toBe(before + 1)
    const request = await page.evaluate('window.__yakalaMock.items().sort((x, y) => y.createdAt - x.createdAt)[0].request')
    expect(request).toMatchObject({ clip: { start: 48, end: 80, chapter: 'Balonlar şişiriliyor' }, duration: 754 })
    await page.close()
    expect(errors).toEqual([])
  })

  it('a part with the keyboard alone; the button keeps its name, is pressed while a part is chosen and switches it off', async () => {
    const { page, errors } = await open(`latency=100&probe=${encodeURIComponent('https://www.youtube.com/watch?v=Kapadokya4K')}`, { width: 900, height: 600 })
    const dialog = page.getByRole('dialog')
    const toggle = dialog.getByRole('button', { name: 'Bir kısmını indir', exact: true })
    const chosen = dialog.getByRole('radio', { checked: true }).first()
    const { start, end, times } = partFields(dialog)
    const named = (): Promise<string[]> => dialog.getByRole('button', { name: /(İ|i)ndir/ }).allTextContents()
    await toggle.waitFor()
    const whole = await chosen.textContent()
    expect([await toggle.getAttribute('aria-pressed'), await named()]).toEqual(['false', ['Bir kısmını indir', 'İndir']])

    await toggle.focus()
    await page.keyboard.press('Space')
    await expect.poll(() => focused(start)).toBe(true)
    // Still one button that downloads, and one that says what it is for.
    expect([await toggle.getAttribute('aria-pressed'), await named()]).toEqual(['true', ['Bir kısmını indir', 'İndir']])
    await page.keyboard.type('1,5')
    await page.keyboard.press('Tab')
    await expect.poll(() => start.inputValue()).toBe('1:05')
    await expect.poll(() => focused(end)).toBe(true)
    await page.keyboard.type('1,50')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Shift+ArrowUp')
    await expect.poll(() => end.inputValue()).toBe('1:59')

    // The chapters, then the two ends of the range.
    const chapters = dialog.getByRole('combobox', { name: 'Bölüm seç' })
    await page.keyboard.press('Tab')
    await expect.poll(() => focused(chapters)).toBe(true)
    await page.keyboard.press('Enter')
    // The list has the keys once one of its lines is marked.
    const marked = page.locator('[role="option"][data-highlighted]')
    await marked.waitFor()
    await page.keyboard.press('k')
    await expect.poll(() => marked.textContent()).toMatch(/^Kalkış/)
    await page.keyboard.press('Enter')
    await expect.poll(times).toEqual(['1:20', '1:50'])
    // It gives them back a moment after it is gone.
    await expect.poll(() => focused(chapters)).toBe(true)
    await page.keyboard.press('Tab')
    await expect.poll(() => focused(dialog.getByRole('slider', { name: 'Başlangıç' }))).toBe(true)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Tab')
    await expect.poll(() => focused(dialog.getByRole('slider', { name: 'Bitiş' }))).toBe(true)
    await page.keyboard.press('ArrowLeft')
    await expect.poll(times).toEqual(['1:21', '1:49'])
    expect(await dialog.getByRole('region', { name: 'Bir kısmını indir' }).count()).toBe(1)

    // Off again: what the button says it does, with the focus still on it.
    await toggle.focus()
    await page.getByRole('tooltip').getByText('Seçimi kapatır; videonun tamamı iner.').waitFor()
    await page.keyboard.press('Space')
    await expect.poll(() => dialog.getByRole('slider').count()).toBe(0)
    expect([await toggle.getAttribute('aria-pressed'), await focused(toggle), await chosen.textContent()]).toEqual(['false', true, whole])
    await page.close()
    expect(errors).toEqual([])
  })

  it('the keys arrive in the next time field, also when the cover shows up at that very moment', async () => {
    const { page, errors } = await open('latency=50')
    // A cover fades in, then its placeholder goes. Here exactly while the focus is on its way from one field to the next.
    await page.evaluate(`(() => {
      const still = new CSSStyleSheet(); still.replaceSync('img { transition: none !important }'); document.adoptedStyleSheets = [still]
      document.addEventListener('focusout', (e) => {
        if (e.target.matches('[role="dialog"] input')) document.querySelector('[role="dialog"] img').dispatchEvent(new TransitionEvent('transitionend', { bubbles: true }))
      }, true)
      const dt = new DataTransfer(); dt.setData('text/plain', 'https://www.youtube.com/watch?v=Kapadokya4K')
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    })()`)
    const dialog = page.getByRole('dialog')
    const cover = dialog.locator('div:has(> img)')
    const { start, end, times } = partFields(dialog)
    await expect.poll(() => cover.locator('img').getAttribute('class')).toContain('opacity-100')
    const parts = await cover.locator('> *').count()
    await dialog.getByRole('button', { name: 'Bir kısmını indir' }).click()
    await expect.poll(() => focused(start)).toBe(true)
    await page.keyboard.type('1.20')
    await page.keyboard.press('Tab')
    await expect.poll(() => focused(end)).toBe(true)
    await page.keyboard.type('110')
    await page.keyboard.press('Tab')
    await expect.poll(times).toEqual(['1:20', '1:50'])
    expect(await cover.locator('> *').count()).toBe(parts - 1)
    await page.close()
    expect(errors).toEqual([])
  })

  it('a very long chapter name stays inside the window, the panel and the row', async () => {
    const { page, errors } = await open('latency=50', { width: 900, height: 600 })
    await page.evaluate(`(() => {
      const probe = window.yakala.probe
      window.yakala.probe = async (...a) => {
        const r = await probe(...a)
        r.info.chapters[1].title = 'Uzun bir soru: ' + 'peki ya biz bugün ne yapabiliriz, '.repeat(5)
        r.info.chapters[2].title = 'Boşluksuz' + 'ÇokUzunAd'.repeat(20)
        return r
      }
      const dt = new DataTransfer(); dt.setData('text/plain', 'https://www.youtube.com/watch?v=Kapadokya4K')
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    })()`)
    const dialog = page.getByRole('dialog')
    const chapters = dialog.getByRole('combobox', { name: 'Bölüm seç' })
    await dialog.getByRole('button', { name: 'Bir kısmını indir' }).click()
    const inside = async (l: Locator, left: number, right: number): Promise<void> => {
      const box = await l.boundingBox()
      expect(box!.x).toBeGreaterThanOrEqual(left)
      expect(box!.x + box!.width).toBeLessThanOrEqual(right)
    }
    for (const name of [/^Uzun bir soru/, /^Boşluksuz/]) {
      await chapters.click()
      const option = page.getByRole('option', { name })
      // The list comes with a little animation: measured once it stands still.
      await option.hover({ trial: true })
      await inside(page.getByRole('listbox'), 0, 900)
      for (const time of ['0:48', '1:20']) await inside(page.getByRole('option').getByText(time, { exact: true }), 0, 900)
      expect((await option.getAttribute('title'))!.length).toBeGreaterThan(150)
      await option.click()
      await expect.poll(() => chapters.textContent()).toMatch(name)
      const panel = (await dialog.getByRole('region', { name: 'Bir kısmını indir' }).boundingBox())!
      await inside(chapters, panel.x, panel.x + panel.width)
    }
    expect(await page.evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true)
    await page.close()
    expect(errors).toEqual([])
  })

  it('a part from a site that serves one file: says that all of it may come first, and remembers that it did', async () => {
    const { page, errors } = await open(`latency=100&probe=${encodeURIComponent('https://www.dailymotion.com/video/whole')}`)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Bir kısmını indir' }).click()
    const note = dialog.getByText(/Bu sitede önce videonun tamamı/)
    await note.waitFor()
    await dialog.getByLabel('Bitiş').first().fill('0:30')
    // The small sound file is no matter.
    await dialog.getByRole('radio', { name: /^AAC/ }).first().click()
    await expect.poll(() => note.count()).toBe(0)
    await dialog.getByText('Ses, tam seçtiğin anda başlar.').waitFor()
    await dialog.getByRole('radio', { name: /^720p/ }).first().click()
    await note.waitFor()
    await dialog.getByRole('button', { name: 'İndir', exact: true }).click()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    expect(await page.evaluate('window.__yakalaMock.items().sort((x, y) => y.createdAt - x.createdAt)[0].request.clip')).toEqual({ start: 0, end: 30, whole: true })
    await page.close()
    expect(errors).toEqual([])
  })

  it('paste → probe → quality picker → download adds a row', async () => {
    const { page, errors } = await open('latency=150')
    await page.evaluate(`(() => {
      const dt = new DataTransfer(); dt.setData('text/plain', 'bak şuna https://www.youtube.com/watch?v=Kapadokya4K !');
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    })()`)
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.getByRole('heading', { name: 'İndirmeye hazır' }).count()).toBe(1)
    const radios = dialog.getByRole('radio')
    expect(await radios.count()).toBeGreaterThanOrEqual(9)
    await expect.poll(() => dialog.getByRole('radio', { checked: true }).first().textContent()).toContain('4K60')
    await dialog.getByRole('radio', { name: /^720p60/ }).click()
    await dialog.getByRole('button', { name: 'İndir', exact: true }).click()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await expect.poll(() => page.getByRole('grid').getAttribute('aria-rowcount')).toBe('14')
    await expect.poll(() => page.getByText('İndirme başladı').count()).toBeGreaterThan(0)
    const row = page.getByRole('row').filter({ hasText: 'Kapadokya Üzerinde Sıcak Hava Balonları' }).filter({ hasText: '720p60' })
    await expect.poll(() => row.count()).toBe(1)
    await page.close()
    expect(errors).toEqual([])
  })

  it('a download ends: its picture stays the same one (no flash), and from then on a click on it opens the file', async () => {
    const { page, errors } = await open(`scenario=empty&latency=50&probe=${encodeURIComponent('https://www.youtube.com/watch?v=Kapadokya4K')}`)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: 'İndirmeye hazır' }).waitFor()
    await dialog.getByRole('radio', { name: /MP3/ }).click()
    await dialog.getByRole('button', { name: 'İndir', exact: true }).click()
    const row = page.getByRole('row').filter({ hasText: 'Kapadokya Üzerinde Sıcak Hava Balonları' }).first()
    // (The row has another one like it, on its right.)
    const opens = row.getByRole('gridcell').first().getByRole('button', { name: 'Dosyayı aç' })
    await expect.poll(() => row.locator('img').count()).toBe(1)
    expect(await opens.count()).toBe(0)
    await row.locator('img').evaluate((el) => el.setAttribute('data-before', ''))
    await expect.poll(() => opens.count(), { timeout: 40_000 }).toBe(1)
    expect(await row.locator('img[data-before]').count()).toBe(1)
    const [picture, button] = [await row.locator('img').boundingBox(), await opens.boundingBox()]
    expect(button).toEqual(picture)
    await page.evaluate(`(() => { window.opened = []; const open = window.yakala.openFile; window.yakala.openFile = (id) => (window.opened.push(id), open(id)) })()`)
    await page.mouse.click(picture!.x + 20, picture!.y + 20)
    await expect.poll(() => page.evaluate('window.opened.length')).toBe(1)
    await page.close()
    expect(errors).toEqual([])
  })

  it('Enter in the dialog downloads the pre-selected quality; Esc closes', async () => {
    const { page } = await open(`latency=100&probe=${encodeURIComponent('https://vimeo.com/123')}`)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: 'İndirmeye hazır' }).waitFor()
    await page.keyboard.press('Enter')
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await expect.poll(() => page.getByRole('grid').getAttribute('aria-rowcount')).toBe('14')

    await page.evaluate(`window.__yakalaMock.emitIntent({ type: 'add', request: { url: 'https://www.netflix.com/watch/1' }, autoProbe: true, source: 'extension' })`)
    await page.getByRole('dialog').getByText('Bu video DRM korumalı; indirilemez.').waitFor()
    expect(await page.getByRole('dialog').getByRole('button', { name: 'Tekrar dene' }).count()).toBe(0)
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await page.close()
  })

  it('keyboard only: type a link + Enter, Enter again downloads; Esc cancels probing', async () => {
    const { page } = await open('latency=400')
    const input = page.getByRole('textbox', { name: 'Video linki' })
    await input.fill('https://cdn.test/files/Arşiv Çekimleri.zip')
    await input.press('Enter')
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: 'Dosya indir' }).waitFor()
    await page.keyboard.press('Enter')
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await page.getByRole('row').filter({ hasText: 'Arşiv Çekimleri.zip' }).waitFor()

    await input.fill('https://www.youtube.com/watch?v=esc')
    await input.press('Enter')
    await page.getByRole('dialog').getByRole('heading', { name: 'Video aranıyor' }).waitFor()
    await page.keyboard.press('Escape')
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    // Focus comes back to the paste bar (not <body>), ready for the next link.
    await expect.poll(() => page.evaluate('document.activeElement?.getAttribute("aria-label")')).toBe('Video linki')
    await page.close()
  })

  it('shows a gentle hint for text that is not a link', async () => {
    const { page } = await open()
    const input = page.getByRole('textbox', { name: 'Video linki' })
    await input.fill('merhaba dünya')
    await input.press('Enter')
    await page.getByText('Bu bir link gibi görünmüyor').waitFor()
    expect(await page.getByRole('dialog').count()).toBe(0)
    await page.close()
  })

  it('playlist: select entries and queue them with one preset', async () => {
    const { page } = await open(`latency=100&probe=${encodeURIComponent('https://www.youtube.com/playlist?list=PL1')}`)
    const dialog = page.getByRole('dialog')
    await dialog.getByText('11/11 seçili').waitFor()
    await dialog.getByRole('checkbox', { name: 'Kaçkar Dağları’nda Yayla Sabahı' }).click()
    await dialog.getByText('10/11 seçili').waitFor()
    await dialog.getByRole('radio', { name: '720p' }).click()
    await dialog.getByRole('button', { name: '10 videoyu indir' }).click()
    await expect.poll(() => page.getByRole('grid').getAttribute('aria-rowcount')).toBe('23')
    await page.close()
  })

  it('playlist: the quality presets, "En uyumlu" next to "En iyi", fit in one row in both languages at 900×600', async () => {
    const rows = {
      tr: { name: 'Kalite', chips: ['En iyi', 'En uyumlu', '1080p', '720p', 'Ses', 'MP3'] },
      en: { name: 'Quality', chips: ['Best', 'Most compatible', '1080p', '720p', 'Audio', 'MP3'] }
    }
    for (const [lang, row] of Object.entries(rows)) {
      const { page, errors } = await open(`latency=100&lang=${lang}&probe=${encodeURIComponent('https://www.youtube.com/playlist?list=PL1')}`, { width: 900, height: 600 })
      const presets = page.getByRole('dialog').getByRole('radiogroup', { name: row.name, exact: true })
      await presets.getByRole('radio', { name: row.chips[1], exact: true }).waitFor()
      expect(await presets.getByRole('radio').allTextContents()).toEqual(row.chips)
      const fits = await presets.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const dialog = el.closest('[role=dialog]')!.getBoundingClientRect()
        return el.scrollWidth <= el.clientWidth && box.left >= dialog.left && box.right <= dialog.right
      })
      expect(fits, lang).toBe(true)
      await page.close()
      expect(errors).toEqual([])
    }
  })

  it('file: keeps the extension and validates the name', async () => {
    const { page } = await open(`latency=100&probe=${encodeURIComponent('https://cdn.test/files/Kurulum.exe')}`)
    const dialog = page.getByRole('dialog')
    const name = dialog.getByRole('textbox', { name: 'Dosya adı' })
    await name.waitFor()
    expect(await name.inputValue()).toBe('Kurulum')
    await name.fill('bad:name')
    await dialog.getByText('Şu karakterler dosya adında kullanılamaz').waitFor()
    expect(await dialog.getByRole('button', { name: 'İndir', exact: true }).isDisabled()).toBe(true)
    await name.fill('Yeni Kurulum')
    await dialog.getByRole('button', { name: 'İndir', exact: true }).click()
    await page.getByRole('row').filter({ hasText: 'Yeni Kurulum.exe' }).waitFor()
    await page.close()
  })

  it('keyboard: select all, Delete asks before canceling active downloads, Esc clears', async () => {
    const { page } = await open()
    const grid = page.getByRole('grid')
    await grid.focus()
    await page.keyboard.press('Control+A')
    await page.getByText('13 seçili').waitFor()
    expect(await page.locator('[role=row][aria-selected=false]').count()).toBe(0)
    await page.keyboard.press('Delete')
    const confirm = page.getByRole('dialog')
    await confirm.getByText('İndirme iptal edilsin mi', { exact: false }).or(confirm.getByText('indirme iptal edilsin mi', { exact: false })).first().waitFor()
    await confirm.getByRole('button', { name: 'Vazgeç' }).click()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    // Back on the list, so the keyboard flow continues where it was.
    await expect.poll(() => page.evaluate('document.activeElement?.getAttribute("role")')).toBe('grid')
    await grid.focus()
    await page.keyboard.press('Escape')
    await expect.poll(() => page.locator('[role=row][aria-selected=true]').count()).toBe(0)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => page.locator('[role=row][aria-selected=true]').count()).toBe(1)
    expect(await grid.getAttribute('aria-activedescendant')).toMatch(/^row-/)
    await page.close()
  })

  it('sidebar filters, search and the right-click menu', async () => {
    const { page } = await open()
    await page.getByRole('navigation').getByRole('button', { name: /^Sorunlu/ }).click()
    await expect.poll(() => page.getByRole('row').count()).toBe(2)
    await page.getByRole('navigation').getByRole('button', { name: /^Tümü/ }).click()
    await page.getByRole('textbox', { name: 'İndirmelerde ara' }).fill('ISTANBUL')
    await expect.poll(() => page.getByRole('row').count()).toBe(1)
    await page.getByRole('textbox', { name: 'İndirmelerde ara' }).fill('')
    await page.getByRole('row').filter({ hasText: 'Akustik Konser' }).click({ button: 'right', position: { x: 300, y: 20 } })
    const menu = page.getByRole('menu')
    await menu.getByRole('menuitem', { name: /Dosyayı aç/ }).waitFor()
    expect(await menu.getByRole('menuitem', { name: /Dosyayla birlikte sil/ }).count()).toBe(1)
    await menu.getByRole('menuitem', { name: /Dosyayla birlikte sil/ }).click()
    await page.getByRole('dialog').getByText('Geri Dönüşüm Kutusu', { exact: false }).waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Sil' }).click()
    await expect.poll(() => page.getByRole('row').filter({ hasText: 'Akustik Konser' }).count()).toBe(0)
    await page.close()
  })

  it('settings save instantly: theme, language', async () => {
    const { page, errors } = await open()
    await page.keyboard.press('Control+,')
    await page.getByRole('heading', { level: 1, name: 'Ayarlar' }).waitFor()
    await page.getByRole('radio', { name: 'Açık' }).click()
    await expect.poll(() => page.locator('html').getAttribute('data-theme')).toBe('light')
    // Every language under its own name, Turkish among them.
    await page.getByRole('combobox', { name: 'Dil' }).click()
    expect(await page.getByRole('option').allInnerTexts()).toEqual(['Bahasa Indonesia', 'Deutsch', 'English', 'Español', 'Italiano', 'Português (Brasil)', 'Türkçe', 'Русский'])
    await page.getByRole('option', { name: 'English' }).click()
    await page.getByRole('heading', { level: 1, name: 'Settings' }).waitFor()
    expect(await page.locator('html').getAttribute('lang')).toBe('en')
    const settings = await page.evaluate('window.__yakalaMock.api.getSettings()')
    expect(settings).toMatchObject({ theme: 'light', language: 'en' })
    // A language whose name the reader may not know is found in it all the same: the window speaks it at once.
    await page.getByRole('combobox', { name: 'Language' }).click()
    await page.getByRole('option', { name: 'Português (Brasil)' }).click()
    await expect.poll(() => page.locator('html').getAttribute('lang')).toBe('pt-BR')
    await page.close()
    expect(errors).toEqual([])
  })

  it('subtitles follow the window’s language: a first start’s Settings › Subtitles and the order in the download window', async () => {
    // Brazilian: Brazilian Portuguese, YouTube's Portuguese and English are taken; an untaken "pt-br" is still offered.
    // (The list first: open() waits for Settings by its Turkish and English names only.)
    const settings = await open('lang=pt-BR', { width: 900, height: 600 })
    await settings.page.keyboard.press('Control+,')
    await settings.page.getByRole('heading', { level: 1, name: 'Configurações' }).waitFor()
    const chips = settings.page.locator('#settings-subtitles button[aria-pressed]')
    await chips.first().waitFor()
    const taken = (): Promise<string[]> => chips.evaluateAll((all) => all.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent ?? ''))
    expect(await taken()).toEqual(['1Português (Brasil)', '2Português', '3Inglês'])
    await chips.filter({ hasText: 'Português (Brasil)' }).click()
    await expect.poll(taken).toEqual(['1Português', '2Inglês'])
    expect(await chips.filter({ hasText: 'Português (Brasil)' }).count()).toBe(1)
    expect(await settings.page.evaluate('window.__yakalaMock.api.getSettings()')).toMatchObject({ language: 'pt-BR', subtitles: { langs: ['pt', 'en'] } })
    await settings.page.close()
    expect(settings.errors).toEqual([])

    // The download window: the window's language first, then English; Turkish and English windows as before.
    const order = {
      de: ['Deutsch', 'Englisch', 'Englisch· auto', 'Japanisch', 'Türkisch', 'Türkisch· auto'],
      tr: ['Türkçe', 'Türkçe· otomatik', 'İngilizce', 'İngilizce· otomatik', 'Almanca', 'Japonca'],
      en: ['Turkish', 'Turkish· auto', 'English', 'English· auto', 'German', 'Japanese']
    }
    for (const [lang, names] of Object.entries(order)) {
      const { page, errors } = await open(`latency=100&lang=${lang}&probe=${encodeURIComponent('https://www.youtube.com/watch?v=Kapadokya4K')}`, { width: 900, height: 600 })
      const dialog = page.getByRole('dialog')
      const embed = (await page.evaluate('window.__yakalaMock.words().add.embed')) as string
      const picker = dialog.locator('div.bg-sunken', { has: page.getByRole('switch', { name: embed }) }).last()
      await picker.getByRole('button').first().waitFor()
      expect(await picker.getByRole('button').allTextContents(), lang).toEqual(names)
      await page.close()
      expect(errors).toEqual([])
    }
  })

  it('extension guide celebrates when the extension connects', async () => {
    const { page } = await open()
    await page.getByRole('button', { name: /Eklentiyi kur/ }).first().click()
    await page.getByText('Uzantılar sayfasını aç').waitFor()
    expect(await page.getByRole('button', { name: 'Google Chrome' }).count()).toBe(1)
    await page.getByText('Harika! Eklenti bağlandı.').waitFor({ timeout: 15_000 })
    await page.close()
  })

  it('extension guide: default browser first; opening one says how to reach its extensions page', async () => {
    const { page, errors } = await open('ext=never')
    await page.getByRole('button', { name: /Eklentiyi kur/ }).first().click()
    await page.getByText('Uzantılar sayfasını aç').waitFor()
    const chrome = page.getByRole('button', { name: /Google Chrome/ })
    expect(await chrome.textContent()).toContain('Varsayılan')
    // Browsers refuse chrome://extensions from other programs: the guide gives the address to paste.
    await chrome.click()
    // Only the short text is the live region; the address and its copy button sit next to it.
    const hint = page.getByRole('status').filter({ hasText: 'Google Chrome yeni bir pencerede açılıyor' })
    await hint.waitFor()
    expect(await hint.textContent()).toMatch(/Ctrl\+V.*Enter/)
    expect(await hint.textContent()).not.toContain('chrome://extensions')
    await page.locator('code').filter({ hasText: 'chrome://extensions' }).waitFor()
    // Edge: its own address, and step 3 names Edge's own button.
    await page.getByRole('button', { name: /Microsoft Edge/ }).click()
    await page.getByRole('status').filter({ hasText: 'Microsoft Edge yeni bir pencerede açılıyor' }).waitFor()
    await page.locator('code').filter({ hasText: 'edge://extensions' }).waitFor()
    await page.getByRole('heading', { name: /Açılmışı yükle/ }).waitFor()
    await page.getByRole('button', { name: 'Yolu kopyala' }).click()
    await page.getByRole('button', { name: 'Kopyalandı' }).waitFor()
    expect(await page.getByText('Tarayıcı açılamadı').count()).toBe(0)
    await page.close()
    expect(errors).toEqual([])
  })

  it('extension guide: the Windows default is a guess until a browser is clicked; the click is remembered', async () => {
    const { page, errors } = await open('ext=never&default=edge')
    const aside = page.locator('aside')
    await aside.getByRole('button', { name: 'Eklentiyi kur', exact: true }).click()
    const step1 = page.getByRole('listitem').filter({ hasText: 'Uzantılar sayfasını aç' })
    await step1.getByRole('button', { name: /Microsoft Edge/ }).waitFor()
    const names = await step1.getByRole('button').allTextContents()
    expect(names.map((n) => n.replace('Varsayılan', '').trim())).toEqual(['Microsoft Edge', 'Google Chrome', 'Brave'])
    expect(names.filter((n) => n.includes('Varsayılan'))).toHaveLength(1)
    expect(names[0]).toContain('Varsayılan')
    // Before a click: Edge's button name (Edge is the default), and Chrome/Brave's name for it.
    const step3 = page.getByRole('listitem').filter({ hasText: 'ile aşağıdaki klasörü seç' })
    expect(await step3.getByRole('heading').textContent()).toBe('Açılmışı yükle ile aşağıdaki klasörü seç')
    expect(await step3.textContent()).toContain('Chrome ve Brave’de Açılmışı yükle düğmesinin adı Paketlenmemiş öğe yükle.')
    // The user picks Chrome: from now on the guide talks Chrome only.
    await step1.getByRole('button', { name: /Google Chrome/ }).click()
    await page.getByRole('heading', { name: 'Paketlenmemiş öğe yükle ile aşağıdaki klasörü seç' }).waitFor()
    expect(await step3.textContent()).not.toContain('Açılmışı')
    // The guide unmounts while Settings is shown (its content appears only after the guide's exit
    // animation); back on it, the Chrome reminder is still there.
    await aside.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.locator('#settings-app').waitFor()
    await aside.getByRole('button', { name: 'Eklentiyi kur', exact: true }).click()
    await page.getByRole('status').filter({ hasText: 'Google Chrome yeni bir pencerede açılıyor' }).waitFor()
    await page.locator('code').filter({ hasText: 'chrome://extensions' }).waitFor()
    expect(await page.getByRole('heading', { name: /ile aşağıdaki klasörü seç/ }).textContent()).toBe('Paketlenmemiş öğe yükle ile aşağıdaki klasörü seç')
    await page.close()
    expect(errors).toEqual([])
  })

  it('extension guide: a browser that does not start gets no success marks, only the address to type', async () => {
    const { page, errors } = await open('ext=never&extopen=fail')
    await page.locator('aside').getByRole('button', { name: 'Eklentiyi kur', exact: true }).click()
    const chrome = page.getByRole('button', { name: /Google Chrome/ })
    await chrome.click()
    const hint = page.getByRole('status').filter({ hasText: 'Google Chrome için adres' })
    await hint.waitFor()
    expect(await hint.textContent()).toContain('Tarayıcını kendin aç, adres çubuğuna bu adresi yaz ya da yapıştır ve Enter tuşuna bas.')
    await page.locator('code').filter({ hasText: 'chrome://extensions' }).waitFor()
    expect(await page.getByRole('button', { name: 'Adresi kopyala' }).isEnabled()).toBe(true)
    await page.getByRole('alert').filter({ hasText: 'Tarayıcı açılamadı' }).waitFor()
    // No tick: step 1 still shows its number and the button has no check mark.
    expect(await page.locator('[aria-label="Adım 1"]').textContent()).toBe('1')
    expect(await chrome.locator('svg').count()).toBe(0)
    expect(await chrome.isEnabled()).toBe(true)
    await page.close()
    expect(errors).toEqual([])
  })

  it('extension guide: the browser opened but the clipboard refused the address', async () => {
    const { page, errors } = await open('ext=never&extopen=nocopy')
    await page.locator('aside').getByRole('button', { name: 'Eklentiyi kur', exact: true }).click()
    await page.getByRole('button', { name: /Google Chrome/ }).click()
    const hint = page.getByRole('status').filter({ hasText: 'Google Chrome yeni bir pencerede açılıyor' })
    await hint.waitFor()
    expect(await hint.textContent()).toContain('Adres çubuğuna bu adresi yaz ya da Adresi kopyala ile kopyalayıp yapıştır, sonra Enter tuşuna bas.')
    expect(await page.locator('[aria-label="Adım 1"]').locator('svg').count()).toBe(1)
    expect(await page.getByText('Tarayıcı açılamadı').count()).toBe(0)
    await page.close()
    expect(errors).toEqual([])
  })

  it('extension guide: one browser opens at a time, a late reply to an older click is dropped', async () => {
    const { page, errors } = await open('ext=never')
    // Hold every reply back and answer them by hand, in any order.
    await page.evaluate(`(() => {
      window.__opens = [];
      window.yakala.openExtensionsPage = (id) => new Promise((resolve) => window.__opens.push({ id, resolve }));
    })()`)
    const opens = (): Promise<unknown> => page.evaluate('window.__opens.map((o) => o.id)')
    const reply = (i: number, value: unknown): Promise<unknown> => page.evaluate(`window.__opens[${i}].resolve(${JSON.stringify(value)})`)
    const aside = page.locator('aside')
    await aside.getByRole('button', { name: 'Eklentiyi kur', exact: true }).click()
    const chrome = page.getByRole('button', { name: /Google Chrome/ })
    const edge = page.getByRole('button', { name: /Microsoft Edge/ })
    const brave = page.getByRole('button', { name: /Brave/ })

    // While Chrome opens, every browser button waits; Chrome shows that it is busy.
    await chrome.click()
    await expect.poll(() => chrome.getAttribute('aria-busy')).toBe('true')
    expect(await edge.isDisabled()).toBe(true)
    await edge.click({ force: true })
    expect(await opens()).toEqual(['chrome'])

    // Chrome does not start: an error toast. Edge then opens: the toast goes away.
    await reply(0, { opened: false, copied: false, url: '' })
    const failed = page.getByRole('alert').filter({ hasText: 'Tarayıcı açılamadı' })
    await failed.waitFor()
    await edge.click()
    await expect.poll(opens).toEqual(['chrome', 'edge'])
    await reply(1, { opened: true, copied: true, url: 'edge://extensions' })
    await page.getByRole('status').filter({ hasText: 'Microsoft Edge yeni bir pencerede açılıyor' }).waitFor()
    await expect.poll(() => failed.count()).toBe(0)

    // Brave is clicked, the view is left before its reply, Chrome is clicked in the new one:
    // only the latest click's reply counts.
    await brave.click()
    await expect.poll(opens).toEqual(['chrome', 'edge', 'brave'])
    await aside.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.locator('#settings-app').waitFor()
    await aside.getByRole('button', { name: 'Eklentiyi kur', exact: true }).click()
    await chrome.click()
    await expect.poll(opens).toEqual(['chrome', 'edge', 'brave', 'chrome'])
    // An older main answers with a plain boolean: opened, nothing copied.
    await reply(3, true)
    const chromeHint = page.getByRole('status').filter({ hasText: 'Google Chrome yeni bir pencerede açılıyor' })
    await chromeHint.waitFor()
    expect(await chromeHint.textContent()).toContain('Adresi kopyala ile kopyalayıp yapıştır')
    await page.locator('code').filter({ hasText: 'chrome://extensions' }).waitFor()
    await reply(2, { opened: false, copied: false, url: '' })
    await page.evaluate('new Promise((r) => requestAnimationFrame(() => setTimeout(r, 100)))')
    expect(await chromeHint.count()).toBe(1)
    expect(await page.getByText('Brave için adres').count()).toBe(0)
    expect(await failed.count()).toBe(0)
    await page.close()
    expect(errors).toEqual([])
  })

  it('extension connected: the guide can still set it up in another browser', async () => {
    const { page, errors } = await open('ext=connected&view=extension')
    const main = page.locator('main')
    const aside = page.locator('aside')
    await main.getByText('Harika! Eklenti bağlandı.').waitFor()
    await main.getByRole('button', { name: 'Başka bir tarayıcıya kur' }).click()
    await main.getByText('Uzantılar sayfasını aç').waitFor()
    // The badge says what is true: connected (in Chrome), not "waiting".
    await main.getByText('Eklenti bağlı · Chrome').waitFor()
    expect(await main.getByText('Eklenti bekleniyor…').count()).toBe(0)
    // Leaving the view and coming back shows the Connected screen again.
    await aside.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.locator('#settings-app').waitFor()
    await aside.getByRole('button', { name: /^Eklenti bağlı/ }).click()
    await main.getByText('Harika! Eklenti bağlandı.').waitFor()
    // Also when coming back while the view is still leaving (its exit animation then hands the
    // same, still mounted view back instead of a new one).
    await main.getByRole('button', { name: 'Başka bir tarayıcıya kur' }).click()
    await main.getByText('Eklenti bağlı · Chrome').waitFor()
    await page.evaluate(`(async () => {
      const button = (label) => [...document.querySelectorAll('aside button')].find((b) => (b.getAttribute('aria-label') || '').startsWith(label));
      button('Ayarlar').click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      button('Eklenti bağlı').click();
    })()`)
    await main.getByText('Harika! Eklenti bağlandı.').waitFor()
    // The second browser connecting ends the guide.
    await main.getByRole('button', { name: 'Başka bir tarayıcıya kur' }).click()
    await main.getByText('Uzantılar sayfasını aç').waitFor()
    await page.evaluate(`window.__yakalaMock.setExtension(true, 'Microsoft Edge')`)
    await main.getByText('Harika! Eklenti bağlandı.').waitFor()
    await main.getByText(/^Microsoft Edge · v1\.0\.0/).waitFor()
    await page.close()
    expect(errors).toEqual([])
  })

  it('setting up another browser starts fresh: no tick, no reminder, no certainty from the first setup', async () => {
    const { page, errors } = await open('ext=never&view=extension')
    const main = page.locator('main')
    // First setup in Chrome, then the extension connects.
    await main.getByRole('button', { name: /Google Chrome/ }).click()
    await main.getByRole('status').filter({ hasText: 'Google Chrome yeni bir pencerede açılıyor' }).waitFor()
    await page.evaluate(`window.__yakalaMock.setExtension(true, 'Chrome')`)
    await main.getByText('Harika! Eklenti bağlandı.').waitFor()
    // Second setup: step 1 is open again and step 3 names Edge's button too (Edge is installed).
    await main.getByRole('button', { name: 'Başka bir tarayıcıya kur' }).click()
    await main.getByText('Uzantılar sayfasını aç').waitFor()
    expect(await main.locator('[aria-label="Adım 1"]').textContent()).toBe('1')
    expect(await main.getByText('yeni bir pencerede açılıyor').count()).toBe(0)
    expect(await main.locator('code').filter({ hasText: 'chrome://extensions' }).count()).toBe(0)
    await main.getByText(/düğmesinin adı/).filter({ hasText: 'Açılmışı yükle' }).waitFor()
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings has a browser extension row that opens the guide', async () => {
    const { page, errors } = await open('ext=never&view=settings')
    const row = page.locator('#settings-connections').getByRole('button', { name: 'Eklentiyi kur' })
    await row.waitFor()
    await row.click()
    await page.getByText('Uzantılar sayfasını aç').waitFor()
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings › Bağlantılar: right after Genel, with the extension, AI and port rows (moved out of Uygulama)', async () => {
    const { page, errors } = await open('ext=never&view=settings')
    const section = page.locator('#settings-connections')
    await section.getByRole('heading', { name: 'Bağlantılar' }).waitFor()
    const nav = page.getByRole('navigation', { name: 'Ayarlar' })
    const names = await nav.getByRole('button').evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label')))
    expect(names).toEqual(['Genel', 'Bağlantılar', 'İndirme', 'Altyazılar', 'Dosya', 'Uygulama', 'Motor', 'Hakkında'])
    const order = await page.locator('[data-section]').evaluateAll((sections) => sections.map((s) => s.getAttribute('data-section')))
    expect(order.slice(0, 3)).toEqual(['general', 'connections', 'downloads'])
    expect(await connectionsRows(page).locator('label').allTextContents()).toEqual(['Tarayıcı eklentisi', 'Yapay zekâ bağlantısı', 'Eklenti bağlantı noktası'])
    // The port row works where it lives now; Uygulama keeps only its switches.
    expect(await connectionsRow(page, 'Eklenti bağlantı noktası').getByText('127.0.0.1:47821').count()).toBe(1)
    const app = page.locator('#settings-app')
    expect(await app.getByText('Eklenti bağlantı noktası').count()).toBe(0)
    expect(await app.getByRole('button', { name: 'Eklentiyi kur' }).count()).toBe(0)
    expect(await app.getByRole('switch').count()).toBe(4)
    // Not connected: the extension button is the row's main action.
    const extension = connectionsRow(page, 'Tarayıcı eklentisi')
    await extension.getByText('Tarayıcıda videoların yanına bir İndir düğmesi ekler.').waitFor()
    // The brand colour (one colour, no gradient).
    expect(await extension.getByRole('button', { name: 'Eklentiyi kur' }).getAttribute('class')).toMatch(/(^|\s)bg-brand(\s|$)/)
    // The section navigation reaches it.
    await nav.getByRole('button', { name: 'Hakkında' }).click()
    await nav.getByRole('button', { name: 'Bağlantılar' }).click()
    await expect.poll(() => nav.getByRole('button', { name: 'Bağlantılar' }).getAttribute('aria-current')).toBe('true')
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings › Bağlantılar: a connected extension keeps “Eklentiyi kur” (secondary), which still opens the guide', async () => {
    const { page, errors } = await open('ext=connected&view=settings')
    const extension = connectionsRow(page, 'Tarayıcı eklentisi')
    await extension.getByText('Bağlı: Chrome').waitFor()
    const button = extension.getByRole('button', { name: 'Eklentiyi kur' })
    expect(await button.getAttribute('class')).not.toMatch(/(^|\s)bg-brand(\s|$)/)
    await button.click()
    await page.getByText('Harika! Eklenti bağlandı.').waitFor()
    await page.getByRole('button', { name: 'Başka bir tarayıcıya kur' }).click()
    await page.getByText('Uzantılar sayfasını aç').waitFor()
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings › Bağlantılar › Yapay zekâ bağlantısı: every state shows its text and buttons', async () => {
    const after = 'Yeni açtığın Claude Code oturumları Yakala’yı kullanabilir; açık oturumlar yeniden başlatılınca görür.'
    const cases: Array<{ mode: string; app: string; state: string; hint?: string; buttons: string[] }> = [
      { mode: '', app: 'claude-code', state: 'Bağlı değil', buttons: ['Komutu kopyala', 'Bağla'] },
      { mode: '', app: 'cursor', state: 'Bağlı değil', buttons: ['Bağla'] },
      { mode: 'connected', app: 'claude-code', state: 'Bağlı', hint: after, buttons: ['Bağlantıyı kaldır'] },
      { mode: 'other', app: 'cursor', state: 'Başka bir Yakala kurulumuna bağlı', buttons: ['Yeniden bağla'] },
      {
        mode: 'nocli',
        app: 'claude-code',
        state: 'Programı bulunamadı',
        hint: 'Claude Code’un programı bulunamadı. Kuruluysa komutu kopyalayıp terminalde çalıştırabilirsin.',
        buttons: ['Komutu kopyala']
      },
      { mode: 'unreadable', app: 'cursor', state: 'Ayar dosyası okunamadı', hint: 'Ayar dosyası okunamadığı için Yakala ona dokunmuyor. Aşağıdaki elle kurulumu kullanabilirsin.', buttons: ['Elle kur'] },
      { mode: 'restart', app: 'cursor', state: 'Bağlı · uygulamayı yeniden başlat', hint: 'Cursor açıksa kapatıp yeniden aç; Yakala, ayarlarındaki MCP bölümünde görünür.', buttons: ['Bağlantıyı kaldır'] }
    ]
    for (const c of cases) {
      const { page, errors } = await open(`view=settings${c.mode ? `&ai=${c.mode}` : ''}`)
      const row = connectionsRow(page, 'Yapay zekâ bağlantısı')
      await row.getByText('Yapay zekâ uygulamaların Yakala ile video indirebilir: “şu videoyu indir” demen yeter.', { exact: true }).waitFor()
      expect(await row.locator('[data-ai-app]').evaluateAll((els) => els.map((e) => e.getAttribute('data-ai-app'))), c.mode).toEqual(['claude-code', 'claude-desktop', 'codex', 'cursor', 'vscode'])
      const app = row.locator(`[data-ai-app="${c.app}"]`)
      await app.getByText(c.state, { exact: true }).waitFor()
      if (c.hint) await app.getByText(c.hint, { exact: true }).waitFor()
      expect(await app.getByRole('button').allTextContents(), `${c.mode} ${c.app}`).toEqual(c.buttons)
      // The manual setup is there, closed while apps are listed.
      expect(await row.getByRole('button', { name: 'Listede olmayan bir uygulama' }).getAttribute('aria-expanded')).toBe('false')
      await page.close()
      expect(errors, c.mode).toEqual([])
    }
  })

  it('settings › Bağlantılar › Yapay zekâ bağlantısı: a development run offers nothing, a computer without AI apps opens the manual setup', async () => {
    {
      const { page, errors } = await open('view=settings&ai=unavailable')
      const row = connectionsRow(page, 'Yapay zekâ bağlantısı')
      await row.getByText('Yalnızca kurulu sürümde kullanılabilir.', { exact: true }).waitFor()
      expect(await row.getByRole('button').count()).toBe(0)
      await page.close()
      expect(errors).toEqual([])
    }
    const { page, errors } = await open('view=settings&ai=empty')
    const row = connectionsRow(page, 'Yapay zekâ bağlantısı')
    await row.getByText(/^Bu bilgisayarda tek tıkla bağlanabilen bir yapay zekâ uygulaması bulunamadı/).waitFor()
    expect(await row.locator('[data-ai-app]').count()).toBe(0)
    const toggle = row.getByRole('button', { name: 'Listede olmayan bir uygulama' })
    expect(await toggle.getAttribute('aria-expanded')).toBe('true')
    // This install's real paths, ready to paste: the backslashes doubled in JSON and TOML.
    const json = await row.locator('[data-setup="json"] pre').textContent()
    expect(JSON.parse(json ?? '')).toEqual({
      mcpServers: {
        yakala: {
          command: 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\Yakala.exe',
          args: ['C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\resources\\mcp\\yakala-mcp.mjs'],
          env: { ELECTRON_RUN_AS_NODE: '1' }
        }
      }
    })
    expect(await row.locator('[data-setup="toml"] pre').textContent()).toContain('command = "C:\\\\Users\\\\Kullanici\\\\AppData\\\\Local\\\\Programs\\\\yakala\\\\Yakala.exe"')
    expect(await row.locator('[data-setup="env"]').textContent()).toContain('ELECTRON_RUN_AS_NODE=1')
    await row.getByText(/^ChatGPT’nin ve Gemini’nin web sürümleri ile Microsoft Copilot uygulaması/).waitFor()
    await row.getByText(/^JetBrains AI Assistant:/).waitFor()
    // It closes and opens again.
    await toggle.click()
    expect(await toggle.getAttribute('aria-expanded')).toBe('false')
    expect(await row.locator('[data-setup="json"]').count()).toBe(0)
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings › Bağlantılar › Yapay zekâ bağlantısı: the manual setup copies each text; a settings file that cannot be read points to it', async () => {
    const { page, errors } = await open('view=settings&ai=unreadable')
    await page.evaluate(`(() => {
      window.__copied = [];
      navigator.clipboard.writeText = async (text) => { window.__copied.push(text) };
    })()`)
    const row = connectionsRow(page, 'Yapay zekâ bağlantısı')
    await row.locator('[data-ai-app="cursor"]').getByRole('button', { name: 'Elle kur' }).click()
    expect(await row.getByRole('button', { name: 'Listede olmayan bir uygulama' }).getAttribute('aria-expanded')).toBe('true')
    for (const id of ['json', 'toml', 'command', 'argument', 'env']) {
      await row.locator(`[data-setup="${id}"]`).getByRole('button', { name: 'Kopyala' }).click()
      await row.locator(`[data-setup="${id}"]`).getByRole('button', { name: 'Kopyalandı' }).waitFor()
    }
    const copied = (await page.evaluate('window.__copied')) as string[]
    expect(copied).toHaveLength(5)
    expect(JSON.parse(copied[0])).toMatchObject({ mcpServers: { yakala: { env: { ELECTRON_RUN_AS_NODE: '1' } } } })
    expect(copied[1]).toMatch(/^\[mcp_servers\.yakala\]\ncommand = "C:\\\\Users/)
    expect(copied.slice(2)).toEqual([
      'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\Yakala.exe',
      'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\resources\\mcp\\yakala-mcp.mjs',
      'ELECTRON_RUN_AS_NODE=1'
    ])
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings › Bağlantılar › Yapay zekâ bağlantısı: connect, then disconnect; the button shows progress and works once', async () => {
    const { page, errors } = await open('view=settings')
    const app = connectionsRow(page, 'Yapay zekâ bağlantısı').locator('[data-ai-app="cursor"]')
    await app.getByRole('button', { name: 'Bağla' }).waitFor()
    // Count what reaches the app, and hold every answer until the test lets it through.
    await page.evaluate(`(() => {
      window.__aiCalls = [];
      window.__release = [];
      for (const name of ['connectAi', 'disconnectAi']) {
        const real = window.yakala[name].bind(window.yakala);
        window.yakala[name] = (...args) => {
          window.__aiCalls.push([name, ...args]);
          return new Promise((resolve) => window.__release.push(() => resolve(real(...args))));
        };
      }
    })()`)
    const release = (): Promise<unknown> => page.evaluate('window.__release.shift()()')
    await app.getByRole('button', { name: 'Bağla' }).click()
    const connecting = app.getByRole('button', { name: 'Bağlanıyor…' })
    await connecting.waitFor()
    expect(await connecting.getAttribute('aria-busy')).toBe('true')
    expect(await connecting.isDisabled()).toBe(true)
    await connecting.click({ force: true })
    // While it runs, every other app's button waits too.
    expect(await connectionsRow(page, 'Yapay zekâ bağlantısı').locator('[data-ai-app="codex"]').getByRole('button', { name: 'Bağla' }).isDisabled()).toBe(true)
    await page.evaluate('new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50)))')
    expect(await page.evaluate('window.__aiCalls')).toEqual([['connectAi', 'cursor']])
    await release()
    const done = page.getByRole('status').filter({ hasText: 'Cursor bağlandı' })
    await done.waitFor()
    expect(await done.textContent()).toContain('Cursor açıksa kapatıp yeniden aç')
    await app.getByText('Bağlı', { exact: true }).waitFor()
    expect(await page.evaluate('window.__aiCalls')).toEqual([['connectAi', 'cursor']])

    await app.getByRole('button', { name: 'Bağlantıyı kaldır' }).click()
    const removing = app.getByRole('button', { name: 'Kaldırılıyor…' })
    await removing.waitFor()
    expect(await removing.isDisabled()).toBe(true)
    await release()
    await page.getByRole('status').filter({ hasText: 'Cursor bağlantısı kaldırıldı' }).waitFor()
    await app.getByRole('button', { name: 'Bağla' }).waitFor()
    expect(await page.evaluate('window.__aiCalls')).toEqual([
      ['connectAi', 'cursor'],
      // No yes to removing another install's entry: this one is this install's.
      ['disconnectAi', 'cursor', undefined]
    ])
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings › Bağlantılar › Yapay zekâ bağlantısı: a failure shows the program’s reason, and the row stays as it was', async () => {
    const { page, errors } = await open('view=settings&ai=fail')
    const app = connectionsRow(page, 'Yapay zekâ bağlantısı').locator('[data-ai-app="claude-code"]')
    await app.getByRole('button', { name: 'Bağla' }).click()
    const alert = page.getByRole('alert').filter({ hasText: 'Claude Code bağlanamadı' })
    await alert.waitFor()
    expect(await alert.textContent()).toContain(MOCK_AI_FAILURE)
    await app.getByRole('button', { name: 'Bağla' }).waitFor()
    expect(await app.getByRole('button', { name: 'Bağla' }).isEnabled()).toBe(true)
    expect(await app.getByText('Bağlı değil', { exact: true }).count()).toBe(1)
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings › Bağlantılar › Yapay zekâ bağlantısı: removing can fail too, and Claude Desktop is not written while it runs', async () => {
    {
      const { page, errors } = await open('view=settings&ai=failconnected')
      const app = connectionsRow(page, 'Yapay zekâ bağlantısı').locator('[data-ai-app="codex"]')
      await app.getByRole('button', { name: 'Bağlantıyı kaldır' }).click()
      await app.getByRole('button', { name: 'Kaldırılıyor…' }).waitFor()
      const alert = page.getByRole('alert').filter({ hasText: 'ChatGPT ve Codex bağlantısı kaldırılamadı' })
      await alert.waitFor()
      expect(await alert.textContent()).toContain(MOCK_AI_FAILURE)
      const again = app.getByRole('button', { name: 'Bağlantıyı kaldır' })
      await again.waitFor()
      expect(await again.isEnabled()).toBe(true)
      await page.close()
      expect(errors).toEqual([])
    }
    const { page, errors } = await open('view=settings&ai=running')
    const app = connectionsRow(page, 'Yapay zekâ bağlantısı').locator('[data-ai-app="claude-desktop"]')
    await app.getByRole('button', { name: 'Bağla' }).click()
    const alert = page.getByRole('alert').filter({ hasText: 'Claude Desktop bağlanamadı' })
    await alert.waitFor()
    expect(await alert.textContent()).toContain('Önce Claude’u sistem tepsisindeki simgesinden tamamen kapat')
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings › Bağlantılar › Yapay zekâ bağlantısı: an entry of another install is removed only after a yes', async () => {
    const { page, errors } = await open('view=settings&ai=other')
    // What the row last read says connected; meanwhile another install took the name.
    await page.evaluate(`(() => {
      const real = window.yakala.getAiLinks.bind(window.yakala);
      window.yakala.getAiLinks = async () => {
        const s = await real();
        return { ...s, apps: s.apps.map((a) => (a.id === 'cursor' ? { ...a, state: 'connected' } : a)) };
      };
    })()`)
    await page.evaluate(`window.dispatchEvent(new Event('focus'))`)
    const app = connectionsRow(page, 'Yapay zekâ bağlantısı').locator('[data-ai-app="cursor"]')
    await app.getByRole('button', { name: 'Bağlantıyı kaldır' }).click()
    const ask = app.getByRole('group', { name: 'Bu kayıt başka bir Yakala kurulumunu çalıştırıyor. Yine de kaldırılsın mı?' })
    await ask.waitFor()
    expect(await page.getByRole('alert').count()).toBe(0)
    await ask.getByRole('button', { name: 'Vazgeç' }).click()
    await ask.waitFor({ state: 'detached' })
    await page.evaluate(`window.dispatchEvent(new Event('focus'))`)
    await app.getByRole('button', { name: 'Bağlantıyı kaldır' }).click()
    await ask.getByRole('button', { name: 'Yine de kaldır' }).click()
    await page.getByRole('status').filter({ hasText: 'Cursor bağlantısı kaldırıldı' }).waitFor()
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings › Bağlantılar › Yapay zekâ bağlantısı: when another install has Claude Code’s name, the copied command removes it first, and the row says so', async () => {
    const { page, errors } = await open('view=settings&ai=nocli')
    const app = connectionsRow(page, 'Yapay zekâ bağlantısı').locator('[data-ai-app="claude-code"]')
    await app.getByRole('button', { name: 'Komutu kopyala' }).waitFor()
    await page.evaluate(`(() => {
      window.__copied = [];
      navigator.clipboard.writeText = async (text) => { window.__copied.push(text) };
      // What the main process answers when no Claude Code is found and another install's entry has the name.
      const real = window.yakala.getAiLinks.bind(window.yakala);
      window.yakala.getAiLinks = async () => {
        const s = await real();
        return { ...s, apps: s.apps.map((a) => (a.id === 'claude-code' ? { ...a, command: 'claude mcp remove yakala -s user\\r\\n' + a.command, replaces: true } : a)) };
      };
    })()`)
    await page.evaluate(`window.dispatchEvent(new Event('focus'))`)
    await app
      .getByText(
        'Claude Code’un programı bulunamadı. Kuruluysa komutu kopyalayıp terminalde çalıştırabilirsin. Komut önce eski bağlantıyı kaldırır, sonra bu kurulumu bağlar.',
        { exact: true }
      )
      .waitFor()
    await app.getByRole('button', { name: 'Komutu kopyala' }).click()
    await app.getByRole('button', { name: 'Kopyalandı' }).waitFor()
    const copied = (await page.evaluate('window.__copied')) as string[]
    expect(copied).toHaveLength(1)
    expect(copied[0].split('\r\n')).toEqual(['claude mcp remove yakala -s user', expect.stringMatching(/^claude mcp add --scope user yakala -e ELECTRON_RUN_AS_NODE=1 "--" "/)])
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings › Bağlantılar › Yapay zekâ bağlantısı: the command is copied with the usual feedback; a change outside is seen on focus (?claude= still works)', async () => {
    const { page, errors } = await open('view=settings&claude=nocli')
    await page.evaluate(`(() => {
      window.__copied = [];
      navigator.clipboard.writeText = async (text) => { window.__copied.push(text) };
    })()`)
    const app = connectionsRow(page, 'Yapay zekâ bağlantısı').locator('[data-ai-app="claude-code"]')
    await app.getByRole('button', { name: 'Komutu kopyala' }).click()
    await app.getByRole('button', { name: 'Kopyalandı' }).waitFor()
    const command = await page.evaluate('window.__yakalaMock.api.getAiLinks().then((s) => s.apps[0].command)')
    expect(command).toMatch(/^claude mcp add --scope user yakala -e ELECTRON_RUN_AS_NODE=1 "--" "/)
    expect(await page.evaluate('window.__copied')).toEqual([command])
    // The copied command ran in a terminal; back in Yakala the row reads the connection again.
    await page.evaluate(`window.__yakalaMock.setAi('connected')`)
    await page.evaluate(`window.dispatchEvent(new Event('focus'))`)
    await app.getByText('Yeni açtığın Claude Code oturumları Yakala’yı kullanabilir; açık oturumlar yeniden başlatılınca görür.').waitFor()
    await page.close()
    expect(errors).toEqual([])
  })

  it('settings › Bağlantılar in English, and at the minimum window size (with the manual setup open)', async () => {
    const { page, errors } = await open('view=settings&lang=en', { width: 900, height: 600 })
    const section = page.locator('#settings-connections')
    await section.getByRole('heading', { name: 'Connections' }).waitFor()
    expect(await connectionsRows(page).locator('label').allTextContents()).toEqual(['Browser extension', 'AI apps', 'Extension port'])
    const ai = connectionsRow(page, 'AI apps')
    expect(await ai.locator('[data-ai-app="claude-code"]').getByRole('button').allTextContents()).toEqual(['Copy command', 'Connect'])
    expect(await ai.locator('[data-ai-app="codex"]').getByText('ChatGPT & Codex', { exact: true }).count()).toBe(1)
    expect(await connectionsRow(page, 'Browser extension').getByRole('button').allTextContents()).toEqual(['Install the extension'])
    await ai.getByRole('button', { name: 'An app that isn’t listed' }).click()
    await ai.locator('[data-setup="toml"]').waitFor()
    await section.scrollIntoViewIfNeeded()
    // Nothing sticks out of the card at 900 × 600, the long paths of the manual setup included.
    const overflow = await section.evaluate((el) => {
      const card = el.querySelector(':scope > div')
      if (!card) return true
      const right = card.getBoundingClientRect().right
      return [...card.querySelectorAll('button, label, p, li, pre')].some((x) => x.getBoundingClientRect().right > right + 0.5)
    })
    expect(overflow).toBe(false)
    expect(await page.evaluate('document.documentElement.scrollWidth - window.innerWidth')).toBe(0)
    await page.close()
    expect(errors).toEqual([])
  })

  it('onboarding walks through and stores onboarded=true', async () => {
    const { page } = await open('onboarding=1')
    const dialog = page.getByRole('dialog', { name: 'Yakala’ya hoş geldin' })
    await dialog.waitFor()
    // Said once: "Her yerde açılsın" pre-selects the H.264 · AAC (MP4) version from then on.
    const use = dialog.getByRole('radiogroup', { name: 'Senin için hangisi önemli?' })
    expect(await use.getByRole('radio', { checked: true }).textContent()).toBe('En yüksek kalite')
    await use.getByRole('radio', { name: 'Her yerde açılsın' }).click()
    await expect.poll(() => page.evaluate('window.__yakalaMock.api.getSettings().then(s => s.defaultQuality)')).toBe('compat-best')
    await dialog.getByText(/telefonlar, TV’ler, mesajlaşma uygulamaları ve DaVinci Resolve gibi kurgu programları dönüştürmeden açar/).waitFor()
    await dialog.getByRole('button', { name: /Başlayalım/ }).click()
    await dialog.getByRole('button', { name: 'Şimdilik geç' }).click()
    await dialog.getByRole('button', { name: 'Yakalamaya başla' }).click()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await expect.poll(() => page.evaluate('window.__yakalaMock.api.getSettings().then(s => s.onboarded)')).toBe(true)
    // "Yakalamaya başla" leaves the cursor in the paste bar.
    await expect.poll(() => page.evaluate('document.activeElement?.getAttribute("aria-label")')).toBe('Video linki')
    // Shown again later (reset): it starts from the welcome step, not from the last one.
    await page.evaluate('window.__yakalaMock.api.updateSettings({ onboarded: false })')
    await dialog.getByText('Adım 1/3').waitFor()
    expect(await dialog.getByRole('button', { name: /Başlayalım/ }).count()).toBe(1)
    await page.close()
  })

  it('onboarding: the quality question fits in both languages, and switching never makes the dialog jump', async () => {
    const texts = {
      tr: { welcome: 'Yakala’ya hoş geldin', question: 'Senin için hangisi önemli?', best: 'En yüksek kalite', compat: 'Her yerde açılsın' },
      en: { welcome: 'Welcome to Yakala', question: 'What matters more to you?', best: 'Highest quality', compat: 'Works everywhere' }
    }
    for (const [lang, t] of Object.entries(texts)) {
      const { page, errors } = await open(`onboarding=1&lang=${lang}`)
      const dialog = page.getByRole('dialog', { name: t.welcome })
      const use = dialog.getByRole('radiogroup', { name: t.question, exact: true })
      await use.waitFor()
      expect(await use.getByRole('radio', { checked: true }).textContent()).toBe(t.best)
      expect(await use.evaluate((el) => el.scrollWidth <= el.clientWidth), lang).toBe(true)
      // The answer that opens everywhere shows a screen-and-phone icon, not a clapperboard.
      expect(await use.getByRole('radio', { name: t.compat }).locator('svg.lucide-monitor-smartphone').count()).toBe(1)
      expect(await dialog.locator('svg.lucide-clapperboard').count()).toBe(0)
      // Two lines are reserved for the hint under the choice: neither answer's hint needs a third.
      const hint = use.locator('xpath=following-sibling::p[1]')
      const layoutHeight = (l: Locator): Promise<number> => l.evaluate((el) => el.clientHeight)
      const dialogHeight = await layoutHeight(dialog)
      expect(await layoutHeight(hint), `${lang}: ${await hint.textContent()}`).toBeLessThanOrEqual(32)
      await use.getByRole('radio', { name: t.compat }).click()
      await expect.poll(() => use.getByRole('radio', { checked: true }).textContent()).toBe(t.compat)
      expect(await layoutHeight(hint), `${lang}: ${await hint.textContent()}`).toBeLessThanOrEqual(32)
      expect(await layoutHeight(dialog)).toBe(dialogHeight)
      await page.close()
      expect(errors).toEqual([])
    }
  })

  it('dropping a link opens the add dialog', async () => {
    const { page } = await open('latency=100')
    await page.evaluate(`(() => {
      const dt = new DataTransfer(); dt.setData('text/uri-list', 'https://www.youtube.com/watch?v=dropped');
      window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }))
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    })()`)
    await page.getByRole('dialog').getByRole('heading', { name: 'İndirmeye hazır' }).waitFor()
    await page.close()
  })

  it('clipboard hit toast opens the dialog', async () => {
    const { page } = await open('latency=100')
    await page.evaluate(`window.__yakalaMock.emitClipboard('https://youtu.be/abc')`)
    await page.getByText('Panoda bir video linki var').waitFor()
    await page.getByRole('button', { name: 'İndir', exact: true }).click()
    await page.getByRole('dialog').getByRole('heading', { name: 'İndirmeye hazır' }).waitFor()
    await page.close()
  })

  it('fits the minimum window (900×600) without horizontal overflow', async () => {
    const { page, errors } = await open('', { width: 900, height: 600 })
    const aside = await page.locator('aside').boundingBox()
    expect(aside?.width).toBe(64)
    const overflow = await page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
    expect(overflow).toBe(0)
    await page.evaluate(`window.__yakalaMock.emitIntent({ type: 'add', request: { url: 'https://www.youtube.com/watch?v=x' }, autoProbe: true, source: 'app' })`)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: 'İndirmeye hazır' }).waitFor()
    const box = await dialog.boundingBox()
    expect(box!.height).toBeLessThanOrEqual(600)
    // Windows draws its caption buttons over the top 40 px: the dialog (and its ×) must start below.
    expect(box!.y).toBeGreaterThanOrEqual(40)
    const close = await dialog.getByRole('button', { name: 'Kapat' }).first().boundingBox()
    expect(close!.y).toBeGreaterThanOrEqual(40)
    const download = await dialog.getByRole('button', { name: 'İndir', exact: true }).boundingBox()
    expect(download!.y + download!.height).toBeLessThanOrEqual(600)
    await page.close()
    expect(errors).toEqual([])
  })

  it('login-required points to the browser extension (install, or open the page when connected)', async () => {
    const url = 'https://www.instagram.com/stories/gezgin/3141592653/'
    {
      const { page } = await open(`latency=100&ext=never&probe=${encodeURIComponent(url)}`)
      const dialog = page.getByRole('dialog')
      await dialog.getByText('Bu video için oturum açmak gerekiyor.').waitFor()
      await dialog.getByText(/Tarayıcı eklentisini kur/).waitFor()
      const buttons = await dialog.locator('button').allTextContents()
      // The extension route is the last (primary) action; a retry is still offered next to it.
      expect(buttons.filter((b) => b.trim()).slice(-2)).toEqual(['Tekrar dene', 'Eklentiyi kur'])
      await dialog.getByRole('button', { name: 'Eklentiyi kur' }).click()
      await page.getByText('Uzantılar sayfasını aç').waitFor()
      expect(await page.getByRole('dialog').count()).toBe(0)
      await page.close()
    }
    {
      const { page } = await open(`latency=100&ext=connected&probe=${encodeURIComponent(url)}`)
      const dialog = page.getByRole('dialog')
      await dialog.getByText(/Videoyu tarayıcında aç ve yanındaki İndir düğmesine bas/).waitFor()
      expect(await dialog.getByRole('button', { name: 'Tarayıcıda aç' }).count()).toBe(1)
      await page.close()
    }
  })

  it('a failed sign-in row offers the extension instead of a retry that would fail again', async () => {
    const { page } = await open('ext=never')
    const row = page.getByRole('row').filter({ hasText: 'Ege’de gün batımı' })
    await row.getByText('Bu video için oturum açmak gerekiyor.').waitFor()
    expect(await row.getByRole('button', { name: 'Eklentiyi kur' }).count()).toBe(1)
    // The inline text action is the extension route (the round retry icon stays for consistency).
    expect(await row.getByText('Tekrar dene', { exact: true }).count()).toBe(0)
    await page.close()
  })

  it.each([
    {
      lang: 'tr',
      says: 'Tamamlandı, ama sitede 2 parçası yoktu',
      means: 'Site videonun bu parçalarını vermedi. O yerlerde görüntü ya da ses atlayabilir. Başka bir kalitede yeniden indirirsen tam olabilir.',
      time: '1 sa önce',
      lossless: 'Kayıpsız',
      details: 'Ayrıntılar',
      close: 'Kapat'
    },
    {
      lang: 'en',
      says: 'Done, but the site did not have 2 pieces of it',
      means: 'The site did not give these pieces of the video. Picture or sound may jump there. It may be whole if you download it again in another quality.',
      time: '1 h ago',
      lossless: 'Lossless',
      details: 'Details',
      close: 'Close'
    }
  ])('a finished video the site did not have all of, $lang: the row says so, to the mouse, the keyboard and a screen reader', async ({ lang, says, means, time, lossless, details, close }) => {
    const { page, errors } = await open(`freeze=1&lang=${lang}`, { width: 900, height: 600 })
    const grid = page.getByRole('grid')
    const row = page.locator('#row-demo-gaps')
    const line = row.getByText(says, { exact: true })
    const dialog = page.getByRole('dialog')
    const menu = page.getByRole('menu')
    const entry = menu.getByRole('menuitem', { name: details })
    /** The list's cursor goes to a row (one further down is drawn only then). */
    const cursorTo = async (id: string): Promise<void> => {
      await grid.focus()
      for (let i = 0; i < 13 && (await grid.getAttribute('aria-activedescendant')) !== `row-${id}`; i++) await grid.press('ArrowDown')
      await page.locator(`#row-${id}`).waitFor()
    }

    // A whole one has the tick and nothing to explain.
    await cursorTo('demo-done')
    const whole = page.locator('#row-demo-done')
    expect(await whole.locator('svg.lucide-check').count()).toBe(1)
    expect(await whole.getByText(lossless, { exact: true }).count()).toBe(1)
    await grid.press('Shift+F10')
    await menu.waitFor()
    expect(await entry.count()).toBe(0)
    await page.keyboard.press('Escape')
    await expect.poll(() => focused(grid)).toBe(true)

    // This one has not. All of it can be read in the smallest window, size and time too.
    await cursorTo('demo-gaps')
    await line.waitFor()
    expect(await row.locator('svg.lucide-check').count()).toBe(0)
    expect(await row.getByText(lossless, { exact: true }).count()).toBe(0)
    expect(await line.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(await row.getByText('386 MB', { exact: true }).isVisible()).toBe(true)
    expect(await row.getByText(time, { exact: true }).isVisible()).toBe(true)
    // What it means: a tooltip, and part of what a screen reader says about the row.
    await line.hover()
    await page.getByRole('tooltip').getByText(means).waitFor()
    expect(await row.ariaSnapshot()).toContain(means)

    // And with the keys: the entry of the menu, the dialog, and back to the list.
    await grid.press('Shift+F10')
    await menu.waitFor()
    for (let i = 0; i < 6 && !(await focused(entry)); i++) {
      const before = await page.evaluate('document.activeElement.textContent')
      await page.keyboard.press('ArrowDown')
      await expect.poll(() => page.evaluate('document.activeElement.textContent')).not.toBe(before)
    }
    await page.keyboard.press('Enter')
    await dialog.getByRole('heading', { name: says }).waitFor()
    await dialog.getByText(means).waitFor()
    await dialog.getByText('Karadeniz Yaylalarında Bir Gün').waitFor()
    await expect.poll(() => focused(dialog.getByRole('button', { name: close }).last())).toBe(true)
    await page.keyboard.press('Enter')
    await dialog.waitFor({ state: 'detached' })
    await expect.poll(() => focused(grid)).toBe(true)
    expect(await grid.getAttribute('aria-activedescendant')).toBe('row-demo-gaps')

    // Less room than the window ever has (large text): size and time go, the sentence stays.
    await page.setViewportSize({ width: 560, height: 600 })
    const under = async (): Promise<number> => {
      const [a, b] = [await line.boundingBox(), await row.getByText(time, { exact: true }).boundingBox()]
      return b!.y - a!.y - a!.height
    }
    await expect.poll(under).toBeGreaterThanOrEqual(0)
    expect(await line.evaluate((el) => el.clientWidth)).toBeGreaterThan(150)
    await page.close()
    expect(errors).toEqual([])
  })

  it('a dialog that a row’s menu opens has the keys while it is open, and the list has them after it', async () => {
    const { page } = await open('freeze=1', { width: 1280, height: 1300 })
    const dialog = page.getByRole('dialog')
    for (const [id, entry] of [
      ['demo-drm', 'Ayrıntılar'],
      ['demo-done', /Dosyayla birlikte sil/]
    ] as const) {
      const row = page.locator(`#row-${id}`)
      for (const how of ['right click', 'button'] as const) {
        if (how === 'right click') await row.click({ button: 'right', position: { x: 300, y: 20 } })
        else {
          await row.hover()
          await row.getByRole('button', { name: 'Diğer işlemler' }).click()
        }
        await page.getByRole('menuitem', { name: entry }).click()
        await dialog.waitFor()
        await page.getByRole('menu').waitFor({ state: 'detached' })
        await expect.poll(() => page.evaluate('!!document.activeElement.closest("[role=dialog]")'), { message: `${id}, ${how}` }).toBe(true)
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'detached' })
        await expect.poll(() => focused(page.getByRole('grid')), { message: `${id}, ${how}` }).toBe(true)
      }
    }
    await page.close()
  })

  it('most compatible path: the H.264 · AAC row is explained, one click picks it or makes it the default', async () => {
    const { page, errors } = await open(`latency=100&probe=${encodeURIComponent('https://www.youtube.com/watch?v=Kapadokya4K')}`)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: 'İndirmeye hazır' }).waitFor()
    // Exactly one badge, on the pre-selected card.
    const checked = dialog.getByRole('radio', { checked: true })
    await expect.poll(() => checked.textContent()).toContain('Önerilen')
    expect(await dialog.getByRole('radio').filter({ hasText: /Önerilen|Varsayılan/ }).count()).toBe(1)
    const compat = dialog.getByRole('radio').filter({ hasText: 'En uyumlu' })
    expect(await compat.count()).toBe(1)
    await dialog.getByText(/^Telefonlar, TV’ler, mesajlaşma uygulamaları ve kurgu programları .+ · H\.264 · AAC sürümünü dönüştürmeden açar\.$/).waitFor()
    // A screen-and-phone icon on the badge and on the note: the file is for every device, not only for editing.
    expect(await compat.locator('svg.lucide-monitor-smartphone').count()).toBe(1)
    expect(await dialog.locator('svg.lucide-monitor-smartphone').count()).toBe(2)
    expect(await dialog.locator('svg.lucide-clapperboard').count()).toBe(0)
    await dialog.getByRole('button', { name: 'Varsayılan yap' }).click()
    await dialog.getByText(/en uyumlu sürüm artık hep önceden seçili gelecek/).waitFor()
    expect(await compat.getAttribute('aria-checked')).toBe('true')
    await expect.poll(() => page.evaluate('window.__yakalaMock.api.getSettings().then(s => s.defaultQuality)')).toBe('compat-best')
    // The badge follows the new default: still exactly one.
    await expect.poll(() => compat.textContent()).toContain('Varsayılan')
    expect(await dialog.getByRole('radio').filter({ hasText: /Önerilen|Varsayılan/ }).count()).toBe(1)
    await page.close()
    expect(errors).toEqual([])
  })
})
