import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { closeSync, constants, existsSync, openSync, readdirSync } from 'node:fs'
import { chmod, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { createSettingsStore, normalizeProxy, sanitizeSettings, type SettingsStoreOptions } from '../../src/main/core/settings'
import type { SavedFileProblem, SavedFileProblemKind } from '../../src/main/core/store'
import { DEFAULT_SETTINGS, defaultSettingsFor } from '../../src/shared/constants'
import { LANGS, langOf } from '../../src/shared/languages'
import type { Lang, Settings } from '../../src/shared/types'
import type { Logger, SettingsStore } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'

const root = resolve(__dirname, '..', '..', 'test-output', `core-settings-${randomBytes(3).toString('hex')}`)
const defaults: Settings = { ...DEFAULT_SETTINGS, downloadDir: 'C:\\Users\\test\\Downloads\\Yakala' }
let dir: string
let file: string

beforeEach(async () => {
  dir = join(root, randomBytes(3).toString('hex'))
  await mkdir(dir, { recursive: true })
  file = join(dir, 'settings.json')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

const windows = process.platform === 'win32'

/** libuv's UV_FS_O_EXLOCK (fs.constants does not list it): share mode 0, as another program holding the file. */
const EXLOCK = 0x10000000

/** Holds `path` the way another program does (nobody else may read, rename or replace it). Windows only. */
function lockFile(path: string): () => void {
  let fd: number | undefined = openSync(path, constants.O_RDONLY | EXLOCK)
  return () => {
    if (fd !== undefined) closeSync(fd)
    fd = undefined
  }
}

/**
 * Another "program" (a worker thread, so it runs while the synchronous load blocks this thread)
 * holds `path` and lets go after `ms`. Resolves once it holds it; `released` once it let go.
 */
async function holdFor(path: string, ms: number): Promise<{ released: Promise<void> }> {
  const worker = new Worker(
    `const { closeSync, constants, openSync } = require('node:fs')
     const { parentPort, workerData } = require('node:worker_threads')
     const fd = openSync(workerData.path, constants.O_RDONLY | workerData.flag)
     parentPort.postMessage('held')
     setTimeout(() => { closeSync(fd); parentPort.postMessage('released') }, workerData.ms)`,
    { eval: true, workerData: { path, ms, flag: EXLOCK } }
  )
  const next = (): Promise<unknown> => new Promise((r, j) => worker.once('message', r).once('error', j))
  await next()
  return { released: next().then(() => worker.terminate()).then(() => undefined) }
}

/** Kept copies of settings.json of one kind in the test folder (exactly the names the store makes). */
const keptCopies = (kind: 'corrupt' | 'unreadable'): string[] =>
  readdirSync(dir)
    .filter((n) => new RegExp(`^settings\\.json\\.${kind}-\\d{8}-\\d{6}(-\\d+)?$`).test(n))
    .sort()

/** The single kept copy of a kind (the test fails plainly when there is none). */
function onlyKept(kind: 'corrupt' | 'unreadable'): string {
  const copies = keptCopies(kind)
  expect(copies).toHaveLength(1)
  return copies[0]
}

/** Store options with a problem log (the contract does not list onProblem yet, see settings.ts). */
function withProblems(log: Logger = nullLogger): { opts: SettingsStoreOptions; seen: [SavedFileProblemKind, SavedFileProblem][] } {
  const seen: [SavedFileProblemKind, SavedFileProblem][] = []
  return { opts: { filePath: file, defaults, log, onProblem: (kind, detail) => seen.push([kind, detail]) }, seen }
}

/** Load problems are reported on a microtask, once the store is returned. */
const problemsDelivered = (): Promise<void> => new Promise((r) => setImmediate(r))

describe('settings validation', () => {
  it('clamps numbers to their ranges', () => {
    const s = sanitizeSettings({ maxConcurrent: 99, connections: 0, speedLimitKBps: -5, apiPort: 80 }, defaults)
    expect(s).toMatchObject({ maxConcurrent: 10, connections: 1, speedLimitKBps: 0, apiPort: 1024 })
    const t = sanitizeSettings({ maxConcurrent: 0, connections: 64, speedLimitKBps: 1e12, apiPort: 70000 }, defaults)
    expect(t).toMatchObject({ maxConcurrent: 1, connections: 32, speedLimitKBps: 10_000_000, apiPort: 65535 })
    expect(sanitizeSettings({ maxConcurrent: '5', connections: 3.6 }, defaults)).toMatchObject({ maxConcurrent: 5, connections: 4 })
    expect(sanitizeSettings({ maxConcurrent: NaN, connections: 'x' }, defaults)).toMatchObject({ maxConcurrent: 3, connections: 8 })
  })

  it('accepts only known enum values and booleans', () => {
    const s = sanitizeSettings(
      { language: 'fr', theme: 'dark', defaultQuality: 'h4320', container: 'mkv', engineChannel: 'beta', clipboardWatch: 'yes', onboarded: true },
      defaults
    )
    expect(s).toMatchObject({ language: 'tr', theme: 'dark', defaultQuality: 'best', container: 'mkv', engineChannel: 'stable', clipboardWatch: true, onboarded: true })
    expect(sanitizeSettings({ defaultQuality: 'ask', language: 'en' }, defaults)).toMatchObject({ defaultQuality: 'ask', language: 'en' })
    // Every language of the interface (src/shared/languages.ts), written as the app writes it.
    for (const language of ['de', 'es', 'id', 'it', 'pt-BR', 'ru']) expect(sanitizeSettings({ language }, defaults).language).toBe(language)
    expect(sanitizeSettings({ language: 'pt-br' }, defaults).language).toBe('tr')
  })

  it('requires an absolute, non-empty download folder', () => {
    expect(sanitizeSettings({ downloadDir: '' }, defaults).downloadDir).toBe(defaults.downloadDir)
    expect(sanitizeSettings({ downloadDir: 'relative\\dir' }, defaults).downloadDir).toBe(defaults.downloadDir)
    expect(sanitizeSettings({ downloadDir: '  D:\\Videolar\\İndirilenler  ' }, defaults).downloadDir).toBe('D:\\Videolar\\İndirilenler')
  })

  it('validates and normalizes proxies', () => {
    expect(normalizeProxy('')).toBe('')
    expect(normalizeProxy('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080')
    expect(normalizeProxy('  socks5://user:pa%40ss@proxy.local:1080/ ')).toBe('socks5://user:pa%40ss@proxy.local:1080')
    expect(normalizeProxy('http://proxy')).toBe('http://proxy:80')
    expect(normalizeProxy('socks4://h')).toBe('socks4://h:1080')
    expect(normalizeProxy('ftp://h:21')).toBeNull()
    expect(normalizeProxy('http://h:8080/path')).toBeNull()
    expect(normalizeProxy('not a url')).toBeNull()
    // A host Chromium's proxy rules would misread ('=', ';' and ',' are separators there): refused.
    for (const bad of ['http://proxy=8080', 'http://proxy%3Dcorp:8080', 'http://a=b;https=evil:8080', 'socks5://a=b;https=evil:1080', 'http://10.0.0,5:3128']) {
      expect(normalizeProxy(bad), bad).toBeNull()
    }
    expect(normalizeProxy('socks5://my_proxy.lan:1080')).toBe('socks5://my_proxy.lan:1080')
    expect(normalizeProxy('http://[::1]:8080')).toBe('http://[::1]:8080')
    expect(sanitizeSettings({ proxy: 'ftp://x:1' }, { ...defaults, proxy: 'http://a:1' }).proxy).toBe('http://a:1')
  })

  it('deep-merges and validates subtitles', () => {
    const langs = Array.from({ length: 30 }, (_, i) => `l${i}`)
    const s = sanitizeSettings({ subtitles: { enabled: true, langs: [...langs, 5, 'bad lang', 'tr'] } }, defaults)
    expect(s.subtitles.enabled).toBe(true)
    expect(s.subtitles.embed).toBe(defaults.subtitles.embed)
    expect(s.subtitles.langs).toHaveLength(20)
    expect(s.subtitles.langs).not.toContain('bad lang')
  })

  it('drops unknown keys', () => {
    const s = sanitizeSettings({ hacked: true, __proto__: { polluted: 1 } }, defaults) as unknown as Record<string, unknown>
    expect(s.hacked).toBeUndefined()
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})

describe('first-start defaults (defaultSettingsFor)', () => {
  it('subtitles in the interface language and in English; Turkish and English as before 1.0.7', () => {
    expect(defaultSettingsFor('tr')).toEqual(DEFAULT_SETTINGS)
    expect(defaultSettingsFor('en')).toEqual({ ...DEFAULT_SETTINGS, language: 'en' })
    const langs = (lang: Lang): string[] => defaultSettingsFor(lang).subtitles.langs
    expect(langs('de')).toEqual(['de', 'en'])
    expect(langs('es')).toEqual(['es', 'en'])
    expect(langs('id')).toEqual(['id', 'en'])
    expect(langs('it')).toEqual(['it', 'en'])
    expect(langs('ru')).toEqual(['ru', 'en'])
    // Sites mark Brazilian subtitles "pt-BR", YouTube calls its Portuguese "pt".
    expect(langs('pt-BR')).toEqual(['pt-br', 'pt', 'en'])
    // From the language of Windows, as index.ts builds them.
    expect(defaultSettingsFor(langOf('de-AT')).subtitles.langs).toEqual(['de', 'en'])
    expect(defaultSettingsFor(langOf('pt-PT')).subtitles.langs).toEqual(['pt-br', 'pt', 'en'])
    expect(defaultSettingsFor(langOf('fr-FR'))).toEqual({ ...DEFAULT_SETTINGS, language: 'en' })
    for (const lang of LANGS) {
      const d = { ...defaultSettingsFor(lang), downloadDir: defaults.downloadDir }
      // Only the language and its subtitles differ, and the store takes them as they are.
      expect({ ...d, language: 'tr', subtitles: { ...d.subtitles, langs: ['tr', 'en'] } }).toEqual(defaults)
      expect(sanitizeSettings(d, d)).toEqual(d)
      expect(sanitizeSettings({ subtitles: d.subtitles }, defaults).subtitles.langs).toEqual(d.subtitles.langs)
    }
    // A list of its own each time: DEFAULT_SETTINGS stays as it is.
    defaultSettingsFor('de').subtitles.langs.push('fr')
    defaultSettingsFor('tr').subtitles.langs.push('fr')
    expect(defaultSettingsFor('de').subtitles.langs).toEqual(['de', 'en'])
    expect(DEFAULT_SETTINGS.subtitles.langs).toEqual(['tr', 'en'])
  })

  it('a profile without a settings file starts with them and saves them with its first change', async () => {
    const store = createSettingsStore({ filePath: file, defaults: { ...defaultSettingsFor('de'), downloadDir: defaults.downloadDir }, log: nullLogger })
    expect(store.get()).toMatchObject({ language: 'de', subtitles: { enabled: false, langs: ['de', 'en'], embed: true, auto: false } })
    store.update({ theme: 'dark' })
    await store.flush()
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ language: 'de', subtitles: { langs: ['de', 'en'] } })
  })

  it('saved subtitle languages stay: Turkish and English chosen earlier are kept in German, and after a change of language', async () => {
    await writeFile(file, JSON.stringify({ language: 'de', subtitles: { enabled: true, langs: ['tr', 'en'], embed: true, auto: false } }))
    const store = createSettingsStore({ filePath: file, defaults: { ...defaultSettingsFor('de'), downloadDir: defaults.downloadDir }, log: nullLogger })
    expect(store.get()).toMatchObject({ language: 'de', subtitles: { enabled: true, langs: ['tr', 'en'] } })
    store.update({ language: 'ru' })
    expect(store.get().subtitles.langs).toEqual(['tr', 'en'])
  })
})

describe('settings store', () => {
  it('starts from defaults when the file is missing, and that is no problem: nothing is reported or kept', async () => {
    const { opts, seen } = withProblems()
    const store = createSettingsStore(opts)
    expect(store.get()).toEqual(defaults)
    store.update({ theme: 'dark' })
    await store.flush()
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ theme: 'dark' })
    expect(await readdir(dir)).toEqual(['settings.json'])
    await problemsDelivered()
    expect(seen).toEqual([])
  })

  it('load problems are reported once the store is returned, so the listener may already use it', async () => {
    await writeFile(file, '{ broken')
    const seen: [SavedFileProblemKind, Settings['theme'] | undefined][] = []
    const store: SettingsStore = createSettingsStore({
      filePath: file,
      defaults,
      log: nullLogger,
      onProblem: (kind) => seen.push([kind, store.get().theme])
    } as SettingsStoreOptions)
    expect(seen).toEqual([])
    await problemsDelivered()
    expect(seen).toEqual([['corrupt', defaults.theme]])
  })

  it('loads, merges with defaults and clamps what is on disk', async () => {
    await writeFile(file, JSON.stringify({ language: 'en', maxConcurrent: 50, subtitles: { enabled: true } }))
    const store = createSettingsStore({ filePath: file, defaults, log: nullLogger })
    const s = store.get()
    expect(s).toMatchObject({ language: 'en', maxConcurrent: 10, theme: defaults.theme })
    expect(s.subtitles).toEqual({ ...defaults.subtitles, enabled: true })
  })

  it('moves a corrupt file aside under a name with the time, rewrites a valid one, and a later bad start never replaces that copy', async () => {
    await writeFile(file, '{ this is not json')
    const { opts, seen } = withProblems()
    const store = createSettingsStore(opts)
    expect(store.get()).toEqual(defaults)
    const first = onlyKept('corrupt')
    expect(await readFile(join(dir, first), 'utf8')).toBe('{ this is not json')
    await store.flush()
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(defaults)
    await problemsDelivered()
    expect(seen).toEqual([['corrupt', { file, backup: join(dir, first) }]])

    // the next start meets another bad file (valid JSON, but not an object)
    await writeFile(file, '[]')
    expect(createSettingsStore({ filePath: file, defaults, log: nullLogger }).get()).toEqual(defaults)
    expect(keptCopies('corrupt')).toHaveLength(2)
    expect(await readFile(join(dir, first), 'utf8')).toBe('{ this is not json')
    expect(existsSync(`${file}.bak`)).toBe(false)
  })

  it('keeps the newest 5 corrupt copies and touches nothing else', async () => {
    for (let d = 1; d <= 6; d++) await writeFile(join(dir, `settings.json.corrupt-2024010${d}-120000`), `${d}`)
    await writeFile(join(dir, 'settings.json.bak'), 'eski yedek')
    await writeFile(join(dir, 'downloads.json.corrupt-20240101-120000'), 'liste')
    await writeFile(file, '{')
    createSettingsStore({ filePath: file, defaults, log: nullLogger })
    const left = keptCopies('corrupt')
    expect(left).toHaveLength(5)
    expect(left.slice(0, 4)).toEqual(['settings.json.corrupt-20240103-120000', 'settings.json.corrupt-20240104-120000', 'settings.json.corrupt-20240105-120000', 'settings.json.corrupt-20240106-120000'])
    expect(await readFile(join(dir, 'settings.json.bak'), 'utf8')).toBe('eski yedek')
    expect(await readFile(join(dir, 'downloads.json.corrupt-20240101-120000'), 'utf8')).toBe('liste')
  })

  it('the corrupt copy just made always stays, even when the clock was set back (older copies then have later times)', async () => {
    for (let d = 1; d <= 5; d++) await writeFile(join(dir, `settings.json.corrupt-2099010${d}-120000`), `${d}`)
    await writeFile(file, '{')
    expect(createSettingsStore({ filePath: file, defaults, log: nullLogger }).get()).toEqual(defaults)
    const left = keptCopies('corrupt')
    expect(left).toHaveLength(5)
    expect((await Promise.all(left.map((n) => readFile(join(dir, n), 'utf8')))).sort()).toEqual(['2', '3', '4', '5', '{'])
  })

  it.runIf(windows)('settings another program holds for a moment at start are still loaded', async () => {
    await writeFile(file, JSON.stringify({ language: 'en', onboarded: true, apiPort: 48555, maxConcurrent: 6 }))
    const { released } = await holdFor(file, 300)
    const { opts, seen } = withProblems()
    const store = createSettingsStore(opts) // blocks while it tries again
    await released
    expect(store.get()).toMatchObject({ language: 'en', onboarded: true, apiPort: 48555, maxConcurrent: 6 })
    await problemsDelivered()
    expect(seen).toEqual([])
  })

  it.runIf(windows)('settings that cannot be read at start are never replaced by the defaults: they are moved aside first', async () => {
    const mine = JSON.stringify({ language: 'en', onboarded: true, downloadDir: 'D:\\Videolar', apiPort: 48555 }, null, 2)
    await writeFile(file, mine)
    const { opts, seen } = withProblems()
    const unlock = lockFile(file)
    let store: ReturnType<typeof createSettingsStore>
    try {
      store = createSettingsStore(opts) // still held after every try: the app has to run on the defaults
    } finally {
      unlock()
    }
    expect(store.get()).toEqual(defaults)
    await problemsDelivered()
    expect(seen).toEqual([['unreadable', expect.objectContaining({ file, code: 'EBUSY' })]])

    // the other program let go; the user goes through the first-run screen again and changes a setting
    store.update({ onboarded: true, theme: 'light' })
    await store.flush()
    const aside = onlyKept('unreadable')
    expect(await readFile(join(dir, aside), 'utf8')).toBe(mine)
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ onboarded: true, theme: 'light' })
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'moved-aside'])
    expect(seen[1][1]).toEqual({ file, backup: join(dir, aside) })
  })

  it.runIf(windows)('nothing is saved over them while they are still held; the flush at quit saves once they are free', async () => {
    const mine = JSON.stringify({ language: 'en', onboarded: true })
    await writeFile(file, mine)
    const { opts, seen } = withProblems()
    const unlock = lockFile(file)
    let store: ReturnType<typeof createSettingsStore>
    try {
      store = createSettingsStore(opts)
      store.update({ theme: 'dark' })
      await store.flush()
    } finally {
      unlock()
    }
    expect(await readFile(file, 'utf8')).toBe(mine)
    await store.flush()
    const aside = onlyKept('unreadable')
    expect(await readFile(join(dir, aside), 'utf8')).toBe(mine)
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ theme: 'dark' })
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed', 'moved-aside'])
  })

  it('saves over a read-only settings file (attribute R, e.g. a profile copied back from a backup)', async () => {
    await writeFile(file, JSON.stringify({ maxConcurrent: 2, onboarded: true }))
    await chmod(file, 0o444)
    const { opts, seen } = withProblems()
    const store = createSettingsStore(opts)
    expect(store.get()).toMatchObject({ maxConcurrent: 2, onboarded: true })
    store.update({ maxConcurrent: 7, defaultQuality: 'compat-best' })
    await store.flush()
    expect(createSettingsStore({ filePath: file, defaults, log: nullLogger }).get()).toMatchObject({ maxConcurrent: 7, defaultQuality: 'compat-best', onboarded: true })
    expect(seen).toEqual([])
  })

  it('a failed save is logged, reported once, and tried again by the next flush', async () => {
    const blocker = join(dir, 'bir-dosya')
    await writeFile(blocker, 'a file where the folder should be')
    const lines: string[] = []
    const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: (...a) => lines.push(a.map(String).join(' ')), child: () => log }
    const seen: [SavedFileProblemKind, SavedFileProblem][] = []
    const target = join(blocker, 'settings.json')
    const opts: SettingsStoreOptions = { filePath: target, defaults, log, onProblem: (kind, detail) => seen.push([kind, detail]) }
    const store = createSettingsStore(opts)
    store.update({ theme: 'dark' })
    await store.flush()
    await store.flush() // the flush at quit tries again
    expect(lines.filter((l) => l.startsWith('failed to save settings'))).toHaveLength(2)
    expect(seen).toEqual([['save-failed', expect.objectContaining({ file: target })]])
    // the folder can be made now: the next flush saves what is pending
    await rm(blocker)
    await store.flush()
    expect(JSON.parse(await readFile(target, 'utf8'))).toMatchObject({ theme: 'dark' })

    // a new failure after that save is a new streak: reported again
    await rm(blocker, { recursive: true })
    await writeFile(blocker, 'a file where the folder should be')
    store.update({ theme: 'light' })
    await store.flush()
    expect(seen.map(([kind]) => kind)).toEqual(['save-failed', 'save-failed'])
    await rm(blocker)
    await store.flush()
    expect(JSON.parse(await readFile(target, 'utf8'))).toMatchObject({ theme: 'light' })
  })

  it('persists atomically with a debounce and flush()', async () => {
    const store = createSettingsStore({ filePath: file, defaults, log: nullLogger })
    for (let i = 1; i <= 5; i++) store.update({ maxConcurrent: i })
    expect(existsSync(file)).toBe(false) // debounced
    // Polled, not a fixed sleep: under load the debounced save can take longer than its 300 ms.
    const savedMax = (): Promise<unknown> => readFile(file, 'utf8').then((t) => (JSON.parse(t) as Settings).maxConcurrent, () => undefined)
    await expect.poll(savedMax, { timeout: 5000, interval: 20 }).toBe(5)
    store.update({ theme: 'light', speedLimitKBps: 2048 })
    await store.flush()
    const saved = JSON.parse(await readFile(file, 'utf8')) as Settings
    expect(saved).toEqual(store.get())
    expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([])
    // A new store sees the persisted values.
    expect(createSettingsStore({ filePath: file, defaults, log: nullLogger }).get()).toMatchObject({ theme: 'light', speedLimitKBps: 2048 })
  })

  it('update() validates, returns the new object and fires onChange only on real changes', async () => {
    const store = createSettingsStore({ filePath: file, defaults, log: nullLogger })
    const events: [Settings, Settings][] = []
    const off = store.onChange((next, prev) => events.push([next, prev]))
    const next = store.update({ connections: 100, language: 'en' })
    expect(next).toMatchObject({ connections: 32, language: 'en' })
    expect(events).toHaveLength(1)
    expect(events[0][0].connections).toBe(32)
    expect(events[0][1].connections).toBe(8)
    store.update({ connections: 32 })
    store.update({ language: 'xx' as Settings['language'] })
    store.update({ subtitles: { ...next.subtitles } })
    expect(events).toHaveLength(1)
    store.update({ subtitles: { ...next.subtitles, langs: ['tr'] } })
    expect(events).toHaveLength(2)
    expect(events[1][0].subtitles.langs).toEqual(['tr'])
    off()
    store.update({ connections: 4 })
    expect(events).toHaveLength(2)
    await store.flush()
  })

  it('hands out copies', () => {
    const store = createSettingsStore({ filePath: file, defaults, log: nullLogger })
    const s = store.get()
    s.maxConcurrent = 9
    s.subtitles.langs.push('xx')
    expect(store.get().maxConcurrent).toBe(defaults.maxConcurrent)
    expect(store.get().subtitles.langs).toEqual(defaults.subtitles.langs)
  })
})
