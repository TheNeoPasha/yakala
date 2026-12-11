/**
 * How Yakala starts and ends: src/main/index.ts itself, from its first line, with a pretended Electron and
 * pretended services. What happens, and in which order, when it is opened first, again, by a link, by
 * Windows, while an installer is at work or inside another app's package; and when it is quit, closed for an
 * update, or ended by Windows; and what it says when a download is finished. The parts have tests of their own;
 * this is how they are put together.
 */
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** The single-instance lock, the window, the question that was asked …: the outside of one process. */
const h = vi.hoisted(() => ({
  dir: '',
  /** What the process did, in order. */
  did: [] as string[],
  packaged: true,
  lockFree: true,
  installerAtWork: false,
  cameOutside: false,
  insidePackage: undefined as string | undefined,
  /** Does the Yakala that is started through Explorer come? */
  comesOutside: true,
  app: undefined as unknown as FakeApp,
  win: undefined as unknown as FakeWindow,
  tray: undefined as unknown as { onQuit(): void; onShow(): void },
  update: undefined as unknown as FakeUpdater,
  ipc: undefined as unknown as { restartOutside(): Promise<void> },
  /** A download is finished. */
  finished: undefined as unknown as (item: { title: string; missingPieces?: number }) => void,
  active: 0,
  answer: 1,
  /** What a click on the last notification does. */
  click: undefined as undefined | (() => void),
  /** Folders that Windows does not have. */
  gone: [] as string[],
  downloadDir: '',
  /** Something a start or a quit does that fails or never ends. */
  trouble: undefined as undefined | 'no manager' | 'manager fails' | 'manager hangs' | 'engine fails' | 'saving fails' | 'clipboard fails'
}))
interface FakeUpdater {
  shutDown(): Promise<void>
  insidePackage: string | undefined
  closing: boolean
  startHidden: boolean
  notify(what: 'offer' | 'installing' | 'installed', version: string): void
  window(): { visible: boolean; focused: boolean; minimized: boolean }
}
type FakeApp = EventEmitter & { quit(): void }
type FakeWindow = EventEmitter & { show: boolean; visible: boolean; minimized: boolean; gone: boolean; webContents: EventEmitter & { sent: Array<[string, unknown]> } }

/** Everything that was not thought of here answers with nothing: new lines in index.ts are no reason to fail. */
const lenient = <T extends object>(known: T): T => new Proxy(known, { get: (t, k) => (k in t ? (t as Record<PropertyKey, unknown>)[k] : k === 'then' ? undefined : () => undefined) })
const event = (): { prevented: boolean; preventDefault(): void } => {
  const e = { prevented: false, preventDefault: () => void (e.prevented = true) }
  return e
}

