/**
 * The extension moves to the version the installed app ships (extension/lib/self-update.js): at most one
 * reload per version, only into its own folder and only when that folder is whole, never while somebody
 * uses it. A pretended browser and a pretended folder here; self-update.e2e.test.ts does it in Chromium.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Manifest = Record<string, unknown> & { version: string }
interface SelfUpdate {
  QUIET_MS: number
  isNewer(a: unknown, b: unknown): boolean
  neededFiles(m: Manifest, read: (file: string) => Promise<string>): Promise<string[]>
  noteUse(): void
  initSelfUpdate(): void
}

const EXT = resolve(__dirname, '..', '..', 'extension')
const shipped = JSON.parse(readFileSync(join(EXT, 'manifest.json'), 'utf8')) as Manifest
const folder = readdirSync(EXT, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(EXT.length + 1).replaceAll('\\', '/'))
const background = (version: string): string => `background-${version}.js`
const API = resolve(EXT, 'lib', 'api.js')
const load = async (): Promise<SelfUpdate> => (await import('../../extension/lib/self-update.js' as string)) as SelfUpdate

/** The browser and the extension's folder, as far as self-update.js sees them. */
class Browser {
  loaded = '1.2.0'
  /** The files in the folder. */
  disk = new Map<string, string>()
  local: Record<string, unknown> = {}
  session: Record<string, unknown> = {}
  storage: 'works' | 'forgets' | 'throws' = 'works'
  chromium = 140
  /** Popups and pages of the extension that are open. */
  open: unknown[] = []
  busy = false
  reloads: string[] = []
  looks = 0
  firefox = false
  private listeners: Array<(connected: boolean, info: unknown) => void> = []

  constructor() {
    this.install('1.2.0')
  }

  /** What the installer does to the folder. */
  install(version: string, manifest: object = {}): void {
    // Each version has its own name for the background's file.
    const own = background(version)
    this.disk = new Map(folder.map((f) => [f === background(shipped.version) ? own : f, readFileSync(join(EXT, f), 'utf8')]))
    this.disk.set('manifest.json', JSON.stringify({ ...shipped, version, background: { service_worker: own, type: 'module' }, ...manifest }))
  }

