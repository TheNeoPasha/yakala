/**
 * A saved file that this session could not load must never be written over, even where writing in
 * its place would work: it is moved aside first, and nothing is written while that move fails.
 * The file system is real except for the refusals set below (a read refused with a given code, a
 * move refused or found busy once, a full disk, a read-only target refused the way Windows does),
 * which a real lock cannot give separately from a refused write, nor at a chosen moment.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { DownloadItem } from '../../src/shared/types'
import type { SavedFileProblem, SavedFileProblemKind } from '../../src/main/core/store'
import type { SettingsStoreOptions } from '../../src/main/core/settings'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import { nullLogger } from '../../src/main/util/logger'

/** Paths whose next reads fail with `code`, `times` more times (Infinity: until cleared). */
const readFails = new Map<string, { code: string; times: number }>()
let reads = 0
/** Paths whose moves (renames away from them) fail with EPERM. */
const refuseMove = new Set<string>()
/** Paths whose next move fails once with EBUSY (another program held them a moment longer); `onBusy` is told. */
const busyOnce = new Set<string>()
let onBusy: (() => void) | undefined
/** The disk is full: no temp file (the new content of a save) can be written. */
let diskFull = false
/** Called once, when the async save is about to clear a read-only attribute (before it does). */
let onClearReadOnly: (() => void) | undefined

const fsError = (code: string, what: string): Error => Object.assign(new Error(`${code}: ${what}`), { code })

function readRefusal(path: string): Error | undefined {
  const fail = readFails.get(path)
  if (!fail || fail.times <= 0) return undefined
  fail.times--
  reads++
  return fsError(fail.code, `refused, open '${path}'`)
}

/** The refusal (if any) for a rename of `from` onto `to`; `readOnly` tells whether `to` is a read-only file. */
function renameRefusal(from: string, to: string, readOnly: (path: string) => boolean): Error | undefined {
  if (refuseMove.has(from)) return fsError('EPERM', `operation not permitted, rename '${from}' -> '${to}'`)
  if (busyOnce.delete(from)) {
    onBusy?.()
    return fsError('EBUSY', `resource busy or locked, rename '${from}' -> '${to}'`)
  }
  // Windows refuses to replace a read-only file; POSIX would not, so it is refused the same way everywhere.
  if (readOnly(to)) return fsError('EPERM', `operation not permitted, rename '${from}' -> '${to}'`)
  return undefined
}

const tempWrite = (path: unknown): Error | undefined =>
  diskFull && String(path).endsWith('.tmp') ? fsError('ENOSPC', `no space left on device, write '${String(path)}'`) : undefined

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const { statSync } = await vi.importActual<typeof import('node:fs')>('node:fs')
  const readOnly = (path: string): boolean => {
    try {
      const st = statSync(path)
      return st.isFile() && (st.mode & 0o200) === 0
    } catch {
      return false
    }
  }
  const readFile = real.readFile as (...args: unknown[]) => Promise<unknown>
  const writeFile = real.writeFile as (...args: unknown[]) => Promise<void>
  return {
    ...real,
    readFile: async (path: unknown, ...rest: unknown[]): Promise<unknown> => {
      const refusal = readRefusal(String(path))
      if (refusal) throw refusal
      return readFile(path, ...rest)
    },
    writeFile: async (path: unknown, ...rest: unknown[]): Promise<void> => {
      const refusal = tempWrite(path)
      if (refusal) throw refusal
      return writeFile(path, ...rest)
    },
    rename: async (from: string, to: string): Promise<void> => {
      const refusal = renameRefusal(String(from), String(to), readOnly)
      if (refusal) throw refusal
      return real.rename(from, to)
    },
    chmod: async (path: string, mode: number): Promise<void> => {
      const hook = onClearReadOnly
      onClearReadOnly = undefined
      hook?.()
      return real.chmod(path, mode)
    }
  }
})

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const readOnly = (path: string): boolean => {
    try {
      const st = real.statSync(path)
      return st.isFile() && (st.mode & 0o200) === 0
    } catch {
      return false
    }
  }
  const readFileSync = real.readFileSync as (...args: unknown[]) => unknown
  const writeFileSync = real.writeFileSync as (...args: unknown[]) => void
  return {
    ...real,
    readFileSync: (path: unknown, ...rest: unknown[]): unknown => {
      const refusal = readRefusal(String(path))
      if (refusal) throw refusal
      return readFileSync(path, ...rest)
    },
    writeFileSync: (path: unknown, ...rest: unknown[]): void => {
      const refusal = tempWrite(path)
      if (refusal) throw refusal
      writeFileSync(path, ...rest)
    },
    renameSync: (from: string, to: string): void => {
      const refusal = renameRefusal(String(from), String(to), readOnly)
      if (refusal) throw refusal
      real.renameSync(from, to)
    }
  }
})

