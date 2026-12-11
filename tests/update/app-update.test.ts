/**
 * The Electron layer (src/main/core/app-update.ts) as an *installed* Yakala has it. Every run of the real app
 * in this project goes through the test server of a development build; so here, with a pretended Electron:
 * does an installed build look for updates at all, whom does it ask, and does it ignore the test switch?
 * And does it open again, whatever the note about an installer says? A mistake there could never be repaired
 * by an update. Nothing is started, nothing is shown and nobody is asked.
 */
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DownloadManager, Logger, SettingsStore } from '../../src/main/contracts'
import { ACTIVE_STATUSES, APP_ID, DEFAULT_SETTINGS, SOURCE_PUBLISHED, SOURCE_URL } from '../../src/shared/constants'

const h = await vi.hoisted(async () => {
  const { envelope, newSigner } = await import('./helpers')
  const signer = newSigner()
  return {
    envelope,
    signer,
    /** update-keys.json */
    list: {} as { keys?: (typeof signer.trusted)[]; updates?: string },
    packaged: true,
    version: '1.0.6',
    dir: '',
    asked: [] as string[],
    manifest: Buffer.alloc(0) as Buffer,
    installer: Buffer.alloc(0) as Buffer,
    /** The list, and what the download manager calls when it changes. */
    downloads: [] as Array<{ id: string; status: string }>,
    changed: (): void => undefined,
    wakeUp: (): void => undefined,
    /** What the process did to itself and to the screen, in order. */
    did: [] as string[],
    locale: 'tr',
    ready: (): Promise<unknown> => Promise.resolve(),
    /** What Windows makes of a notification; undefined: it never says anything. */
    toast: 'show' as 'show' | 'failed' | 'throws' | 'not supported' | undefined,
    /** Is this file running? Every file that was asked for is noted. */
    running: (_exe: string): boolean => false,
    /** Does the installer start when it is opened? */
    starts: true
  }
})
vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return h.packaged
    },
    getVersion: () => h.version,
    getAppPath: () => 'the app',
    getPath: (name: string) => (name === 'temp' ? join(h.dir, 'temp') : h.dir),
    getLocale: () => h.locale,
    setAppUserModelId: (id: string) => void h.did.push(`as ${id}`),
    setPath: (name: string, path: string) => void h.did.push(`${name} in ${path.slice(h.dir.length + 1)}`),
    whenReady: () => h.ready(),
    relaunch: (o: { args: string[] }) => void h.did.push(`relaunch ${JSON.stringify(o.args)}`),
    exit: (code: number) => void h.did.push(`exit ${code}`)
  },
  Notification: class {
    static isSupported = (): boolean => h.toast !== 'not supported'
    private readonly on = new Map<string, () => void>()
    constructor(private readonly o: { title: string; body: string; icon?: unknown }) {}
    once(event: string, fn: () => void): void {
      this.on.set(event, fn)
    }
    show(): void {
      if (h.toast === 'throws') throw new Error('no notifications here')
      h.did.push(`${this.o.title}: ${this.o.body}${this.o.icon ? ' with an icon' : ''}`)
      const then = h.toast && this.on.get(h.toast)
      if (then) setTimeout(then, 5)
    }
  },
  net: {
    isOnline: () => true,
    request: () => {
      throw new Error('nobody is asked here')
    }
  },
  powerMonitor: { on: (event: string, fn: () => void) => void (event === 'resume' && (h.wakeUp = fn)) },
  session: { fromPartition: (name: string) => (h.asked.push(name), { setProxy: async () => undefined }) },
  shell: {
    writeShortcutLink: (path: string, _how: string, link: { target: string; args: string }) => {
      h.did.push(`link to ${link.target.slice(realpathSync.native(h.dir).length + 1)} ${link.args}`)
      writeFileSync(path, '')
      return true
    }
  }
}))
vi.mock('../../src/main/engine', () => ({
  createChromiumFetch: () => async (url: string) => {
    h.asked.push(url)
    return new Response(new Uint8Array(url.endsWith('.exe') ? h.installer : h.manifest))
  }
}))
vi.mock('../../update-keys.json', () => ({ default: h.list }))
vi.mock('../../src/main/core/running', () => ({ isRunningSync: (exe: string) => h.running(exe), waitUntilRunning: async () => h.starts }))
vi.mock('../../src/main/core/outside', async (original) => ({
  ...(await original<typeof import('../../src/main/core/outside')>()),
  openThroughExplorer: (file: string) => void h.did.push(`opens ${file.slice(realpathSync.native(h.dir).length + 1)}`)
}))
vi.mock('../../src/main/update/leftovers', () => ({ clearLeftovers: async (folder: string) => void h.did.push(`clears ${h.dir.startsWith(folder) ? 'beside it' : folder.slice(h.dir.length + 1)}`) }))

