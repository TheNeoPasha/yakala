/**
 * The hand-off of browser downloads (extension/lib/handoff.js) with a stand-in browser and app: the browser's
 * download is never paused, and cancelled only after Yakala said that it has it. The download may end in any way
 * before any step of the extension, and Yakala may answer or not: nobody loses the file. (What a real Chromium does
 * with it: handoff.e2e.test.ts.)
 */
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

interface HandoffModule {
  initHandoff(o: { notify: (key: string, tone?: string) => void }): void
}
type Item = Record<string, unknown>
type Suggest = (s?: unknown) => void

const SIZE = 50 * 1024 * 1024
const ITEM: Item = {
  id: 7,
  url: 'https://files.example/get?id=1',
  finalUrl: 'https://cdn.example/big.zip?sig=1',
  filename: 'C:\\Downloads\\big.zip',
  totalBytes: SIZE,
  referrer: 'https://files.example/page'
}
const cookie = (name: string, domain: string, sameSite: string): Item => ({ name, value: '1', domain, path: '/', secure: true, httpOnly: true, hostOnly: true, session: true, sameSite })
const COOKIES: Record<string, Item[]> = {
  'https://files.example/get?id=1': [cookie('sid', 'files.example', 'lax'), cookie('own', 'files.example', 'strict')],
  'https://cdn.example/big.zip?sig=1': [cookie('cdn', 'cdn.example', 'no_restriction'), cookie('strict', 'cdn.example', 'strict')]
}

/** The browser's one download, the app, and what the extension did. */
interface World {
  item: Item
  state: 'in_progress' | 'complete' | 'interrupted'
  listed: boolean
  /** How often Firefox is asked until it knows the size. */
  sizeAfter: number
  /** What Yakala answers to the n-th offer; throws when it is closed. */
  app: (n: number) => Item
  ping: () => void
  /** Runs before every call that the extension makes. */
  step: (w: World) => void
  steps: number
  /** The step of the (first) offer. */
  offeredAt?: number
  log: string[]
  offers: Item[]
  notes: string[]
}
const TAKEN: Item = { ok: true, action: 'taken', items: [{ id: 'a' }] }
const closed = (): never => {
  throw new TypeError('connection refused')
}

