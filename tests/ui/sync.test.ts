import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import type {
  AppInfo,
  ClipboardHit,
  DownloadItem,
  EngineStatus,
  ExtensionStatus,
  ExternalIntent,
  ManagerStats,
  Settings,
  YakalaAPI
} from '../../src/shared/types'
import { makeItem } from './helpers'

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void }
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

type Channel = 'items' | 'removed' | 'stats' | 'settings' | 'engine' | 'extension' | 'clipboard' | 'intent'

function fakeApi() {
  const listeners = new Map<Channel, Set<(p: unknown) => void>>()
  const on =
    <T,>(ch: Channel) =>
    (cb: (p: T) => void) => {
      const set = listeners.get(ch) ?? new Set()
      set.add(cb as (p: unknown) => void)
      listeners.set(ch, set)
      return () => set.delete(cb as (p: unknown) => void)
    }
  const d = {
    list: deferred<DownloadItem[]>(),
    stats: deferred<ManagerStats>(),
    settings: deferred<Settings>(),
    engine: deferred<EngineStatus>(),
    extension: deferred<ExtensionStatus>(),
    appInfo: deferred<AppInfo>()
  }
  const noop = vi.fn(async () => undefined)
  const api = {
    list: () => d.list.promise,
    stats: () => d.stats.promise,
    getSettings: () => d.settings.promise,
    getEngineStatus: () => d.engine.promise,
    getExtensionStatus: () => d.extension.promise,
    getAppInfo: () => d.appInfo.promise,
    onItems: on<DownloadItem[]>('items'),
    onItemsRemoved: on<string[]>('removed'),
    onStats: on<ManagerStats>('stats'),
    onSettings: on<Settings>('settings'),
    onEngineStatus: on<EngineStatus>('engine'),
    onExtensionStatus: on<ExtensionStatus>('extension'),
    onClipboard: on<ClipboardHit>('clipboard'),
    onIntent: on<ExternalIntent>('intent'),
    probe: noop,
    add: noop,
    pause: noop,
    resume: noop,
    cancel: noop,
    retry: noop,
    remove: noop,
    pauseAll: noop,
    resumeAll: noop,
    clearFinished: noop,
    openFile: noop,
    showInFolder: noop,
    openPath: noop,
    chooseDirectory: noop,
    openExternal: noop,
    updateSettings: noop,
    updateEngine: noop,
    openExtensionsPage: noop,
    showExtensionFolder: noop,
    readClipboardUrl: noop
  } as unknown as YakalaAPI
  const emit = (ch: Channel, payload: unknown): void => listeners.get(ch)?.forEach((cb) => cb(payload))
  const stats: ManagerStats = { active: 0, queued: 0, paused: 0, completed: 0, failed: 0, speed: 0 }
  const resolveAll = (over: Partial<{ list: DownloadItem[]; settings: Settings; engine: EngineStatus }> = {}): void => {
    d.list.resolve(over.list ?? [])
    d.stats.resolve(stats)
    d.settings.resolve(over.settings ?? { ...DEFAULT_SETTINGS, downloadDir: 'C:\\D', onboarded: true })
    d.engine.resolve(over.engine ?? { state: 'ready', components: [] })
    d.extension.resolve({ connected: false })
    d.appInfo.resolve({ name: 'Yakala', version: '1.0.0', platform: 'win32', isPackaged: false, apiPort: 1, extensionId: 'x', extensionPath: 'C:\\e', userDataPath: 'C:\\u', browsers: [] })
  }
  return { api, d, emit, resolveAll }
}

async function load() {
  vi.resetModules()
  const sync = await import('../../src/renderer/src/state/sync')
  const data = await import('../../src/renderer/src/state/data')
  const ui = await import('../../src/renderer/src/state/ui')
  const toasts = await import('../../src/renderer/src/state/toasts')
  return { sync, data, ui, toasts }
}

beforeEach(() => {
  vi.useRealTimers()
})