import { createAppUpdate, installerAtWork, leaveForInstaller, relaunch } from '../../src/main/core/app-update'
import { AT_WORK_MS } from '../../src/main/update/updater'
import { strings } from '../../src/main/core/strings'

const root = resolve(__dirname, '..', '..')
/** What electron-builder calls the uninstaller that it puts next to the program. */
const uninstaller = ((): string => {
  const name = /^!define UNINSTALL_FILENAME "([^"]+)"$/m.exec(readFileSync(join(root, 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'common.nsh'), 'utf8').replaceAll('\r\n', '\n'))?.[1]
  const product = /^productName: (\S+)$/m.exec(readFileSync(join(root, 'electron-builder.yml'), 'utf8').replaceAll('\r\n', '\n'))?.[1]
  return name!.replace('${PRODUCT_FILENAME}', product!)
})()

const fileOfKeys = (says: typeof h.list): void => {
  delete h.list.keys
  delete h.list.updates
  Object.assign(h.list, says)
}
const signed = (installer: object = {}): Buffer =>
  h.envelope(
    {
      app: APP_ID,
      version: '1.0.7',
      date: '2026-12-15',
      notes: { tr: ['Yeni'], en: ['New'] },
      installer: { url: `${SOURCE_URL}/releases/download/v1.0.7/Yakala-Setup-1.0.7.exe`, size: 233_097_041, sha256: 'a'.repeat(64), unpacked: 715_975_037, ...installer },
      requires: { windows: '10.0.10240' }
    },
    [h.signer]
  )
const execPath = process.execPath
const setExecPath = (value: string): void => void Object.defineProperty(process, 'execPath', { value, configurable: true, writable: true })
beforeEach(() => {
  h.dir = mkdtempSync(join(tmpdir(), 'yakala-installed-'))
  h.packaged = true
  h.asked = []
  Object.assign(h, { version: '1.0.6', downloads: [], did: [], locale: 'tr', ready: () => Promise.resolve(), toast: 'show', running: () => false, starts: true })
  fileOfKeys({ keys: [h.signer.trusted] })
  h.manifest = signed()
  setExecPath(join(h.dir, 'Yakala.exe'))
  writeFileSync(join(h.dir, uninstaller), '')
})
afterEach(() => {
  setExecPath(execPath)
  vi.useRealTimers()
  vi.unstubAllEnvs()
  rmSync(h.dir, { recursive: true, force: true })
})

const log = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, child: () => log } as unknown as Logger
const yakala = (testProfile = false): ReturnType<typeof createAppUpdate> =>
  createAppUpdate({
    userData: h.dir,
    testProfile,
    settings: { get: () => ({ ...DEFAULT_SETTINGS, onboarded: true }), onChange: () => () => undefined } as unknown as SettingsStore,
    manager: {
      stats: () => ({ active: h.downloads.filter((d) => (ACTIVE_STATUSES as readonly string[]).includes(d.status)).length, queued: h.downloads.filter((d) => d.status === 'queued').length }),
      list: () => h.downloads,
      resume: async () => undefined,
      onStats: (fn: () => void) => ((h.changed = fn), () => undefined)
    } as unknown as DownloadManager,
    log,
    insidePackage: undefined,
    window: () => ({ visible: true, focused: true, minimized: false }),
    push: () => undefined,
    notify: () => undefined,
    shutDown: async () => void h.did.push('shut down')
  })