vi.mock('electron', () => {
  const services = { setProxy: async () => undefined, resolveProxy: async () => 'DIRECT' }
  return {
    get app() {
      return h.app
    },
    BrowserWindow: class {},
    Menu: { setApplicationMenu: () => undefined },
    dialog: {
      showErrorBox: (title: string) => void h.did.push(`box: ${title}`),
      showMessageBox: async () => (h.did.push('asked'), { response: h.answer })
    },
    nativeTheme: new EventEmitter(),
    net: {},
    powerSaveBlocker: { start: () => 1, stop: () => undefined },
    session: { fromPartition: () => services, defaultSession: services },
    shell: {}
  }
})
vi.mock('../../src/main/core/app-update', () => ({
  installerAtWork: () => (h.did.push('is an installer at work?'), h.installerAtWork),
  leaveForInstaller: async (quiet: boolean) => void h.did.push(quiet ? 'leaves' : 'says why, and leaves'),
  relaunch: () => void h.did.push('relaunch'),
  createAppUpdate: (s: { shutDown(): Promise<void>; insidePackage: string | undefined }) => {
    Object.assign(h.update, s)
    return Object.assign(h.update, {
      status: () => ({ phase: h.update.closing ? 'installing' : 'idle' }),
      begin: () => void h.did.push('looks for updates'),
      listLoaded: async () => void h.did.push('what an update paused goes on'),
      windowShown: () => void h.did.push(h.win.visible ? 'update: the window is there' : 'update: nobody sees the window'),
      hide: (what: string) => void h.did.push(`update: ${what} was read`),
      sessionEnds: () => void h.did.push('update: the session ends'),
      dispose: () => void h.did.push('update: called off')
    })
  }
}))
vi.mock('../../src/main/core/start-outside', () => ({
  arrivedOutside: () => h.cameOutside,
  startOutside: async (args: string[]) => (h.did.push(['starts outside', ...args].join(' ')), h.comesOutside)
}))
vi.mock('../../src/main/core/outside', () => ({ packageAround: () => h.insidePackage }))
vi.mock('../../src/main/core/windows', () => ({
  createMainWindow: (o: { show: boolean }) => {
    h.win = Object.assign(new EventEmitter(), {
      show: o.show,
      visible: o.show,
      gone: false,
      isDestroyed: () => h.win.gone,
      isVisible: () => h.win.visible,
      minimized: false,
      isMinimized: () => h.win.minimized,
      isFocused: () => h.win.visible,
      setProgressBar: () => undefined,
      hide: () => void ((h.win.visible = false), h.did.push('window hidden')),
      webContents: Object.assign(new EventEmitter(), {
        sent: [] as Array<[string, unknown]>,
        send: (channel: string, payload: unknown) => void h.win.webContents.sent.push([channel, payload])
      })
    }) as unknown as FakeWindow
    h.did.push(o.show ? 'window' : 'window, hidden')
    return h.win
  },
  revealWindow: () => void ((h.win.visible = true), h.did.push('window to the front'))
}))
vi.mock('../../src/main/core/tray', () => ({
  createTray: (o: typeof h.tray) => {
    h.tray = o
    return lenient({ destroy: () => void h.did.push('tray icon gone') })
  }
}))
vi.mock('../../src/main/core/manager', () => ({
  createDownloadManager: (o: { settings: { get(): { downloadDir: string } } }) => {
    if (h.trouble === 'no manager') throw new Error('x')
    h.downloadDir = o.settings.get().downloadDir
    return lenient({
      init: async () => void h.did.push('list loaded'),
      list: () => [],
      stats: () => ({ active: h.active, queued: 0 }),
      onCompleted: (cb: typeof h.finished) => void (h.finished = cb),
      dispose: () => {
        h.did.push('downloads paused and saved')
        return h.trouble === 'manager fails' ? Promise.reject(new Error('x')) : h.trouble === 'manager hangs' ? new Promise<void>(() => undefined) : Promise.resolve()
      },
      flushSync: () => {
        h.did.push('list saved at once')
        if (h.trouble === 'saving fails') throw new Error('x')
      }
    })
  }
}))
vi.mock('../../src/main/engine', () => ({
  createChromiumFetch: () => fetch,
  createEngine: () => {
    const status = { state: 'ready', components: [], lastUpdateCheck: Date.now() }
    return lenient({
      getStatus: () => status,
      init: async () => status,
      dispose: async () => void h.did.push('engine closed'),
      disposeSync: () => {
        h.did.push('temporary files gone')
        if (h.trouble === 'engine fails') throw new Error('x')
      }
    })
  }
}))
vi.mock('../../src/main/core/api-server', () => ({ startApiServer: async () => lenient({ port: 1, close: async () => void h.did.push('extension server closed') }) }))
vi.mock('../../src/main/core/clipboard', () => ({
  startClipboardWatcher: () => ({
    stop: () => {
      if (h.trouble === 'clipboard fails') throw new Error('x')
    }
  })
}))
vi.mock('../../src/main/core/ipc', () => ({ registerIpc: (deps: typeof h.ipc) => void (h.ipc = deps) }))
vi.mock('../../src/main/core/ai-link', () => ({ createAiLink: () => ({}), installTarget: () => undefined }))
vi.mock('../../src/main/core/browsers', () => ({ detectBrowsers: () => [], defaultBrowserId: () => undefined }))
vi.mock('../../src/main/core/login-item', () => ({ createLoginItem: () => ({ start: () => undefined, apply: () => undefined }), runReg: () => '' }))
vi.mock('../../src/main/core/shortcuts', () => ({ restampShortcuts: () => undefined }))
vi.mock('../../src/main/core/notify', () => ({ notify: (o: { title: string; onClick?(): void }) => void (h.did.push(`notification: ${o.title}`), (h.click = o.onClick)) }))