describe('startSync', () => {
  it('keeps an engine status event that arrives while the initial replies are in flight', async () => {
    const { sync, data } = await load()
    const f = fakeApi()
    const done = sync.startSync(f.api)
    f.d.engine.resolve({ state: 'checking', components: [] })
    f.emit('engine', { state: 'ready', components: [{ name: 'yt-dlp', ok: true, version: '2026.11.04' }] })
    f.d.list.resolve([])
    f.d.stats.resolve({ active: 0, queued: 0, paused: 0, completed: 0, failed: 0, speed: 0 })
    f.d.settings.resolve({ ...DEFAULT_SETTINGS, onboarded: true })
    f.d.extension.resolve({ connected: false })
    f.d.appInfo.resolve({ name: 'Yakala', version: '1', platform: 'win32', isPackaged: false, apiPort: 1, extensionId: 'x', extensionPath: 'e', userDataPath: 'u', browsers: [] })
    await done
    expect(data.useData.getState().ready).toBe(true)
    expect(data.useData.getState().engine?.state).toBe('ready')
  })

  it('merges items from events with the initial list and drops items removed meanwhile', async () => {
    const { sync, data } = await load()
    const f = fakeApi()
    const done = sync.startSync(f.api)
    f.emit('items', [makeItem({ id: 'a', status: 'downloading', updatedAt: 500 })])
    f.emit('removed', ['gone'])
    f.resolveAll({ list: [makeItem({ id: 'a', status: 'queued', updatedAt: 100 }), makeItem({ id: 'gone' }), makeItem({ id: 'b' })] })
    await done
    const items = data.useData.getState().items
    expect(items.get('a')?.status).toBe('downloading')
    expect(items.has('gone')).toBe(false)
    expect(items.has('b')).toBe(true)
  })

  it('announces completions and failures only after boot, without retry for DRM', async () => {
    const { sync, toasts } = await load()
    const f = fakeApi()
    const done = sync.startSync(f.api)
    f.emit('items', [makeItem({ id: 'early', status: 'completed' })])
    f.resolveAll({ list: [makeItem({ id: 'x', status: 'merging', updatedAt: 1 }), makeItem({ id: 'y', status: 'downloading', updatedAt: 1 })] })
    await done
    expect(toasts.useToasts.getState().toasts).toHaveLength(0)
    f.emit('items', [makeItem({ id: 'x', status: 'completed', title: 'Bitti', updatedAt: 2 })])
    f.emit('items', [makeItem({ id: 'y', status: 'failed', updatedAt: 2, error: { code: 'drm', message: 'drm' } })])
    const list = toasts.useToasts.getState().toasts
    expect(list.map((t) => t.title)).toEqual(['İndirme tamamlandı', 'Bu video DRM korumalı; indirilemez.'])
    expect(list[0].actions?.map((a) => a.label)).toEqual(['Aç', 'Klasörde göster'])
    expect(list[1].actions?.map((a) => a.label)).toEqual(['Ayrıntılar'])
  })

  it('a finished video that lacks pieces is not announced like a whole one, also when several finish together', async () => {
    const { sync, ui, toasts } = await load()
    const f = fakeApi()
    const done = sync.startSync(f.api)
    f.resolveAll({ list: ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => makeItem({ id, status: 'merging', updatedAt: 1 })) })
    await done
    const finished = (id: string, missingPieces?: number): DownloadItem => makeItem({ id, status: 'completed', title: `Video ${id}`, thumbnail: 'data:,', updatedAt: 2, missingPieces })
    const last = (): ReturnType<typeof toasts.useToasts.getState>['toasts'][number] => toasts.useToasts.getState().toasts.at(-1)!

    f.emit('items', [finished('a')])
    expect(last()).toMatchObject({ tone: 'success', title: 'İndirme tamamlandı', description: 'Video a', image: 'data:,', duration: 7000 })
    f.emit('items', [finished('b', 2)])
    expect(last()).toMatchObject({ tone: 'warning', title: 'İndirildi, ama 2 parçası eksik', description: 'Video b', duration: 8000 })
    // Its picture would take the place of the triangle.
    expect(last().image).toBeUndefined()
    expect(last().actions?.map((a) => a.label)).toEqual(['Aç', 'Klasörde göster', 'Ayrıntılar'])
    last().actions![2].onClick()
    expect(ui.useUi.getState().detailsId).toBe('b')

    f.emit('items', [finished('c'), finished('d')])
    expect(last()).toMatchObject({ tone: 'success', title: 'İndirme tamamlandı', description: '2 öğe', duration: 4500 })
    f.emit('items', [finished('e', 5), finished('f'), finished('g')])
    expect(last()).toMatchObject({ tone: 'warning', title: 'İndirildi, ama 1 tanesinin parçaları eksik', description: '3 öğe', duration: 8000 })
  })

  it('"Ayrıntılar" of a message does nothing once its row is removed or runs again: the window would wait for a dialog that is not there', async () => {
    const { sync, ui, toasts } = await load()
    const f = fakeApi()
    const done = sync.startSync(f.api)
    f.resolveAll({ list: ['a', 'b', 'c'].map((id) => makeItem({ id, status: 'downloading', updatedAt: 1 })) })
    await done
    const error = { code: 'not-found', message: 'x' } as const
    f.emit('items', [makeItem({ id: 'a', status: 'failed', updatedAt: 2, error })])
    f.emit('items', [makeItem({ id: 'b', status: 'completed', updatedAt: 2, missingPieces: 1 })])
    f.emit('items', [makeItem({ id: 'c', status: 'failed', updatedAt: 2, error })])
    const details = toasts.useToasts.getState().toasts.map((x) => x.actions!.find((a) => a.label === 'Ayrıntılar')!)
    expect(details).toHaveLength(3)
    for (const [i, id] of ['a', 'b', 'c'].entries()) {
      details[i].onClick()
      expect(ui.useUi.getState().detailsId).toBe(id)
      ui.ui.showDetails(null)
      if (id === 'c') f.emit('items', [makeItem({ id, status: 'queued', updatedAt: 3 })])
      else f.emit('removed', [id])
      details[i].onClick()
      expect(ui.useUi.getState().detailsId, id).toBeNull()
    }
  })

  it('opens the add dialog for intents and switches views', async () => {
    const { sync, ui } = await load()
    const f = fakeApi()
    const done = sync.startSync(f.api)
    f.resolveAll()
    await done
    f.emit('intent', { type: 'add', request: { url: 'https://youtu.be/x', pageUrl: 'https://youtu.be/x' }, autoProbe: true, source: 'extension' })
    expect(ui.useUi.getState().add).toMatchObject({ source: 'extension', autoProbe: true, request: { url: 'https://youtu.be/x' } })
    f.emit('intent', { type: 'add', request: { url: 'javascript:alert(1)' }, autoProbe: true, source: 'extension' })
    expect(ui.useUi.getState().add?.request.url).toBe('https://youtu.be/x')
    f.emit('intent', { type: 'show', view: 'settings' })
    expect(ui.useUi.getState().view).toBe('settings')
  })

  it('shows one clipboard suggestion per link, only when clipboard watching is on', async () => {
    const { sync, data, toasts } = await load()
    const f = fakeApi()
    const done = sync.startSync(f.api)
    f.resolveAll({ settings: { ...DEFAULT_SETTINGS, clipboardWatch: false, onboarded: true } })
    await done
    f.emit('clipboard', { url: 'https://youtu.be/a', at: 1 })
    expect(toasts.useToasts.getState().toasts).toHaveLength(0)
    data.useData.setState({ settings: { ...data.useData.getState().settings, clipboardWatch: true } })
    f.emit('clipboard', { url: 'https://youtu.be/a', at: 2 })
    f.emit('clipboard', { url: 'https://youtu.be/a', at: 3 })
    f.emit('clipboard', { url: 'not a url', at: 4 })
    const list = toasts.useToasts.getState().toasts
    expect(list).toHaveLength(1)
    expect(list[0].tone).toBe('clipboard')
    expect(list[0].description).toBe('youtu.be/a')
  })

  it('opens onboarding when the app has not been onboarded', async () => {
    const { sync, ui } = await load()
    const f = fakeApi()
    const done = sync.startSync(f.api)
    f.resolveAll({ settings: { ...DEFAULT_SETTINGS, onboarded: false } })
    await done
    expect(ui.useUi.getState().onboardingOpen).toBe(true)
  })

  it('still becomes ready when some initial calls fail', async () => {
    const { sync, data } = await load()
    const f = fakeApi()
    const api = { ...f.api, getAppInfo: () => Promise.reject(new Error('boom')), getEngineStatus: () => Promise.reject(new Error('nope')) } as YakalaAPI
    const done = sync.startSync(api)
    f.resolveAll()
    await done
    expect(data.useData.getState().ready).toBe(true)
    expect(data.useData.getState().appInfo).toBeNull()
  })
})