describe.runIf(SOURCE_PUBLISHED)('an installed Yakala', () => {
  it('looks for updates: the uninstaller lies next to it, under electron-builder’s name', async () => {
    expect(uninstaller).toBe('Uninstall Yakala.exe')
    const y = yakala()
    expect(y.status().phase).toBe('idle')
    expect(y.status().off).toBeUndefined()
  })

  it('asks the project’s releases on GitHub, on a session of its own, and believes the project’s key', async () => {
    const s = await yakala().check()
    expect(h.asked).toEqual(['yakala-update', `${SOURCE_URL}/releases/latest/download/yakala-update.json`])
    expect(s).toMatchObject({ phase: 'idle', offer: { version: '1.0.7', page: `${SOURCE_URL}/releases/tag/v1.0.7` } })
    expect(s.problem).toBeUndefined()
  })

  it('ignores the test server and its key', async () => {
    vi.stubEnv('YAKALA_UPDATE_TEST', JSON.stringify({ url: 'http://127.0.0.1:1/x', keys: [] }))
    const s = await yakala().check()
    expect(h.asked.at(-1)).toBe(`${SOURCE_URL}/releases/latest/download/yakala-update.json`)
    expect(s.offer?.version).toBe('1.0.7')
  })

  it('looks a minute after the computer woke up', async () => {
    vi.useFakeTimers()
    yakala()
    h.wakeUp()
    await vi.advanceTimersByTimeAsync(59_999)
    expect(h.asked).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(h.asked).toContain(`${SOURCE_URL}/releases/latest/download/yakala-update.json`)
  })

  it('takes an installer from a https address only, whoever signed it', async () => {
    h.manifest = signed({ url: 'http://127.0.0.1:1/Yakala-Setup-1.0.7.exe' })
    const s = await yakala().check()
    expect(s.offer).toBeUndefined()
    expect(s.problem).toEqual({ code: 'unreadable', during: 'check' })
  })
})

describe.runIf(SOURCE_PUBLISHED)('from the button to the installer', () => {
  const EXE = 'updates\\Yakala-Setup-1.0.7.exe'
  beforeEach(() => {
    h.installer = randomBytes(2_000_000)
    h.manifest = signed({ size: h.installer.length, sha256: createHash('sha256').update(h.installer).digest('hex'), unpacked: 5_000_000 })
    h.downloads = [
      { id: 'd1', status: 'downloading' },
      { id: 'd2', status: 'queued' },
      { id: 'd3', status: 'paused' },
      { id: 'd4', status: 'merging' },
      { id: 'd5', status: 'completed' }
    ]
  })

  it('it waits for what runs and for what is in the queue, and hears when that is over', async () => {
    const y = yakala()
    await y.check()
    await y.start('idle')
    expect(y.status().phase).toBe('waiting')
    /** Does the countdown run when only these are left? */
    const counts = (...left: string[]): boolean => {
      h.downloads = h.downloads.filter((d) => left.includes(d.id))
      h.changed()
      return y.status().installAt !== undefined
    }
    expect(counts('d1', 'd2', 'd3', 'd4', 'd5')).toBe(false)
    expect(counts('d2', 'd3', 'd4', 'd5')).toBe(false)
    expect(counts('d2', 'd3', 'd5')).toBe(false)
    expect(counts('d3', 'd5')).toBe(true)
    y.stop()
  })

  it('the installer is opened as an update, and the next start finds it at work; the new version knows where it comes from', async () => {
    const y = yakala()
    await y.check()
    await y.start('now')
    // --updated: it asks nothing and opens Yakala again. Without /S: its window is all there is to see meanwhile.
    expect(h.did).toEqual([`link to ${EXE} --updated`, 'shut down', 'opens updates\\install.lnk', 'exit 0'])
    expect(readFileSync(join(h.dir, EXE)).equals(h.installer)).toBe(true)
    expect(JSON.parse(readFileSync(join(h.dir, 'update.json'), 'utf8'))).toMatchObject({ pending: { from: '1.0.6', to: '1.0.7', hidden: false }, resume: ['d1', 'd4'] })
    h.running = (exe) => exe === join(h.dir, EXE)
    expect(installerAtWork(false)).toBe(true)
    h.version = '1.0.7'
    expect(installerAtWork(false)).toBe(false)
    expect(yakala().status()).toMatchObject({ phase: 'idle', news: { from: '1.0.6' } })
  })

  it('it does not start: Yakala opens again and says so, and that start does not make way for anybody', async () => {
    h.starts = false
    const y = yakala()
    await y.check()
    await y.start('now')
    expect(h.did.slice(-3)).toEqual(['opens updates\\install.lnk', 'relaunch []', 'exit 0'])
    h.running = () => true // a virus scanner holds the file
    expect(installerAtWork(false)).toBe(false)
    expect(yakala().status()).toMatchObject({ phase: 'idle', problem: { code: 'start-failed', during: 'update' }, offer: { version: '1.0.7' } })
  })
})

