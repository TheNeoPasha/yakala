/**
 * The hand-off of browser downloads, with a real Chromium that loads its files itself (native-browser.ts), the
 * real API server, manager and file engine, and a server that gives links of every kind. The one rule: whatever
 * the link is, the right file ends up in exactly one place, and the browser's download is never paused.
 * Skipped without a Chromium that starts.
 */
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { DownloadItem } from '../../src/shared/types'
import type { ApiServer, Engine } from '../../src/main/contracts'
import { startApiServer } from '../../src/main/core/api-server'
import { createHttpEngine } from '../../src/main/engine/http'
import { nullLogger } from '../../src/main/util/logger'
import { freePortWindow } from '../api/helpers'
import { makeHarness, makeTempDir, removeDir, type Harness } from '../core/fakes'
import { serve, type Answer, type Ask, type OddServer } from '../http/serve'
import { chromiumExecutable, waitFor } from './harness'
import { launchNative, type NativeBrowser, type NativePage } from './native-browser'

const MiB = 1024 * 1024
const data = randomBytes(12 * MiB)
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const CHECK = '<!doctype html><html><head><title>Just a moment...</title></head></html>'

/** What each link does. The browser always asks first; `n` is 1 for it. */
const LINKS: Record<string, (n: number, q: Ask) => Answer> = {
  normal: () => ({ rate: 6 * MiB }),
  norange: () => ({ rate: 6 * MiB, ranges: false }),
  once: (n) => (n === 1 ? { rate: 6 * MiB } : { status: 410 }),
  check: (n) => (n === 1 ? { rate: 6 * MiB } : { status: 403, body: CHECK, headers: { 'cf-mitigated': 'challenge' } }),
  page: (n) => (n === 1 ? { rate: 6 * MiB } : { status: 200, body: '<!doctype html><title>Sign in</title>' }),
  stall: (n) => (n === 1 ? { rate: 6 * MiB } : { hang: true }),
  other: (n) => (n === 1 ? { rate: 6 * MiB } : { data: data.subarray(0, 300_000) })
}

