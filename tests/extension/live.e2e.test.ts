/**
 * Live smoke test on real sites (needs internet): YAKALA_LIVE=1 npx vitest run tests/extension/live
 * Checks that the pill appears next to real players (overlays, Trusted Types, strict CSP), that
 * the right page URL is resolved, and takes real-world screenshots into test-output/extension/live-*.png
 * (and of the pill's place on YouTube, default and theatre layout, into test-output/button/).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { BUTTON_OUT, buttonState, center, intersects, launchBrowser, OUT_DIR, panelState, startApp, waitFor, type App, type Box, type Browser, type ChromeLike } from './harness'

declare const chrome: ChromeLike

const live = process.env['YAKALA_LIVE'] === '1'

describe.skipIf(!live)('live sites', () => {
  let app: App
  let browser: Browser

  beforeAll(async () => {
    mkdirSync(OUT_DIR, { recursive: true })
    app = await startApp('https://example.invalid')
    browser = await launchBrowser({ ports: app.portWindow })
    if (app.override) await browser.sw.evaluate((ports) => chrome.storage.local.set({ apiPortsOverride: ports }), app.override)
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await app?.stop()
  })

  /** Errors our scripts cause show up in the page console (Trusted Types, CSP …). */
  function watchErrors(page: Page): string[] {
    const errors: string[] = []
    page.on('console', (m) => {
      if (m.type() === 'error' && /yakala|TrustedHTML|Content Security Policy.*(style|font)/i.test(m.text())) errors.push(m.text())
    })
    page.on('pageerror', (e) => {
      if (/yakala/i.test(String(e.stack))) errors.push(String(e))
    })
    return errors
  }

  async function pillAndMenu(page: Page, videoSelector: string, shotName: string): Promise<void> {
    const video = page.locator(videoSelector).first()
    await video.waitFor({ state: 'visible', timeout: 30_000 })
    await video.scrollIntoViewIfNeeded()
    // Heavy sites inject content scripts late (document_idle after a long onload): keep the
    // pointer moving like a real user would until the pill shows up.
    let i = 0
    await waitFor(
      async () => {
        const box = (await video.boundingBox())!
        const dx = (i++ % 2 ? 0.48 : 0.52) * box.width
        await page.mouse.move(box.x + dx, box.y + box.height * 0.5, { steps: 3 })
        return buttonState(page)
      },
      (s) => s.shown,
      20_000,
      'pill on a real player'
    )
    // Players resize right after load (the pill follows); take the settled position.
    await page.waitForTimeout(800)
    const btn = await waitFor(() => buttonState(page), (s) => s.shown, 5_000, 'settled pill')
    await page.screenshot({ path: join(OUT_DIR, `live-${shotName}-pill.png`) })
    await page.mouse.move(...center(btn.box), { steps: 3 })
    const fresh = await waitFor(() => buttonState(page), (s) => s.shown, 5_000, 'pill under the cursor')
    await page.mouse.click(...center(fresh.box))
    await waitFor(() => panelState(page), (p) => p.view === 'result', 15_000, 'menu on a real site')
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(OUT_DIR, `live-${shotName}-menu.png`) })
  }

  /** YouTube's cookie consent screen (some regions): always the most private answer. */
  async function rejectConsent(page: Page): Promise<void> {
    const reject = page.locator('button:has-text("Reject all"), button:has-text("Tümünü reddet")')
    if (await reject.first().isVisible({ timeout: 5_000 }).catch(() => false)) await reject.first().click()
  }

  test('YouTube watch page: pill next to the player, watch URL sent', async () => {
    const page = await browser.context.newPage()
    const errors = watchErrors(page)
    await page.goto('https://www.youtube.com/watch?v=jNQXAC9IVRw', { waitUntil: 'domcontentloaded' })
    await rejectConsent(page)
    await pillAndMenu(page, '#movie_player video', 'youtube')
    expect(app.manager.probeCalls.at(-1)?.url).toBe('https://www.youtube.com/watch?v=jNQXAC9IVRw')
    expect(errors).toEqual([])
    await page.close()
  })

  test('YouTube: where the pill sits, default layout and theatre mode ("t")', async () => {
    mkdirSync(BUTTON_OUT, { recursive: true })
    const page = await browser.context.newPage()
    const errors = watchErrors(page)
    await page.goto('https://www.youtube.com/watch?v=jNQXAC9IVRw', { waitUntil: 'domcontentloaded' })
    await rejectConsent(page)
    const video = page.locator('#movie_player video').first()
    await video.waitFor({ state: 'visible', timeout: 45_000 })
    // a 19 s clip: keep YouTube's autoplay from moving on to another video while we look
    await page.evaluate("(() => { const v = document.querySelector('#movie_player video'); if (v) v.loop = true })()")
    const look = async (name: string): Promise<{ video: Box; button: Box }> => {
      let i = 0
      await waitFor(
        async () => {
          const box = (await video.boundingBox())!
          await page.mouse.move(box.x + (i++ % 2 ? 0.46 : 0.54) * box.width, box.y + box.height * 0.45, { steps: 3 })
          return buttonState(page)
        },
        (s) => s.shown,
        30_000,
        `pill (${name})`
      )
      // players settle their size right after load / a layout switch; the pill follows
      await page.waitForTimeout(1_000)
      const box = (await video.boundingBox())!
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 2 })
      const btn = await waitFor(() => buttonState(page), (s) => s.shown, 5_000, `settled pill (${name})`)
      await page.waitForTimeout(400)
      await page.screenshot({ path: join(BUTTON_OUT, `${name}.png`) })
      return { video: box, button: btn.box }
    }
    const normal = await look('f1-youtube-default')
    // beside the player, not on the picture
    expect(intersects(normal.button, normal.video)).toBe(false)
    await page.keyboard.press('t')
    await page.waitForTimeout(1_500)
    const theatre = await look('f2-youtube-theatre')
    writeFileSync(join(BUTTON_OUT, 'youtube-layout.json'), JSON.stringify({ normal, theatre, theatreOverlapsVideo: intersects(theatre.button, theatre.video) }, null, 2))
    expect(errors).toEqual([])
    await page.close()
  }, 150_000)

  // (Vimeo answers headless browsers with a Cloudflare bot check, so it is not usable here.)
  test('plain HTML5 page with ~100 ad frames: the direct file URL is sent', async () => {
    const page = await browser.context.newPage()
    const errors = watchErrors(page)
    await page.goto('https://www.w3schools.com/html/html5_video.asp', { waitUntil: 'domcontentloaded' })
    await pillAndMenu(page, 'video', 'w3schools')
    expect(app.manager.probeCalls.at(-1)?.url).toBe('https://www.w3schools.com/html/mov_bbb.mp4')
    expect(errors).toEqual([])
    await page.close()
  })
})