describe('a Yakala that never updates itself', () => {
  it('a test profile, a development build, a build without keys, an unpacked copy: in this order, and nobody is asked', async () => {
    const off = async (testProfile = false): Promise<string | undefined> => {
      const y = yakala(testProfile)
      y.begin()
      await y.check()
      return y.status().off
    }
    rmSync(join(h.dir, uninstaller))
    expect(await off()).toBe(SOURCE_PUBLISHED ? 'not-installed' : 'no-key')
    // Also a fork that says it wants none, whether or not it has left the project's keys in.
    for (const says of [{ keys: [] }, {}, { updates: 'off' }, { updates: 'off', keys: [h.signer.trusted] }]) {
      fileOfKeys(says)
      expect(await off(), JSON.stringify(says)).toBe('no-key')
    }
    h.packaged = false
    expect(await off()).toBe('development')
    expect(await off(true)).toBe('test')
    expect(h.asked).toEqual([])
  })
})

describe('what updates have left in %TEMP%, or beside Yakala’s folder when that is on another drive', () => {
  const HOUR = 3600_000
  const CLEARS = ['clears temp', 'clears beside it']
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('is looked for a minute after the start and then once a day', () => {
    yakala()
    vi.advanceTimersByTime(59_999)
    expect(h.did).toEqual([])
    vi.advanceTimersByTime(1)
    expect(h.did).toEqual(CLEARS)
    vi.advanceTimersByTime(23 * HOUR)
    expect(h.did).toEqual(CLEARS)
    vi.advanceTimersByTime(49 * HOUR)
    expect(h.did).toEqual([...CLEARS, ...CLEARS, ...CLEARS, ...CLEARS])
  })

  it('not while Yakala closes for an installer', () => {
    const closing = vi.spyOn(yakala(), 'closing', 'get').mockReturnValue(true)
    vi.advanceTimersByTime(HOUR)
    expect(h.did).toEqual([])
    closing.mockReturnValue(false)
    vi.advanceTimersByTime(24 * HOUR)
    expect(h.did).toEqual(CLEARS)
  })

  it('also by a build without keys, but never by a test profile, a development build or an unpacked copy', () => {
    const cleared = (testProfile = false): boolean => {
      h.did = []
      yakala(testProfile)
      vi.advanceTimersByTime(HOUR)
      const did = h.did.length > 0
      vi.clearAllTimers()
      return did
    }
    fileOfKeys({ updates: 'off' })
    expect(cleared()).toBe(true)
    expect(cleared(true)).toBe(false)
    h.packaged = false
    expect(cleared()).toBe(false)
    h.packaged = true
    rmSync(join(h.dir, uninstaller))
    expect(cleared()).toBe(false)
  })
})

