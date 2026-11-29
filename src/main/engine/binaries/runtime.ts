/**
 * PyInstaller runtime folders (`_MEIxxxx`) of yt-dlp.exe.
 *
 * The one-file yt-dlp.exe unpacks itself into %TMP%\_MEIxxxx and removes that folder on a normal
 * exit, but not when it is killed (pause / cancel / app quit), so we sweep them. The folder of a
 * yt-dlp that is still running must never be touched: its JS challenge solver and lazily imported
 * modules are read from there, and deleting what *can* be deleted while the DLLs stay locked broke
 * a running YouTube download ("Failed to load challenge solver lib script … lib.min.js"). The temp
 * folder can be shared by several app instances, and our own process counter knows nothing about
 * theirs, so every folder is checked on its own:
 *  - younger than `minAgeMs` → skipped (a yt-dlp may be unpacking into it right now);
 *  - its Python DLL cannot be deleted → a running process has it mapped → skipped. (Renaming the
 *    folder is NOT a reliable test: some volumes allow renaming a folder with mapped DLLs.)
 * Only then is the rest removed.
 */
import { randomBytes } from 'node:crypto'
import { readdir, rename, rm, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'

/** `_MEIxxxx` runtime folders, and `tmp…` files/folders Python or ffmpeg left in the same TMP. */
const RUNTIME_ENTRY = /^(?:_MEI\w+|tmp[\w.-]*)$/i
const DOOMED = /\.del-[0-9a-f]{8}$/i
/** python314.dll first (always loaded while yt-dlp runs), then python3.dll. */
const PYTHON_DLL = /^python\d*\.dll$/i

/**
 * True when a running process still has the interpreter of this yt-dlp folder loaded: a one-folder
 * build keeps it in `_internal`. Only for folders about to be deleted: when nothing runs from it,
 * the interpreter DLL is gone afterwards.
 */
export async function buildInUse(folder: string): Promise<boolean> {
  return (await inUse(join(folder, '_internal'))) || (await inUse(folder))
}

/** True when a running process still has this runtime folder's interpreter loaded. */
async function inUse(folder: string): Promise<boolean> {
  let names: string[]
  try {
    names = await readdir(folder)
  } catch {
    return false
  }
  const dlls = names.filter((n) => PYTHON_DLL.test(n)).sort((a, b) => b.length - a.length)
  for (const dll of dlls) {
    try {
      await unlink(join(folder, dll))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return true
    }
  }
  return false
}

/** Removes unused runtime leftovers in `dir`; returns the names that were removed. */
export async function sweepRuntimeDirs(dir: string, opts: { shouldStop?: () => boolean; minAgeMs?: number; now?: number } = {}): Promise<string[]> {
  const minAge = opts.minAgeMs ?? 120_000
  const now = opts.now ?? Date.now()
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const removed: string[] = []
  for (const n of names) {
    if (opts.shouldStop?.()) break
    const p = join(dir, n)
    if (DOOMED.test(n)) {
      await rm(p, { recursive: true, force: true }).catch(() => {}) // left by an interrupted sweep
      continue
    }
    if (!RUNTIME_ENTRY.test(n)) continue
    let isDir: boolean
    try {
      const s = await stat(p)
      if (minAge > 0 && now - s.mtimeMs < minAge) continue
      isDir = s.isDirectory()
    } catch {
      continue
    }
    if (isDir && (await inUse(p))) continue
    try {
      // Rename first so a half-finished delete never leaves a folder that looks usable.
      const doomed = `${p}.del-${randomBytes(4).toString('hex')}`
      await rename(p, doomed)
      await rm(doomed, { recursive: true, force: true })
      removed.push(n)
    } catch {
      /* a file is still busy (e.g. an open tmp file): next sweep */
    }
  }
  return removed
}