const { createDownloadStore, READ_RETRY_MS } = await import('../../src/main/core/store')
const { createSettingsStore } = await import('../../src/main/core/settings')

type Problems = [SavedFileProblemKind, SavedFileProblem][]

const root = resolve(__dirname, '..', '..', 'test-output', `core-guard-${randomBytes(3).toString('hex')}`)
let dir: string
let file: string

beforeEach(async () => {
  dir = join(root, randomBytes(3).toString('hex'))
  await mkdir(dir, { recursive: true })
  file = join(dir, 'downloads.json')
  readFails.clear()
  reads = 0
  refuseMove.clear()
  busyOnce.clear()
  onBusy = undefined
  diskFull = false
  onClearReadOnly = undefined
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

function item(id: string): DownloadItem {
  return {
    id,
    kind: 'file',
    status: 'completed',
    request: { url: `https://example.com/${id}.zip`, source: 'app', kind: 'file', qualityId: 'file' },
    title: `Dosya ${id}`,
    outputDir: 'C:\\Users\\test\\Downloads\\Yakala',
    progress: { downloadedBytes: 1000, totalBytes: 1000 },
    createdAt: 1000,
    updatedAt: 2000
  }
}

const list = (...ids: string[]): string => JSON.stringify({ version: 1, items: ids.map(item) })

/** The kept copies of `name` of a kind in the test folder. */
const keptCopies = (name: string, kind: 'corrupt' | 'unreadable'): string[] => readdirSync(dir).filter((n) => n.startsWith(`${name}.${kind}-`))

/** The single kept copy of `name` of a kind (the test fails plainly when there is none). */
function onlyKept(name: string, kind: 'corrupt' | 'unreadable'): string {
  const copies = keptCopies(name, kind)
  expect(copies).toHaveLength(1)
  return copies[0]
}

const idsOnDisk = (): string[] => (JSON.parse(readFileSync(file, 'utf8')) as { items: DownloadItem[] }).items.map((i) => i.id)

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** EIO (a disk or network error) is not one of the refusals that pass with time: it is not read again. */
const unreadableOnce = (path: string): void => {
  readFails.set(path, { code: 'EIO', times: 1 })
}

describe('download list that this session could not load', () => {
  it('is read again a few times, then kept: never written over while it cannot be moved aside', async () => {
    const old = list('eski')
    await writeFile(file, old)
    readFails.set(file, { code: 'EPERM', times: Infinity })
    refuseMove.add(file)
    const seen: Problems = []
    const entries = [{ item: item('yeni'), rev: 1 }]
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, onProblem: (k, d) => seen.push([k, d]) })
    expect(await store.load()).toEqual([])
    expect(reads).toBe(1 + READ_RETRY_MS.length)
    expect(seen).toEqual([['unreadable', { file, code: 'EPERM', error: expect.stringContaining('EPERM') }]])
    readFails.clear() // only the store's view: it could not load the list

    // writing in its place would work here, but the list may not be moved away: nothing is written
    store.markDirty(true)
    await store.flush()
    store.markDirty(true)
    await store.flush()
    store.markDirty(true)
    store.flushSync()
    expect(readFileSync(file, 'utf8')).toBe(old)
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed'])
    expect(readdirSync(dir)).toEqual(['downloads.json']) // no temp file is left behind either

    // once it can be moved, the next save keeps it first
    refuseMove.clear()
    store.markDirty(true)
    await store.flush()
    const aside = onlyKept('downloads.json', 'unreadable')
    expect(await readFile(join(dir, aside), 'utf8')).toBe(old)
    expect(idsOnDisk()).toEqual(['yeni'])
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed', 'moved-aside'])
    await store.close()
  })

  it('a read refused for a moment (EBUSY, EPERM, EACCES, EAGAIN) is tried again; any other refusal is not', async () => {
    await writeFile(file, list('a', 'b'))
    for (const code of ['EBUSY', 'EPERM', 'EACCES', 'EAGAIN']) {
      readFails.set(file, { code, times: 2 })
      reads = 0
      const seen: Problems = []
      const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => [], onProblem: (k, d) => seen.push([k, d]) })
      expect((await store.load()).map((i) => i.id), code).toEqual(['a', 'b'])
      expect(reads, code).toBe(2)
      expect(seen, code).toEqual([])
    }
    unreadableOnce(file)
    reads = 0
    const seen: Problems = []
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => [], onProblem: (k, d) => seen.push([k, d]) })
    expect(await store.load()).toEqual([])
    expect(reads).toBe(1)
    expect(seen).toEqual([['unreadable', expect.objectContaining({ file, code: 'EIO' })]])
  })

  it('is never deleted: after six starts that could not read the list, every list is still kept, the first one too', async () => {
    // e.g. a backup or sync program that holds the file at every start
    const original = JSON.stringify({ version: 1, items: Array.from({ length: 50 }, (_, i) => item(`eski-${i}`)) })
    await writeFile(file, original)
    const lists = [original]
    for (let start = 1; start <= 6; start++) {
      unreadableOnce(file)
      const entries = [{ item: item(`oturum-${start}`), rev: 1 }]
      const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries })
      expect(await store.load()).toEqual([])
      store.markDirty(true)
      await store.close() // the first save moves the list it could not load aside
      lists.push(readFileSync(file, 'utf8'))
    }
    const kept = keptCopies('downloads.json', 'unreadable')
    expect(kept).toHaveLength(6)
    expect(kept.map((n) => readFileSync(join(dir, n), 'utf8')).sort()).toEqual(lists.slice(0, 6).sort())
    expect(idsOnDisk()).toEqual(['oturum-6'])
  })

  it('a save that fails (disk full) leaves it where it is: it is moved aside only once the new list is on disk', async () => {
    const old = list('eski-1', 'eski-2')
    await writeFile(file, old)
    unreadableOnce(file)
    const seen: Problems = []
    const entries = [{ item: item('yeni'), rev: 1 }]
    const store = createDownloadStore({
      filePath: file,
      log: nullLogger,
      entries: () => entries,
      debounceMs: 60_000,
      progressDebounceMs: 60_000,
      onProblem: (k, d) => seen.push([k, d])
    })
    expect(await store.load()).toEqual([])
    diskFull = true
    store.markDirty(true)
    await store.flush()
    expect(readFileSync(file, 'utf8')).toBe(old)
    store.markDirty(true)
    store.flushSync() // a Windows session end, the disk still full
    expect(readFileSync(file, 'utf8')).toBe(old)
    expect(readdirSync(dir)).toEqual(['downloads.json']) // nothing moved, no temp file left
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed'])
    expect(seen[1][1]).toMatchObject({ file, code: 'ENOSPC' })

    // the app ends here: the next start finds the list where it was, and loads it
    const next = createDownloadStore({ filePath: file, log: nullLogger, entries: () => [] })
    expect((await next.load()).map((i) => i.id)).toEqual(['eski-1', 'eski-2'])

    // or the session goes on and the disk has room again: the list is kept, then the new one written
    diskFull = false
    await store.flush()
    const aside = onlyKept('downloads.json', 'unreadable')
    expect(readFileSync(join(dir, aside), 'utf8')).toBe(old)
    expect(idsOnDisk()).toEqual(['yeni'])
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed', 'moved-aside'])
    await store.close()
  })

  it('one that is gone before the first save (deleted, or taken away by hand) leaves nothing to keep: the save goes ahead', async () => {
    const old = list('eski')
    await writeFile(file, old)
    unreadableOnce(file)
    const seen: Problems = []
    const entries = [{ item: item('yeni'), rev: 1 }]
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, onProblem: (k, d) => seen.push([k, d]) })
    expect(await store.load()).toEqual([])
    await rename(file, join(dir, 'listem.json')) // the user keeps it under a name of their own
    store.markDirty(true)
    await store.flush()
    expect(idsOnDisk()).toEqual(['yeni'])
    entries.push({ item: item('sonra'), rev: 1 })
    store.markDirty(true)
    store.flushSync()
    expect(idsOnDisk()).toEqual(['yeni', 'sonra'])
    expect(readFileSync(join(dir, 'listem.json'), 'utf8')).toBe(old)
    expect(readdirSync(dir).sort()).toEqual(['downloads.json', 'listem.json'])
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable'])
    await store.close()
  })

  it("the list's own save never waits on this thread for the move: one try, then its usual retry", async () => {
    const old = list('eski')
    await writeFile(file, old)
    unreadableOnce(file)
    const seen: Problems = []
    const entries = [{ item: item('yeni'), rev: 1 }]
    const store = createDownloadStore({
      filePath: file,
      log: nullLogger,
      entries: () => entries,
      debounceMs: 60_000,
      progressDebounceMs: 60_000,
      onProblem: (k, d) => seen.push([k, d])
    })
    await store.load()
    busyOnce.add(file) // the other program holds it a moment longer
    store.markDirty(true)
    await store.flush()
    expect(readFileSync(file, 'utf8')).toBe(old)
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed'])
    await store.flush() // the retry the refused save left pending
    expect(readFileSync(join(dir, onlyKept('downloads.json', 'unreadable')), 'utf8')).toBe(old)
    expect(idsOnDisk()).toEqual(['yeni'])
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed', 'moved-aside'])
    await store.close()
  })

  it('a session end, which has no later, waits a moment for a file another program holds a moment longer', async () => {
    const old = list('eski')
    await writeFile(file, old)
    unreadableOnce(file)
    const seen: Problems = []
    const entries = [{ item: item('yeni'), rev: 1 }]
    const store = createDownloadStore({
      filePath: file,
      log: nullLogger,
      entries: () => entries,
      debounceMs: 60_000,
      progressDebounceMs: 60_000,
      onProblem: (k, d) => seen.push([k, d])
    })
    await store.load()
    busyOnce.add(file)
    store.markDirty(false)
    store.flushSync()
    expect(readFileSync(join(dir, onlyKept('downloads.json', 'unreadable')), 'utf8')).toBe(old)
    expect(idsOnDisk()).toEqual(['yeni'])
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'moved-aside'])
    await store.close()
  })

  it('at a session end (flushSync) as well: kept while it cannot be moved, moved aside once it can', async () => {
    const old = list('eski')
    await writeFile(file, old)
    unreadableOnce(file)
    refuseMove.add(file)
    const entries = [{ item: item('yeni'), rev: 1 }]
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, debounceMs: 60_000, progressDebounceMs: 60_000 })
    expect(await store.load()).toEqual([])
    store.markDirty(false)
    store.flushSync()
    expect(readFileSync(file, 'utf8')).toBe(old)
    refuseMove.clear()
    store.flushSync() // still pending from the refused attempt
    const aside = onlyKept('downloads.json', 'unreadable')
    expect(readFileSync(join(dir, aside), 'utf8')).toBe(old)
    expect(idsOnDisk()).toEqual(['yeni'])
    await store.close()
  })

  it('a session end while the first save is moving it aside never loses it (no move still pending behind flushSync)', async () => {
    const old = list('eski')
    await writeFile(file, old)
    unreadableOnce(file)
    const entries = [{ item: item('yeni'), rev: 1 }]
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, debounceMs: 60_000, progressDebounceMs: 60_000 })
    expect(await store.load()).toEqual([])
    // the first save finds the old file held a moment longer ...
    busyOnce.add(file)
    const held = new Promise<void>((r) => (onBusy = r))
    store.markDirty(true)
    const saving = store.flush()
    await held
    // ... and Windows ends the session right then, once the other program has let go
    store.flushSync()
    await saving
    await sleep(400) // any later attempt of that first save has run by now
    const aside = onlyKept('downloads.json', 'unreadable')
    expect(readFileSync(join(dir, aside), 'utf8')).toBe(old)
    expect(idsOnDisk()).toEqual(['yeni'])
    await store.close()
    expect(readFileSync(join(dir, aside), 'utf8')).toBe(old)
    expect(idsOnDisk()).toEqual(['yeni'])
  })

  it('a corrupt list that cannot be moved aside at load is moved before the first save, never written over', async () => {
    await writeFile(file, '{ "version": 1, "items": [ kırık')
    refuseMove.add(file)
    const seen: Problems = []
    const entries = [{ item: item('yeni'), rev: 1 }]
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, onProblem: (k, d) => seen.push([k, d]) })
    expect(await store.load()).toEqual([])
    expect(seen).toEqual([['corrupt', expect.objectContaining({ file, code: 'EPERM' })]])
    store.markDirty(true)
    await store.flush()
    expect(readFileSync(file, 'utf8')).toBe('{ "version": 1, "items": [ kırık')
    refuseMove.clear()
    store.markDirty(true)
    await store.flush()
    const aside = onlyKept('downloads.json', 'corrupt')
    expect(readFileSync(join(dir, aside), 'utf8')).toBe('{ "version": 1, "items": [ kırık')
    expect(idsOnDisk()).toEqual(['yeni'])
    expect(seen.map(([kind]) => kind)).toEqual(['corrupt', 'save-failed', 'moved-aside'])
    await store.close()
  })
})