describe('somebody opens Yakala while its installer is at work', () => {
  const asked: string[] = []
  const note = (pending: object | undefined): void => writeFileSync(join(h.dir, 'update.json'), JSON.stringify({ lastVersion: '1.0.6', ...(pending ? { pending } : {}) }))
  const minutesAgo = (n: number): number => Date.now() - n * 60_000
  beforeEach(() => {
    asked.length = 0
    h.running = (exe) => (asked.push(exe), true)
  })

  it('it goes while the note is fresh and that installer runs', () => {
    note({ from: '1.0.6', to: '1.0.7', hidden: false, at: minutesAgo(1) })
    expect(installerAtWork(false)).toBe(true)
    expect(asked).toEqual([join(h.dir, 'updates', 'Yakala-Setup-1.0.7.exe')])
    h.running = () => false
    expect(installerAtWork(false)).toBe(false)
  })

  it('ten minutes, and not a moment longer: then Yakala opens, whatever keeps the installer', () => {
    expect(AT_WORK_MS).toBe(10 * 60_000)
    note({ from: '1.0.6', to: '1.0.7', hidden: false, at: minutesAgo(9.9) })
    expect(installerAtWork(false)).toBe(true)
    note({ from: '1.0.6', to: '1.0.7', hidden: false, at: minutesAgo(10) })
    expect(installerAtWork(false)).toBe(false)
  })

  it('a note without a time, from the future or of another version keeps nobody out', () => {
    for (const pending of [
      undefined,
      { from: '1.0.6', to: '1.0.7', hidden: false },
      { from: '1.0.6', to: '1.0.7', hidden: false, at: String(Date.now()) },
      { from: '1.0.6', to: '1.0.7', hidden: false, at: minutesAgo(-6) },
      { from: '1.0.6', to: '1.0.7', hidden: false, at: minutesAgo(-60 * 24 * 365) },
      { from: '1.0.6', to: '1.0.7', hidden: false, at: -1 },
      { from: '1.0.5', to: '1.0.6', hidden: false, at: minutesAgo(1) }, // this is the new version
      { from: '1.0.6', to: '..\\..\\x', hidden: false, at: minutesAgo(1) }
    ]) {
      note(pending)
      expect(installerAtWork(false), JSON.stringify(pending)).toBe(false)
    }
    expect(asked).toEqual([])
    // A clock that is set by the network a little after the note was written is no reason.
    note({ from: '1.0.6', to: '1.0.7', hidden: false, at: minutesAgo(-2) })
    expect(installerAtWork(false)).toBe(true)
  })

  it('no file, a damaged one, a folder, a question that fails: Yakala opens', () => {
    expect(installerAtWork(false)).toBe(false)
    for (const text of ['', '{', 'null', '[1]']) {
      writeFileSync(join(h.dir, 'update.json'), text)
      expect(installerAtWork(false), text).toBe(false)
    }
    note({ from: '1.0.6', to: '1.0.7', hidden: false, at: minutesAgo(1) })
    h.running = () => {
      throw new Error('x')
    }
    expect(installerAtWork(false)).toBe(false)
    rmSync(join(h.dir, 'update.json'))
    mkdirSync(join(h.dir, 'update.json'))
    expect(installerAtWork(false)).toBe(false)
  })

  it('a test profile and a development build never ask, and nobody writes anything', () => {
    note({ from: '1.0.6', to: '1.0.7', hidden: false, at: minutesAgo(1) })
    const before = readdirSync(h.dir)
    expect(installerAtWork(false)).toBe(true)
    expect(installerAtWork(true)).toBe(false)
    h.packaged = false
    expect(installerAtWork(false)).toBe(false)
    expect(readdirSync(h.dir)).toEqual(before)
  })
})

