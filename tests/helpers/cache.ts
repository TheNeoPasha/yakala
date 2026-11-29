/**
 * Caches that test files share under test-output (generated media, a copied browser). Vitest runs
 * test files in parallel, and more than one run can work in the same checkout, so a cache is often
 * wanted by several processes at the same moment.
 *
 * A cached file or folder is made under a unique temporary name next to its place, checked, and
 * only then renamed into place, with a ready stamp beside it (<name>.ok: the recipe it was made
 * with and its size, or the size of every file of a folder). Only a copy whose stamp matches is
 * trusted, so a half-written file (of a writer still at work, or of a killed run) never passes,
 * and a copy without a matching stamp (one from before the stamps, or of another recipe) is made
 * again once. When a concurrent writer finished first, its copy stays and the later one is dropped.
 *
 * Windows refuses to rename over, or to move, a file that another process has open (EPERM, EBUSY):
 * that is retried for a few seconds. A copy still in use after that is never deleted: this process
 * then works with its own fresh copy, under its temporary name, and a later run tries again.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'

export interface CacheSpec {
  /** What the copy is made from (tool arguments, a version, a source): a stamp of another recipe is not trusted. */
  recipe: string
  /** A folder, whose stamp lists every file in it, instead of a single file. */
  dir?: boolean
  /**
   * An untrusted copy in place that passes this check is stamped as it is instead of made again.
   * Only for plain copies, which can be compared with their source exactly: a cut-off MP4 can still
   * look fine to ffprobe, so generated media are always made again.
   */
  adopt?: (path: string) => boolean
}

/** How long a rename that Windows refuses because a file is open is retried. */
const BUSY_RETRY_MS = 4_000
/** A holder only renames and writes a stamp: a lock this old was left by a killed run. */
const LOCK_STALE_MS = 30_000
const LOCK_WAIT_MS = 120_000
/** What Windows answers while another process has the file (or a file in the folder) open. */
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES'])

const errCode = (e: unknown): string => (e as NodeJS.ErrnoException | undefined)?.code ?? ''

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return errCode(e) === 'EPERM'
  }
}

/** A unique name next to `path` that keeps its extension (ffmpeg picks the format by it): <name>.<tag>-<pid>-<random><ext>. */
function sibling(path: string, tag: 'tmp' | 'old'): string {
  const ext = extname(path)
  return join(dirname(path), `${basename(path, ext)}.${tag}-${process.pid}-${randomBytes(4).toString('hex')}${ext}`)
}

/** Removes what nobody else uses (a temporary of ours, a copy moved aside); one still held is left to sweep(). */
function remove(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch {
    /* held a moment longer (a virus scan, say): a later run sweeps it */
  }
}

/** Runs `fn` until Windows stops refusing it as busy: false when it still does after BUSY_RETRY_MS. */
function retryBusy(fn: () => void): boolean {
  const deadline = Date.now() + BUSY_RETRY_MS
  for (let wait = 25; ; wait = Math.min(wait * 2, 400)) {
    try {
      fn()
      return true
    } catch (e) {
      if (!BUSY.has(errCode(e))) throw e
    }
    if (Date.now() >= deadline) return false
    sleepSync(wait)
  }
}

function sizeOf(file: string): number {
  try {
    const st = statSync(file, { throwIfNoEntry: false })
    return st?.isFile() ? st.size : -1
  } catch {
    return -1
  }
}

/** Every file in `dir`, by relative path ("/" between folders), with its size. */
export function listFiles(dir: string): Record<string, number> {
  const files: Record<string, number> = {}
  const walk = (d: string, rel: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(join(d, e.name), r)
      else if (e.isFile()) files[r] = statSync(join(d, e.name)).size
    }
  }
  walk(dir, '')
  return files
}

/** Whether `copy` has every file of `source`, each of the same size: a finished copy. */
export function sameFiles(source: string, copy: string): boolean {
  try {
    const want = Object.entries(listFiles(source))
    return want.length > 0 && want.every(([rel, size]) => sizeOf(join(copy, rel)) === size)
  } catch {
    return false
  }
}

interface Stamp {
  recipe: string
  size?: number
  files?: Record<string, number>
}

const stampPath = (path: string): string => `${path}.ok`

function stampOf(path: string, spec: CacheSpec): Stamp {
  return spec.dir ? { recipe: spec.recipe, files: listFiles(path) } : { recipe: spec.recipe, size: sizeOf(path) }
}

/** Whether the copy at `path` has a stamp of this recipe, and is what the stamp describes. */
export function isCached(path: string, spec: CacheSpec): boolean {
  let s: Stamp
  try {
    s = JSON.parse(readFileSync(stampPath(path), 'utf8')) as Stamp
  } catch {
    return false
  }
  if (s?.recipe !== spec.recipe) return false
  if (!spec.dir) return typeof s.size === 'number' && s.size > 0 && sizeOf(path) === s.size
  const files = Object.entries(s.files ?? {})
  return files.length > 0 && files.every(([rel, size]) => sizeOf(join(path, rel)) === size)
}