describe('saving the download list over a read-only file', () => {
  it('a session end while the attribute is being cleared keeps the newer list: the older save gives up', async () => {
    await writeFile(file, list())
    let entries = [{ item: { ...item('a'), title: 'eski' }, rev: 1 }]
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, debounceMs: 60_000, progressDebounceMs: 60_000 })
    await store.load()
    await chmod(file, 0o444)
    let sessionEnded = false
    onClearReadOnly = () => {
      // Windows ends the session while the async save clears the attribute, with newer state
      entries = [{ item: { ...item('a'), title: 'yeni' }, rev: 2 }]
      store.markDirty(false)
      store.flushSync()
      sessionEnded = true
    }
    store.markDirty(true)
    await store.flush()
    expect(sessionEnded).toBe(true)
    const title = (): string => (JSON.parse(readFileSync(file, 'utf8')) as { items: DownloadItem[] }).items[0].title
    expect(title()).toBe('yeni')
    await sleep(300) // a retry of the older save would have run by now
    expect(title()).toBe('yeni')
    expect(readdirSync(dir)).toEqual(['downloads.json'])
    await store.close()
    expect(title()).toBe('yeni')
  })
})

describe('settings that this session could not load', () => {
  const defaults = { ...DEFAULT_SETTINGS, downloadDir: 'C:\\Users\\test\\Downloads\\Yakala' }
  const settingsOpts = (filePath: string, seen?: Problems): SettingsStoreOptions => ({
    filePath,
    defaults,
    log: nullLogger,
    onProblem: seen ? (k, d) => seen.push([k, d]) : undefined
  })

  it('are read again a few times, then kept: the defaults never replace them while they cannot be moved aside', async () => {
    const settingsFile = join(dir, 'settings.json')
    const mine = JSON.stringify({ language: 'en', onboarded: true, apiPort: 48555 })
    await writeFile(settingsFile, mine)
    readFails.set(settingsFile, { code: 'EPERM', times: Infinity })
    refuseMove.add(settingsFile)
    const seen: Problems = []
    const store = createSettingsStore(settingsOpts(settingsFile, seen))
    expect(reads).toBe(1 + READ_RETRY_MS.length)
    expect(store.get()).toEqual(defaults)
    readFails.clear()

    store.update({ onboarded: true, theme: 'dark' })
    await store.flush()
    await store.flush() // e.g. the flush at quit
    expect(readFileSync(settingsFile, 'utf8')).toBe(mine)
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed'])
    expect(readdirSync(dir)).toEqual(['settings.json'])

    refuseMove.clear()
    await store.flush()
    const aside = onlyKept('settings.json', 'unreadable')
    expect(readFileSync(join(dir, aside), 'utf8')).toBe(mine)
    expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toMatchObject({ onboarded: true, theme: 'dark' })
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed', 'moved-aside'])
  })

  it('a read refused for a moment (EBUSY, EPERM, EACCES, EAGAIN) is tried again at start; any other refusal is not', async () => {
    const settingsFile = join(dir, 'settings.json')
    await writeFile(settingsFile, JSON.stringify({ language: 'en', onboarded: true }))
    for (const code of ['EBUSY', 'EPERM', 'EACCES', 'EAGAIN']) {
      readFails.set(settingsFile, { code, times: 2 })
      reads = 0
      const seen: Problems = []
      expect(createSettingsStore(settingsOpts(settingsFile, seen)).get(), code).toMatchObject({ language: 'en', onboarded: true })
      expect(reads, code).toBe(2)
      await sleep(0)
      expect(seen, code).toEqual([])
    }
    unreadableOnce(settingsFile)
    reads = 0
    const seen: Problems = []
    expect(createSettingsStore(settingsOpts(settingsFile, seen)).get()).toEqual(defaults)
    expect(reads).toBe(1)
    await sleep(0)
    expect(seen).toEqual([['unreadable', expect.objectContaining({ file: settingsFile, code: 'EIO' })]])
  })

  it('are never deleted: after six starts that could not read them, every settings file is still kept', async () => {
    const settingsFile = join(dir, 'settings.json')
    const mine = JSON.stringify({ language: 'en', onboarded: true, downloadDir: 'D:\\Videolar', apiPort: 48555 })
    await writeFile(settingsFile, mine)
    const files = [mine]
    for (let start = 1; start <= 6; start++) {
      unreadableOnce(settingsFile)
      const store = createSettingsStore(settingsOpts(settingsFile))
      store.update({ onboarded: true, maxConcurrent: start }) // the first-run screen again
      await store.flush()
      files.push(readFileSync(settingsFile, 'utf8'))
    }
    const kept = keptCopies('settings.json', 'unreadable')
    expect(kept).toHaveLength(6)
    expect(kept.map((n) => readFileSync(join(dir, n), 'utf8')).sort()).toEqual(files.slice(0, 6).sort())
  })

  it('a save that fails (disk full) leaves them where they are: they are moved aside only once the new settings are on disk', async () => {
    const settingsFile = join(dir, 'settings.json')
    const mine = JSON.stringify({ language: 'en', onboarded: true, apiPort: 48555 })
    await writeFile(settingsFile, mine)
    unreadableOnce(settingsFile)
    const seen: Problems = []
    const store = createSettingsStore(settingsOpts(settingsFile, seen))
    expect(store.get()).toEqual(defaults)
    diskFull = true
    store.update({ onboarded: true, theme: 'dark' })
    await store.flush()
    expect(readFileSync(settingsFile, 'utf8')).toBe(mine)
    expect(readdirSync(dir)).toEqual(['settings.json'])
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed'])
    expect(seen[1][1]).toMatchObject({ file: settingsFile, code: 'ENOSPC' })
    // the next start finds them where they were
    expect(createSettingsStore(settingsOpts(settingsFile)).get()).toMatchObject({ language: 'en', onboarded: true, apiPort: 48555 })

    diskFull = false
    await store.flush() // e.g. the flush at quit
    expect(readFileSync(join(dir, onlyKept('settings.json', 'unreadable')), 'utf8')).toBe(mine)
    expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toMatchObject({ onboarded: true, theme: 'dark' })
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed', 'moved-aside'])
  })

  it('settings that are gone before the first save leave nothing to keep: the save goes ahead', async () => {
    const settingsFile = join(dir, 'settings.json')
    const mine = JSON.stringify({ language: 'en', onboarded: true })
    await writeFile(settingsFile, mine)
    unreadableOnce(settingsFile)
    const seen: Problems = []
    const store = createSettingsStore(settingsOpts(settingsFile, seen))
    await rm(settingsFile) // deleted by the user (or a cleaner) meanwhile
    store.update({ theme: 'dark' })
    await store.flush()
    expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toMatchObject({ theme: 'dark' })
    expect(readdirSync(dir)).toEqual(['settings.json'])
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable'])
  })

  it('a corrupt file that cannot be moved aside at start is moved before the defaults are saved, never written over', async () => {
    const settingsFile = join(dir, 'settings.json')
    const broken = '{ "language": "en", "onboarded": tr'
    await writeFile(settingsFile, broken)
    refuseMove.add(settingsFile)
    const seen: Problems = []
    const store = createSettingsStore(settingsOpts(settingsFile, seen))
    expect(store.get()).toEqual(defaults)
    await store.flush() // a corrupt file is rewritten with the defaults, but it may not be moved yet
    expect(readFileSync(settingsFile, 'utf8')).toBe(broken)
    expect(seen).toEqual([
      ['corrupt', expect.objectContaining({ file: settingsFile, code: 'EPERM' })],
      ['save-failed', expect.objectContaining({ file: settingsFile, code: 'EPERM' })]
    ])

    refuseMove.clear()
    await store.flush() // e.g. the flush at quit
    const aside = onlyKept('settings.json', 'corrupt')
    expect(readFileSync(join(dir, aside), 'utf8')).toBe(broken)
    expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toEqual(defaults)
    expect(seen.map(([kind]) => kind)).toEqual(['corrupt', 'save-failed', 'moved-aside'])
  })
})