async function start(o: { firefox?: boolean; on?: boolean } = {}): Promise<(over?: Partial<World>) => Promise<World>> {
  vi.resetModules()
  const naming: ((item: Item, suggest: Suggest) => unknown)[] = []
  const created: ((item: Item) => unknown)[] = []
  let w: World
  const step = (): void => {
    w.steps++
    w.step(w)
  }
  const local: Item = { handoff: o.on !== false, apiPortsOverride: [9] }
  const area = (store: Item) => ({
    get: async (keys?: string | string[]) => Object.fromEntries((keys === undefined ? Object.keys(store) : [keys].flat()).filter((k) => k in store).map((k) => [k, store[k]])),
    set: async (x: Item) => void Object.assign(store, x),
    remove: async (keys: string | string[]) => [keys].flat().forEach((k) => delete store[k])
  })
  const never = { addListener: () => {} }
  const chrome = {
    runtime: { id: 'yakala-test', getManifest: () => ({ version: '1.0.6' }), getURL: (p: string) => `ext://yakala-test/${p}`, getPlatformInfo: async () => ({ os: 'win' }) },
    permissions: { contains: async () => (step(), true), onAdded: never, onRemoved: never },
    storage: { local: area(local), session: area({}), onChanged: never },
    tabs: { query: async () => [] },
    cookies: { getAll: async ({ url }: { url: string }) => (step(), COOKIES[url] ?? []), getAllCookieStores: async () => [] },
    downloads: {
      onCreated: { addListener: (f: (i: Item) => unknown) => void created.push(f) },
      // Firefox has the event in name only.
      onDeterminingFilename: { addListener: (f: (i: Item, s: Suggest) => unknown) => void naming.push(f) },
      pause: async () => void w.log.push('pause'),
      resume: async () => void w.log.push('resume'),
      cancel: async (id: number) => {
        step()
        w.log.push(`cancel ${id}`)
        if (w.state === 'in_progress') w.state = 'interrupted'
        // Chromium says nothing when there is nothing to cancel.
        else if (o.firefox) throw new Error('This download cannot be canceled')
      },
      erase: async (q: { id: number }) => {
        step()
        w.log.push(`erase ${q.id}`)
        w.listed = false
        return [q.id]
      },
      search: async () => {
        step()
        return w.listed ? [{ ...w.item, totalBytes: w.sizeAfter-- > 1 ? -1 : w.item.totalBytes, state: w.state }] : []
      }
    }
  }
  vi.stubGlobal('chrome', chrome)
  vi.stubGlobal('browser', o.firefox ? { runtime: { getBrowserInfo: async () => ({ name: 'Firefox', version: '153.0' }) } } : undefined)
  vi.stubGlobal('navigator', { userAgent: 'Browser/1', userAgentData: undefined, language: 'tr' })
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    step()
    const json = (body: Item): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    if (url.endsWith('/ping')) {
      w.ping()
      return json({ ok: true, app: 'yakala', version: '1.0.6', api: 1, paired: true })
    }
    const body = JSON.parse(init.body) as Item
    w.offeredAt ??= w.steps
    w.log.push(`offer ${body.mode as string}`)
    return json(w.app(w.offers.push(body)))
  })
  await import('../../extension/lib/util.js' as string)
  const H = (await import(join(__dirname, '../../extension/lib/handoff.js'))) as HandoffModule
  H.initHandoff({ notify: (key) => void w.notes.push(key) })

  /** A download begins; resolves when the hand-off is done with it: it makes no step any more. */
  return async (over = {}) => {
    w = { item: ITEM, state: 'in_progress', listed: true, sizeAfter: 0, app: () => TAKEN, ping: () => {}, step: () => {}, steps: 0, log: [], offers: [], notes: [], ...over }
    const item = { ...w.item, state: w.state, totalBytes: w.sizeAfter > 0 ? -1 : w.item.totalBytes }
    if (o.firefox) {
      expect(naming, 'Firefox never asks for the name').toEqual([])
      created[0](item)
    } else {
      expect(created, 'Chromium asks for the name').toEqual([])
      const kept = naming[0](item, (s) => {
        expect(s, 'the browser names the file').toBeUndefined()
        w.log.push('suggest')
      })
      expect(kept, 'the answer comes later').toBe(true)
    }
    for (let seen = -1; seen !== w.steps; ) {
      seen = w.steps
      for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
    }
    return w
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Chromium', () => {
  it('Yakala has it: only then the browser’s own download goes, and nobody names it any more', async () => {
    const w = await (await start())()
    expect(w.log).toEqual(['offer take', 'cancel 7', 'erase 7'])
    expect(w.notes).toEqual(['toastHandoff'])
  })

  it('Yakala does not take it: the browser names it and goes on', async () => {
    const w = await (await start())({ app: () => ({ ok: true, action: 'refused', reason: 'network' }) })
    expect(w.log).toEqual(['offer take', 'suggest'])
    expect(w.notes).toEqual([])
  })

  it('the offer: the address that was clicked, where it led, and how the browser asked', async () => {
    const download = await start()
    const w = await download()
    expect(w.offers).toEqual([
      {
        mode: 'take',
        request: expect.objectContaining({
          url: ITEM.url,
          finalUrl: ITEM.finalUrl,
          kind: 'file',
          qualityId: 'file',
          title: 'big.zip',
          expectedSize: SIZE,
          pageUrl: ITEM.referrer,
          headers: { 'User-Agent': 'Browser/1', Referer: ITEM.referrer }
        })
      }
    ])
    const names = (x: World): string[] => (x.offers[0].request as { cookies: { name: string }[] }).cookies.map((c) => c.name).sort()
    expect(names(w), 'no Strict cookie of another site').toEqual(['cdn', 'own', 'sid'])
    // A page can hide where the link was clicked: it may be another site, and then the browser sent none either.
    expect(names(await download({ item: { ...ITEM, referrer: '' } }))).toEqual(['cdn', 'sid'])
  })

  it('switched off, small, private, or another extension’s: not even offered', async () => {
    expect((await (await start({ on: false }))()).log).toEqual(['suggest'])
    const download = await start()
    for (const over of [{ totalBytes: 1000 }, { incognito: true }, { byExtensionId: 'x' }]) expect((await download({ item: { ...ITEM, ...over } })).log).toEqual(['suggest'])
  })
})