const { argv } = process
const resourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
let listeners: Array<['uncaughtException' | 'unhandledRejection', NodeJS.UncaughtExceptionListener]> = []
beforeEach(() => {
  h.dir = mkdtempSync(join(tmpdir(), 'yakala-index-'))
  Object.assign(h, { did: [], packaged: true, lockFree: true, installerAtWork: false, cameOutside: false, insidePackage: undefined, comesOutside: true, active: 0, answer: 1, gone: [], downloadDir: '', trouble: undefined })
  h.win = undefined as unknown as FakeWindow
  h.update = { closing: false, startHidden: false } as FakeUpdater
  vi.stubEnv('YAKALA_USER_DATA', undefined)
  Object.defineProperty(process, 'resourcesPath', { value: h.dir, configurable: true })
  const app = Object.assign(new EventEmitter(), {
    isPackaged: true,
    getVersion: () => '1.0.6',
    getAppPath: () => h.dir,
    getLocale: () => 'tr',
    getPath: (name: string) => {
      if (h.gone.includes(name)) throw new Error(`Failed to get '${name}' path`)
      return name === 'userData' ? join(h.dir, 'data') : join(h.dir, name)
    },
    setPath: () => undefined,
    setAppUserModelId: () => undefined,
    whenReady: async () => undefined,
    getApplicationInfoForProtocol: async () => ({ name: '', path: '' }),
    setAsDefaultProtocolClient: () => void h.did.push('yakala:// links open here'),
    requestSingleInstanceLock: () => (h.did.push(h.lockFree ? 'lock' : 'lock: another Yakala has it'), h.lockFree),
    exit: (code: number) => void h.did.push(`exit ${code}`),
    /** What Electron does: before-quit, then the windows; each may say no. */
    quit: () => {
      const e = event()
      app.emit('before-quit', e)
      if (e.prevented) return
      if (h.win && !h.win.gone) {
        const c = event()
        h.win.emit('close', c)
        if (c.prevented) return
        h.win.gone = true
        h.win.emit('closed')
      }
      h.did.push('quit')
    }
  })
  h.app = app
  listeners = []
  const on = process.on.bind(process)
  // index.ts catches what nobody caught, for the whole process: in here that would be the test's errors too.
  vi.spyOn(process, 'on').mockImplementation(((name: string, fn: NodeJS.UncaughtExceptionListener) => {
    if (name === 'uncaughtException' || name === 'unhandledRejection') listeners.push([name, fn])
    return on(name as 'uncaughtException', fn)
  }) as typeof process.on)
})
afterEach(() => {
  for (const [name, fn] of listeners) process.removeListener(name, fn)
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  process.argv = argv
  if (resourcesPath) Object.defineProperty(process, 'resourcesPath', resourcesPath)
  else delete (process as { resourcesPath?: string }).resourcesPath
  rmSync(h.dir, { recursive: true, force: true, maxRetries: 5 })
})

/** Starts the program with these arguments; `until` is the last thing it does by itself (null: it must not get anywhere). */
async function open(args: string[] = [], until: string | null = 'what an update paused goes on'): Promise<void> {
  vi.resetModules()
  process.argv = ['Yakala.exe', ...args]
  ;(h.app as unknown as { isPackaged: boolean }).isPackaged = h.packaged
  await import('../../src/main/index')
  if (until) await expect.poll(() => h.did).toContain(until)
  else await new Promise((r) => setTimeout(r, 100))
}
/** What it did since it was ready. */
async function after(what: () => unknown, until?: string): Promise<string[]> {
  h.did = []
  await what()
  if (until) await expect.poll(() => h.did).toContain(until)
  else await new Promise((r) => setTimeout(r, 50))
  return h.did
}
const LINK = 'yakala://download?url=https%3A%2F%2Fexample.org%2Fvideo'
const STOPPED = ['downloads paused and saved', 'engine closed', 'extension server closed', 'temporary files gone', 'tray icon gone']

