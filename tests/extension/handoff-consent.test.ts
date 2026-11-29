/**
 * The download hand-off (extension/lib/handoff.js) runs only while the browser has granted all it
 * needs: the optional "downloads" permission and, in Firefox, also the optional "website activity"
 * data collection, which about:addons can grant or take back on its own. Chrome keeps its old
 * behaviour. Stand-in chrome.* and fetch: no browser, no app, no network.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

interface Perms {
  permissions?: string[]
  origins?: string[]
  data_collection?: string[]
}
interface HandoffModule {
  HANDOFF_PERMISSIONS: Perms
  initHandoff(o: { notify: (key: string, tone?: string) => void }): void
}

const EXT = join(__dirname, '../../extension')
const FIREFOX_NEEDS = { permissions: ['downloads'], data_collection: ['websiteActivity'] }
/** A download the hand-off takes when it is on (lib/handoff.js isHandoffCandidate). */
const BIG = { id: 7, state: 'in_progress', url: 'https://files.example/big.zip', filename: 'C:\\Downloads\\big.zip', totalBytes: 50 * 1024 * 1024, referrer: 'https://files.example/page' }

function event<T>() {
  const listeners: Array<(arg: T) => void> = []
  return {
    addListener: (fn: (arg: T) => void): void => void listeners.push(fn),
    fire: (arg: T): void => listeners.forEach((fn) => fn(arg))
  }
}

/** Lets every pending promise chain finish: the stand-ins answer at once. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

/** A stand-in browser. Chrome refuses Firefox's `data_collection` key, as its argument check does. */
function standIn(firefox: boolean) {
  const granted = { permissions: new Set<string>(), data_collection: new Set<string>() }
  // apiPortsOverride: the app is looked for on a stand-in port (fetch is a stand-in anyway)
  const local: Record<string, unknown> = { handoff: false, apiPortsOverride: [9] }
  const session: Record<string, unknown> = {}
  const area = (store: Record<string, unknown>) => ({
    get: async (keys?: string | string[]) => {
      const out: Record<string, unknown> = {}
      for (const k of keys === undefined ? Object.keys(store) : [keys].flat()) if (k in store) out[k] = store[k]
      return out
    },
    set: async (o: Record<string, unknown>) => void Object.assign(store, o),
    remove: async (keys: string | string[]) => {
      for (const k of [keys].flat()) delete store[k]
    }
  })
  const onAdded = event<Perms>()
  const onRemoved = event<Perms>()
  const downloads = {
    onCreated: event<Record<string, unknown>>(),
    pause: vi.fn(async (_id: number) => {}),
    resume: vi.fn(async (_id: number) => {}),
    cancel: vi.fn(async (_id: number) => {}),
    erase: vi.fn(async (_q: unknown) => [])
  }
  const contains = vi.fn(async (p: Perms) => {
    if (!firefox && 'data_collection' in p) throw new TypeError("Error in invocation of permissions.contains: Unexpected property: 'data_collection'")
    return (p.permissions ?? []).every((n) => granted.permissions.has(n)) && (p.data_collection ?? []).every((n) => granted.data_collection.has(n))
  })
  const chrome = {
    runtime: { id: 'yakala-test', getManifest: () => ({ version: '1.1.0' }), getURL: (p: string) => `ext://yakala-test/${p}`, getPlatformInfo: async () => ({ os: 'win' }) },
    permissions: { contains, onAdded, onRemoved },
    storage: { local: area(local), session: area(session), onChanged: event<unknown>() },
    tabs: { query: async () => [] },
    downloads
  }
  const change = (p: Perms): Perms => ({ permissions: [], origins: [], ...(firefox ? { data_collection: [] } : {}), ...p })
  return {
    chrome,
    local,
    downloads,
    contains,
    /** The user allows (the popup's prompt or about:addons): the browser grants, then tells the add-on. */
    grant(p: Perms): void {
      for (const n of p.permissions ?? []) granted.permissions.add(n)
      for (const n of p.data_collection ?? []) granted.data_collection.add(n)
      onAdded.fire(change(p))
    },
    /** The user takes it back (about:addons or the popup's switch). */
    revoke(p: Perms): void {
      for (const n of p.permissions ?? []) granted.permissions.delete(n)
      for (const n of p.data_collection ?? []) granted.data_collection.delete(n)
      onRemoved.fire(change(p))
    }
  }
}