describe('Firefox', () => {
  it('asks no name and pauses nothing (a pause would close the connection)', async () => {
    const w = await (await start({ firefox: true }))()
    expect(w.log).toEqual(['offer take', 'cancel 7', 'erase 7'])
    expect(w.notes).toEqual(['toastHandoff'])
  })

  it('tells of a download before it knows the size: the hand-off looks again until it does', async () => {
    const download = await start({ firefox: true })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const w = await download({ sizeAfter: 3 })
    expect(w.log).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    await vi.waitFor(() => expect(w.log).toEqual(['offer take', 'cancel 7', 'erase 7']))
    expect(w.offers[0].request).toMatchObject({ expectedSize: SIZE })
  })

  it.each([
    ['never learns it', { sizeAfter: Infinity }],
    ['it is over before', { sizeAfter: Infinity, step: (w: World) => void (w.steps > 3 && (w.state = 'complete')) }],
    ['it is cleared away before', { sizeAfter: Infinity, step: (w: World) => void (w.steps > 3 && (w.listed = false)) }]
  ])('… %s: it is let alone', async (_what, over) => {
    const download = await start({ firefox: true })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const w = await download(over)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(w.log).toEqual([])
    expect(w.steps, 'it stops looking').toBeLessThan(30)
  })
})

/** What becomes of the browser's download by itself or by the person, unless it is over already. */
const EVENTS: Record<string, { lost: boolean; event: (w: World) => void }> = {
  'it finishes': { lost: false, event: (w) => void (w.state = 'complete') },
  'it fails, or the person cancels it': { lost: true, event: (w) => void (w.state = 'interrupted') },
  'the person cancels it and clears the list': { lost: true, event: (w) => void Object.assign(w, { state: 'interrupted', listed: false }) }
}
const APPS: Record<string, Partial<World> & { has: boolean; tells: boolean }> = {
  'has it': { has: true, tells: true },
  'has it, and its answer gets lost the first time': { app: (n) => (n === 1 ? closed() : TAKEN), has: true, tells: true },
  'has it, and is closed before it can say so': { app: closed, has: true, tells: false },
  'refuses it': { app: () => ({ ok: true, action: 'refused', reason: 'browser-check' }), has: false, tells: false },
  'does not know the offer (1.0.5)': { app: () => ({ ok: false, error: { code: 'bad-request', message: 'mode' } }), has: false, tells: false },
  'is closed': { app: closed, ping: closed, has: false, tells: false }
}

describe.each([
  ['Chromium', false],
  ['Firefox', true]
])('%s, in every order of events: never lost, never touched without need', (_name, firefox) => {
  it.each(Object.entries(APPS))('Yakala %s', async (_what, { has, tells, ...app }) => {
    const download = await start({ firefox })
    const check = (w: World, lost: boolean, what: string): void => {
      const order = `${what}: ${w.log.join(', ')}`
      const gone = w.state === 'interrupted'
      const yakala = has && w.offers.length > 0
      if (!lost) expect(!gone || yakala, `somebody has it (${order})`).toBe(true)
      const touched = w.log.filter((l) => l !== 'offer take' && l !== 'suggest')
      if (!tells || w.offers.length === 0) expect(touched, order).toEqual([])
      else expect(touched, order).toEqual(w.state === 'complete' ? ['cancel 7'] : ['cancel 7', 'erase 7'])
      expect(w.listed || gone, `a finished one stays in the browser's list (${order})`).toBe(true)
      expect(w.notes, order).toEqual(touched.includes('erase 7') ? ['toastHandoff'] : [])
      // For a download that is over Chromium would list an error of the extension.
      if (!firefox) expect(w.log.filter((l) => l === 'suggest'), `what goes on gets its name (${order})`).toEqual(w.state === 'in_progress' ? ['suggest'] : [])
    }
    const calm = await download(app)
    check(calm, false, 'nothing happens')
    expect(calm.state).toBe(tells ? 'interrupted' : 'in_progress')
    expect(calm.steps).toBeGreaterThanOrEqual(2)

    for (const [what, { lost, event }] of Object.entries(EVENTS)) {
      for (let when = 1; when <= calm.steps; when++) {
        const w = await download({ ...app, step: (x) => void (x.steps === when && x.state === 'in_progress' && event(x)) })
        check(w, lost, `${what} before step ${when}`)
        // What is over by then is not offered.
        expect(w.offers.length > 0, `${what} before step ${when}`).toBe(when >= (calm.offeredAt ?? Infinity))
      }
    }
  })
})