describe('it is opened', () => {
  it('for the first time: the installer question, the lock, the window, the list', async () => {
    await open()
    expect(h.did).toEqual(['is an installer at work?', 'lock', 'yakala:// links open here', 'window', 'looks for updates', 'list loaded', 'what an update paused goes on'])
    expect(existsSync(join(h.dir, 'data'))).toBe(true)
    expect(h.update.insidePackage).toBeUndefined()
  })

  it('while another Yakala runs: it ends, and has touched nothing', async () => {
    h.lockFree = false
    await open([], 'quit')
    expect(h.did).toEqual(['is an installer at work?', 'lock: another Yakala has it', 'quit'])
    expect(readdirSync(join(h.dir, 'data'))).toEqual([])
  })

  it('…and the one that runs comes to the front, with the link; not when Windows started the other one', async () => {
    await open()
    expect(await after(() => h.app.emit('second-instance', {}, ['Yakala.exe']))).toEqual(['window to the front'])
    expect(await after(() => h.app.emit('second-instance', {}, ['Yakala.exe', LINK]))).toEqual(['window to the front'])
    expect(await after(() => h.app.emit('second-instance', {}, ['Yakala.exe', '--hidden']))).toEqual([])
  })

  it('by a link: the window gets it when it is there, once', async () => {
    await open([LINK])
    expect(h.did).toContain('window')
    const intents = (): unknown[] => h.win.webContents.sent.filter(([c]) => c.includes('intent')).map(([, p]) => p)
    h.win.webContents.emit('did-finish-load')
    await expect.poll(intents).toHaveLength(1)
    expect(intents()[0]).toMatchObject({ type: 'add', source: 'protocol', request: { url: 'https://example.org/video' } })
    h.win.webContents.emit('did-finish-load') // loaded again
    await new Promise((r) => setTimeout(r, 900))
    expect(intents()).toHaveLength(1)
  })

  it('by Windows at sign-in: without a window', async () => {
    await open(['--hidden'])
    expect(h.did).toContain('window, hidden')
  })

  it('by the installer, after it was hidden: without a window too', async () => {
    h.update.startHidden = true
    await open(['--updated'])
    expect(h.did).toContain('window, hidden')
  })

  it('after an update in the tray: the click on "kuruldu" opens the window with what is new', async () => {
    h.update.startHidden = true
    await open(['--updated'])
    h.win.webContents.emit('did-finish-load')
    const intents = (): unknown[] => h.win.webContents.sent.filter(([c]) => c.includes('intent')).map(([, p]) => p)
    await expect.poll(() => h.did).toContain('update: nobody sees the window')
    h.update.notify('installed', '1.0.7')
    expect(await after(() => h.click?.())).toEqual(['update: news was read', 'window to the front'])
    expect(intents()).toEqual([{ type: 'show', notes: true }])
    // It comes up in another way: the updater hears of it.
    expect(await after(() => (h.win.emit('show'), h.win.emit('restore')))).toEqual(['update: the window is there', 'update: the window is there'])
  })

  it('a minimized window is not in the tray: the updater is told both', async () => {
    await open()
    expect(h.update.window()).toEqual({ visible: true, minimized: false, focused: true })
    h.win.minimized = true
    expect(h.update.window()).toEqual({ visible: false, minimized: true, focused: false })
    Object.assign(h.win, { minimized: false, visible: false })
    expect(h.update.window()).toEqual({ visible: false, minimized: false, focused: false })
  })

  it('the data folder cannot be written: it says so and ends, instead of taking it for another Yakala', async () => {
    writeFileSync(join(h.dir, 'data'), 'a file is in the way')
    await open([], 'exit 1')
    expect(h.did).toEqual(['is an installer at work?', 'box: Yakala açılamadı / Yakala cannot start', 'exit 1'])
  })

  it('Windows’ folders for downloads and the desktop are gone (deleted, on a drive that is away): it opens all the same', async () => {
    h.gone = ['downloads', 'desktop']
    await open()
    expect(h.did).toContain('window')
    expect(h.downloadDir).toBe(join(h.dir, 'home', 'Downloads', 'Yakala'))
  })

  it('the start breaks off before there is anything to see: it says so and ends, instead of holding the lock for ever', async () => {
    h.trouble = 'no manager'
    await open([], 'exit 1')
    expect(h.did).not.toContain('window')
    expect(h.did.slice(-2)).toEqual(['box: Yakala açılamadı / Yakala cannot start', 'exit 1'])
  })
})