function writeStamp(path: string, stamp: Stamp): void {
  const tmp = sibling(stampPath(path), 'tmp')
  writeFileSync(tmp, JSON.stringify(stamp))
  if (!retryBusy(() => renameSync(tmp, stampPath(path)))) remove(tmp) // not stamped: made again next time
}

/** Runs `fn` while no other process publishes `path` (a lock folder: creating one is atomic). */
function locked<T>(path: string, fn: () => T): T {
  const lock = `${path}.lock`
  const deadline = Date.now() + LOCK_WAIT_MS
  for (;;) {
    try {
      mkdirSync(lock)
      break
    } catch (e) {
      if (errCode(e) !== 'EEXIST' && !BUSY.has(errCode(e))) throw e
    }
    let age = 0
    try {
      age = Date.now() - statSync(lock).mtimeMs
    } catch {
      /* released just now: try again */
    }
    if (age > LOCK_STALE_MS) {
      // left by a killed run: moved out of the way (only one process can do that), then try again
      const away = sibling(lock, 'old')
      try {
        renameSync(lock, away)
        remove(away)
        continue
      } catch {
        /* another process took it over first */
      }
    }
    if (Date.now() > deadline) throw new Error(`${lock} is still held after ${LOCK_WAIT_MS / 1000} s`)
    sleepSync(20 + Math.floor(Math.random() * 40))
  }
  try {
    return fn()
  } finally {
    remove(lock)
  }
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Removes what killed runs left next to `path`: temporaries and moved-aside copies of processes that are gone. */
function sweep(path: string): void {
  let names: string[]
  try {
    names = readdirSync(dirname(path))
  } catch {
    return
  }
  const leftovers = [path, stampPath(path), `${path}.lock`].map((p) => {
    const ext = extname(p)
    return new RegExp(`^${escapeRe(basename(p, ext))}\\.(?:tmp|old)-(\\d+)-[0-9a-f]{8}${escapeRe(ext)}$`)
  })
  for (const name of names) {
    const pid = Number(leftovers.map((re) => re.exec(name)?.[1]).find(Boolean) ?? 0)
    if (pid && pid !== process.pid && !alive(pid)) remove(join(dirname(path), name))
  }
}

/** Whether a trusted copy is in place (an adoptable one gets its stamp first), after clearing what gone processes left. */
function lookup(path: string, spec: CacheSpec): boolean {
  mkdirSync(dirname(path), { recursive: true })
  sweep(path)
  if (isCached(path, spec)) return true
  const { adopt } = spec
  if (adopt && existsSync(path)) {
    const adopted = locked(path, () => {
      if (isCached(path, spec)) return true
      if (!adopt(path)) return false
      writeStamp(path, stampOf(path, spec))
      return true
    })
    if (adopted) return true
  }
  return false
}

/** Puts `tmp` in the place of the untrusted copy at `path`: false, and that copy left alone, while it is in use. */
function replace(tmp: string, path: string, dir: boolean): boolean {
  if (!dir) return retryBusy(() => renameSync(tmp, path))
  // A folder is not renamed over another one: the old one moves aside first (refused while a file in it is open).
  const aside = sibling(path, 'old')
  if (!retryBusy(() => renameSync(path, aside))) return false
  const placed = retryBusy(() => renameSync(tmp, path))
  remove(aside) // nothing in it was open (else it would not have moved), and nobody knows its new name
  return placed
}

/** Renames the finished `tmp` into place and stamps it, unless a trusted copy got there first. Returns the path to use. */
function publish(tmp: string, path: string, spec: CacheSpec): string {
  const stamp = stampOf(tmp, spec)
  return locked(path, () => {
    if (isCached(path, spec)) {
      remove(tmp) // a concurrent writer finished first: its copy stays
      return path
    }
    const placed = existsSync(path) ? replace(tmp, path, !!spec.dir) : retryBusy(() => renameSync(tmp, path))
    if (!placed) {
      // ours for this process only; vitest may end its workers without 'exit', and then sweep() clears it later
      process.once('exit', () => remove(tmp))
      return tmp
    }
    writeStamp(path, stamp)
    return path
  })
}

/**
 * The cached file (or folder) at `path`, made by `make` when no trusted copy is there. `make` gets a
 * temporary path in the same folder, with the same extension, to write and check, and throws when
 * the result is not right. Returns the path to use: `path`, or, when an untrusted old copy there is
 * still in use by another process, this process's own fresh copy (cleared once this process is gone).
 */
export function cached(path: string, spec: CacheSpec & { make: (tmp: string) => void }): string {
  if (lookup(path, spec)) return path
  const tmp = sibling(path, 'tmp')
  try {
    spec.make(tmp)
  } catch (e) {
    remove(tmp)
    throw e
  }
  return publish(tmp, path, spec)
}

/** cached() with a `make` that works asynchronously. */
export async function cachedAsync(path: string, spec: CacheSpec & { make: (tmp: string) => Promise<void> }): Promise<string> {
  if (lookup(path, spec)) return path
  const tmp = sibling(path, 'tmp')
  try {
    await spec.make(tmp)
  } catch (e) {
    remove(tmp)
    throw e
  }
  return publish(tmp, path, spec)
}
