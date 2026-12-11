import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { chmod, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { closeSync, constants, existsSync, openSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import {
  coerceItem,
  createDownloadStore,
  errorCode,
  fileStamp,
  isNoFile,
  itemForDisk,
  keptPath,
  parseStoreData,
  STORE_VERSION,
  readFileWithRetry,
  saveFailureHint,
  selectOldKept,
  selectPrunable,
  writeFileAtomic,
  writeFileAtomicSync,
  type SavedFileProblem,
  type SavedFileProblemKind,
  type StoreEntry
} from '../../src/main/core/store'
import type { DownloadItem, DownloadStatus } from '../../src/shared/types'
import type { Logger } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'

const root = resolve(__dirname, '..', '..', 'test-output', `core-store-${randomBytes(3).toString('hex')}`)
let dir: string
let file: string

beforeEach(async () => {
  dir = join(root, randomBytes(3).toString('hex'))
  await mkdir(dir, { recursive: true })
  file = join(dir, 'downloads.json')
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const windows = process.platform === 'win32'

/**
 * Opens `path` the way another program that holds it does (share mode 0: nobody else may read,
 * rename or replace it). libuv's UV_FS_O_EXLOCK flag; fs.constants does not list it. Windows only.
 */
function lockFile(path: string): () => void {
  let fd: number | undefined = openSync(path, constants.O_RDONLY | 0x10000000)
  return () => {
    if (fd !== undefined) closeSync(fd)
    fd = undefined
  }
}

/** Kept copies of downloads.json of one kind in the test folder (exactly the names the store makes). */
const keptCopies = (kind: 'corrupt' | 'unreadable'): string[] =>
  readdirSync(dir)
    .filter((n) => new RegExp(`^downloads\\.json\\.${kind}-\\d{8}-\\d{6}(-\\d+)?$`).test(n))
    .sort()

/** The single kept copy of a kind (the test fails plainly when there is none). */
function onlyKept(kind: 'corrupt' | 'unreadable'): string {
  const copies = keptCopies(kind)
  expect(copies).toHaveLength(1)
  return copies[0]
}

/** Every problem the store reported, in order. */
function problemLog(): { onProblem: (kind: SavedFileProblemKind, detail: SavedFileProblem) => void; seen: [SavedFileProblemKind, SavedFileProblem][] } {
  const seen: [SavedFileProblemKind, SavedFileProblem][] = []
  return { onProblem: (kind, detail) => seen.push([kind, detail]), seen }
}

/** A logger that keeps its warn / error lines. */
function captureLog(): { log: Logger; lines: string[] } {
  const lines: string[] = []
  const log: Logger = {
    debug: () => {},
    info: () => {},
    warn: (...a) => lines.push(['WARN', ...a].map(String).join(' ')),
    error: (...a) => lines.push(['ERROR', ...a].map(String).join(' ')),
    child: () => log
  }
  return { log, lines }
}

function item(id: string, status: DownloadStatus = 'queued', extra: Partial<DownloadItem> = {}): DownloadItem {
  return {
    id,
    kind: 'media',
    status,
    request: { url: `https://www.youtube.com/watch?v=${id}`, source: 'app', qualityId: 'best' },
    title: `Başlık ${id} — çğıöşü`,
    outputDir: 'C:\\Users\\test\\Downloads\\Yakala',
    progress: { downloadedBytes: 10, totalBytes: 100, percent: 10 },
    createdAt: 1000,
    updatedAt: 2000,
    ...extra
  }
}

describe('download store', () => {
  it('never writes cookies or credential headers', async () => {
    const it1 = item('a', 'downloading', {
      request: {
        url: 'https://x.example/v.mp4',
        source: 'extension',
        cookies: [{ name: 'sid', value: 'SECRET', domain: 'x.example', path: '/', secure: true, httpOnly: true }],
        headers: { Referer: 'https://x.example/', Cookie: 'sid=SECRET', Authorization: 'Bearer SECRET', 'User-Agent': 'UA' }
      },
      engineState: { engine: 'http', v: 1 }
    })
    const entries: StoreEntry[] = [{ item: it1, rev: 1 }]
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries })
    store.markDirty(true)
    await store.flush()
    const text = await readFile(file, 'utf8')
    expect(text).not.toContain('SECRET')
    const saved = JSON.parse(text) as { version: number; items: DownloadItem[] }
    expect(saved.version).toBe(2)
    expect(saved.items[0].request.cookies).toBeUndefined()
    expect(saved.items[0].request.headers).toEqual({ Referer: 'https://x.example/', 'User-Agent': 'UA' })
    expect(saved.items[0].engineState).toEqual({ engine: 'http', v: 1 })
    // the in-memory item is untouched
    expect(it1.request.cookies).toHaveLength(1)
    expect(itemForDisk(it1).request.cookies).toBeUndefined()
  })

  it('round-trips valid items (Unicode intact) and drops garbage', async () => {
    const good = [item('a'), item('b', 'completed', { filePath: 'C:\\x\\Şarkı.mp4', completedAt: 3000 }), item('c', 'failed', { error: { code: 'drm', message: 'DRM' } })]
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        items: [
          good[0],
          'garbage',
          null,
          { id: 'no-request', kind: 'media', status: 'queued', outputDir: 'C:\\x' },
          { ...item('bad-status'), status: 'exploded' },
          { ...item('bad-kind'), kind: 'torrent' },
          good[1],
          item('a'), // duplicate id
          { ...good[2], error: { code: 'not-a-code', message: 'x' } }
        ]
      })
    )
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => [] })
    const loaded = await store.load()
    expect(loaded.map((i) => i.id)).toEqual(['a', 'b', 'c'])
    expect(loaded[0]).toEqual(good[0])
    expect(loaded[1]).toEqual(good[1])
    expect(loaded[2].error).toBeUndefined() // invalid error object dropped, item kept
  })

  it('moves a corrupt file aside under a name with the time, and a later bad start never replaces that copy', async () => {
    const truncated = '{"version":1,"items":[{"id":'
    await writeFile(file, truncated)
    const { onProblem, seen } = problemLog()
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => [], onProblem })
    expect(await store.load()).toEqual([])
    const first = onlyKept('corrupt')
    expect(await readFile(join(dir, first), 'utf8')).toBe(truncated)
    // moved, not copied: the next start does not find the same broken file and back it up again
    expect(existsSync(file)).toBe(false)
    expect(seen).toEqual([['corrupt', { file, backup: join(dir, first) }]])

    // two more bad starts (an empty file, then the wrong shape) in the same second
    await writeFile(file, '')
    expect(await createDownloadStore({ filePath: file, log: nullLogger, entries: () => [] }).load()).toEqual([])
    await writeFile(file, '[]')
    expect(await createDownloadStore({ filePath: file, log: nullLogger, entries: () => [] }).load()).toEqual([])
    const all = keptCopies('corrupt')
    expect(all).toHaveLength(3)
    expect(await readFile(join(dir, first), 'utf8')).toBe(truncated)
    expect((await Promise.all(all.map((n) => readFile(join(dir, n), 'utf8')))).sort()).toEqual(['', truncated, '[]'].sort())
    expect(existsSync(`${file}.bak`)).toBe(false)
    expect(await createDownloadStore({ filePath: join(dir, 'missing.json'), log: nullLogger, entries: () => [] }).load()).toEqual([])
  })

  it('a list that is simply not there yet (the first start) is no problem: nothing is reported or kept', async () => {
    const { onProblem, seen } = problemLog()
    const entries: StoreEntry[] = []
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, onProblem })
    expect(await store.load()).toEqual([])
    entries.push({ item: item('a'), rev: 1 })
    store.markDirty(true)
    await store.flush()
    entries.push({ item: item('b'), rev: 1 })
    store.markDirty(true)
    store.flushSync()
    await store.close()
    expect((JSON.parse(await readFile(file, 'utf8')) as { items: DownloadItem[] }).items.map((i) => i.id)).toEqual(['a', 'b'])
    expect(await readdir(dir)).toEqual(['downloads.json'])
    expect(seen).toEqual([])
  })

  it('a failed save is reported once per failure streak: again after a save that worked, async or at a session end', async () => {
    const blocker = join(dir, 'kilitli')
    const target = join(blocker, 'downloads.json')
    // A file where the folder should be: every save fails until it is gone.
    const breakFolder = async (): Promise<void> => {
      await rm(blocker, { recursive: true, force: true })
      await writeFile(blocker, 'a file where the folder should be')
    }
    const mendFolder = (): Promise<void> => rm(blocker, { recursive: true, force: true })
    const { onProblem, seen } = problemLog()
    const entries: StoreEntry[] = [{ item: item('a'), rev: 1 }]
    const store = createDownloadStore({ filePath: target, log: nullLogger, entries: () => entries, debounceMs: 60_000, progressDebounceMs: 60_000, onProblem })
    expect(await store.load()).toEqual([])
    await breakFolder()
    store.markDirty(true)
    await store.flush()
    store.markDirty(true)
    await store.flush() // the same streak: not reported again
    expect(seen).toHaveLength(1)
    await mendFolder()
    await store.flush() // still pending from the failure: saved
    await breakFolder()
    store.markDirty(true)
    store.flushSync() // a new streak, at a session end
    expect(seen).toHaveLength(2)
    await mendFolder()
    store.flushSync() // saved
    await breakFolder()
    store.markDirty(true)
    await store.flush() // a new streak again
    expect(seen.map(([kind]) => kind)).toEqual(['save-failed', 'save-failed', 'save-failed'])
    expect(seen.every(([, detail]) => detail.file === target)).toBe(true)
    await mendFolder()
    await store.close()
    expect(JSON.parse(await readFile(target, 'utf8')).items).toHaveLength(1)
  })

  it('the copy just made always stays, even when the clock was set back (older copies then have later times)', async () => {
    for (let d = 1; d <= 5; d++) await writeFile(join(dir, `downloads.json.corrupt-2099010${d}-000000`), `${d}`)
    await writeFile(file, '{ broken')
    expect(await createDownloadStore({ filePath: file, log: nullLogger, entries: () => [] }).load()).toEqual([])
    const left = keptCopies('corrupt')
    expect(left).toHaveLength(5)
    // the oldest of the others went (…20990101), the one just made stayed
    expect((await Promise.all(left.map((n) => readFile(join(dir, n), 'utf8')))).sort()).toEqual(['2', '3', '4', '5', '{ broken'])
  })

  it('keeps the newest 5 corrupt copies and deletes only older ones of its own naming', async () => {
    const older = ['20240101-000000', '20240102-000000', '20240103-000000', '20240104-000000', '20240105-000000', '20240106-000000', '20240106-000000-2']
    for (const stamp of older) await writeFile(join(dir, `downloads.json.corrupt-${stamp}`), stamp)
    const foreign = [
      'downloads.json.bak',
      'downloads.json.corrupt-notlar.txt',
      'downloads.json.corrupt-2024.json',
      'downloads.json.unreadable-20230101-000000',
      'settings.json.corrupt-20230101-000000',
      'other-downloads.json.corrupt-20230101-000000'
    ]
    for (const name of foreign) await writeFile(join(dir, name), 'not ours to delete')
    await writeFile(file, '{ broken')
    await createDownloadStore({ filePath: file, log: nullLogger, entries: () => [] }).load()
    const left = keptCopies('corrupt')
    expect(left).toHaveLength(5)
    expect(left.slice(0, 4)).toEqual([
      'downloads.json.corrupt-20240104-000000',
      'downloads.json.corrupt-20240105-000000',
      'downloads.json.corrupt-20240106-000000',
      'downloads.json.corrupt-20240106-000000-2'
    ])
    expect(await readFile(join(dir, left[4]), 'utf8')).toBe('{ broken')
    for (const name of foreign) expect(await readFile(join(dir, name), 'utf8')).toBe('not ours to delete')
  })

  it('keeps at most N finished items (oldest dropped)', async () => {
    const items: DownloadItem[] = []
    for (let i = 0; i < 10; i++) items.push(item(`done${i}`, i % 2 ? 'completed' : 'failed', { completedAt: 10_000 + i, updatedAt: 10_000 + i }))
    items.push(item('active1', 'downloading'), item('active2', 'paused'))
    expect(selectPrunable(items, 4).sort()).toEqual(['done0', 'done1', 'done2', 'done3', 'done4', 'done5'])
    await writeFile(file, JSON.stringify({ version: 1, items }))
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => [], maxFinished: 4 })
    const loaded = await store.load()
    expect(loaded.map((i) => i.id).sort()).toEqual(['active1', 'active2', 'done6', 'done7', 'done8', 'done9'])
  })

  it('throttles writes: urgent within the short delay, progress within the long one', async () => {
    const entries: StoreEntry[] = [{ item: item('a'), rev: 1 }]
    // The long delay is far longer than a disk write, so a file that appears well before it can only
    // come from the urgent write, even on a busy machine (fixed sleeps here flaked under load).
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, debounceMs: 60, progressDebounceMs: 1500 })
    store.markDirty(false)
    await sleep(120)
    expect(existsSync(file)).toBe(false)
    store.markDirty(true) // pulls the write forward
    await expect.poll(() => existsSync(file), { timeout: 1200, interval: 20 }).toBe(true)
    entries[0] = { item: { ...entries[0].item, title: 'yeni başlık' }, rev: 2 }
    store.markDirty(false)
    await sleep(100)
    expect(await readFile(file, 'utf8')).not.toContain('yeni başlık')
    await expect.poll(() => readFile(file, 'utf8'), { timeout: 4000, interval: 50 }).toContain('yeni başlık')
    expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([])
    await store.close()
  })

  describe('flushSync (Windows session end: the process may end as soon as the handler returns)', () => {
    const titleOnDisk = (id: string): string | undefined =>
      (JSON.parse(readFileSync(file, 'utf8')) as { items: DownloadItem[] }).items.find((i) => i.id === id)?.title

    it('writes pending changes before it returns, writes nothing when nothing changed, and the store keeps working', async () => {
      const entries: StoreEntry[] = [{ item: item('a', 'downloading'), rev: 1 }]
      const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, debounceMs: 60_000, progressDebounceMs: 60_000 })
      store.flushSync()
      expect(existsSync(file)).toBe(false) // never replaces the file before anything was loaded / changed
      store.markDirty(false)
      store.flushSync()
      expect(titleOnDisk('a')).toBe(entries[0].item.title)
      entries[0] = { item: { ...entries[0].item, title: 'sonra' }, rev: 2 }
      store.markDirty(false)
      await store.flush()
      expect(titleOnDisk('a')).toBe('sonra')
      expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([])
      await store.close()
    })

    it('an asynchronous write still in flight is completed synchronously', async () => {
      const entries: StoreEntry[] = [{ item: item('a', 'downloading'), rev: 1 }]
      const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries })
      store.markDirty(true)
      const pending = store.flush()
      await Promise.resolve()
      await Promise.resolve() // serialized, the file write has not happened yet
      expect(existsSync(file)).toBe(false)
      store.flushSync()
      expect(titleOnDisk('a')).toBe(entries[0].item.title)
      await pending
      await store.close()
    })

    it('an older write still in flight never lands after the synchronous one', async () => {
      const many: StoreEntry[] = Array.from({ length: 3000 }, (_, i) => ({ item: item(`x${i}`, 'completed'), rev: 1 }))
      let current: StoreEntry = { item: { ...item('a', 'downloading'), title: 'eski' }, rev: 1 }
      const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => [current, ...many] })
      store.markDirty(true)
      const pending = store.flush()
      await Promise.resolve()
      await Promise.resolve() // the async write serialized 'eski' and is writing it
      current = { item: { ...current.item, title: 'yeni' }, rev: 2 }
      store.markDirty(false)
      store.flushSync()
      expect(titleOnDisk('a')).toBe('yeni')
      await pending
      expect(titleOnDisk('a')).toBe('yeni')
      expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([])
      await store.close()
    })
  })

  it('writes atomically over an existing file', async () => {
    await writeFile(file, 'old')
    expect(await writeFileAtomic(file, '{"ok":true}')).toBe(true)
    expect(await readFile(file, 'utf8')).toBe('{"ok":true}')
    expect(await readdir(dir)).toEqual(['downloads.json'])
  })

  it('makes room for the new content only once it is on disk; without room the old file stays as it is', async () => {
    await writeFile(file, 'eski')
    /** What the temp files hold when room is asked for: the new content must already be on disk. */
    const atMakeRoom: string[][] = []
    const noRoom = (): false => {
      atMakeRoom.push(readdirSync(dir).filter((n) => n.endsWith('.tmp')).map((n) => readFileSync(join(dir, n), 'utf8')))
      return false
    }
    expect(await writeFileAtomic(file, 'yeni', undefined, noRoom)).toBe(false)
    expect(writeFileAtomicSync(file, 'yeni', noRoom)).toBe(false)
    expect(atMakeRoom).toEqual([['yeni'], ['yeni']])
    expect(await readFile(file, 'utf8')).toBe('eski')
    expect(await readdir(dir)).toEqual(['downloads.json']) // the temp files went
    // with room (made at once or after a wait) the new content is put in place
    expect(await writeFileAtomic(file, 'async', undefined, async () => true)).toBe(true)
    expect(await readFile(file, 'utf8')).toBe('async')
    expect(writeFileAtomicSync(file, 'sync', () => true)).toBe(true)
    expect(await readFile(file, 'utf8')).toBe('sync')
    // a write that a newer one has replaced asks for no room at all
    let asked = false
    expect(await writeFileAtomic(file, 'eski yazı', () => false, () => (asked = true))).toBe(false)
    expect(asked).toBe(false)
    expect(await readFile(file, 'utf8')).toBe('sync')
    // and a newer write that lands while room is made wins: this one is dropped after all
    let newest = 1
    const landsMeanwhile = (): boolean => {
      newest = 2
      writeFileAtomicSync(file, 'en yeni')
      return true
    }
    expect(await writeFileAtomic(file, 'eski yazı', () => newest === 1, landsMeanwhile)).toBe(false)
    expect(await readFile(file, 'utf8')).toBe('en yeni')
    expect(await readdir(dir)).toEqual(['downloads.json'])
  })

  it('coerceItem fills safe defaults for optional parts', () => {
    const c = coerceItem({ id: 'x', kind: 'file', status: 'paused', request: { url: 'https://a/b', source: 'bogus' }, outputDir: 'C:\\d' })!
    expect(c.request.source).toBe('app')
    expect(c.title).toBe('https://a/b')
    expect(c.progress).toEqual({ downloadedBytes: 0 })
  })

  it('a list from before the key (version 1, or none): every program download in it is marked preKey; later ones keep the mark as saved', () => {
    const item = (id: string, source: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
      id,
      kind: 'media',
      status: 'completed',
      request: { url: `https://a/${id}`, source },
      outputDir: 'C:\\d',
      ...extra
    })
    const marks = (data: unknown): Array<[string, boolean]> => (parseStoreData(data)?.items ?? []).map((i) => [i.id, i.preKey === true])
    const items = [item('claude', 'api'), item('person', 'app'), item('ext', 'extension')]
    expect(marks({ version: 1, items })).toEqual([['claude', true], ['person', false], ['ext', false]])
    expect(marks({ items })).toEqual([['claude', true], ['person', false], ['ext', false]])
    expect(marks({ version: 2, items })).toEqual([['claude', false], ['person', false], ['ext', false]])
    expect(marks({ version: 2, items: [item('old', 'api', { preKey: true }), item('junk', 'api', { preKey: 'yes' })] })).toEqual([['old', true], ['junk', false]])
    expect(STORE_VERSION).toBe(2)
    expect(itemForDisk(coerceItem(item('old', 'api', { preKey: true }))!).preKey).toBe(true)
  })

  it('keeps the manager’s duplicate key and the refused-file error code across a restart; junk is dropped', () => {
    // Without the key the probe-rewritten request makes a restart download the same video again.
    const base = { id: 'k', kind: 'media', status: 'paused', request: { url: 'https://a/b', source: 'api' }, outputDir: 'C:\\d' }
    expect(coerceItem({ ...base, dedupeKey: 'abc123' })?.dedupeKey).toBe('abc123')
    for (const junk of [42, { a: 1 }, 'x'.repeat(201), null]) expect(coerceItem({ ...base, dedupeKey: junk })?.dedupeKey, String(junk).slice(0, 10)).toBeUndefined()
    const failed = coerceItem({ ...base, status: 'failed', error: { code: 'blocked-type', message: 'only media' } })
    expect(failed?.error?.code).toBe('blocked-type')
  })

  it('keeps how many pieces a finished video lacks; a damaged number is dropped and the rest of the item stays', () => {
    const base = { id: 'k', kind: 'media', status: 'completed', title: 'Video', request: { url: 'https://a/b', source: 'app' }, outputDir: 'C:\\d', filePath: 'C:\\d\\Video.mp4' }
    for (const n of [1, 2, 1234]) {
      const kept = coerceItem({ ...base, missingPieces: n })!
      expect(kept.missingPieces).toBe(n)
      expect(itemForDisk(kept).missingPieces).toBe(n)
    }
    for (const junk of [0, -1, 1.5, '2', true, null, [2], { n: 2 }, 1e999]) {
      const item = coerceItem({ ...base, missingPieces: junk })
      expect(item, String(junk)).toMatchObject({ id: 'k', status: 'completed', filePath: 'C:\\d\\Video.mp4' })
      expect(item, String(junk)).not.toHaveProperty('missingPieces')
    }
  })
})