describe('it goes, and says why', () => {
  const settings = (text: string): void => writeFileSync(join(h.dir, 'settings.json'), text)
  const uptime = (seconds: number): void => void vi.spyOn(process, 'uptime').mockReturnValue(seconds)
  /** What happened until so many milliseconds after it was asked to go. */
  const after = async (ms: number): Promise<string[]> => {
    h.did = []
    void leaveForInstaller(false)
    await vi.advanceTimersByTimeAsync(ms)
    return h.did
  }
  let others: NodeJS.UncaughtExceptionListener[] = []
  const added = (): NodeJS.UncaughtExceptionListener[] => process.listeners('uncaughtException').filter((l) => !others.includes(l))
  beforeEach(() => {
    vi.useFakeTimers()
    uptime(0.2)
    others = process.listeners('uncaughtException')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    for (const l of added()) process.off('uncaughtException', l)
  })
  const TR = 'Yakala güncelleniyor: Kurulum bitince kendiliğinden açılır.'
  const EN = 'Updating Yakala: It opens by itself when the installation is done.'

  it('a person reads it in one notification, in the language of Yakala', async () => {
    settings(JSON.stringify({ language: 'en' }))
    expect(await after(10)).toEqual([`as ${APP_ID}`, 'sessionData in temp\\yakala\\leaving', EN, 'exit 0'])
  })

  it('settings that cannot be read: in the language of Windows', async () => {
    // Every language of the interface has its own words; one Yakala does not know is English.
    const own = (lang: 'de' | 'pt-BR'): string => `${strings(lang).updateInstallingTitle}: ${strings(lang).updateInstallingBody}`
    const cases: [string, string, string][] = [
      ['{', 'tr-TR', TR],
      ['null', 'en-US', EN],
      ['{"language":"fr"}', 'fr', EN],
      ['{"language":"de"}', 'en-US', own('de')],
      ['{', 'pt-PT', own('pt-BR')]
    ]
    expect(own('de')).not.toBe(EN)
    for (const [text, locale, said] of cases) {
      settings(text)
      h.locale = locale
      expect((await after(10)).slice(2), text).toEqual([said, 'exit 0'])
    }
  })

  it('started by Windows or by a link: gone at once, without a word', () => {
    void leaveForInstaller(true)
    expect(h.did).toEqual(['exit 0'])
  })

  it('no notification can be shown: gone at once', async () => {
    for (const toast of ['failed', 'throws', 'not supported'] as const) {
      h.toast = toast
      expect((await after(10)).at(-1), toast).toBe('exit 0')
    }
  })

  it('Windows says nothing, or Electron does not get ready: gone three seconds after the start', async () => {
    uptime(1.2) // the question whether the installer runs took its time
    h.toast = undefined
    expect(await after(1799)).not.toContain('exit 0')
    await vi.advanceTimersByTimeAsync(1)
    expect(h.did.at(-1)).toBe('exit 0')
    h.ready = () => new Promise(() => undefined)
    expect(await after(1799)).not.toContain('exit 0')
    await vi.advanceTimersByTimeAsync(1)
    expect(h.did.at(-1)).toBe('exit 0')
    uptime(7)
    expect((await after(1)).at(-1)).toBe('exit 0')
  })

  it('something goes wrong that nobody catches: gone at once, without the box in which Electron says so', async () => {
    h.ready = () => new Promise(() => undefined)
    expect(await after(10)).not.toContain('exit 0')
    for (const listener of added()) listener(new Error('x'), 'uncaughtException')
    expect(h.did.at(-1)).toBe('exit 0')
  })
})

describe('it starts itself again', () => {
  it('without what it was started with: a link is not opened twice', () => {
    relaunch()
    expect(h.did).toEqual(['relaunch []', 'exit 0'])
    h.packaged = false
    h.did = []
    relaunch()
    expect(h.did).toEqual(['relaunch ["the app"]', 'exit 0'])
  })
})

describe('who has opened the new version', () => {
  const argv = process.argv
  afterEach(() => void (process.argv = argv))
  it('--updated is the installer: only then does what was hidden stay hidden', () => {
    for (const [args, hidden] of [[['--updated'], true], [[], false]] as const) {
      writeFileSync(join(h.dir, 'update.json'), JSON.stringify({ pending: { from: '1.0.5', to: '1.0.6', hidden: true, at: Date.now() } }))
      process.argv = ['Yakala.exe', ...args]
      expect(yakala().startHidden).toBe(SOURCE_PUBLISHED && hidden)
    }
  })
})