describe.skipIf(!chromiumExecutable())('hand-off with a real browser', () => {
  let dir: string
  let h: Harness
  let api: ApiServer
  let site: OddServer
  let browser: NativeBrowser
  let page: NativePage
  const asked = new Map<string, number>()

  beforeAll(async () => {
    dir = await makeTempDir('handoff')
    site = await serve(data, (q) => {
      if (q.path === '/') return { status: 200, body: `<!doctype html>${[...Object.keys(LINKS), 'redirect'].map((id) => `<a id="${id}" href="/${id}/arsiv.zip">${id}</a> `).join('')}` }
      const id = q.path.split('/')[1]
      if (id === 'redirect') return { status: 302, headers: { location: '/normal/arsiv.zip?imza=1' } }
      const n = (asked.get(id) ?? 0) + 1
      asked.set(id, n)
      return LINKS[id] ? { type: 'application/zip', ...LINKS[id](n, q) } : { status: 404 }
    })
    const http = createHttpEngine({ log: nullLogger, tempDir: '' })
    const ready = { state: 'ready' as const, components: [] }
    const engine: Engine = {
      init: async () => ready,
      getStatus: () => ready,
      update: async () => ready,
      probe: async () => ({ type: 'error', error: { code: 'unsupported', message: '' } }),
      start: (i, c, cb) => http.start(i, c, cb),
      discard: (i) => http.discard(i),
      dispose: () => http.dispose()
    }
    const port = await freePortWindow()
    await mkdir(join(dir, 'app'))
    // One place in the queue: an offer must not wait for it.
    h = await makeHarness(join(dir, 'app'), { engine, settings: { apiPort: port, maxConcurrent: 1 }, tuning: { takeTimeoutMs: 3000 } })
    api = await startApiServer({ manager: h.manager, settings: h.settings, log: nullLogger, appVersion: '1.0.6-test', allowedOrigins: [...EXTENSION_ORIGINS], localToken: 'e'.repeat(64), emitIntent: () => {}, onExtensionSeen: () => {} })
    browser = await launchNative(Array.from({ length: 10 }, (_, i) => port + i))
    // The extension stores its defaults when it is installed; the switch is set after that.
    await waitFor(() => browser.worker<string[]>('chrome.storage.local.get().then((s) => Object.keys(s))'), (keys) => keys.length > 0, 15_000, 'the extension is installed')
    await new Promise((r) => setTimeout(r, 1000))
    await browser.worker('chrome.storage.local.set({ handoff: true })')
    page = await browser.open(`${site.origin}/`)
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await api?.close().catch(() => undefined)
    await h?.manager.dispose()
    await site?.close()
    await removeDir(dir)
  }, 60_000)

  interface Own {
    id: number
    state: string
    paused: boolean
    filename: string
  }
  const own = (): Promise<Own[]> => browser.worker('chrome.downloads.search({}).then((l) => l.map(({ id, state, paused, filename }) => ({ id, state, paused, filename })))')

  /** Clicks a link and waits until its file is finished somewhere. */
  async function click(id: string): Promise<{ where: 'browser' | 'yakala'; sha: string; item?: DownloadItem; paused: boolean; own: Own[] }> {
    asked.clear()
    const before = new Set(h.manager.list().map((i) => i.id))
    const old = new Set((await own()).map((d) => d.id))
    await page.run(`document.getElementById('${id}').click()`)
    let paused = false
    for (let i = 0; i < 400; i++) {
      const mine = (await own()).filter((d) => !old.has(d.id))
      paused ||= mine.some((d) => d.paused)
      const item = h.manager.list().find((x) => !before.has(x.id))
      if (item?.status === 'completed') return { where: 'yakala', sha: sha(readFileSync(item.filePath!)), item, paused, own: mine }
      const done = mine.find((d) => d.state === 'complete')
      if (done) return { where: 'browser', sha: sha(readFileSync(done.filename)), item, paused, own: mine }
      await new Promise((r) => setTimeout(r, 50))
    }
    throw new Error(`${id}: the file arrived nowhere`)
  }
  afterEach(() => {
    expect(browser.errors.splice(0), 'the browser lists no error of the extension').toEqual([])
  })
  const parts = (): string[] => readdirSync(h.settings.get().downloadDir).filter((f) => f.endsWith('.part'))

  it.each(['normal', 'norange', 'redirect'])('%s: Yakala downloads it, the browser’s own is gone', async (id) => {
    const r = await click(id)
    expect(r).toMatchObject({ where: 'yakala', sha: sha(data), paused: false, own: [] })
    // What is kept is the link that was clicked, not the signed address it led to.
    expect(r.item!.request.url).toBe(`${site.origin}/${id}/arsiv.zip`)
  })

  it.each(['once', 'check', 'page', 'stall', 'other'])('%s: the browser goes on and has the file, Yakala shows nothing', async (id) => {
    const r = await click(id)
    expect(r).toMatchObject({ where: 'browser', sha: sha(data), paused: false, item: undefined })
    expect(asked.get(id), 'it was offered').toBeGreaterThan(1)
    expect(parts()).toEqual([])
  })

  it('the person cancels it while Yakala is asked: it stays canceled, and Yakala shows nothing', async () => {
    const old = new Set((await own()).map((d) => d.id))
    const items = h.manager.list().length
    asked.clear()
    await page.run(`document.getElementById('stall').click()`)
    await waitFor(async () => asked.get('stall') ?? 0, (n) => n > 1, 15_000, 'it is offered')
    const mine = (await own()).find((d) => !old.has(d.id))!
    await browser.worker(`chrome.downloads.cancel(${mine.id})`)
    // Yakala gives up after its 3 s; then the extension decides whether the download still needs a name.
    await new Promise((r) => setTimeout(r, 4500))
    expect((await own()).find((d) => d.id === mine.id)).toMatchObject({ state: 'interrupted', paused: false })
    expect(h.manager.list()).toHaveLength(items)
    expect(parts()).toEqual([])
  })

  it('Yakala is closed: as if there were no extension', async () => {
    await api.close()
    expect(await click('normal')).toMatchObject({ where: 'browser', sha: sha(data), paused: false, item: undefined })
    expect(asked.get('normal')).toBe(1)
  })
})
