/**
 * End-to-end for where the "İndir" pill sits: outside the video by default (inside only when
 * there is no room around it), draggable with the user's own pointer, remembered per site in
 * chrome.storage "buttonSpots", and reset from the popup. Its own browser: the places it stores
 * must not leak into the other suites. Screenshots for review land in test-output/button/.
 */
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import {
  BUTTON_OUT,
  buttonState,
  center,
  ensureMedia,
  ffmpegAvailable,
  inShadow,
  intersects,
  launchBrowser,
  panelState,
  settled,
  startApp,
  startSite,
  tabIdOf,
  waitFor,
  type App,
  type Box,
  type Browser,
  type ButtonState,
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

const shot = (name: string): string => join(BUTTON_OUT, `${name}.png`)

interface Spot {
  anchor: string
  corner: string
  dx: number
  dy: number
  n?: number
}
type Spots = Record<string, Spot>

const near = (a: number, b: number, tolerance = 2): boolean => Math.abs(a - b) <= tolerance
const sameBox = (a: Box, b: Box): boolean => near(a.x, b.x, 1) && near(a.y, b.y, 1) && near(a.width, b.width, 1) && near(a.height, b.height, 1)
const centredOn = (b: Box, [x, y]: [number, number]): boolean => near(b.x + b.width / 2, x) && near(b.y + b.height / 2, y)

describe.skipIf(!canRun)('the İndir pill: outside the video, draggable, remembered (Chromium E2E)', () => {
  let site: Site
  let app: App
  let browser: Browser

  /** Anything our code logs as an error, or throws, anywhere during the run (junk in storage included). */
  const extensionErrors: string[] = []

  beforeAll(async () => {
    mkdirSync(BUTTON_OUT, { recursive: true })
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
  }, 120_000)

  afterAll(async () => {
    expect(extensionErrors).toEqual([])
    await browser?.close()
    await app?.stop()
    await site?.close()
  })

  const opened: Page[] = []
  let seq = 0

  /** Opens a test page under a unique URL; `origin` may name the same test server under another host. */
  async function open(path: string, origin = site.origin): Promise<{ page: Page; tabId: number; url: string }> {
    const page = await browser.context.newPage()
    opened.push(page)
    const url = `${origin}${path}${path.includes('?') ? '&' : '?'}t=${++seq}`
    await page.goto(url)
    const tabId = await tabIdOf(browser.sw, url)
    return { page, tabId, url }
  }

  const spots = (): Promise<Spots | undefined> => browser.sw.evaluate(async () => (await chrome.storage.local.get('buttonSpots'))['buttonSpots'] as Spots | undefined)
  const setSpots = async (value: unknown): Promise<void> => {
    if (value === undefined) await browser.sw.evaluate(() => chrome.storage.local.remove('buttonSpots'))
    else await browser.sw.evaluate((v) => chrome.storage.local.set({ buttonSpots: v }), value)
  }
  /** Waits until the stored places satisfy `ok`. */
  const storedSpots = async (ok: (s: Spots) => boolean, label: string): Promise<Spots> =>
    (await waitFor(async () => (await spots()) ?? null, ok, 5_000, label)) as Spots

  /**
   * Counts, frame by frame, the script animations (not CSS transitions) running on the pill from
   * now on — a glide lasts a fraction of a second, too short to catch with a single look.
   */
  async function watchGlides(page: Page): Promise<() => Promise<number>> {
    await inShadow(
      page,
      `function () {
        const b = this.querySelector('.yk-btn')
        const self = this
        self.__glides = 0
        self.__watching = true
        const tick = () => {
          self.__glides = Math.max(self.__glides, b.getAnimations().filter((a) => !(a instanceof CSSTransition)).length)
          if (self.__watching) requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }`
    )
    return async () => (await inShadow<number>(page, `function () { this.__watching = false; return this.__glides }`)) ?? -1
  }

  /**
   * From now on: how long after the pointer's last move the pill went (undefined: it is still there). By the page's
   * own clock, because a look from here can take longer than the pill stays.
   */
  async function watchStay(page: Page): Promise<() => Promise<number | undefined>> {
    await inShadow(
      page,
      `function () {
        const b = this.querySelector('.yk-btn')
        const stay = (this.__stay = { moved: performance.now(), gone: null })
        addEventListener('pointermove', () => { if (stay.gone === null) stay.moved = performance.now() }, true)
        new MutationObserver(() => {
          if (stay.gone === null && (!b.hasAttribute('data-show') || b.hasAttribute('data-dim'))) stay.gone = performance.now()
        }).observe(b, { attributes: true })
      }`
    )
    return async () => (await inShadow<number | null>(page, `function () { return this.__stay.gone === null ? null : this.__stay.gone - this.__stay.moved }`)) ?? undefined
  }

  beforeEach(async () => {
    await setSpots(undefined) // every test starts with the automatic place
  })

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((p) => (p.isClosed() ? undefined : p.close())))
  })

  /** Moves the pointer over the video, as a hand does until the pill is there, and waits for both to stand still. */
  async function hover(page: Page, selector = 'video'): Promise<{ video: Box; button: Box }> {
    const box = async (): Promise<Box> => {
      const b = await page.locator(selector).first().boundingBox()
      if (!b) throw new Error('video not visible')
      return b
    }
    const at = await box()
    await page.mouse.move(at.x + at.width * 0.4, at.y + at.height * 0.5, { steps: 4 })
    let moves = 0
    const read = async (): Promise<{ video: Box; button: Box } | null> => {
      const [video, button] = [await box(), await buttonState(page)]
      if (button?.shown) return { video, button: button.box }
      await page.mouse.move(at.x + at.width * 0.5, at.y + at.height * (moves++ % 2 ? 0.5 : 0.55), { steps: 3 })
      return null
    }
    return settled(page, read, () => true, 'İndir pill')
  }

  /** The automatic place on /plain.html-like pages: just above the video's top-right corner. */
  function expectAboveTopRight(button: Box, video: Box): void {
    expect(intersects(button, video)).toBe(false)
    expect(near(button.x + button.width, video.x + video.width, 1)).toBe(true)
    expect(near(button.y + button.height, video.y - 8, 1)).toBe(true)
  }

  /** Presses the pill and moves the pointer so that the pill's centre lands on `to`; releases unless told not to. */
  async function drag(page: Page, from: Box, to: [number, number], release = true): Promise<void> {
    await page.mouse.move(...center(from), { steps: 3 })
    await page.mouse.down()
    await page.mouse.move(to[0], to[1], { steps: 14 })
    if (release) await page.mouse.up()
  }

  const panelOpen = async (page: Page): Promise<boolean> => (await panelState(page))?.open ?? false

  /* ------------------------------ the automatic place ------------------------------ */

  test('by default it sits outside the video, above its top-right corner', async () => {
    const { page } = await open('/plain.html')
    const { video, button } = await hover(page)
    expectAboveTopRight(button, video)
    // compact: one line, the grip, the icon and "İndir"
    expect(button.height).toBeLessThanOrEqual(36)
    expect(button.width).toBeLessThan(120)
    await page.screenshot({ path: shot('a-default-outside') })
  })

  test('it follows the video when the page scrolls', async () => {
    const { page } = await open('/feed.html')
    const post = page.locator('article[data-n="2"] video')
    // the second post's video 400 px from the top: room to scroll, and room above it for the pill
    await page.evaluate(`window.scrollBy(0, ${(await post.boundingBox())!.y - 400})`)
    const { video, button } = await hover(page, 'article[data-n="2"] video')
    await page.mouse.move(video.x + video.width / 2, video.y + video.height * 0.2, { steps: 2 })
    await page.mouse.wheel(0, 120)
    const read = async (): Promise<{ moved: Box; now: ButtonState }> => ({ moved: (await post.boundingBox())!, now: (await buttonState(page))! })
    const { moved, now } = await settled(page, read, (v) => v.moved.y < video.y - 60, 'the page, scrolled')
    expect(now.shown).toBe(true)
    expect(near(now.box.x - moved.x, button.x - video.x, 1)).toBe(true)
    expect(near(now.box.y - moved.y, button.y - video.y, 1)).toBe(true)
  })

  test('a link or button where the first place would be: the pill takes the next place, and does not hop back when that place frees up while the pointer moves', async () => {
    const { page } = await open('/blocked.html')
    const { video, button } = await hover(page)
    const subscribe = (await page.locator('#subscribe').boundingBox())!
    expect(intersects(button, subscribe)).toBe(false)
    expect(intersects(button, video)).toBe(false)
    // above the top-left corner instead of the top-right one
    expect(near(button.x, video.x, 1)).toBe(true)
    expect(near(button.y + button.height, video.y - 8, 1)).toBe(true)
    await page.screenshot({ path: shot('a2-next-place-when-blocked') })
    // While the pointer travels over the video, the page hides its button and shows it again (as
    // hover-revealed controls do), so the first place is free every other moment: the pill stays
    // where it is, shown, the whole time.
    const points = [
      [0.1, 0.2],
      [0.9, 0.1],
      [0.5, 0.92],
      [0.15, 0.85]
    ] as const
    for (const [i, [fx, fy]] of points.entries()) {
      await page.evaluate(`document.getElementById('subscribe').style.visibility = '${i % 2 === 0 ? 'hidden' : 'visible'}'`)
      await page.mouse.move(video.x + video.width * fx, video.y + video.height * fy, { steps: 3 })
      await page.waitForTimeout(150)
      const now = await buttonState(page)
      expect(now?.shown).toBe(true)
      expect(sameBox(now!.box, button)).toBe(true)
    }
  })

  test("a web component's own buttons count too (closed shadow roots included): the pill does not cover them", async () => {
    // a post card whose header button, in the card's closed shadow root, sits where the first place would go
    const { page } = await open('/shadow.html')
    const { video, button } = await hover(page)
    const join = (await page.evaluate(`(() => { const r = window.__join.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()`)) as Box
    expect(intersects(button, join)).toBe(false)
    expect(intersects(button, video)).toBe(false)
    // above the top-left corner, over the card's title: the link around the whole card (and the
    // video in it) is no reason to move further
    expect(near(button.x, video.x, 1)).toBe(true)
    expect(near(button.y + button.height, video.y - 8, 1)).toBe(true)
    await page.screenshot({ path: shot('a4-shadow-post-card') })
    // a page-made button that does not hold the video (a closed shadow root again), where the first place would go
    const plain = await open('/plain.html')
    const v = (await plain.page.locator('video').boundingBox())!
    await plain.page.evaluate(`(() => {
      const host = document.createElement('x-subscribe')
      host.style.cssText = 'display:block;position:absolute;left:${v.x + v.width - 150}px;top:${v.y - 46}px;width:150px;height:40px'
      host.attachShadow({ mode: 'closed' }).innerHTML = '<button style="width:150px;height:40px">Abone ol</button>'
      document.body.append(host)
    })()`)
    const sub = (await plain.page.locator('x-subscribe').boundingBox())!
    const other = await hover(plain.page)
    expect(intersects(other.button, sub)).toBe(false)
    expect(near(other.button.x, other.video.x, 1)).toBe(true)
    expect(near(other.button.y + other.button.height, other.video.y - 8, 1)).toBe(true)
  })

  test('a control that appears late under the pill (a page still loading) makes it move to a free place, and it does not come back', async () => {
    const { page } = await open('/plain.html')
    const { video, button } = await hover(page)
    expectAboveTopRight(button, video)
    // what YouTube's search box does a moment after the page shows: it turns up right there
    await page.evaluate(
      `document.body.insertAdjacentHTML('beforeend', '<button id="late" style="position:absolute;left:${button.x - 30}px;top:${button.y - 4}px;width:150px;height:40px">Ara</button>')`
    )
    const late = (await page.locator('#late').boundingBox())!
    // the pointer stays still on the video: within a couple of seconds the pill steps aside (above the top-left corner)
    const moved = await waitFor(() => buttonState(page), (s) => s.shown && !intersects(s.box, late), 10_000, 'pill moved off the late control')
    expect(near(moved.box.x, video.x, 1)).toBe(true)
    expect(near(moved.box.y + moved.box.height, video.y - 8, 1)).toBe(true)
    // the control goes away again: the pill stays where it is (no hopping back and forth)
    await page.evaluate(`document.getElementById('late').remove()`)
    await page.waitForTimeout(2_500)
    const still = await buttonState(page)
    expect(still?.shown).toBe(true)
    expect(sameBox(still!.box, moved.box)).toBe(true)
  })

  test('a video that fills the window leaves no room around it: the pill goes inside, as before', async () => {
    const { page } = await open('/full.html')
    const { video, button } = await hover(page)
    expect(video).toMatchObject({ x: 0, y: 0, width: 1280, height: 800 })
    expect(intersects(button, video)).toBe(true)
    // today's inside corner: top-right, stepping down for the site's own button there
    const share = (await page.locator('#share').boundingBox())!
    expect(intersects(button, share)).toBe(false)
    expect(near(button.x + button.width, 1280 - 12, 1)).toBe(true)
    expect(button.y).toBeGreaterThanOrEqual(share.y + share.height)
    await page.screenshot({ path: shot('c-inside-fallback') })
  })

  /* ------------------------------ reaching it ------------------------------ */

  test('the pointer can go from the video to the pill outside it; a click opens the menu and downloads as before', async () => {
    const { page, url } = await open('/plain.html')
    const { video, button } = await hover(page)
    // out of the video, into the 8 px between it and the pill: there it stays for 1.5 s
    const stayed = await watchStay(page)
    await page.mouse.move(button.x + button.width / 2, video.y - 3, { steps: 2 })
    await waitFor(() => buttonState(page), (s) => !s.shown, 10_000, 'pill gone after its 1.5 s')
    expect(await stayed()).toBeGreaterThan(1_450)
    // on the pill it stays for as long as the pointer does
    await hover(page)
    await page.mouse.move(button.x + button.width / 2, video.y - 3, { steps: 2 })
    await page.mouse.move(...center(button), { steps: 2 })
    await page.waitForTimeout(2_000)
    expect((await buttonState(page))?.shown).toBe(true)
    const probes = app.manager.probeCalls.length
    await page.mouse.click(...center(button))
    const panel = await settled(page, () => panelState(page), (p) => p.open && p.view === 'result', 'quality list')
    expect(app.manager.probeCalls.length).toBe(probes + 1)
    expect(app.manager.probeCalls.at(-1)).toMatchObject({ url: `${site.origin}/media/v.mp4`, pageUrl: url })
    // the panel opens right under the pill, right edges aligned, on screen
    expect(near(panel.box.y, button.y + button.height + 8, 1)).toBe(true)
    expect(near(panel.box.x + panel.box.width, button.x + button.width, 1)).toBe(true)
    expect(panel.box.y + panel.box.height).toBeLessThanOrEqual(800)
    await page.screenshot({ path: shot('a3-menu-from-outside') })
    const before = app.manager.addCalls.length
    await page.mouse.click(...center(panel.rows.find((r) => r.quality === 'h720')!.box))
    await waitFor(async () => app.manager.addCalls.length, (n) => n === before + 1, 10_000, 'manager.add')
    expect(app.manager.addCalls.at(-1)![0]).toMatchObject({ qualityId: 'h720', url: `${site.origin}/media/v.mp4` })
  })

  test('hover previews the page removes once the pointer leaves: the pill outside still stays 1.5 s, can be reached at human speed, and asks for the preview', async () => {
    const { page } = await open('/preview.html')
    const card = (await page.locator('#card').boundingBox())!
    const enter = async (): Promise<Box> => {
      await page.mouse.move(card.x + 300, card.y + 200, { steps: 4 })
      return (await settled(page, () => buttonState(page), (s) => s.shown, 'pill on the preview')).box
    }
    const pill = await enter()
    expect(intersects(pill, card)).toBe(false) // above the card, off the picture
    // 1. The pointer leaves the card for the gap beside the pill, not onto it, and the page removes
    //    the preview 150 ms later: the pill stays its 1.5 s all the same, and only then goes.
    const stayed = await watchStay(page)
    await page.mouse.move(pill.x - 60, card.y - 4, { steps: 3 })
    await waitFor(() => page.locator('#card video').count(), (n) => n === 0, 10_000, 'the preview removed')
    await waitFor(() => buttonState(page), (s) => !s.shown, 10_000, 'pill gone after its 1.5 s')
    expect(await stayed()).toBeGreaterThan(1_450)
    // 2. A page that removes the preview the moment the pointer leaves, and a straight move from the
    //    middle of the card to the pill at human speed: the pill is there all the way, and after.
    await page.evaluate(`document.getElementById('card').addEventListener('mouseleave', () => document.querySelector('#card video')?.remove())`)
    const again = await enter()
    const [bx, by] = center(again)
    const [sx, sy] = [card.x + 300, card.y + 200]
    const onTheWay = await watchStay(page)
    for (let i = 1; i <= 20; i++) {
      await page.mouse.move(sx + ((bx - sx) * i) / 20, sy + ((by - sy) * i) / 20)
      await page.waitForTimeout(15)
    }
    await page.waitForTimeout(300)
    expect(await page.locator('#card video').count()).toBe(0)
    expect(await onTheWay()).toBeUndefined()
    expect((await buttonState(page))?.shown).toBe(true)
    const probes = app.manager.probeCalls.length
    await page.mouse.click(bx, by)
    await waitFor(() => panelState(page), (p) => p.open && p.view === 'result', 10_000, 'menu for the removed preview')
    expect(app.manager.probeCalls.length).toBe(probes + 1)
    expect(app.manager.probeCalls.at(-1)?.url).toBe(`${site.origin}/media/v.mp4?preview=1`)
  })

  /* ------------------------------ dragging ------------------------------ */

  test('drag: the pill follows the pointer, downloads nothing, and its place is remembered for the site', async () => {
    const { page } = await open('/plain.html')
    const { video, button } = await hover(page)
    const probes = app.manager.probeCalls.length
    const adds = app.manager.addCalls.length
    const target: [number, number] = [video.x + 120, video.y + video.height - 60]
    // pressed on the pill, across the video and along the title under it, then to the drop point
    const title = (await page.locator('h1').boundingBox())!
    await page.mouse.move(...center(button), { steps: 3 })
    await page.mouse.down()
    await page.mouse.move(title.x + 10, title.y + title.height / 2, { steps: 12 })
    await page.mouse.move(title.x + title.width - 10, title.y + title.height / 2, { steps: 12 })
    await page.mouse.move(...target, { steps: 14 })
    // while dragging: under the pointer, "grabbing", no touch panning, no text selected on the page …
    expect(centredOn((await buttonState(page))!.box, target)).toBe(true)
    const style = await inShadow<{ cursor: string; touch: string; drag: boolean }>(
      page,
      `function () { const b = this.querySelector('.yk-btn'); const cs = getComputedStyle(b); return { cursor: cs.cursor, touch: cs.touchAction, drag: b.hasAttribute('data-drag') } }`
    )
    expect(style).toEqual({ cursor: 'grabbing', touch: 'none', drag: true })
    expect(await page.evaluate('String(getSelection())')).toBe('')
    // … nor can one begin: until the drop, a selection that starts on the page is cancelled
    const selectionCancelled = `!document.querySelector('h1').dispatchEvent(new Event('selectstart', { bubbles: true, cancelable: true }))`
    expect(await page.evaluate(selectionCancelled)).toBe(true)
    await page.mouse.up()
    await expect.poll(() => page.evaluate(selectionCancelled)).toBe(false)
    // released: it stays where it was dropped; no menu, no probe, no download
    await page.waitForTimeout(400)
    expect(centredOn((await buttonState(page))!.box, target)).toBe(true)
    expect(await panelOpen(page)).toBe(false)
    expect(app.manager.probeCalls.length).toBe(probes)
    expect(app.manager.addCalls.length).toBe(adds)
    await page.screenshot({ path: shot('b-after-drag') })
    // remembered for this site — on the video, so from its nearest corner (bottom-left) — and as "*"
    const stored = await storedSpots((s) => !!s['127.0.0.1'], 'buttonSpots')
    for (const key of ['127.0.0.1', '*']) {
      expect(stored[key]).toMatchObject({ anchor: 'video', corner: 'bl' })
      expect(near(stored[key].dx, 120)).toBe(true)
      expect(near(stored[key].dy, -60)).toBe(true)
    }
    // it survives a reload …
    await page.reload()
    const again = await hover(page)
    expect(centredOn(again.button, [again.video.x + 120, again.video.y + again.video.height - 60])).toBe(true)
    // … and holds for another video of the same site, of another size, elsewhere on the page
    const other = await open('/small.html')
    const small = await hover(other.page)
    expect(small.video.width).toBe(480)
    expect(small.video.x).not.toBe(again.video.x)
    expect(centredOn(small.button, [small.video.x + 120, small.video.y + small.video.height - 60])).toBe(true)
    await other.page.screenshot({ path: shot('b2-same-site-other-video') })
  })

  test('a drop far from the video is tied to the screen; a site without its own place gets the latest drop ("*")', async () => {
    const { page } = await open('/small.html')
    const { button } = await hover(page)
    await drag(page, button, [1150, 700], false)
    // held there, far from the video, longer than the 1.5 s the pill waits after the pointer leaves
    // a video: no hide timer runs during a drag
    await page.waitForTimeout(2_000)
    const held = await buttonState(page)
    expect(held?.shown).toBe(true)
    expect(centredOn(held!.box, [1150, 700])).toBe(true)
    await page.mouse.up()
    const stored = await storedSpots((s) => s['127.0.0.1']?.anchor === 'page', 'a screen-anchored spot')
    for (const key of ['127.0.0.1', '*']) {
      expect(stored[key]).toMatchObject({ anchor: 'page', corner: 'br' })
      expect(near(stored[key].dx, -130)).toBe(true)
      expect(near(stored[key].dy, -100)).toBe(true)
    }
    // "localhost" is the same test server under another host name: a site with no place of its own
    const other = await open('/plain.html', `http://localhost:${site.port}`)
    const o = await hover(other.page)
    expect(centredOn(o.button, [1150, 700])).toBe(true)
    // a drop there gives it a place of its own (and a new "*"); 127.0.0.1 keeps its own one
    await drag(other.page, o.button, [o.video.x + o.video.width - 60, o.video.y + 40])
    const both = await storedSpots((s) => !!s['localhost'], 'a spot for localhost')
    expect(both['localhost']).toMatchObject({ anchor: 'video', corner: 'tr' })
    expect(both['*']).toMatchObject({ anchor: 'video', corner: 'tr' })
    expect(both['127.0.0.1']).toMatchObject({ anchor: 'page', corner: 'br' })
    const back = await open('/plain.html')
    expect(centredOn((await hover(back.page)).button, [1150, 700])).toBe(true)
  })

  test('starting a drag closes an open menu; releasing opens nothing', async () => {
    const { page } = await open('/plain.html')
    const { button } = await hover(page)
    await page.mouse.move(...center(button), { steps: 2 })
    await page.mouse.click(...center(button))
    await waitFor(() => panelState(page), (p) => p.open && p.view === 'result', 10_000, 'menu')
    const probes = app.manager.probeCalls.length
    await drag(page, button, [button.x - 200, button.y + 300], false)
    expect(await panelOpen(page)).toBe(false)
    await page.mouse.up()
    await page.waitForTimeout(400)
    expect(await panelOpen(page)).toBe(false)
    expect(app.manager.probeCalls.length).toBe(probes)
  })

  test('a click whose hand slips a few pixels is a click: the pill goes back, nothing is remembered, the menu opens', async () => {
    // Remembered, such a drop would also end the automatic placement on every site without its own place.
    await setSpots(undefined)
    const { page } = await open('/plain.html')
    const { button } = await hover(page)
    const [cx, cy] = center(button)
    await page.mouse.move(cx, cy, { steps: 2 })
    await page.mouse.down()
    await page.mouse.move(cx + 9, cy + 7, { steps: 4 })
    await page.mouse.up()
    await waitFor(() => panelState(page), (p) => p.open && p.view === 'result', 10_000, 'menu')
    expect(await spots()).toBeUndefined()
  })

  test('Esc during a drag puts the pill back (with a short glide, none with reduced motion); nothing is stored or opened', async () => {
    const { page } = await open('/plain.html')
    const { video, button } = await hover(page)
    const probes = app.manager.probeCalls.length
    await drag(page, button, [video.x + 300, video.y + 300], false)
    expect(centredOn((await buttonState(page))!.box, [video.x + 300, video.y + 300])).toBe(true)
    let glides = await watchGlides(page)
    await page.keyboard.press('Escape')
    // (centres: the pill still shows itself pressed, a little smaller, until the button is released)
    await waitFor(() => buttonState(page), (s) => centredOn(s.box, center(button)), 10_000, 'back in its place')
    expect(await glides()).toBe(1)
    await page.mouse.up()
    await waitFor(() => buttonState(page), (s) => sameBox(s.box, button), 10_000, 'released, in its place')
    await page.waitForTimeout(400)
    expect(await panelOpen(page)).toBe(false)
    expect(app.manager.probeCalls.length).toBe(probes)
    expect(await spots()).toBeUndefined()
    // with reduced motion it is back at once, and not lifted while dragged either
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await hover(page)
    await drag(page, button, [video.x + 300, video.y + 300], false)
    expect(await inShadow<string>(page, `function () { return getComputedStyle(this.querySelector('.yk-btn')).scale }`)).toBe('none')
    glides = await watchGlides(page)
    await page.keyboard.press('Escape')
    expect(centredOn((await buttonState(page))!.box, center(button))).toBe(true)
    await page.waitForTimeout(300)
    expect(await glides()).toBe(0)
    await page.mouse.up()
    expect(await spots()).toBeUndefined()
  })

  test('a drag the browser takes away (lost pointer capture) is cancelled the same way', async () => {
    const { page } = await open('/plain.html')
    const { video, button } = await hover(page)
    await drag(page, button, [video.x + 260, video.y + 220], false)
    expect(centredOn((await buttonState(page))!.box, [video.x + 260, video.y + 220])).toBe(true)
    // what Chrome does when, say, the window loses the pointer: the capture goes, with a trusted event
    const released = await inShadow<boolean>(
      page,
      `function () { const b = this.querySelector('.yk-btn'); for (const id of [1, 0]) if (b.hasPointerCapture(id)) { b.releasePointerCapture(id); return true } return false }`
    )
    expect(released).toBe(true)
    await page.mouse.move(video.x + 262, video.y + 222) // the browser delivers it with the next pointer event at the latest
    await waitFor(() => buttonState(page), (s) => centredOn(s.box, center(button)), 10_000, 'back in its place')
    await page.mouse.up()
    await waitFor(() => buttonState(page), (s) => sameBox(s.box, button), 10_000, 'released, in its place')
    await page.waitForTimeout(400)
    expect(await spots()).toBeUndefined()
    expect(await panelOpen(page)).toBe(false)
  })

  test('page scripts cannot drag, drop, cancel or click it: synthetic (untrusted) pointer and key events do nothing', async () => {
    const { page } = await open('/plain.html')
    const { video, button } = await hover(page)
    const probes = app.manager.probeCalls.length
    await inShadow(
      page,
      `function () {
        const b = this.querySelector('.yk-btn')
        const r = b.getBoundingClientRect()
        const x = r.x + r.width / 2
        const y = r.y + r.height / 2
        const ev = (type, dx, dy) => new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x + dx, clientY: y + dy })
        b.dispatchEvent(ev('pointerdown', 0, 0))
        b.dispatchEvent(ev('pointermove', 60, 40))
        b.dispatchEvent(ev('pointermove', 240, 180))
        b.dispatchEvent(ev('pointerup', 240, 180))
        b.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true, detail: 1, clientX: x + 240, clientY: y + 180 }))
        b.click()
      }`
    )
    await page.waitForTimeout(500)
    expect(sameBox((await buttonState(page))!.box, button)).toBe(true)
    expect(await panelOpen(page)).toBe(false)
    expect(app.manager.probeCalls.length).toBe(probes)
    expect(await spots()).toBeUndefined()
    // during the user's own drag, a synthetic Esc (wherever the page sends it) cancels nothing …
    const held: [number, number] = [video.x + 300, video.y + 300]
    await drag(page, button, held, false)
    await page.evaluate(
      `for (const to of [window, document, document.body]) to.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true, composed: true }))`
    )
    await page.waitForTimeout(250)
    expect(centredOn((await buttonState(page))!.box, held)).toBe(true)
    expect(await inShadow<boolean>(page, `function () { return this.querySelector('.yk-btn').hasAttribute('data-drag') }`)).toBe(true)
    // … the user's own Esc does
    await page.keyboard.press('Escape')
    await waitFor(() => buttonState(page), (s) => centredOn(s.box, center(button)), 10_000, 'back in its place')
    await page.mouse.up()
    await page.waitForTimeout(300)
    expect(await spots()).toBeUndefined()
    // the user's own click still works afterwards
    await hover(page)
    await page.mouse.move(...center(button), { steps: 2 })
    await page.mouse.click(...center(button))
    await waitFor(() => panelState(page), (p) => p.open && p.view === 'result', 10_000, 'menu after a real click')
    expect(app.manager.probeCalls.length).toBe(probes + 1)
  })

  /* ------------------------------ storage: reset, live changes, junk ------------------------------ */

  test('"Düğme konumunu sıfırla" in the popup brings the automatic place back in an open tab, without a reload', async () => {
    await setSpots({ '127.0.0.1': { anchor: 'page', corner: 'tl', dx: 200, dy: 300, n: 1 }, '*': { anchor: 'page', corner: 'tl', dx: 200, dy: 300, n: 1 } })
    const { page, tabId } = await open('/plain.html')
    const first = await hover(page)
    expect(centredOn(first.button, [200, 300])).toBe(true)
    const popup = await browser.context.newPage()
    opened.push(popup)
    await popup.setViewportSize({ width: 360, height: 600 })
    await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
    const reset = popup.locator('#set-reset-spot')
    await expect.poll(() => reset.textContent()).toContain('Düğme konumunu sıfırla')
    await popup.waitForTimeout(250)
    await popup.screenshot({ path: shot('d1-popup-reset'), fullPage: true })
    await reset.click()
    await expect.poll(() => reset.textContent()).toContain('Düğme konumu sıfırlandı')
    expect(await reset.getAttribute('data-done')).toBe('')
    expect(await reset.locator('[role="status"]').count()).toBe(1)
    await popup.screenshot({ path: shot('d2-popup-reset-done'), fullPage: true })
    expect(await spots()).toBeUndefined()
    // the open tab (never reloaded) is back to the automatic place
    await page.bringToFront()
    const after = await hover(page)
    expectAboveTopRight(after.button, after.video)
    // nothing stored now: a fresh popup offers no reset
    const fresh = await browser.context.newPage()
    opened.push(fresh)
    await fresh.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
    await expect.poll(() => fresh.locator('#set-button').count()).toBe(1)
    expect(await fresh.locator('#set-reset-spot').count()).toBe(0)
  })

  test('a shown pill follows storage changes at once (a drop in another tab, a reset)', async () => {
    const { page } = await open('/plain.html')
    const { video, button } = await hover(page)
    expectAboveTopRight(button, video)
    await setSpots({ '*': { anchor: 'page', corner: 'tl', dx: 200, dy: 300, n: 7 } })
    await waitFor(() => buttonState(page), (s) => s.shown && centredOn(s.box, [200, 300]), 10_000, 'at the new place')
    await setSpots(undefined)
    await waitFor(() => buttonState(page), (s) => s.shown && sameBox(s.box, button), 10_000, 'back at the automatic place')
  })

  test('junk in "buttonSpots" is ignored, never thrown on', async () => {
    const junk: unknown[] = [
      'junk',
      [1, 2, 3],
      42,
      { '127.0.0.1': { anchor: 'video', corner: 'middle', dx: 0, dy: 0 }, '*': { anchor: 'page', corner: 'tl', dx: 99_999, dy: 0 }, x: null, y: [1] },
      { '127.0.0.1': { anchor: 'screen', corner: 'tl', dx: 10, dy: 10 }, '*': { anchor: 'page', corner: 'tl', dx: '200', dy: 300 } }
    ]
    for (const value of junk) {
      await setSpots(value)
      const { page, tabId } = await open('/plain.html')
      const { video, button } = await hover(page)
      expectAboveTopRight(button, video)
      if (value === junk[3]) {
        // the popup sees nothing to reset either
        const popup = await browser.context.newPage()
        opened.push(popup)
        await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=${tabId}`)
        await expect.poll(() => popup.locator('#set-button').count()).toBe(1)
        expect(await popup.locator('#set-reset-spot').count()).toBe(0)
      }
      await page.close()
    }
    // junk for this site next to a valid "*": the valid one is used
    await setSpots({ '127.0.0.1': 'oops', '*': { anchor: 'page', corner: 'tl', dx: 200, dy: 300 } })
    const { page } = await open('/plain.html')
    expect(centredOn((await hover(page)).button, [200, 300])).toBe(true)
  })

  test('looks: a grip on the left edge with a "grab" cursor, the drag hint as tooltip', async () => {
    const { page } = await open('/plain.html')
    await hover(page)
    const looks = await inShadow<{ title: string | null; aria: string | null; first: string; gripCursor: string; gripLeft: number; btnLeft: number }>(
      page,
      `function () {
        const b = this.querySelector('.yk-btn')
        const grip = b.querySelector('.yk-grip')
        return { title: b.getAttribute('title'), aria: b.getAttribute('aria-label'), first: b.firstElementChild.className, gripCursor: getComputedStyle(grip).cursor, gripLeft: grip.getBoundingClientRect().left, btnLeft: b.getBoundingClientRect().left }
      }`
    )
    expect(looks).toMatchObject({ title: 'İndir (sürükleyerek taşıyabilirsin)', aria: 'Bu videoyu Yakala ile indir', first: 'yk-grip', gripCursor: 'grab' })
    expect(looks!.gripLeft - looks!.btnLeft).toBeLessThan(8)
    const b = (await buttonState(page))!.box
    await page.screenshot({ path: shot('e-pill-closeup'), clip: { x: b.x - 24, y: Math.max(0, b.y - 16), width: b.width + 48, height: b.height + 40 } })
  })
})