describe('a downloads file that cannot be read at start (another program holds it)', () => {
  const list = (...ids: string[]): string => JSON.stringify({ version: 1, items: ids.map((id) => item(id, 'paused')) })
  const idsOnDisk = (): string[] => (JSON.parse(readFileSync(file, 'utf8')) as { items: DownloadItem[] }).items.map((i) => i.id)

  it.runIf(windows)('is still loaded when it is let go within a moment', async () => {
    await writeFile(file, list('a', 'b'))
    const unlock = lockFile(file)
    const timer = setTimeout(unlock, 250)
    try {
      const { onProblem, seen } = problemLog()
      const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => [], onProblem })
      expect((await store.load()).map((i) => i.id)).toEqual(['a', 'b'])
      expect(seen).toEqual([])
    } finally {
      clearTimeout(timer)
      unlock()
    }
  })

  it.runIf(windows)('is never written over: nothing is saved while it is held, and the first save that can moves it aside', async () => {
    const old = list('eski-1', 'eski-2')
    await writeFile(file, old)
    const entries: StoreEntry[] = []
    const { onProblem, seen } = problemLog()
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, onProblem })
    const unlock = lockFile(file)
    try {
      expect(await store.load()).toEqual([])
      expect(seen).toEqual([['unreadable', expect.objectContaining({ file, code: 'EBUSY' })]])
      // the user goes on with a new download while the other program still holds the file
      entries.push({ item: item('yeni', 'completed'), rev: 1 })
      store.markDirty(true)
      await store.flush()
    } finally {
      unlock()
    }
    expect(await readFile(file, 'utf8')).toBe(old)
    expect(keptCopies('unreadable')).toEqual([])

    // the other program has let go: the next save keeps the old list first
    store.markDirty(true)
    await store.flush()
    const aside = onlyKept('unreadable')
    expect(await readFile(join(dir, aside), 'utf8')).toBe(old)
    expect(idsOnDisk()).toEqual(['yeni'])
    expect(seen.map(([kind]) => kind)).toEqual(['unreadable', 'save-failed', 'moved-aside'])
    expect(seen[2][1]).toEqual({ file, backup: join(dir, aside) })
    // from here on it is an ordinary list
    entries.push({ item: item('sonra', 'queued'), rev: 1 })
    store.markDirty(true)
    await store.close()
    expect(idsOnDisk()).toEqual(['yeni', 'sonra'])
    expect(keptCopies('unreadable')).toEqual([aside])
    expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })

  it.runIf(windows)('at a Windows session end (flushSync) it is moved aside synchronously, and kept while it cannot be', async () => {
    const old = list('eski')
    await writeFile(file, old)
    const entries: StoreEntry[] = []
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, debounceMs: 60_000, progressDebounceMs: 60_000 })
    const unlock = lockFile(file)
    try {
      expect(await store.load()).toEqual([])
      entries.push({ item: item('yeni', 'downloading'), rev: 1 })
      store.markDirty(false)
      store.flushSync()
    } finally {
      unlock()
    }
    expect(await readFile(file, 'utf8')).toBe(old)
    store.flushSync() // still dirty: the session end comes again (or a cancelled one goes on)
    const aside = onlyKept('unreadable')
    expect(readFileSync(join(dir, aside), 'utf8')).toBe(old)
    expect(idsOnDisk()).toEqual(['yeni'])
    await store.close()
  })
})

