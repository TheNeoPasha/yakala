/**
 * The extension reads a playlist the page plays once more, to show its resolution before anything is clicked
 * (lib/sniff.js inspect). Any page can name any address there, so that request must not carry the person's
 * session; and what a private window plays is not asked for at all, because an extension's request belongs to
 * the normal profile. Real Chromium, two sites.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freePortWindow } from '../api/helpers'
import { chromiumExecutable, launchBrowser, waitFor, type Browser } from './harness'

interface ChromeLike {
  storage: { session: { get(): Promise<Record<string, unknown>> } }
  extension: { isAllowedIncognitoAccess(): Promise<boolean> }
  windows: { create(o: object): Promise<unknown> }
  /** Only on chrome://extensions. */
  developerPrivate: { updateProfileConfiguration(o: object, done: () => void): void; updateExtensionConfiguration(o: object, done: () => void): void }
  runtime: { lastError?: { message: string } }
}
/** In the pages and the service worker the code below runs in. */
declare const chrome: ChromeLike

const PLAYLIST = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=1920x1080\nv.m3u8\n'
interface Hit {
  path: string
  cookie: string
}
const listen = (s: Server): Promise<number> => new Promise((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)))

describe.skipIf(!chromiumExecutable())('the extension’s own requests', () => {
  let browser: Browser
  let bank: Server
  let other: Server
  let bankPort: number
  let otherPort: number
  const hits: Hit[] = []

  beforeAll(async () => {
    // A site the person is signed in to; its session cookie is SameSite=Strict.
    bank = createServer((q, r) => {
      if (q.url === '/login') return void r.writeHead(200, { 'content-type': 'text/html', 'set-cookie': ['strict=1; SameSite=Strict; Path=/', 'lax=1; SameSite=Lax; Path=/'] }).end('ok')
      if (q.url === '/watch') return void r.writeHead(200, { 'content-type': 'text/html' }).end("<script>fetch('/mine/master.m3u8').catch(() => {})</script>")
      if (!q.url!.includes('.m3u8')) return void r.writeHead(404).end()
      hits.push({ path: q.url!, cookie: q.headers.cookie ?? '' })
      r.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl', 'access-control-allow-origin': '*', 'cache-control': 'no-store' }).end(PLAYLIST)
    })
    bankPort = await listen(bank)
    // "localhost" and "127.0.0.1" are two sites.
    other = createServer((_q, r) => void r.writeHead(200, { 'content-type': 'text/html' }).end(`<script>fetch('http://localhost:${bankPort}/transfer/x.m3u8?to=me').catch(() => {})</script>`))
    otherPort = await listen(other)
    const port = await freePortWindow()
    browser = await launchBrowser({ ports: Array.from({ length: 10 }, (_, i) => port + i) })
  }, 120_000)
  afterAll(async () => {
    await browser?.close()
    bank?.close()
    other?.close()
  })

  /** What the extension has noted about the playlists of all tabs. */
  const seen = (): Promise<{ url: string; inspected?: boolean; height?: number }[]> =>
    browser.sw.evaluate(async () => {
      const all = (await chrome.storage.session.get()) as Record<string, { items?: { url: string; inspected?: boolean; height?: number }[] }>
      return Object.entries(all)
        .filter(([k]) => k.startsWith('media:'))
        .flatMap(([, v]) => v.items ?? [])
    })

  it('a page names a playlist of another site: looked at without one cookie', async () => {
    const page = await browser.context.newPage()
    await page.goto(`http://localhost:${bankPort}/login`)
    await page.goto(`http://127.0.0.1:${otherPort}/`)
    await waitFor(seen, (l) => l.some((x) => x.url.includes('/transfer/') && x.inspected), 15_000, 'the playlist was looked at')
    await waitFor(async () => hits.length, (n) => n >= 2, 10_000, 'the second request')
    expect(hits.map((x) => x.cookie)).toEqual(hits.map(() => ''))
    await page.close()
  })

  it('on the site itself as well; the resolution is still there when the playlist is public', async () => {
    hits.length = 0
    const page = await browser.context.newPage()
    await page.goto(`http://localhost:${bankPort}/watch`)
    await waitFor(async () => hits.length, (n) => n >= 2, 15_000, 'both requests')
    // The page's own request has the session, the extension's has none.
    expect(hits.filter((x) => x.cookie !== '')).toHaveLength(1)
    expect(hits.filter((x) => x.cookie === '')).toHaveLength(1)
    await waitFor(seen, (l) => l.some((x) => x.url.includes('/mine/') && x.height === 1080), 10_000, 'its resolution')
    await page.close()
  })

  it('a private window: not one request of the extension’s', async () => {
    // "In private windows as well", which only chrome://extensions can switch on.
    const settings = await browser.context.newPage()
    await settings.goto('chrome://extensions/')
    const allowed = await settings.evaluate(
      (id) =>
        new Promise<string>((res) => {
          chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, () =>
            chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, incognitoAccess: true }, () => res(chrome.runtime.lastError?.message ?? 'ok'))
          )
        }),
      browser.extensionId
    )
    expect(allowed).toBe('ok')
    // The extension starts again with it.
    await settings.waitForTimeout(2000)
    const popup = await browser.context.newPage()
    await popup.goto(`chrome-extension://${browser.extensionId}/popup/popup.html?tab=1`)
    expect(await popup.evaluate(() => chrome.extension.isAllowedIncognitoAccess())).toBe(true)
    hits.length = 0
    await popup.evaluate((url) => chrome.windows.create({ incognito: true, url }).then(() => undefined), `http://localhost:${bankPort}/watch`)
    await waitFor(async () => hits.length, (n) => n >= 1, 15_000, 'the page’s own request')
    await popup.waitForTimeout(2500)
    // One request, the private window's own: without the cookies of the normal profile.
    expect(hits).toEqual([{ path: '/mine/master.m3u8', cookie: '' }])
    // (The extension did notice the playlist: it offers it in the popup.)
    expect(await popup.evaluate(() => chrome.storage.session.get().then((all) => JSON.stringify(all).includes('/mine/master.m3u8')))).toBe(true)
  })
})
