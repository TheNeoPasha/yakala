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
    await expect.poll(() => grid.getAttribute('aria-rowcount')).toBe('12')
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
    await expect.poll(() => page.getByRole('grid').getAttribute('aria-rowcount')).toBe('13')
    await expect.poll(() => page.getByText('İndirme başladı').count()).toBeGreaterThan(0)
    const row = page.getByRole('row').filter({ hasText: 'Kapadokya Üzerinde Sıcak Hava Balonları' }).filter({ hasText: '720p60' })
    await expect.poll(() => row.count()).toBe(1)
    await page.close()
    expect(errors).toEqual([])
  })

  it('Enter in the dialog downloads the pre-selected quality; Esc closes', async () => {
    const { page } = await open(`latency=100&probe=${encodeURIComponent('https://vimeo.com/123')}`)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: 'İndirmeye hazır' }).waitFor()
    await page.keyboard.press('Enter')
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await expect.poll(() => page.getByRole('grid').getAttribute('aria-rowcount')).toBe('13')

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
    await expect.poll(() => page.getByRole('grid').getAttribute('aria-rowcount')).toBe('22')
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
    await page.getByText('12 seçili').waitFor()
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
    await page.getByRole('radio', { name: 'English' }).click()
    await page.getByRole('heading', { level: 1, name: 'Settings' }).waitFor()
    expect(await page.locator('html').getAttribute('lang')).toBe('en')
    const settings = await page.evaluate('window.__yakalaMock.api.getSettings()')
    expect(settings).toMatchObject({ theme: 'light', language: 'en' })
    await page.close()
    expect(errors).toEqual([])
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
    await extension.getByText('Tarayıcıda her videonun yanına bir İndir düğmesi ekler.').waitFor()
    expect(await extension.getByRole('button', { name: 'Eklentiyi kur' }).getAttribute('class')).toContain('bg-brand-gradient')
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
    expect(await button.getAttribute('class')).not.toContain('bg-brand-gradient')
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
