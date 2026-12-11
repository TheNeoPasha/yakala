/**
 * End-to-end: the real extension in Chromium, talking to the real startApiServer (fake manager).
 * Screenshots land in test-output/extension/.
 */
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import type { DownloadItem, ProbeResult } from '../../src/shared/types'
import { makeItem } from '../api/helpers'
import {
  badgeText,
  buttonState,
  inShadow,
  center,
  ensureMedia,
  EXT_VERSION,
  EXTENSION_ID,
  ffmpegAvailable,
  intersects,
  launchBrowser,
  OUT_DIR,
  PAGE_TITLE,
  panelState,
  richInfo,
  shadowBox,
  startApp,
  startSite,
  tabIdOf,
  waitFor,
  type App,
  type Browser,
  type ChromeLike,
  type Site
} from './harness'

declare const chrome: ChromeLike

const canRun = (() => {
  try {
    return ffmpegAvailable() && existsSync(chromium.executablePath())
  } catch {
    return false
  }
})()

const shot = (name: string): string => join(OUT_DIR, `${name}.png`)

describe.skipIf(!canRun)('browser extension (Chromium E2E)', () => {
  let site: Site
  let app: App
  let browser: Browser

  /** Anything our code logs as an error, or throws, anywhere during the run. */
  const extensionErrors: string[] = []

  beforeAll(async () => {
    mkdirSync(OUT_DIR, { recursive: true })
    site = await startSite(ensureMedia())
    app = await startApp(site.origin)
    browser = await launchBrowser({ ports: app.portWindow })
    browser.context.on('console', (m) => {
      const where = m.location()?.url ?? ''
      if (m.type() === 'error' && where.startsWith('chrome-extension://')) extensionErrors.push(`${where}: ${m.text()}`)
    })
    browser.context.on('weberror', (e) => {
      const stack = e.error().stack ?? ''
      if (stack.includes('chrome-extension://')) extensionErrors.push(stack)
    })
    if (app.override) await browser.sw.evaluate((ports) => chrome.storage.local.set({ apiPortsOverride: ports }), app.override)
    await browser.context.addCookies([{ name: 'yk_test', value: 'cerez-123', url: site.origin }])
  }, 120_000)

  afterAll(async () => {
    // after every scenario above (incl. the app going away): nothing of ours errored
    expect(extensionErrors).toEqual([])
    await browser?.close()
    await app?.stop()
    await site?.close()
  })

  const opened: Page[] = []
  let seq = 0

  /** Opens a test page under a unique URL (so tabs never get confused) and tracks it for cleanup. */
  async function open(path: string): Promise<{ page: Page; tabId: number; url: string }> {
    const page = await browser.context.newPage()
    opened.push(page)
    const url = `${site.origin}${path}${path.includes('?') ? '&' : '?'}t=${++seq}`
    await page.goto(url)
    const tabId = await tabIdOf(browser.sw, url)
    return { page, tabId, url }
  }

  afterEach(async () => {
    // a failing test must not leave tabs behind for the next one
    await Promise.all(opened.splice(0).map((p) => (p.isClosed() ? undefined : p.close())))
  })

  /** Moves the pointer over the video and waits for the pill (and for its short entry animation). */
  async function hover(page: Page, selector = 'video') {
    const box = await page.locator(selector).first().boundingBox()
    if (!box) throw new Error('video not visible')
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5, { steps: 4 })
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.55, { steps: 3 })
    await waitFor(() => buttonState(page), (s) => !!s && s.shown, 8_000, 'İndir button')
    await page.waitForTimeout(300)
    const state = await waitFor(() => buttonState(page), (s) => !!s && s.shown, 2_000, 'İndir button, settled')
    return { video: box, button: state }
  }

  async function openMenu(page: Page) {
    const { button } = await hover(page)
    const [x, y] = center(button.box)
    await page.mouse.move(x, y, { steps: 3 })
    await page.mouse.click(x, y)
    return waitFor(() => panelState(page), (p) => !!p && p.open && p.view === 'result', 10_000, 'quality list')
  }

  test('loads unpacked with the pinned id the app allow-lists', () => {
    expect(browser.extensionId).toBe(EXTENSION_ID)
  })

  test('announces itself right after it is loaded, before the user does anything', async () => {
    // The app's setup guide waits for this: without it "Eklenti bağlandı" only came on first use.
    // No page, popup or click has happened yet in this browser.
    await expect.poll(() => app.seen.length, { timeout: 15_000 }).toBeGreaterThan(0)
    expect(app.seen[0]).toMatchObject({ connected: true, version: EXT_VERSION })
    expect(app.seen[0]?.browser).toMatch(/Chrom/)
  })

  test('names its browser install by a random id it keeps (two browsers that call themselves Chrome stay two)', async () => {
    await expect.poll(() => app.seen.length, { timeout: 15_000 }).toBeGreaterThan(0)
    const seen = app.seen[0] as (typeof app.seen)[number] & { instance?: string; family?: string; origin?: string }
    expect(seen.instance).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(seen.family).toBe('chromium')
    // the pinned extension needs no pairing
    expect(seen.origin).toBeUndefined()
    const stored = await browser.sw.evaluate(() => chrome.storage.local.get('instanceId'))
    expect(stored['instanceId']).toBe(seen.instance)
    expect(stored).not.toHaveProperty('pairSecret')
  })

  test('discovers the app and reports the extension as connected', async () => {
    const { page } = await open('/blank.html')
    const popup = await browser.context.newPage()
    await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${await tabIdOf(browser.sw, page.url())}`)
    await expect.poll(() => popup.locator('.pill').textContent(), { timeout: 10_000 }).toContain('Bağlı')
    expect(app.seen.length).toBeGreaterThan(0)
    expect(app.seen.at(-1)).toMatchObject({ connected: true, version: EXT_VERSION })
    expect(app.seen.at(-1)?.browser).toMatch(/Chrom/)
    await popup.close()
    await page.close()
  })

  test('sniffs the page video and shows the count on the badge', async () => {
    const { page, tabId } = await open('/plain.html')
    await waitFor(() => badgeText(browser.sw, tabId), (t) => t === '1', 10_000, 'badge "1"')
    await page.close()
  })

  test('hovering a video shows the İndir pill just above its top-right corner, off the picture; it hides after leaving', async () => {
    const { page } = await open('/plain.html')
    const { video, button } = await hover(page)
    expect(button.label).toContain('İndir')
    expect(button.title).toBe('İndir (sürükleyerek taşıyabilirsin)')
    expect(intersects(button.box, video)).toBe(false)
    expect(Math.abs(button.box.x + button.box.width - (video.x + video.width))).toBeLessThanOrEqual(1) // right edges aligned
    expect(Math.abs(button.box.y + button.box.height - (video.y - 8))).toBeLessThanOrEqual(1) // 8 px above the video
    await page.screenshot({ path: shot('01-button-light'), clip: { x: video.x - 20, y: Math.max(0, button.box.y - 20), width: video.width + 40, height: 520 } })
    await page.mouse.move(5, 5, { steps: 2 })
    await waitFor(() => buttonState(page), (s) => !!s && !s.shown, 5_000, 'button hidden')
    await page.close()
  })

  test('resting pointer: a pill beside the video stays; one over the picture fades like player controls, is click-through, and returns on movement', async () => {
    const beside = await open('/plain.html')
    await hover(beside.page)
    await beside.page.waitForTimeout(3_200) // IDLE_MS is 2.6 s
    expect((await buttonState(beside.page))?.shown).toBe(true)
    await beside.page.close()
    // a video that fills the window leaves no room around it: the pill is over the picture there
    const { page } = await open('/full.html')
    const { button } = await hover(page)
    await page.waitForTimeout(3_200)
    const idle = await buttonState(page)
    expect(idle?.shown).toBe(false)
    // a click meant for the player must not open our menu
    await page.mouse.click(...center(button.box))
    await page.waitForTimeout(300)
    const panel = await panelState(page)
    expect(panel === null || !panel.open).toBe(true)
    // any movement brings it back
    await page.mouse.move(button.box.x - 120, button.box.y + 150, { steps: 3 })
    await waitFor(() => buttonState(page), (s) => s.shown, 3_000, 'pill back after moving')
    await page.close()
  })

  test('clicking the pill lists the real qualities from the app (light page)', async () => {
    const { page, url } = await open('/plain.html')
    const panel = await openMenu(page)
    expect(panel.text).toContain(PAGE_TITLE)
    expect(panel.rows.map((r) => r.quality)).toEqual(['best', 'h1440', 'h1080', 'compat-h1080', 'h720', 'audio', 'audio-m4a', 'audio-mp3'])
    expect(panel.rows[0].text).toMatch(/4K.*Önerilen.*HDR.*AV1 · Opus · MKV.*1,2 GB/)
    expect(panel.rows[3].text).toContain('En uyumlu')
    expect(panel.rows[7].text).toContain('Dönüştürülür')
    expect(panel.text).toContain('Sadece ses')
    expect(panel.text).toContain('Yakala’da aç')
    // the probe request: the direct <video src> (an unknown site), page as Referer, cookies attached
    const probe = app.manager.probeCalls.at(-1)!
    expect(probe.url).toBe(`${site.origin}/media/v.mp4`)
    expect(probe.pageUrl).toBe(url)
    expect(probe.titleHint).toBe(PAGE_TITLE)
    expect(probe.cookies?.find((c) => c.name === 'yk_test')?.value).toBe('cerez-123')
    expect(probe.candidates?.[0]).toMatchObject({ url: `${site.origin}/media/v.mp4`, kind: 'video' })
    await page.waitForTimeout(350)
    const b = panel.box
    await page.screenshot({ path: shot('02-menu-light'), clip: { x: Math.max(0, b.x - 340), y: Math.max(0, b.y - 70), width: Math.min(1280, b.width + 380), height: Math.min(800 - Math.max(0, b.y - 70), b.height + 100) } })
    await page.screenshot({ path: shot('02b-menu-light-full') })
    // hover affordance on a row
    await page.mouse.move(...center(panel.rows[3].box), { steps: 3 })
    await page.waitForTimeout(300)
    await page.screenshot({ path: shot('02c-menu-row-hover'), clip: { x: b.x - 10, y: b.y - 10, width: b.width + 20, height: Math.min(b.height + 20, 800 - b.y) } })
    await page.keyboard.press('Escape')
    await waitFor(() => panelState(page), (p) => !!p && !p.open, 3_000, 'panel closed by Esc')
    await page.close()
  })

  test('keyboard: arrows move through the rows, Enter downloads', async () => {
    const { page } = await open('/plain.html')
    await openMenu(page)
    const focused = (): Promise<string> => page.evaluate('document.activeElement ? document.activeElement.localName : ""')
    expect(await focused()).toBe('yakala-ui') // focus moved into our (closed) panel
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    const before = app.manager.addCalls.length
    await page.keyboard.press('Enter')
    await waitFor(async () => app.manager.addCalls.length, (n) => n === before + 1, 5_000, 'add via keyboard')
    expect(app.manager.addCalls.at(-1)?.[0].qualityId).toBe('h1080')
    await page.close()
  })

  test('feed: choosing a quality sends the permalink, Referer and cookie to manager.add', async () => {
    const { page, url } = await open('/feed.html')
    await page.locator('article[data-n="2"]').scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    const box = await page.locator('article[data-n="2"] video').boundingBox()
    await page.mouse.move(box!.x + 100, box!.y + 120, { steps: 4 })
    await waitFor(() => buttonState(page), (s) => !!s && s.shown, 8_000, 'button on 2nd post')
    await page.waitForTimeout(300)
    const btn = await buttonState(page)
    // it sits by the hovered post, not the first one: just above its video …
    expect(intersects(btn!.box, box!)).toBe(false)
    expect(btn!.box.y + btn!.box.height).toBeLessThanOrEqual(box!.y)
    expect(btn!.box.y + btn!.box.height).toBeGreaterThan(box!.y - 20)
    // … on the left, because the post's own link ("2 gün önce") is above the right corner
    expect(intersects(btn!.box, (await page.locator('article[data-n="2"] a').boundingBox())!)).toBe(false)
    expect(Math.abs(btn!.box.x - box!.x)).toBeLessThanOrEqual(1)
    const [bx, by] = center(btn!.box)
    await page.mouse.move(bx, by, { steps: 2 })
    await page.mouse.click(bx, by)
    const panel = await waitFor(() => panelState(page), (p) => !!p && p.view === 'result', 10_000, 'feed menu')
    expect(app.manager.probeCalls.at(-1)?.url).toBe(`${site.origin}/p/ABC2/`)
    const row = panel.rows.find((r) => r.quality === 'h720')!
    const before = app.manager.addCalls.length
    await page.mouse.click(...center(row.box))
    await waitFor(async () => app.manager.addCalls.length, (n) => n === before + 1, 5_000, 'manager.add')
    const req = app.manager.addCalls.at(-1)![0]
    expect(req).toMatchObject({
      url: `${site.origin}/p/ABC2/`,
      source: 'extension',
      kind: 'media',
      qualityId: 'h720',
      formatSelector: '247+251/bv*[height<=720]+ba/b',
      qualityLabel: '720p',
      title: PAGE_TITLE,
      pageUrl: url,
      expectedSize: 98_500_000,
      noPlaylist: true
    })
    expect(req.headers?.Referer).toBe(`${site.origin}/`)
    expect(req.cookies?.find((c) => c.name === 'yk_test')).toMatchObject({ value: 'cerez-123', domain: '127.0.0.1', path: '/' })
    const done = await waitFor(() => panelState(page), (p) => !!p && p.view === 'success', 5_000, 'success state')
    expect(done.text).toContain('İndirme başladı')
    expect(done.text).toContain('Yakala’da takip et')
    await page.waitForTimeout(450)
    await page.screenshot({ path: shot('03-success'), clip: { x: Math.max(0, done.box.x - 120), y: Math.max(0, done.box.y - 60), width: done.box.width + 160, height: done.box.height + 100 } })
    // it closes by itself
    await waitFor(() => panelState(page), (p) => !!p && !p.open, 6_000, 'auto close')
    await page.close()
  })

  test('dark pages get the dark panel', async () => {
    const { page } = await open('/dark.html')
    const panel = await openMenu(page)
    const theme = await shadowBox(page, '.ykm[data-theme="dark"]')
    expect(theme).not.toBeNull()
    await page.waitForTimeout(350)
    const b = panel.box
    await page.screenshot({ path: shot('04-menu-dark'), clip: { x: Math.max(0, b.x - 340), y: Math.max(0, b.y - 70), width: Math.min(1280, b.width + 380), height: Math.min(800 - Math.max(0, b.y - 70), b.height + 100) } })
    await page.screenshot({ path: shot('04b-menu-dark-full') })
    await page.close()
  })

  test('HLS: the master playlist is listed once, with its resolution', async () => {
    const { page, tabId } = await open('/hls.html')
    await page.locator('#state', { hasText: 'hazır' }).waitFor()
    await waitFor(() => badgeText(browser.sw, tabId), (t) => t === '1', 10_000, 'badge counts the master only')
    const popup = await browser.context.newPage()
    await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
    const rows = popup.locator('.media-row')
    await expect.poll(() => rows.count(), { timeout: 8_000 }).toBe(1)
    await expect.poll(() => rows.first().textContent(), { timeout: 8_000 }).toContain('1080p')
    expect(await rows.first().locator('.kind').textContent()).toBe('HLS')
    await popup.close()
    await page.close()
  })

  test('popup: Bağlı, the sniffed media, settings — light and dark', async () => {
    const { page, tabId } = await open('/plain.html')
    await waitFor(() => badgeText(browser.sw, tabId), (t) => t === '1', 10_000, 'badge')
    for (const scheme of ['light', 'dark'] as const) {
      const popup = await browser.context.newPage()
      await popup.emulateMedia({ colorScheme: scheme })
      await popup.setViewportSize({ width: 360, height: 600 })
      await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
      await expect.poll(() => popup.locator('.pill').textContent(), { timeout: 10_000 }).toContain('Bağlı')
      await expect.poll(() => popup.locator('.media-row').count(), { timeout: 8_000 }).toBe(1)
      expect(await popup.locator('.media-row .kind').first().textContent()).toBe('MP4')
      // the content script reported the element's real size/duration → "720p · 0:06 · 3 MB". The
      // encoded clip is about 3 MB but its exact size varies between ffmpeg runs ("2,9 MB" on some),
      // so the expected size is the file's own, formatted like the popup (binary MB, tr-TR, 1 digit).
      const mb = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 }).format(statSync(ensureMedia().video).size / 1024 / 1024)
      await expect.poll(() => popup.locator('.media-row .media-title').first().textContent(), { timeout: 8_000 }).toContain(`720p · 0:06 · ${mb} MB`)
      expect(await popup.locator('.hero-title').textContent()).toBe('Bu sayfadaki videoyu indir')
      expect(await popup.locator('#set-button').getAttribute('aria-checked')).toBe('true')
      expect(await popup.locator('#set-handoff').getAttribute('aria-checked')).toBe('false')
      await popup.waitForTimeout(300)
      await popup.screenshot({ path: shot(`05-popup-${scheme}`), fullPage: true })
      await popup.close()
    }
    await page.close()
  })

  test('popup: main button runs the same quality flow inline', async () => {
    const { page, tabId } = await open('/plain.html')
    const popup = await browser.context.newPage()
    await popup.setViewportSize({ width: 360, height: 600 })
    await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
    await expect.poll(() => popup.locator('.pill').textContent(), { timeout: 10_000 }).toContain('Bağlı')
    await popup.locator('#main-download').click()
    await expect.poll(() => popup.locator('.ykm-row').count(), { timeout: 10_000 }).toBe(8)
    await popup.waitForTimeout(250)
    await popup.screenshot({ path: shot('06-popup-qualities'), fullPage: true })
    const before = app.manager.addCalls.length
    await popup.locator('.ykm-row[data-quality="audio"]').click()
    await waitFor(async () => app.manager.addCalls.length, (n) => n === before + 1, 5_000, 'add from popup')
    expect(app.manager.addCalls.at(-1)![0]).toMatchObject({ qualityId: 'audio', source: 'extension', url: `${site.origin}/media/v.mp4` })
    await expect.poll(() => popup.locator('.ykm-success').count(), { timeout: 5_000 }).toBe(1)
    await popup.close()
    await page.close()
  })

  test('popup: a finished video that lacks pieces is not shown like a whole one, in both languages', async () => {
    const { page, tabId } = await open('/plain.html')
    const had = app.manager.items
    const done = (id: string, age: number, missingPieces?: number): DownloadItem => ({
      ...makeItem({ url: `https://example.com/${id}`, source: 'extension' }, id, 'completed'),
      title: `Karadeniz Yaylalarında Bir Gün (${id})`,
      qualityLabel: '1080p60',
      progress: { downloadedBytes: 1_181_116_006, totalBytes: 1_181_116_006, percent: 100 },
      updatedAt: Date.now() - age,
      missingPieces
    })
    // The whole one is also what every finished download of an older Yakala looks like: it does not have the field.
    app.manager.items = [done('two', 1_000, 2), done('one', 2_000, 1), done('whole', 3_000)]
    try {
      for (const [language, connected, says, means] of [
        [
          'en',
          'Connected',
          ['Completed, 2 pieces missing · 1080p60', 'Completed, 1 piece missing · 1080p60', 'Completed · 1080p60'],
          'The site did not give these pieces of the video. Picture or sound may jump there. It may be whole if you download it again in another quality.'
        ],
        [
          'tr',
          'Bağlı',
          ['Tamamlandı, 2 parçası eksik · 1080p60', 'Tamamlandı, 1 parçası eksik · 1080p60', 'Tamamlandı · 1080p60'],
          'Site videonun bu parçalarını vermedi. O yerlerde görüntü ya da ses atlayabilir. Başka bir kalitede yeniden indirirsen tam olabilir.'
        ]
      ] as const) {
        app.settings.update({ language })
        for (const scheme of ['light', 'dark'] as const) {
          const popup = await browser.context.newPage()
          await popup.emulateMedia({ colorScheme: scheme })
          await popup.setViewportSize({ width: 360, height: 600 })
          await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
          await expect.poll(() => popup.locator('.pill').textContent(), { timeout: 10_000 }).toContain(connected)
          const states = popup.locator('.dl-row .dl-state')
          await expect.poll(() => states.allTextContents(), { timeout: 10_000 }).toEqual(says)
          // All of it fits next to the size, and what it means is a tooltip and can be heard.
          expect(await states.evaluateAll((all) => all.every((el) => el.scrollWidth <= el.clientWidth))).toBe(true)
          expect(await states.first().getAttribute('title')).toBe(means)
          expect(await popup.locator('.dl-row').first().ariaSnapshot()).toContain(means)
          expect(await popup.locator('.dl-row').last().ariaSnapshot()).not.toContain(means.slice(0, 20))
          // Not the green of a whole one.
          const colours = await popup.evaluate<string[]>(`[...document.querySelectorAll('.dl-row .bar > i')].map((el) => getComputedStyle(el).backgroundColor)`)
          expect(colours[0]).toBe(colours[1])
          expect(colours[0]).not.toBe(colours[2])
          await popup.waitForTimeout(300)
          await popup.screenshot({ path: shot(`06-popup-missing-${language}-${scheme}`), fullPage: true })
          await popup.close()
        }
      }
    } finally {
      app.manager.items = had
      app.settings.update({ language: 'tr' })
    }
    await page.close()
  })

  test('app not running → friendly offline state with a start button', async () => {
    await app.stop()
    try {
      const { page } = await open('/plain.html')
      const { button } = await hover(page)
      await page.mouse.click(...center(button.box))
      const panel = await waitFor(() => panelState(page), (p) => !!p && p.view === 'offline', 10_000, 'offline view')
      expect(panel.text).toContain('Yakala çalışmıyor')
      expect(panel.text).toContain('Yakala’yı başlat')
      await page.waitForTimeout(350)
      await page.screenshot({ path: shot('07-offline'), clip: { x: Math.max(0, panel.box.x - 120), y: Math.max(0, panel.box.y - 60), width: panel.box.width + 160, height: panel.box.height + 100 } })
      // the popup says so too, with a start button
      const tabId = await tabIdOf(browser.sw, page.url())
      const popup = await browser.context.newPage()
      await popup.setViewportSize({ width: 360, height: 600 })
      await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
      await expect.poll(() => popup.locator('.pill').textContent(), { timeout: 10_000 }).toContain('Kapalı')
      expect(await popup.locator('.pill-btn').textContent()).toBe('Başlat')
      await popup.waitForTimeout(250)
      await popup.screenshot({ path: shot('07b-popup-offline'), fullPage: true })
      await popup.close()
      await page.close()
    } finally {
      await app.restart()
    }
  })

  test('the pill can be turned off from the popup settings', async () => {
    const { page, tabId } = await open('/plain.html')
    const popup = await browser.context.newPage()
    await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
    await popup.locator('#set-button').click()
    await expect.poll(() => popup.locator('#set-button').getAttribute('aria-checked')).toBe('false')
    await page.bringToFront()
    const box = await page.locator('video').boundingBox()
    await page.mouse.move(box!.x + 200, box!.y + 200, { steps: 5 })
    await page.waitForTimeout(700)
    const state = await buttonState(page)
    expect(state === null || !state.shown).toBe(true)
    await popup.locator('#set-button').click()
    await expect.poll(() => popup.locator('#set-button').getAttribute('aria-checked')).toBe('true')
    await popup.close()
    await page.close()
  })

  test("the pill never covers the site's own button in the video's corner", async () => {
    // no room above this video (it starts 28 px from the top): the pill goes below its bottom-right corner
    const { page } = await open('/corner.html')
    const { button, video } = await hover(page)
    const share = (await page.locator('#share').boundingBox())!
    const b = button.box
    expect(intersects(b, share)).toBe(false)
    expect(intersects(b, video)).toBe(false)
    expect(Math.abs(b.x + b.width - (video.x + video.width))).toBeLessThanOrEqual(1) // still on the right edge
    expect(Math.abs(b.y - (video.y + video.height + 8))).toBeLessThanOrEqual(1)
    await page.screenshot({ path: shot('14-corner-avoid'), clip: { x: video.x + video.width - 320, y: b.y - 110, width: 330, height: 160 } })
    await page.close()
    // a video that fills the window: inside its corner as before, just lower than the site's button
    const full = await open('/full.html')
    const inside = await hover(full.page)
    const fullShare = (await full.page.locator('#share').boundingBox())!
    expect(intersects(inside.button.box, fullShare)).toBe(false)
    expect(intersects(inside.button.box, inside.video)).toBe(true)
    expect(inside.button.box.x + inside.button.box.width).toBeGreaterThan(inside.video.x + inside.video.width - 40)
    expect(inside.button.box.y).toBeGreaterThanOrEqual(fullShare.y + fullShare.height)
    expect(inside.button.box.y).toBeLessThan(120)
    await full.page.screenshot({ path: shot('14b-corner-avoid-inside'), clip: { x: 1280 - 330, y: 0, width: 330, height: 140 } })
    await full.page.close()
  })

  test('no pill on videos that are too small or covered by something else', async () => {
    const { page } = await open('/misc.html')
    const tiny = await page.locator('#tiny').boundingBox()
    await page.mouse.move(tiny!.x + 80, tiny!.y + 45, { steps: 4 })
    await page.waitForTimeout(500)
    let state = await buttonState(page)
    expect(state === null || !state.shown).toBe(true)
    // the big one works …
    const covered = await page.locator('#covered').boundingBox()
    await page.mouse.move(covered!.x + 300, covered!.y + 150, { steps: 4 })
    await waitFor(() => buttonState(page), (s) => s.shown, 5_000, 'pill on the big video')
    // … until a page modal covers it
    await page.mouse.move(5, 5)
    await waitFor(() => buttonState(page), (s) => !s.shown, 5_000, 'hidden after leaving')
    await page.evaluate('document.getElementById("modal").style.display = "block"')
    await page.mouse.move(covered!.x + 300, covered!.y + 160, { steps: 4 })
    await page.waitForTimeout(600)
    state = await buttonState(page)
    expect(state === null || !state.shown).toBe(true)
    await page.close()
  })

  test('hover previews: the pill survives the preview being torn down while the pointer makes its way to it', async () => {
    const { page } = await open('/preview.html')
    const card = (await page.locator('#card').boundingBox())!
    await page.mouse.move(card.x + 300, card.y + 200, { steps: 4 })
    await waitFor(() => buttonState(page), (s) => s.shown, 8_000, 'pill on the preview')
    await page.waitForTimeout(300)
    const pill = (await buttonState(page))!.box
    expect(intersects(pill, card)).toBe(false) // above the card, off the picture
    // the pointer leaves the card beside the pill, not onto it → the page removes the <video> …
    await page.mouse.move(pill.x - 60, card.y - 4, { steps: 3 })
    await page.waitForTimeout(900)
    expect(await page.locator('#card video').count()).toBe(0)
    // … and about a second later the pill is still there to be reached and clicked
    expect((await buttonState(page))?.shown).toBe(true)
    const [bx, by] = center(pill)
    await page.mouse.move(bx, by, { steps: 4 })
    await page.mouse.click(bx, by)
    const panel = await waitFor(() => panelState(page), (p) => p.view === 'result', 10_000, 'menu for the torn-down preview')
    expect(panel.rows.length).toBe(8)
    expect(app.manager.probeCalls.at(-1)?.url).toBe(`${site.origin}/media/v.mp4?preview=1`)
    await page.close()
  })

  test('right-click: the content script resolves permalinks and links for the context menu', async () => {
    const { page, tabId } = await open('/feed.html')
    const video = page.locator('article[data-n="3"] video')
    await video.scrollIntoViewIfNeeded()
    const vb = await video.boundingBox()
    await page.mouse.click(vb!.x + 120, vb!.y + 100, { button: 'right' })
    const onVideo = await browser.sw.evaluate(
      (id) => chrome.tabs.sendMessage(id, { type: 'yk:context-target', mediaType: 'video' }, { frameId: 0 }),
      tabId
    )
    expect(onVideo).toMatchObject({ ok: true, ctx: { url: `${site.origin}/p/ABC3/`, how: 'permalink', isTop: true } })
    const link = page.locator('article[data-n="3"] a')
    const lb = await link.boundingBox()
    await page.mouse.click(lb!.x + 5, lb!.y + 5, { button: 'right' })
    const onLink = await browser.sw.evaluate(
      ({ id, href }) => chrome.tabs.sendMessage(id, { type: 'yk:context-target', linkUrl: href }, { frameId: 0 }),
      { id: tabId, href: `${site.origin}/p/ABC3/` }
    )
    expect(onLink).toMatchObject({ ok: true, ctx: { url: `${site.origin}/p/ABC3/`, how: 'link', titleHint: '3 gün önce' } })
    await page.close()
  })

  test('toasts from the service worker appear in the page', async () => {
    const { page, tabId } = await open('/plain.html')
    await browser.sw.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'yk:toast', text: 'Yakala’ya eklendi', tone: 'success' }, { frameId: 0 }), tabId)
    const toast = await waitFor(
      () =>
        inShadow<{ text: string; box: { x: number; y: number; width: number; height: number } } | null>(
          page,
          `function () { const t = this.querySelector('.yk-toast'); if (!t || !t.hasAttribute('data-show')) return null; const r = t.getBoundingClientRect(); return { text: t.textContent, box: { x: r.x, y: r.y, width: r.width, height: r.height } } }`
        ),
      () => true,
      5_000,
      'toast'
    )
    expect(toast.text).toContain('Yakala’ya eklendi')
    await page.waitForTimeout(350)
    await page.screenshot({ path: shot('08-toast'), clip: { x: toast.box.x - 24, y: Math.max(0, toast.box.y - 16), width: toast.box.width + 48, height: toast.box.height + 32 } })
    await page.close()
  })

  test('hand-off is opt-in: no "downloads" permission at install; the switch asks Chrome for it', async () => {
    // the service worker runs fine without chrome.downloads (everything above used it)
    expect(await browser.sw.evaluate('typeof chrome.downloads')).toBe('undefined')
    expect(await browser.sw.evaluate("chrome.permissions.contains({ permissions: ['downloads'] })")).toBe(false)
    const { tabId } = await open('/blank.html')
    const popup = await browser.context.newPage()
    opened.push(popup)
    await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
    await expect.poll(() => popup.locator('#set-handoff').getAttribute('aria-checked')).toBe('false')
    // Chrome now shows its own "Manage your downloads" prompt (native, cannot be clicked from here):
    // until the user allows it, nothing is switched on.
    const requests = await popup.evaluate(`(() => {
      window.__asked = []
      const orig = chrome.permissions.request.bind(chrome.permissions)
      chrome.permissions.request = (p) => { window.__asked.push(p); return orig(p) }
      return true
    })()`)
    expect(requests).toBe(true)
    await popup.locator('#set-handoff').click()
    await expect.poll(() => popup.evaluate('window.__asked')).toEqual([{ permissions: ['downloads'] }])
    await popup.waitForTimeout(400)
    expect(await popup.locator('#set-handoff').getAttribute('aria-checked')).toBe('false')
    expect((await browser.sw.evaluate(() => chrome.storage.local.get('handoff'))).handoff).not.toBe(true)
  })

  test('hand-off with the permission granted: the switch is on at once (what it does then: handoff.e2e.test.ts)', async () => {
    // a second browser whose user already said "İzin ver" (automation cannot click Chrome's prompt)
    const granted = await launchBrowser({ grantOptional: true, ports: app.portWindow })
    try {
      expect(granted.extensionId).toBe(EXTENSION_ID)
      const page = await granted.context.newPage()
      const url = `${site.origin}/files.html?t=${++seq}`
      await page.goto(url)
      const popup = await granted.context.newPage()
      await popup.goto(`chrome-extension://${granted.extensionId}/popup/popup.html?tab=${await tabIdOf(granted.sw, url)}`)
      await expect.poll(() => popup.locator('#set-handoff').getAttribute('aria-checked')).toBe('false')
      await popup.locator('#set-handoff').click()
      await expect.poll(() => popup.locator('#set-handoff').getAttribute('aria-checked')).toBe('true')
      expect((await granted.sw.evaluate(() => chrome.storage.local.get('handoff'))).handoff).toBe(true)
    } finally {
      await granted.close()
    }
  })

  test('DRM hint: real DRM keys → "DRM korumalı" at once; Clear Key passes through unmarked', async () => {
    const { page } = await open('/plain.html')
    const eme = await page.evaluate(`(async () => {
      const v = document.querySelector('video')
      const access = await navigator.requestMediaKeySystemAccess('org.w3.clearkey', [{ initDataTypes: ['keyids', 'webm'], videoCapabilities: [{ contentType: 'video/webm; codecs="vp9"' }] }])
      const keys = await access.createMediaKeys()
      await v.setMediaKeys(keys)
      return {
        wrapped: !HTMLMediaElement.prototype.setMediaKeys.toString().includes('[native code]'),
        attached: v.mediaKeys === keys,
        video: v.getAttribute('data-yakala-eme'),
        html: document.documentElement.getAttribute('data-yakala-eme')
      }
    })()`)
    expect(eme).toEqual({ wrapped: true, attached: true, video: null, html: null })
    // what main-world.js does when Widevine/PlayReady keys are attached:
    await page.evaluate(`document.querySelector('video').setAttribute('data-yakala-eme', 'com.widevine.alpha')`)
    const probes = app.manager.probeCalls.length
    const { button } = await hover(page)
    await page.mouse.click(...center(button.box))
    const panel = await waitFor(() => panelState(page), (p) => p.view === 'error', 5_000, 'DRM state')
    expect(panel.text).toContain('DRM korumalı')
    expect(panel.text).toContain('Yine de dene')
    expect(app.manager.probeCalls.length).toBe(probes) // decided without asking the app
    const tryAnyway = await shadowBox(page, '.ykm-actions .ykm-btn')
    await page.mouse.click(...center(tryAnyway!))
    await waitFor(() => panelState(page), (p) => p.view === 'result', 10_000, 'probe after "Yine de dene"')
    expect(app.manager.probeCalls.length).toBe(probes + 1)
    await page.close()
  })

  test('states gallery: loading, DRM, login, playlist, direct file (screenshots)', async () => {
    const original = app.manager.probeImpl
    const { page } = await open('/dark.html')
    const panelShot = async (name: string) => {
      const p = await waitFor(() => panelState(page), (s) => s.open, 5_000, `panel for ${name}`)
      await page.waitForTimeout(350)
      await page.screenshot({ path: shot(name), clip: { x: p.box.x - 16, y: p.box.y - 54, width: p.box.width + 32, height: Math.min(p.box.height + 70, 800 - p.box.y + 54) } })
    }
    const openWith = async (impl: typeof original, view: string, name: string) => {
      app.manager.probeImpl = impl
      if ((await panelState(page))?.open) {
        await page.keyboard.press('Escape')
        await waitFor(() => panelState(page), (p) => !p.open, 3_000, 'closed')
      }
      const { button } = await hover(page)
      await page.mouse.click(...center(button.box))
      await waitFor(() => panelState(page), (p) => p.view === view, 10_000, `${view} view`)
      await panelShot(name)
    }
    try {
      let release: () => void = () => {}
      const slow: typeof original = (req) =>
        new Promise<ProbeResult>((resolve) => {
          release = () => void original(req).then(resolve)
        })
      await openWith(slow, 'loading', '09-loading')
      release()
      await waitFor(() => panelState(page), (p) => p.view === 'result', 5_000, 'result after loading')

      await openWith(async () => ({ type: 'error', error: { code: 'drm', message: 'DRM' } }), 'error', '10-error-drm')
      expect((await panelState(page))?.text).toContain('DRM korumalı')
      await openWith(async () => ({ type: 'error', error: { code: 'login-required', message: 'login' } }), 'error', '11-error-login')
      expect((await panelState(page))?.text).toContain('Oturum gerekiyor')

      await openWith(
        async (req) => ({
          type: 'playlist',
          playlist: { id: 'PL1', url: `${site.origin}/playlist?list=PL1`, title: 'Gezi Videoları 2026', site: 'Vidyo', count: 24, entries: [] },
          video: richInfo(req.url, site.origin)
        }),
        'result',
        '12-playlist'
      )
      expect((await panelState(page))?.text).toContain('Listeyi Yakala’da aç (24 video)')

      await openWith(
        async (req) => ({ type: 'file', file: { url: req.url, filename: 'v.mp4', size: 3_133_673, mime: 'video/mp4', resumable: true } }),
        'result',
        '13-file'
      )
      const panel = await panelState(page)
      expect(panel?.text).toContain('Orijinal dosya')
      // the page's <video> plays exactly this file, so its decoded resolution is known
      expect(panel!.rows[0].text).toContain('720p · v.mp4')
      const before = app.manager.addCalls.length
      await page.mouse.click(...center(panel!.rows[0].box))
      await waitFor(async () => app.manager.addCalls.length, (n) => n === before + 1, 5_000, 'file download')
      // "v.mp4" is a meaningless server name → the page title names the file
      expect(app.manager.addCalls.at(-1)![0]).toMatchObject({ kind: 'file', qualityId: 'file', title: `${PAGE_TITLE} - Karanlık`, filename: `${PAGE_TITLE} - Karanlık` })

      // a different file than the one playing: no resolution is claimed
      await openWith(
        async () => ({ type: 'file', file: { url: `${site.origin}/media/baska.mp4`, filename: 'baska.mp4', size: 1_000_000, resumable: true } }),
        'result',
        '13b-file-other'
      )
      const other = await panelState(page)
      expect(other!.rows[0].text).toContain('baska.mp4')
      expect(other!.rows[0].text).not.toMatch(/\d{3,4}p ·/)
    } finally {
      app.manager.probeImpl = original
      await page.close()
    }
  })

  test('popup on a page extensions cannot touch says so instead of failing', async () => {
    // Without the "tabs" permission the extension cannot even read such a tab's URL: find it by id.
    const ids = (): Promise<number[]> => browser.sw.evaluate(async () => (await chrome.tabs.query({})).map((t) => t.id ?? -1))
    const before = new Set(await ids())
    const page = await browser.context.newPage()
    opened.push(page)
    await page.goto('about:blank')
    const tabId = await waitFor(async () => (await ids()).find((id) => !before.has(id)) ?? null, () => true, 5_000, 'the new tab')
    const popup = await browser.context.newPage()
    opened.push(popup)
    await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
    await expect.poll(() => popup.locator('.notice').textContent(), { timeout: 5_000 }).toContain('Bu sayfada çalışamıyorum')
    expect(await popup.locator('#main-download').count()).toBe(0)
    expect(await popup.locator('#set-site').count()).toBe(0)
  })

  test('follows the app language (English when the app is in English)', async () => {
    app.settings.update({ language: 'en' })
    try {
      const { page, tabId } = await open('/plain.html')
      const popup = await browser.context.newPage()
      await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
      await expect.poll(() => popup.locator('.pill').textContent(), { timeout: 10_000 }).toContain('Connected')
      expect(await popup.locator('.hero-title').textContent()).toBe('Download the video on this page')
      await popup.close()
      await page.bringToFront()
      const { button } = await hover(page)
      expect(button.label).toContain('Download')
      expect(button.title).toBe('Download (drag to move)')
      await page.mouse.click(...center(button.box))
      const panel = await waitFor(() => panelState(page), (p) => p.view === 'result', 10_000, 'english menu')
      expect(panel.text).toContain('Audio only')
      expect(panel.text).toContain('Recommended')
      await page.close()
    } finally {
      app.settings.update({ language: 'tr' })
      const popup = await browser.context.newPage()
      await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html`)
      await expect.poll(() => popup.locator('.pill').textContent(), { timeout: 10_000 }).toContain('Bağlı')
      await popup.close()
    }
  })
})
