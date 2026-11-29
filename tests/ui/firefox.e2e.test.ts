/**
 * The renderer's Firefox parts against the mock API: the Firefox branch of the extension guide
 * (with and without the signed add-on in the build), the pairing dialog ("Firefox'taki Yakala
 * eklentisi bağlanmak istiyor") and the paired browsers in Settings › Bağlantılar. Builds the
 * production bundle with vite.web.config.ts and drives it with Playwright Chromium; skipped when
 * that is not installed.
 */
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize, resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const root = resolve(__dirname, '../..')
const outDir = join(root, 'test-output', `ui-firefox-dist-${process.pid}`)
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

async function open(query: string): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`)
  })
  await page.goto(`${base}/?clipboard=0&${query}`)
  await page
    .getByRole('grid')
    .or(page.getByText('Henüz indirme yok'))
    .or(page.getByRole('dialog'))
    .or(page.getByRole('navigation', { name: /^(Ayarlar|Settings)$/ }))
    .or(page.getByText('Uzantılar sayfasını aç'))
    .first()
    .waitFor({ timeout: 50_000 })
  return { page, errors }
}

describe.skipIf(!hasChromium)('renderer: Firefox guide and pairing (mock API)', () => {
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

  it('with the signed add-on: Firefox opens with the file, its own steps, then the pairing step', async () => {
    const { page, errors } = await open('ext=never&firefox=shipped&view=extension')
    const main = page.locator('main')
    const firefox = main.getByRole('button', { name: /^Firefox/ })
    await firefox.waitFor()
    // Chrome's steps until Firefox is picked
    await main.getByText('Uzantılar sayfasını aç').waitFor()
    await firefox.click()
    await main.getByRole('heading', { name: 'Eklentiyi Firefox’a ekle' }).waitFor()
    const hint = main.getByRole('status').filter({ hasText: 'Firefox açılıyor' })
    await hint.waitFor()
    expect(await hint.textContent()).toContain('eklemek isteyip istemediğini sorar')
    await main.getByRole('button', { name: 'Dosyayı göster' }).waitFor()
    await main.getByRole('heading', { name: 'Firefox’ta Ekle düğmesine bas' }).waitFor()
    await main.getByRole('heading', { name: 'Bağlantıyı onayla' }).waitFor()
    // nothing of the Chromium flow: no developer mode, no folder to load
    expect(await main.getByText('Geliştirici modu').count()).toBe(0)
    expect(await main.getByRole('button', { name: 'Yolu kopyala' }).count()).toBe(0)
    // back to Chrome: its steps again
    await main.getByRole('button', { name: /Google Chrome/ }).click()
    await main.getByRole('heading', { name: 'Paketlenmemiş öğe yükle ile aşağıdaki klasörü seç' }).waitFor()
    await page.close()
    expect(errors).toEqual([])
  })

  it('without it (not signed yet): Firefox is said to be coming, and nothing for it can be clicked', async () => {
    const { page, errors } = await open('ext=never&firefox=coming&view=extension')
    const main = page.locator('main')
    await main.getByText('Firefox sürümü yakında').waitFor()
    expect(await main.getByText(/Firefox için Yakala eklentisi hazırlanıyor/).count()).toBe(1)
    expect(await main.getByRole('button', { name: /^Firefox/ }).count()).toBe(0)
    // the Chromium browsers are offered as before
    await main.getByRole('button', { name: /Google Chrome/ }).waitFor()
    await page.close()
    expect(errors).toEqual([])
  })

  it('a pairing request: the code to compare, Bağla pairs, Settings lists the browser and removes it', async () => {
    const { page, errors } = await open('ext=never&pair=1&view=settings')
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: 'Firefox’taki Yakala eklentisi bağlanmak istiyor' }).waitFor()
    expect(await dialog.getByText('Tarayıcıdaki kod:').count()).toBe(1)
    expect(await dialog.locator('[data-pair-code]').textContent()).toBe('K7Q-2M9')
    expect(await dialog.getByText(/içinde geçersiz olur$/).count()).toBe(1)
    // the safe answer has the focus
    await expect.poll(() => page.evaluate('document.activeElement?.textContent')).toBe('Reddet')
    await dialog.getByRole('button', { name: 'Bağla' }).click()
    await page.getByText('Firefox 161 bağlandı').waitFor()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    const row = page.locator('[data-paired-browsers]')
    await row.getByText('Eşleştirilen tarayıcılar').waitFor()
    await row.getByText(/^Firefox 161/).waitFor()
    await row.getByRole('button', { name: 'Bağlantıyı kaldır' }).click()
    await page.getByText('Firefox 161 bağlantısı kaldırıldı').waitFor()
    await expect.poll(() => page.locator('[data-paired-browsers]').count()).toBe(0)
    await page.close()
    expect(errors).toEqual([])
  })

  it('Reddet refuses the request and the dialog goes', async () => {
    const { page, errors } = await open('ext=never&pair=1')
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Reddet' }).click()
    await page.getByText('Bağlantı isteği reddedildi').waitFor()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    expect(await page.evaluate('window.__yakalaMock.api.getPairRequest()')).toBeNull()
    await page.close()
    expect(errors).toEqual([])
  })
})