describe('saving over a read-only file (attribute R, e.g. a profile copied back from a backup)', () => {
  const readOnly = (path: string): boolean => (statSync(path).mode & 0o200) === 0

  it('writeFileAtomic and writeFileAtomicSync replace it and leave it writable', async () => {
    await writeFile(file, 'eski')
    await chmod(file, 0o444)
    expect(readOnly(file)).toBe(true)
    await writeFileAtomic(file, '{"async":true}')
    expect(await readFile(file, 'utf8')).toBe('{"async":true}')
    expect(readOnly(file)).toBe(false)
    await chmod(file, 0o444)
    writeFileAtomicSync(file, '{"sync":true}')
    expect(await readFile(file, 'utf8')).toBe('{"sync":true}')
    expect(readOnly(file)).toBe(false)
    expect(await readdir(dir)).toEqual(['downloads.json'])
  })

  it('the download list is saved (also at a session end) and comes back after a restart', async () => {
    await writeFile(file, JSON.stringify({ version: 1, items: [] }))
    await chmod(file, 0o444)
    const entries: StoreEntry[] = [{ item: item('a', 'completed'), rev: 1 }]
    const { onProblem, seen } = problemLog()
    const store = createDownloadStore({ filePath: file, log: nullLogger, entries: () => entries, onProblem })
    expect(await store.load()).toEqual([])
    store.markDirty(true)
    await store.flush()
    await chmod(file, 0o444)
    entries.push({ item: item('b', 'paused'), rev: 1 })
    store.markDirty(false)
    store.flushSync()
    await store.close()
    const again = await createDownloadStore({ filePath: file, log: nullLogger, entries: () => [] }).load()
    expect(again.map((i) => i.id)).toEqual(['a', 'b'])
    expect(seen).toEqual([])
  })

  it.runIf(windows)('when it still cannot be replaced, the log says why in plain words and the failure is reported once', async () => {
    await writeFile(file, 'eski')
    const { log, lines } = captureLog()
    const { onProblem, seen } = problemLog()
    const entries: StoreEntry[] = [{ item: item('a'), rev: 1 }]
    const store = createDownloadStore({ filePath: file, log, entries: () => entries, onProblem })
    const unlock = lockFile(file)
    try {
      store.markDirty(true)
      await store.flush()
      store.markDirty(true)
      store.flushSync()
    } finally {
      unlock()
    }
    expect(lines.filter((l) => l.startsWith('ERROR failed to save downloads (no permission to replace the file'))).toHaveLength(2)
    expect(seen).toEqual([['save-failed', expect.objectContaining({ file, code: 'EPERM' })]])
    await store.flush() // saves again once the file is free, and arms the report again
    expect(JSON.parse(await readFile(file, 'utf8')).items).toHaveLength(1)
    expect(saveFailureHint(Object.assign(new Error('x'), { code: 'EBUSY' }))).toBe('')
    await store.close()
  })
})