describe('it is opened while the installer is at work', () => {
  beforeEach(() => void (h.installerAtWork = true))

  it('by a person: it says why and leaves, with nothing held and nothing written', async () => {
    await open([], null)
    expect(h.did).toEqual(['is an installer at work?', 'says why, and leaves'])
    expect(readdirSync(h.dir)).toEqual([])
  })

  it('by Windows or by a link: it leaves without a word', async () => {
    for (const args of [['--hidden'], [LINK]]) {
      h.did = []
      await open(args, null)
      expect(h.did, args[0]).toEqual(['is an installer at work?', 'leaves'])
    }
  })
})

describe('it is opened inside another app’s package', () => {
  beforeEach(() => void (h.insidePackage = 'Claude_pzs8sxrjxfjjc'))

  it('it starts itself outside, with what it was started with, and this process does nothing more', async () => {
    await open(['--hidden', LINK, '--something'], null)
    expect(h.did).toEqual(['is an installer at work?', 'lock', `starts outside --hidden ${LINK}`])
  })

  it('nobody comes: it goes on where it is, and the updater knows where that is', async () => {
    h.comesOutside = false
    await open()
    expect(h.did.slice(0, 5)).toEqual(['is an installer at work?', 'lock', 'starts outside', 'yakala:// links open here', 'window'])
    expect(h.update.insidePackage).toBe('Claude_pzs8sxrjxfjjc')
  })

  it('it was started this way already, or this is a development build or a test profile: it stays where it is', async () => {
    for (const what of [{ cameOutside: true }, { packaged: false }, {}]) {
      Object.assign(h, { did: [], cameOutside: false, packaged: true }, what)
      if (!Object.keys(what).length) vi.stubEnv('YAKALA_USER_DATA', join(h.dir, 'data'))
      await open()
      expect(h.did, JSON.stringify(what)).not.toContain('starts outside')
    }
  })

  it('the button "Yakala’yı yeniden başlat": everything is saved first, and when nobody comes it starts again as it is', async () => {
    h.comesOutside = false
    await open([LINK])
    expect(await after(() => h.ipc.restartOutside())).toEqual([...STOPPED, 'starts outside', 'relaunch'])
    h.did = []
    await open([LINK])
    h.comesOutside = true
    expect(await after(() => h.ipc.restartOutside())).toEqual([...STOPPED, 'starts outside'])
  })
})

describe('a download is finished', () => {
  it('while nobody looks at the window: a notification, and another one when the site did not have all of the video', async () => {
    await open(['--hidden'])
    expect(await after(() => h.finished({ title: 'Video' }))).toEqual(['notification: İndirme tamamlandı'])
    expect(await after(() => h.finished({ title: 'Video', missingPieces: 2 }))).toEqual(['notification: İndirildi, ama 2 parçası eksik'])
    h.win.visible = true
    expect(await after(() => h.finished({ title: 'Video', missingPieces: 2 }))).toEqual([])
  })
})

