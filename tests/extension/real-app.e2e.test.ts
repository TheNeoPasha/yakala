/**
 * End-to-end against the REAL app: the unpacked extension in Chromium ↔ the real local API ↔ the
 * real DownloadManager + engine (yt-dlp, ffmpeg, the HTTP engine) of an isolated Yakala build.
 *
 *   YAKALA_REAL_APP=1 npx vitest run tests/extension/real-app          (local pages only)
 *   YAKALA_REAL_APP=1 YAKALA_LIVE=1 npx vitest run tests/extension/real-app   (+ YouTube)
 *   YAKALA_BROWSER=msedge …   the installed Microsoft Edge (temporary profile) instead of Chromium
 *   YAKALA_REBUILD=1 …        rebuild the app first (after changes to src/main)
 *
 * The app runs from .r/bridge (own build, profile, downloads folder) on API port 47821 — the
 * port the extension really scans. Screenshots: test-output/extension-real/[edge-]*.png.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { DownloadItem } from '../../src/shared/types'
import { badgeText, buttonState, center, chromiumExecutable, EXT_VERSION, inShadow, launchBrowser, panelState, tabIdOf, waitFor, type Browser } from './harness'
import {
  COOKIE,
  ensureRealMedia,
  frameHashes,
  launchRealApp,
  loadLaunchLib,
  lockRealRun,
  REAL_OUT,
  REAL_RUN,
  sha256,
  startRealSite,
  type LaunchedApp,
  type LaunchLib,
  type RealSite
} from './real-app'

const enabled = process.env['YAKALA_REAL_APP'] === '1'
const live = process.env['YAKALA_LIVE'] === '1'
const edge = process.env['YAKALA_BROWSER'] === 'msedge'
const shot = (name: string): string => join(REAL_OUT, `${edge ? 'edge-' : ''}${name}.png`)

describe.skipIf(!enabled || (!edge && !chromiumExecutable()))(`real app (Electron) ↔ extension (${edge ? 'Edge' : 'Chromium'})`, () => {
  let lib: LaunchLib
  let real: LaunchedApp
  let site: RealSite
  let browser: Browser
  let unlock: (() => void) | undefined
  const media = { clip: '', poster: '', hlsDir: '' }
  const extensionErrors: string[] = []

  const startRealApp = (fresh = true): Promise<LaunchedApp> => launchRealApp(lib, fresh)

  beforeAll(async () => {
    lib = await loadLaunchLib()
    unlock = await lockRealRun(lib) // the security suite uses the same run folder and port
    mkdirSync(REAL_OUT, { recursive: true })
    Object.assign(media, ensureRealMedia())
    site = await startRealSite(media)
    rmSync(lib.runPaths(REAL_RUN).downloads, { recursive: true, force: true })
    real = await startRealApp()
    // The user opens the in-app install guide before the extension exists; the first test checks
    // that the guide notices the connection by itself.
    await real.win.locator('aside').getByRole('button', { name: 'Eklentiyi kur', exact: true }).click()
    await real.win.getByText('Uzantılar sayfasını aç').waitFor({ timeout: 15_000 })
    await real.win.screenshot({ path: shot('x0-app-guide') })
    browser = await launchBrowser(edge ? { channel: 'msedge' } : {})
    browser.context.on('console', (m) => {
      const where = m.location()?.url ?? ''
      if (m.type() === 'error' && where.startsWith('chrome-extension://')) extensionErrors.push(`${where}: ${m.text()}`)
    })
    browser.context.on('weberror', (e) => {
      const stack = e.error().stack ?? ''
      if (stack.includes('chrome-extension://')) extensionErrors.push(stack)
    })
    await browser.context.addCookies([{ name: COOKIE.name, value: COOKIE.value, url: site.origin }])
  }, 45 * 60_000) // includes waiting for the other real-app suite

  afterAll(async () => {
    const read = (file: string): string => {
      try {
        return readFileSync(file, 'utf8')
      } catch {
        return ''
      }
    }
    let log = ''
    let list = ''
    try {
      await browser?.close()
      await real?.app.close().catch(() => undefined)
      await site?.close()
      // read before the lock goes: the next real-app run starts with a fresh profile
      if (real) {
        log = read(real.paths.logFile)
        list = read(join(real.paths.profile, 'downloads.json'))
      }
    } finally {
      unlock?.()
    }
    // Privacy: the cookie never reaches the app's log or its persisted list.
    if (real) expect(log).not.toBe('') // really read (not wiped by the next run)
    expect(log).not.toContain(COOKIE.value)
    expect(list).not.toContain(COOKIE.value)
    expect(extensionErrors).toEqual([])
  }, 60_000)

  /* ------------------------------ helpers ------------------------------ */

  const opened: Page[] = []
  let seq = 0

  async function open(path: string): Promise<{ page: Page; tabId: number; url: string }> {
    const page = await browser.context.newPage()
    opened.push(page)
    const url = `${site.origin}${path}${path.includes('?') ? '&' : '?'}t=${++seq}`
    await page.goto(url)
    return { page, tabId: await tabIdOf(browser.sw, url), url }
  }

  async function hover(page: Page, selector = 'video'): Promise<{ box: { x: number; y: number; width: number; height: number } }> {
    const box = (await page.locator(selector).first().boundingBox())!
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5, { steps: 4 })
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.55, { steps: 3 })
    await waitFor(() => buttonState(page), (s) => !!s && s.shown, 10_000, 'İndir pill')
    return { box }
  }

  async function clickPill(page: Page): Promise<void> {
    const s = await waitFor(() => buttonState(page), (b) => !!b && b.shown, 5_000, 'pill')
    const [x, y] = center(s.box)
    await page.mouse.move(x, y, { steps: 3 })
    await page.mouse.click(x, y)
  }

  async function items(): Promise<DownloadItem[]> {
    return real.win.evaluate(() => (globalThis as unknown as { yakala: { list(): Promise<DownloadItem[]> } }).yakala.list())
  }

  async function newItem(pred: (i: DownloadItem) => boolean, since: number): Promise<DownloadItem> {
    return waitFor(
      async () => (await items()).find((i) => i.createdAt >= since && pred(i)) ?? null,
      () => true,
      30_000,
      'item in the real app'
    )
  }

  async function finished(id: string, timeoutMs = 240_000): Promise<DownloadItem> {
    const [done] = await lib.waitForItems(real.win, [id], { timeoutMs })
    if (done.status !== 'completed') throw new Error(`download ${done.status}: ${JSON.stringify(done.error)}`)
    return done
  }

  async function panelShot(page: Page, name: string): Promise<void> {
    const p = await panelState(page)
    if (!p) return
    await page.waitForTimeout(350)
    const b = p.box
    const vp = page.viewportSize()!
    const x = Math.max(0, b.x - 360)
    const y = Math.max(0, b.y - 80)
    await page.screenshot({ path: shot(name), clip: { x, y, width: Math.min(vp.width - x, b.width + 400), height: Math.min(vp.height - y, b.height + 110) } })
  }

  /* ------------------------------ scenarios ------------------------------ */

  test('the extension finds the real app on 47821: popup "Bağlı", the app sees the extension', async () => {
    const { page, tabId } = await open('/clip.html')
    const popup = await browser.context.newPage()
    await popup.setViewportSize({ width: 360, height: 600 })
    await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
    await expect.poll(() => popup.locator('.pill').textContent(), { timeout: 15_000 }).toContain('Bağlı')
    const ext = await waitFor(
      () => real.win.evaluate(() => (globalThis as unknown as { yakala: { getExtensionStatus(): Promise<{ connected: boolean; version?: string; browser?: string }> } }).yakala.getExtensionStatus()),
      (s) => s.connected,
      10_000,
      'extension status in the app'
    )
    expect(ext.version).toBe(EXT_VERSION)
    expect(ext.browser).toMatch(edge ? /^Edge \d+/ : /Chrom/)
    // The guide that was open in the app turned into the success state without any click.
    await real.win.getByText('Harika! Eklenti bağlandı.').waitFor({ timeout: 15_000 })
    expect(await real.win.locator('main').innerText()).toContain(`v${EXT_VERSION}`)
    expect(await real.win.locator('aside').getByRole('button', { name: 'Eklentiyi kur', exact: true }).count()).toBe(0)
    await real.win.screenshot({ path: shot('x1-app-connected') })
    await real.win.getByRole('button', { name: 'İndirmelere dön' }).click()
    await popup.close()
    await page.close()
  })

  test('(a) HTML5 MP4: pill → the real file result → download → byte-identical file', async () => {
    const { page, tabId, url } = await open('/clip.html')
    await waitFor(() => badgeText(browser.sw, tabId), (t) => t === '1', 15_000, 'badge')
    await hover(page)
    await page.screenshot({ path: shot('a1-pill') })
    await clickPill(page)
    const panel = await waitFor(() => panelState(page), (p) => !!p && p.view === 'result', 90_000, 'real probe result')
    expect(panel.rows).toHaveLength(1)
    expect(panel.text).toContain('Orijinal dosya')
    expect(panel.text).toContain('Kayıpsız')
    await panelShot(page, 'a2-menu-file')
    const since = Date.now()
    await page.mouse.click(...center(panel.rows[0].box))
    const done = await waitFor(() => panelState(page), (p) => !!p && p.view === 'success', 30_000, 'success view')
    expect(done.text).toContain('İndirme başladı')
    await panelShot(page, 'a3-success')
    const item = await newItem((i) => i.request.url.startsWith(`${site.origin}/media/clip.mp4`), since)
    expect(item.kind).toBe('file')
    expect(item.request.source).toBe('extension')
    expect(item.request.pageUrl).toBe(url)
    const final = await finished(item.id)
    expect(final.filePath).toBeTruthy()
    expect(sha256(final.filePath!)).toBe(sha256(media.clip))
    const probe = lib.ffprobe(final.filePath!)
    const v = probe.streams.find((s) => s.codec_type === 'video')!
    const a = probe.streams.find((s) => s.codec_type === 'audio')!
    expect([v.codec_name, v.width, v.height, a.codec_name]).toEqual(['h264', 1280, 720, 'aac'])
    // the download really carried the page as Referer and the session cookie
    const fetches = site.requests.filter((r) => r.path.startsWith('/media/clip.mp4') && !r.fetchDest)
    expect(fetches.length).toBeGreaterThan(0)
    expect(fetches.map((r) => [r.referer, (r.cookie ?? '').includes(`${COOKIE.name}=${COOKIE.value}`)])).toEqual(fetches.map(() => [url, true]))
    await page.close()
  })

  test('protected CDN file (Referer + cookie required) downloads through the real app', async () => {
    const { page, url } = await open('/protected.html')
    await hover(page)
    await clickPill(page)
    const panel = await waitFor(() => panelState(page), (p) => !!p && (p.view === 'result' || p.view === 'error'), 90_000, 'probe of a protected file')
    expect(panel.view).toBe('result')
    const since = Date.now()
    await page.mouse.click(...center(panel.rows[0].box))
    await waitFor(() => panelState(page), (p) => !!p && p.view === 'success', 30_000, 'success view')
    const item = await newItem((i) => i.request.url.startsWith(`${site.origin}/media/protected.mp4`), since)
    expect(item.kind).toBe('file') // the multi-connection HTTP engine, not a yt-dlp remux
    const final = await finished(item.id)
    expect(sha256(final.filePath!)).toBe(sha256(media.clip))
    const fetches = site.requests.filter((r) => r.path.startsWith('/media/protected.mp4') && !r.fetchDest)
    expect(fetches.filter((r) => r.status === 403)).toEqual([])
    expect(final.request.pageUrl).toBe(url)
    await page.close()
  })

  test('(b) HLS behind an MSE player: real HLS qualities → 720p → merged without re-encoding', async () => {
    const { page, tabId, url } = await open('/hls.html')
    await page.locator('#state', { hasText: 'hazır' }).waitFor({ timeout: 15_000 })
    await waitFor(() => badgeText(browser.sw, tabId), (t) => t === '1', 15_000, 'badge counts the master only')
    await hover(page)
    await clickPill(page)
    const panel = await waitFor(() => panelState(page), (p) => !!p && (p.view === 'result' || p.view === 'error'), 120_000, 'HLS probe')
    expect(panel.view, panel.text).toBe('result')
    await panelShot(page, 'b1-menu-hls')
    const rows = panel.rows.map((r) => r.text)
    expect(rows.some((t) => /720p/.test(t))).toBe(true)
    expect(rows.some((t) => /360p/.test(t))).toBe(true)
    const pick = panel.rows.find((r) => /720p/.test(r.text) && /H\.264/.test(r.text)) ?? panel.rows.find((r) => /720p/.test(r.text))!
    const since = Date.now()
    await page.mouse.click(...center(pick.box))
    await waitFor(() => panelState(page), (p) => !!p && p.view === 'success', 30_000, 'success view')
    const item = await newItem((i) => i.request.url.includes('/hls/master.m3u8'), since)
    expect(item.kind).toBe('media')
    expect(item.request.pageUrl).toBe(url)
    expect(item.qualityLabel).toMatch(/720p/)
    // the codec line the menu showed arrives on the real item
    expect(item.qualityDetail, 'qualityDetail on the item').toBeTruthy()
    expect(pick.text).toContain(item.qualityDetail!.split(' · ')[0])
    const final = await finished(item.id)
    const probe = lib.ffprobe(final.filePath!)
    const videos = probe.streams.filter((s) => s.codec_type === 'video')
    const audios = probe.streams.filter((s) => s.codec_type === 'audio')
    expect(videos).toHaveLength(1)
    expect(audios).toHaveLength(1)
    expect([videos[0].codec_name, videos[0].width, videos[0].height, audios[0].codec_name]).toEqual(['h264', 1280, 720, 'aac'])
    // lossless: every decoded frame is identical to the source variant's
    const src = frameHashes('stream_0.m3u8', media.hlsDir)
    const got = frameHashes(final.filePath!)
    expect(got.length).toBe(src.length)
    expect(got).toEqual(src)
    await page.close()
  })

  test('popup: main button → inline real qualities → download → "Yakala’da takip et" shows the downloads', async () => {
    const { page, tabId } = await open('/hls.html')
    await page.locator('#state', { hasText: 'hazır' }).waitFor({ timeout: 15_000 })
    // move the app away from the downloads view first
    await real.win.getByRole('button', { name: 'Ayarlar' }).first().click()
    await expect.poll(() => real.win.locator('main h1').first().textContent(), { timeout: 5_000 }).toBe('Ayarlar')
    const popup = await browser.context.newPage()
    await popup.setViewportSize({ width: 360, height: 600 })
    await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
    await expect.poll(() => popup.locator('.pill').textContent(), { timeout: 15_000 }).toContain('Bağlı')
    await expect.poll(() => popup.locator('.media-row').count(), { timeout: 10_000 }).toBe(1)
    await popup.screenshot({ path: shot('p1-popup-home'), fullPage: true })
    await popup.locator('#main-download').click()
    await expect.poll(() => popup.locator('.ykm-row').count(), { timeout: 120_000 }).toBeGreaterThan(1)
    await popup.waitForTimeout(300)
    await popup.screenshot({ path: shot('p2-popup-qualities'), fullPage: true })
    const since = Date.now()
    await popup.locator('.ykm-row').filter({ hasText: '360p' }).first().click()
    await expect.poll(() => popup.locator('.ykm-success').count(), { timeout: 30_000 }).toBe(1)
    const item = await newItem((i) => i.request.url.includes('/hls/master.m3u8') && /360p/.test(i.qualityLabel ?? ''), since)
    expect(item.qualityDetail).toBeTruthy()
    await popup.screenshot({ path: shot('p3-popup-success'), fullPage: true })
    await popup.locator('.ykm-success .ykm-link').click()
    await expect.poll(() => real.win.locator('main h1').first().textContent(), { timeout: 10_000 }).not.toBe('Ayarlar')
    const final = await finished(item.id)
    const v = lib.ffprobe(final.filePath!).streams.find((s) => s.codec_type === 'video')!
    expect([v.codec_name, v.height]).toEqual(['h264', 360])
    await real.win.screenshot({ path: shot('p4-app-downloads') })
    await popup.close()
    await page.close()
  })

  test('"Yakala’da aç…" hands the video to the app’s own dialog', async () => {
    const { page } = await open('/clip.html')
    await hover(page)
    await clickPill(page)
    await waitFor(() => panelState(page), (p) => !!p && p.view === 'result', 90_000, 'menu')
    const link = await waitFor(
      async () => {
        const p = await panelState(page)
        return p && p.open ? p : null
      },
      () => true,
      5_000,
      'menu open'
    )
    expect(link.text).toContain('Yakala’da aç')
    await inShadow(page, `function () { this.querySelector('.ykm-foot .ykm-link').click() }`)
    await waitFor(() => panelState(page), (p) => !!p && p.view === 'success', 15_000, 'opened state')
    await expect.poll(() => real.win.locator('[role="dialog"]').count(), { timeout: 15_000 }).toBeGreaterThan(0)
    await real.win.waitForTimeout(1500)
    await real.win.screenshot({ path: shot('o1-app-add-dialog') })
    await real.win.keyboard.press('Escape')
    await page.close()
  })

  test.skipIf(!live)('(c) YouTube "Me at the zoo": real qualities → recommended and most compatible rows → files match the picker', async () => {
    const page = await browser.context.newPage()
    await page.goto('https://www.youtube.com/watch?v=jNQXAC9IVRw', { waitUntil: 'domcontentloaded' })
    const consent = page.locator('button:has-text("Reject all"), button:has-text("Tümünü reddet")')
    if (await consent.first().isVisible({ timeout: 5_000 }).catch(() => false)) await consent.first().click()
    const video = page.locator('#movie_player video').first()
    await video.waitFor({ state: 'visible', timeout: 45_000 })
    // a 19 s clip: keep YouTube's autoplay from moving on to another video between the two rounds
    await page.evaluate("(() => { const v = document.querySelector('#movie_player video'); if (v) { v.loop = true; v.pause() } })()")
    let i = 0
    const nudge = async (): Promise<void> => {
      const box = (await video.boundingBox())!
      await page.mouse.move(box.x + (i++ % 2 ? 0.46 : 0.54) * box.width, box.y + box.height * 0.45, { steps: 3 })
    }
    await waitFor(
      async () => {
        await nudge()
        return buttonState(page)
      },
      (s) => s.shown,
      30_000,
      'pill on YouTube'
    )
    // the pill fades after 2.6 s of no movement (like the player's own controls): move, then shoot
    await nudge()
    await page.waitForTimeout(400)
    await page.screenshot({ path: shot('c1-youtube-pill') })

    /** Opens the menu, picks the row `pick` chooses, waits for the download and checks the file against the row. */
    const downloadRow = async (label: string, pick: (rows: Array<{ id: string; text: string; rec: boolean }>) => { id: string; text: string } | undefined) => {
      await nudge()
      await clickPill(page)
      const panel = await waitFor(() => panelState(page), (p) => !!p && (p.view === 'result' || p.view === 'error'), 150_000, 'YouTube qualities')
      expect(panel.view, panel.text).toBe('result')
      if (label === 'recommended') await panelShot(page, 'c2-youtube-menu')
      const rows = (await inShadow<Array<{ id: string; text: string; rec: boolean }>>(
        page,
        `function () { return [...this.querySelectorAll('.ykm-row')].map((r) => ({ id: r.getAttribute('data-quality'), text: r.textContent, rec: r.classList.contains('ykm-row-rec') })) }`
      ))!
      const chosen = pick(rows)
      expect(chosen, `${label} row`).toBeTruthy()
      const row = panel.rows.find((r) => r.quality === chosen!.id)!
      const since = Date.now()
      await page.mouse.click(...center(row.box))
      await waitFor(() => panelState(page), (p) => !!p && p.view === 'success', 30_000, 'success view')
      const item = await newItem((it) => it.request.url.includes('jNQXAC9IVRw') && it.request.qualityId === chosen!.id, since)
      expect(item.request.url).toBe('https://www.youtube.com/watch?v=jNQXAC9IVRw')
      expect(item.qualityDetail).toBeTruthy()
      const final = await finished(item.id, 300_000)
      const probe = lib.ffprobe(final.filePath!)
      const videos = probe.streams.filter((s) => s.codec_type === 'video')
      const audios = probe.streams.filter((s) => s.codec_type === 'audio')
      expect(videos).toHaveLength(1) // no attached thumbnail posing as a second video track
      expect(audios).toHaveLength(1)
      const named: Record<string, string> = { h264: 'H.264', vp9: 'VP9', av1: 'AV1', hevc: 'H.265' }
      const anamed: Record<string, string> = { aac: 'AAC', opus: 'Opus', mp3: 'MP3' }
      expect(item.qualityDetail).toContain(named[videos[0].codec_name] ?? videos[0].codec_name)
      expect(item.qualityDetail).toContain(anamed[audios[0].codec_name] ?? audios[0].codec_name)
      expect(chosen!.text).toContain(item.qualityDetail!)
      const height = Math.min(videos[0].width ?? 0, videos[0].height ?? 0)
      expect(item.qualityLabel ?? '').toContain(String(height))
      // the success panel stays while the pointer rests on it: close it like a user would (Esc)
      await page.keyboard.press('Escape')
      await waitFor(() => panelState(page), (p) => !!p && !p.open, 5_000, 'panel closed')
      return { row: chosen, item: { label: item.qualityLabel, detail: item.qualityDetail, ext: final.ext, file: final.filePath }, streams: probe.streams.map((s) => ({ type: s.codec_type, codec: s.codec_name, w: s.width, h: s.height, attached: s.disposition?.attached_pic })), format: probe.format.format_name }
    }

    const recommended = await downloadRow('recommended', (rows) => rows.find((r) => r.rec))
    // the most compatible row ("En uyumlu": H.264 · AAC · MP4), the file that opens everywhere
    const compat = await downloadRow('compat', (rows) => rows.find((r) => !r.rec && /H.264 · AAC/.test(r.text) && /MP4/.test(r.text)) ?? rows.find((r) => /H.264 · AAC/.test(r.text)))
    // Exactly one H.264 video + one AAC audio stream: no cover picture, no chapter text track
    // (the video's description has timestamps, so YouTube does offer chapters for it).
    expect(compat.streams.map((s) => `${s.type}:${s.codec}`)).toEqual(['video:h264', 'audio:aac'])
    expect(compat.streams.some((s) => s.attached === 1)).toBe(false)
    expect(compat.format).toContain('mp4')
    writeReport(`${edge ? 'edge-' : ''}youtube`, { recommended, compat })
    await page.close()
    // live YouTube page + two real downloads: the waits above allow minutes, so must the test
  }, 8 * 60_000)

  test('"Yakala çalışmıyor → Başlat": opens yakala://open and continues once the app is up', async () => {
    await real.app.close()
    // The OS protocol prompt cannot be automated: record the launch instead of handing it to Windows.
    await browser.sw.evaluate(() => {
      const g = globalThis as unknown as { __launches: unknown[]; chrome: { tabs: { update: (...a: unknown[]) => Promise<unknown>; create: (...a: unknown[]) => Promise<unknown> } } }
      g.__launches = []
      const origUpdate = g.chrome.tabs.update.bind(g.chrome.tabs)
      const origCreate = g.chrome.tabs.create.bind(g.chrome.tabs)
      g.chrome.tabs.update = async (...a: unknown[]) => {
        const props = a[a.length - 1] as { url?: string }
        if (props && typeof props.url === 'string' && props.url.startsWith('yakala:')) {
          g.__launches.push({ via: 'update', tabId: a.length > 1 ? a[0] : null, url: props.url })
          return {}
        }
        return origUpdate(...a)
      }
      g.chrome.tabs.create = async (...a: unknown[]) => {
        const props = a[0] as { url?: string }
        if (props && typeof props.url === 'string' && props.url.startsWith('yakala:')) {
          g.__launches.push({ via: 'create', url: props.url })
          return {}
        }
        return origCreate(...a)
      }
    })
    const { page, tabId } = await open('/clip.html')
    await hover(page)
    await clickPill(page)
    const off = await waitFor(() => panelState(page), (p) => !!p && p.view === 'offline', 20_000, 'offline view')
    expect(off.text).toContain('Yakala çalışmıyor')
    await panelShot(page, 'l1-offline')
    const clicked = Date.now()
    await inShadow(page, `function () { this.querySelector('.ykm-btn-primary').click() }`)
    await waitFor(() => panelState(page), (p) => !!p && p.view === 'launching', 5_000, 'launching view')
    await panelShot(page, 'l2-launching')
    const launches = await browser.sw.evaluate(() => (globalThis as unknown as { __launches: unknown[] }).__launches)
    expect(launches).toEqual([{ via: 'update', tabId, url: 'yakala://open' }])
    // "the OS opens Yakala" — slowly, like a first start: the user reads Chrome's "Open Yakala?"
    // prompt, then Windows cold-starts the app. The menu must still be waiting, not "açılamadı".
    await page.waitForTimeout(Math.max(0, clicked + 15_000 - Date.now()))
    expect((await panelState(page))?.view).toBe('launching')
    const t0 = Date.now()
    real = await startRealApp(false)
    const upAfter = Date.now() - t0
    const panel = await waitFor(() => panelState(page), (p) => !!p && (p.view === 'result' || p.view === 'launch-failed'), 120_000, 'continues after launch')
    writeReport('launch', { appStartMs: upAfter, view: panel.view })
    expect(panel.view).toBe('result')
    expect(panel.text).toContain('Orijinal dosya')
    await page.close()
  })
})

function writeReport(name: string, data: unknown): void {
  try {
    mkdirSync(REAL_OUT, { recursive: true })
    writeFileSync(join(REAL_OUT, `${name}.json`), JSON.stringify(data, null, 2))
  } catch {
    /* best effort */
  }
}