/** lib/handoff.js as the background starts it, in a fresh module graph for that browser. */
async function start(firefox: boolean) {
  vi.resetModules()
  const b = standIn(firefox)
  vi.stubGlobal('chrome', b.chrome)
  // lib/api.js tells Firefox by browser.runtime.getBrowserInfo, which only Firefox has
  vi.stubGlobal('browser', firefox ? { runtime: { getBrowserInfo: async () => ({ name: 'Firefox', version: '153.0' }) } } : undefined)
  const fetch = vi.fn(async (_url: string, _init?: unknown): Promise<never> => {
    throw new TypeError('no network in this test')
  })
  vi.stubGlobal('fetch', fetch)
  await import('../../extension/lib/util.js' as string)
  const H = (await import('../../extension/lib/handoff.js' as string)) as HandoffModule
  H.initHandoff({ notify: () => {} })
  /** A big download starts; resolves once the hand-off has decided about it. */
  const download = async (): Promise<void> => {
    b.downloads.onCreated.fire({ ...BIG })
    await settle()
  }
  return { ...b, H, fetch, download }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Firefox: the "downloads" permission and the "website activity" data collection', () => {
  it('the hand-off needs and checks both', async () => {
    const b = await start(true)
    expect(b.H.HANDOFF_PERMISSIONS).toEqual(FIREFOX_NEEDS)
  })

  it('the popup’s switch grants both at once: a big download goes to Yakala', async () => {
    const b = await start(true)
    b.grant(FIREFOX_NEEDS)
    await settle()
    expect(b.local['handoff']).toBe(true)
    await b.download()
    expect(b.contains).toHaveBeenCalledWith(FIREFOX_NEEDS)
    expect(b.downloads.pause).toHaveBeenCalledWith(7)
    // Yakala does not answer here: the browser gets its download back
    expect(b.downloads.resume).toHaveBeenCalledWith(7)
    expect(b.downloads.cancel).not.toHaveBeenCalled()
    expect(b.fetch).toHaveBeenCalled()
    for (const [url] of b.fetch.mock.calls) expect(url).toMatch(/^http:\/\/127\.0\.0\.1:9\//)
  })

  it('"downloads" granted alone in about:addons switches nothing on', async () => {
    const b = await start(true)
    b.grant({ permissions: ['downloads'] })
    await settle()
    expect(b.local['handoff']).toBe(false)
    await b.download()
    expect(b.downloads.pause).not.toHaveBeenCalled()
    // not even with the switch stored as on
    b.local['handoff'] = true
    await b.download()
    expect(b.downloads.pause).not.toHaveBeenCalled()
    expect(b.fetch).not.toHaveBeenCalled()
  })

  it('it is on once website activity is granted as well', async () => {
    const b = await start(true)
    b.grant({ permissions: ['downloads'] })
    b.grant({ data_collection: ['websiteActivity'] })
    await settle()
    expect(b.local['handoff']).toBe(true)
    await b.download()
    expect(b.downloads.pause).toHaveBeenCalledWith(7)
  })

  it('taking website activity back in about:addons turns it off, even if that news was missed', async () => {
    const b = await start(true)
    b.grant(FIREFOX_NEEDS)
    await settle()
    b.revoke({ data_collection: ['websiteActivity'] })
    await settle()
    expect(b.local['handoff']).toBe(false)
    await b.download()
    expect(b.downloads.pause).not.toHaveBeenCalled()
    // the consent is checked before every hand-off, not only when the browser reports a change
    b.local['handoff'] = true
    await b.download()
    expect(b.downloads.pause).not.toHaveBeenCalled()
    expect(b.fetch).not.toHaveBeenCalled()
  })

  it('taking "downloads" back turns it off too; other permissions leave it alone', async () => {
    const b = await start(true)
    b.grant(FIREFOX_NEEDS)
    await settle()
    b.revoke({ origins: ['https://files.example/*'] })
    await settle()
    expect(b.local['handoff']).toBe(true)
    b.revoke({ permissions: ['downloads'] })
    await settle()
    expect(b.local['handoff']).toBe(false)
  })
})

describe('Chrome: the "downloads" permission alone, as before', () => {
  it('turns it on and off, and Chrome is never asked about data collection', async () => {
    const b = await start(false)
    expect(b.H.HANDOFF_PERMISSIONS).toEqual({ permissions: ['downloads'] })
    b.grant({ permissions: ['downloads'] })
    await settle()
    expect(b.local['handoff']).toBe(true)
    await b.download()
    expect(b.downloads.pause).toHaveBeenCalledWith(7)
    expect(b.downloads.resume).toHaveBeenCalledWith(7)
    expect(b.contains).toHaveBeenCalled()
    for (const [p] of b.contains.mock.calls) expect(p).toEqual({ permissions: ['downloads'] })
    b.revoke({ permissions: ['downloads'] })
    await settle()
    expect(b.local['handoff']).toBe(false)
    b.downloads.pause.mockClear()
    await b.download()
    expect(b.downloads.pause).not.toHaveBeenCalled()
  })
})

describe('the popup', () => {
  it('asks for, shows and gives back exactly what the background needs', async () => {
    const popup = readFileSync(join(EXT, 'popup', 'popup.js'), 'utf8')
    const m = /const DOWNLOADS_REQUEST = U\.isFirefox \? (\{[^}]*\}) : (\{[^}]*\})/.exec(popup)
    expect(m, 'DOWNLOADS_REQUEST in popup.js').not.toBeNull()
    const literal = (s: string): unknown => new Function(`return (${s})`)()
    expect(literal(m![1]!)).toEqual((await start(true)).H.HANDOFF_PERMISSIONS)
    expect(literal(m![2]!)).toEqual((await start(false)).H.HANDOFF_PERMISSIONS)
    // the switch shows on only while all of it is granted
    for (const call of ['contains', 'request', 'remove']) expect(popup).toContain(`chrome.permissions.${call}(DOWNLOADS_REQUEST)`)
  })
})