describe('it is quit', () => {
  it('from the tray: the update is called off, everything is saved, then it goes', async () => {
    await open()
    expect(await after(() => h.tray.onQuit(), 'quit')).toEqual(['update: called off', ...STOPPED, 'quit'])
  })

  it('while something downloads: only when the person says so', async () => {
    await open()
    h.active = 2
    expect(await after(() => h.tray.onQuit())).toEqual(['window to the front', 'asked'])
    h.answer = 0
    expect(await after(() => h.tray.onQuit(), 'quit')).toEqual(['window to the front', 'asked', 'update: called off', ...STOPPED, 'quit'])
  })

  it('closing the window only hides it', async () => {
    await open()
    const e = event()
    expect(await after(() => h.win.emit('close', e))).toEqual(['window hidden'])
    expect(e.prevented).toBe(true)
  })

  it('whatever fails while it saves, it goes', async () => {
    for (const trouble of ['manager fails', 'engine fails', 'clipboard fails'] as const) {
      await open()
      h.trouble = trouble
      const did = await after(() => h.app.quit(), 'quit')
      expect(did, trouble).toContain('temporary files gone')
      Object.assign(h, { trouble: undefined, did: [] })
    }
  })

  it('a download that does not stop keeps it for six seconds', async () => {
    await open()
    h.trouble = 'manager hangs'
    vi.useFakeTimers()
    h.did = []
    h.app.quit()
    await vi.advanceTimersByTimeAsync(5900)
    expect(h.did).not.toContain('quit')
    await vi.advanceTimersByTimeAsync(200)
    expect(h.did.slice(-3)).toEqual(['temporary files gone', 'tray icon gone', 'quit'])
  })
})

describe('an update closes it', () => {
  it('the updater ends it and nobody else: no quit, no question, and the window is only hidden', async () => {
    await open()
    h.active = 1
    h.update.closing = true
    expect(await after(() => h.tray.onQuit())).toEqual([])
    expect(await after(() => h.app.quit())).toEqual([])
    const e = event()
    expect(await after(() => h.win.emit('close', e))).toEqual(['window hidden'])
    expect(e.prevented).toBe(true)
    // Opening Yakala again shows what it is doing.
    expect(await after(() => h.app.emit('second-instance', {}, ['Yakala.exe']))).toEqual(['window to the front'])
    expect(h.win.gone).toBe(false)
  })

  it('what it stops is stopped once, and the window stays until the end', async () => {
    await open()
    h.update.closing = true
    expect(await after(() => Promise.all([h.update.shutDown(), h.update.shutDown()]))).toEqual(STOPPED)
    const e = event()
    h.win.emit('close', e)
    expect(e.prevented).toBe(true)
    expect(await after(() => h.app.quit())).toEqual([])
  })

  it('it did not come to that (the file was swapped): then everything is as before', async () => {
    await open()
    h.update.closing = true
    h.app.quit()
    h.update.closing = false
    const e = event()
    expect(await after(() => h.win.emit('close', e))).toEqual(['window hidden'])
    expect(await after(() => h.tray.onQuit(), 'quit')).toEqual(['update: called off', ...STOPPED, 'quit'])
  })
})

describe('Windows signs out or shuts down', () => {
  const ends = (): string[] => {
    h.did = []
    for (const name of ['query-session-end', 'session-end']) {
      const e = Object.assign(event(), { reasons: ['shutdown'] })
      h.win.emit(name, e)
      expect(e.prevented, name).toBe(false) // Yakala never delays it
    }
    return h.did
  }
  const SAVED = ['list saved at once', 'update: the session ends', 'list saved at once', 'update: the session ends', 'temporary files gone']

  it('everything that has to be saved is saved when the event returns, also while an update closes Yakala', async () => {
    await open()
    expect(ends()).toEqual(SAVED)
    h.update.closing = true
    expect(ends()).toEqual(SAVED)
    h.trouble = 'manager hangs'
    void h.update.shutDown()
    expect(ends()).toEqual(SAVED)
  })

  it('a list that cannot be saved does not keep the updater from hearing it', async () => {
    await open()
    h.trouble = 'saving fails'
    expect(ends()).toEqual(SAVED)
  })
})