describe('kept copies and patient reads (helpers)', () => {
  it('a problem listener that throws never breaks loading', async () => {
    await writeFile(file, '{ broken')
    const { log, lines } = captureLog()
    const store = createDownloadStore({
      filePath: file,
      log,
      entries: () => [],
      onProblem: () => {
        throw new Error('notice failed')
      }
    })
    expect(await store.load()).toEqual([])
    expect(keptCopies('corrupt')).toHaveLength(1)
    expect(lines.some((l) => l.startsWith('ERROR problem listener failed'))).toBe(true)
  })

  it('a copy is named after the local time and never takes a name that exists', () => {
    const at = new Date(2026, 10, 27, 9, 5, 7)
    expect(fileStamp(at)).toBe('20261127-090507')
    const taken = new Set(['C:\\d\\downloads.json.corrupt-20261127-090507', 'C:\\d\\downloads.json.corrupt-20261127-090507-2'])
    expect(keptPath('C:\\d\\downloads.json', 'corrupt', at, (p) => taken.has(p))).toBe('C:\\d\\downloads.json.corrupt-20261127-090507-3')
    expect(keptPath('C:\\d\\downloads.json', 'unreadable', at, () => false)).toBe('C:\\d\\downloads.json.unreadable-20261127-090507')
    expect(() => keptPath('C:\\d\\downloads.json', 'corrupt', at, () => true)).toThrow()
  })

  it('selects the copies beyond the newest few: only its own names, newest by time then by number', () => {
    const names = [
      'downloads.json.corrupt-20250101-000000',
      'downloads.json.corrupt-20250301-000000',
      'downloads.json.corrupt-20250301-000000-2',
      'downloads.json.corrupt-20250201-000000',
      'downloads.json.unreadable-20200101-000000',
      'downloads.json.corrupt-20250101-000000.txt',
      'settings.json.corrupt-20200101-000000',
      'downloads.json.bak',
      'downloads.json'
    ]
    expect(selectOldKept(names, 'downloads.json', 'corrupt', 2)).toEqual(['downloads.json.corrupt-20250201-000000', 'downloads.json.corrupt-20250101-000000'])
    expect(selectOldKept(names, 'downloads.json', 'corrupt', 10)).toEqual([])
    expect(selectOldKept(names, 'downloads.json', 'unreadable', 0)).toEqual(['downloads.json.unreadable-20200101-000000'])
    // by default the newest 5 damaged copies stay, and a copy of a list that could not be read
    // (a whole list) is never chosen, however many there are
    const eight = (kind: string): string[] => Array.from({ length: 8 }, (_, i) => `downloads.json.${kind}-2025010${i + 1}-000000`)
    expect(selectOldKept(eight('corrupt'), 'downloads.json', 'corrupt')).toEqual(eight('corrupt').slice(0, 3).reverse())
    expect(selectOldKept(eight('unreadable'), 'downloads.json', 'unreadable')).toEqual([])
    expect(selectOldKept(eight('unreadable'), 'downloads.json', 'unreadable', undefined, 'downloads.json.unreadable-20250101-000000')).toEqual([])
    // the clock was set back: the copy just made has the oldest time, and still stays
    const spare = 'downloads.json.corrupt-20000101-000000'
    expect(selectOldKept([...names, spare], 'downloads.json', 'corrupt', 2, spare)).toEqual([
      'downloads.json.corrupt-20250301-000000',
      'downloads.json.corrupt-20250201-000000',
      'downloads.json.corrupt-20250101-000000'
    ])
  })

  it('only a missing file (or a missing folder on its path) means "no file"; a held or denied one does not', () => {
    const err = (code: string): Error => Object.assign(new Error(code), { code })
    expect(isNoFile(err('ENOENT'))).toBe(true)
    expect(isNoFile(err('ENOTDIR'))).toBe(true)
    for (const code of ['EBUSY', 'EPERM', 'EACCES', 'EAGAIN', 'EISDIR']) expect(isNoFile(err(code))).toBe(false)
    expect(isNoFile(new Error('no code'))).toBe(false)
    expect(errorCode(undefined)).toBe('')
  })

  it('readFileWithRetry does not wait for a file that is simply missing', async () => {
    const t0 = Date.now()
    await expect(readFileWithRetry(join(dir, 'yok.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(Date.now() - t0).toBeLessThan(40)
  })
})