  /** The browser starts the extension's background (anew). `works`: a reload really loads the folder. */
  async start(works = true): Promise<void> {
    vi.resetModules()
    this.listeners = []
    const area = (data: Record<string, unknown>, store: (items: object) => void) => ({
      get: async (key: string) => (key in data ? { [key]: structuredClone(data[key]) } : {}),
      set: async (items: object) => store(items),
      remove: async (key: string) => void delete data[key]
    })
    vi.stubGlobal('chrome', {
      runtime: {
        getManifest: () => ({ ...shipped, version: this.loaded }),
        getURL: (p: string) => `chrome-extension://id/${p}`,
        getContexts: async () => this.open,
        reload: () => {
          this.reloads.push(this.loaded)
          if (works) this.loaded = (JSON.parse(this.disk.get('manifest.json') ?? '{"version":"0"}') as Manifest).version
        }
      },
      storage: {
        local: area(this.local, (items) => {
          if (this.storage === 'throws') throw new Error('IO error')
          if (this.storage === 'works') Object.assign(this.local, items)
        }),
        session: area(this.session, (items) => void Object.assign(this.session, items))
      }
    })
    vi.stubGlobal('navigator', { userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${this.chromium}.0.0.0 Safari/537.36` })
    vi.stubGlobal('fetch', async (url: string) => {
      const file = this.disk.get(url.replace('chrome-extension://id/', ''))
      if (file === undefined) throw new TypeError('Failed to fetch')
      return new Response(file)
    })
    vi.doMock(API, () => ({
      IS_FIREFOX: this.firefox,
      isBusy: () => this.busy,
      onConnectionChange: (cb: (connected: boolean, info: unknown) => void) => void this.listeners.push(cb),
      discover: async () => void this.looks++
    }))
    ;(await load()).initSelfUpdate()
    await this.settle()
  }

  /** The app answers a ping. `extension`: the version it ships (an app before 1.0.6 does not say it). */
  async answer(extension?: unknown): Promise<void> {
    for (const l of this.listeners) l(true, { app: 'yakala', version: '1.0.7', ...(extension === undefined ? {} : { extension }) })
    await this.settle()
  }
  settle = async (): Promise<void> => void (vi.isFakeTimers() ? await vi.advanceTimersByTimeAsync(20) : await new Promise((r) => setTimeout(r, 20)))
  get hint(): unknown {
    return this.session['updateHint']
  }
}

let b: Browser
beforeEach(() => {
  b = new Browser()
  // For the pure functions; Browser.start() puts its own in its place.
  vi.doMock(API, () => ({ IS_FIREFOX: false, isBusy: () => false, onConnectionChange: () => undefined, discover: async () => undefined }))
})
afterEach(() => {
  vi.doUnmock(API)
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('1.10.0 is newer than 1.9.3', async () => {
  const { isNewer } = await load()
  expect(isNewer('1.10.0', '1.9.3')).toBe(true)
  expect(isNewer('1.2.0', '1.2.0')).toBe(false)
  expect(isNewer('1.2.0.1', '1.2.0')).toBe(true)
  for (const odd of [null, 13, {}, '1.2.0-beta', '']) expect(isNewer(odd, '1.0.0')).toBe(false)
})

/**
 * An installed extension judges the files of the next one with this: a module it overlooks, or one it
 * believes to see where none is, would be noticed only on people's computers.
 */
describe('the files that must be there', () => {
  const read = async (file: string): Promise<string> => readFileSync(join(EXT, file), 'utf8')

  it('are what the manifest names, the texts of every language, and what the background imports', async () => {
    const m = shipped as unknown as { background: { service_worker: string }; content_scripts: { js?: string[]; css?: string[] }[]; icons: Record<string, string>; action: { default_popup: string } }
    const modules = new Set([m.background.service_worker])
    for (const file of modules) for (const { fileName } of ts.preProcessFile(await read(file)).importedFiles) modules.add(posix.join(posix.dirname(file), fileName))
    expect(modules.size).toBeGreaterThan(5)
    const all = ['manifest.json', ...modules, ...m.content_scripts.flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]), ...Object.values(m.icons), m.action.default_popup, ...folder.filter((f) => f.startsWith('_locales/'))]
    expect((await (await load()).neededFiles(shipped, read)).sort()).toEqual([...new Set(all)].sort())
  })

  it('whatever way an import is written, and nothing that only looks like one', async () => {
    const { neededFiles } = await load()
    const files: Record<string, string> = {
      'manifest.json': '{}',
      'background.js': "import './lib/a.js'\nimport * as b from './lib/b.js'\nimport {\n  c,\n  d as e\n} from \"./lib/c.js\";\nexport { f } from './lib/f.js'\nconst g = await load('./lib/g.js')\nexport const PAGE = './popup/x.html'\n// import './lib/h.js'\n",
      'lib/a.js': "import '../lib/b.js'\nimport x from './deep/i.js'",
      'lib/b.js': "import './a.js'",
      'lib/c.js': "export const from = 'nowhere'",
      'lib/f.js': '',
      'lib/deep/i.js': "import '/lib/c.js'"
    }
    const needed = await neededFiles({ version: '1.0.0', background: { service_worker: 'background.js' } }, async (file) => {
      if (!(file in files)) throw new Error(`${file} is not needed`)
      return files[file]
    })
    expect(needed.sort()).toEqual(Object.keys(files).sort())
  })
})

describe('after Yakala was updated', () => {
  it('it loads the new files, once', async () => {
    await b.start()
    await b.answer('1.2.0')
    expect(b.reloads).toEqual([])
    b.install('1.3.0')
    await Promise.all([b.answer('1.3.0'), b.answer('1.3.0')])
    expect(b.reloads).toEqual(['1.2.0'])
    expect(b.local['reloadedFor']).toBe('1.3.0')
    await b.start()
    for (let i = 0; i < 5; i++) await b.answer('1.3.0')
    expect(b.reloads).toHaveLength(1)
    expect(b.hint).toBeUndefined()
  })

  it('a browser that goes on with the old files is asked once, never in a loop; the popup says what to do', async () => {
    await b.start(false)
    b.install('1.3.0')
    await b.answer('1.3.0')
    for (let i = 0; i < 5; i++) {
      await b.start(false)
      await b.answer('1.3.0')
    }
    expect(b.reloads).toHaveLength(1)
    expect(b.hint).toEqual({ version: '1.3.0', why: 'tried' })
    // The browser was started again: it runs the new files, and the card goes.
    b.loaded = '1.3.0'
    await b.start()
    await b.answer('1.3.0')
    expect(b.hint).toBeUndefined()
    // The next version gets its own try.
    b.install('1.4.0')
    await b.answer('1.4.0')
    expect(b.reloads).toHaveLength(2)
  })

  it('a folder that is not the app’s is never reloaded', async () => {
    await b.start()
    for (const there of ['1.2.0', '1.4.0', undefined]) {
      if (there) b.install(there)
      else b.disk.clear()
      delete b.session['updateHint']
      for (let i = 0; i < 3; i++) await b.answer('1.3.0')
      expect(b.reloads, there).toEqual([])
      expect(b.local['reloadedFor']).toBeUndefined()
      expect(b.hint).toEqual({ version: '1.3.0', why: 'other-folder' })
    }
  })

  it('it waits while a file is missing or broken: the browser would switch it off for good', async () => {
    await b.start()
    await b.answer('1.3.0')
    expect(b.hint).toBeDefined()
    for (const file of [background('1.3.0'), 'background.js', 'lib/sniff.js', 'content/content.js', 'popup/popup.html', 'icons/icon16.png', '_locales/tr/messages.json', '_locales/en/messages.json']) {
      b.install('1.3.0')
      b.disk.delete(file)
      await b.answer('1.3.0')
      expect(b.reloads, file).toEqual([])
      expect(b.hint, 'it only waits: nobody has to do anything').toBeUndefined()
    }
    b.install('1.3.0')
    b.disk.set('_locales/en/messages.json', '\0'.repeat(500)) // what a power cut leaves
    await b.answer('1.3.0')
    expect(b.reloads).toEqual([])
    b.install('1.3.0')
    await b.answer('1.3.0')
    expect(b.reloads).toHaveLength(1)
  })

  it('a browser that is too old for the new one keeps the old one', async () => {
    await b.start()
    b.install('1.3.0', { minimum_chrome_version: '141.0.7390.54' })
    await b.answer('1.3.0')
    expect(b.reloads).toEqual([])
    b.chromium = 141
    await b.start()
    await b.answer('1.3.0')
    expect(b.reloads).toHaveLength(1)
  })

  it('it waits while somebody uses it: a running request, an open popup, a click a moment ago', async () => {
    await b.start()
    b.install('1.3.0')
    b.busy = true
    await b.answer('1.3.0')
    b.busy = false
    b.open = [{ contextType: 'POPUP' }]
    await b.answer('1.3.0')
    b.open = []
    const { noteUse, QUIET_MS } = await load()
    noteUse()
    await b.answer('1.3.0')
    expect(b.reloads).toEqual([])
    b.session['lastUse'] = Date.now() - QUIET_MS - 1
    await b.answer('1.3.0')
    expect(b.reloads).toHaveLength(1)
  })

  it('when it cannot note the try, it does not try; the popup says what to do', async () => {
    for (const how of ['forgets', 'throws'] as const) {
      b = new Browser()
      b.storage = how
      await b.start()
      b.install('1.3.0')
      for (let i = 0; i < 3; i++) await b.answer('1.3.0')
      expect(b.reloads, how).toEqual([])
      expect(b.hint).toEqual({ version: '1.3.0', why: 'tried' })
    }
  })

  it('an app that says nothing about the extension, or nonsense, changes nothing', async () => {
    await b.start()
    b.install('1.3.0')
    for (const said of [undefined, '', 7, 'x', { version: '1.3.0' }]) await b.answer(said)
    expect(b.reloads).toEqual([])
    expect(b.hint).toBeUndefined()
  })

  it('it asks the app by itself at most every fifteen minutes, however often its background starts', async () => {
    await b.start()
    await b.start()
    await b.start()
    expect(b.looks).toBe(1)
    b.session['lastLook'] = Date.now() - 14 * 60_000
    await b.start()
    expect(b.looks).toBe(1)
    b.session['lastLook'] = Date.now() - 16 * 60_000
    await b.start()
    expect(b.looks).toBe(2)
  })

  it('a background that never sleeps asks again as well: a film that plays keeps it awake for hours', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      await b.start()
      expect(b.looks).toBe(1)
      await vi.advanceTimersByTimeAsync(14 * 60_000)
      expect(b.looks).toBe(1)
      await vi.advanceTimersByTimeAsync(2 * 60_000)
      expect(b.looks).toBe(2)
      await vi.advanceTimersByTimeAsync(60 * 60_000)
      expect(b.looks).toBe(6)
      // Started anew in between: the quarter of an hour goes on from the last look, not from the start.
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      const now = Date.now()
      vi.clearAllTimers() // they go with the background that sleeps (and vitest sets its clock back with them)
      vi.setSystemTime(now)
      await b.start()
      await vi.advanceTimersByTimeAsync(8 * 60_000)
      expect(b.looks).toBe(6)
      await vi.advanceTimersByTimeAsync(2 * 60_000)
      expect(b.looks).toBe(7)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a clock that was set back does not silence it', async () => {
    b.session['lastLook'] = Date.now() + 3 * 3600_000
    await b.start()
    expect(b.looks).toBe(1)
  })

  it('Firefox updates the add-on itself: nothing happens there', async () => {
    b.firefox = true
    await b.start()
    b.install('1.3.0')
    await b.answer('1.3.0')
    expect(b.reloads).toEqual([])
    expect(b.looks).toBe(0)
  })
})
