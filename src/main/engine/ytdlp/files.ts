/**
 * Output naming and partial-file cleanup for yt-dlp downloads.
 *
 * While it works, a download's files have a name that nobody else's have: "<title>.yakala-3f9c2a.f137.mp4.part". What
 * begins like that is its own, so it can be believed, changed and deleted. The finished file gets the video's name at the
 * very end (finish.ts): until then neither a file of the person's own with that name nor another video that is called the
 * same (every Reel of an account is) can be taken for it.
 *
 * Yakala 1.0.5 used the video's name from the start. What it left unfinished gets a name of its own when it goes on
 * (download.ts, adopt). Until then it owns the files `<base>.<tokens…>` whose tokens are all things yt-dlp writes: format
 * ids (`f137`), `temp`, media / subtitle / thumbnail extensions, `part`, `part-Frag12`, `ytdl`, and a subtitle language.
 * Anything else that merely starts with the base (e.g. the user's own "Video.notes.docx") is never touched.
 */
import { randomBytes } from 'node:crypto'
import { readdirSync, type Stats } from 'node:fs'
import { access, open, readdir, rm, stat, unlink } from 'node:fs/promises'
import { basename, join, parse, resolve } from 'node:path'
import { baseNameTaken, isPathInside, sanitizeFileName, uniqueBaseName } from '../../util/files'
import { within } from '../http/checkpoint'

/** Every ending of video and sound that yt-dlp 2026.11.23 writes (_UnsafeExtensionError.ALLOWED_EXTENSIONS). */
const MEDIA_EXTS = new Set([
  'mp4', 'm4v', 'mkv', 'webm', 'mov', 'flv', '3gp', 'ts', 'mts', 'avi', 'ogv',
  '3g2', 'divx', 'f4v', 'ismv', 'm2t', 'm2ts', 'm2v', 'm4s', 'mk3d', 'mp2v', 'mp4v', 'mpe', 'mpeg', 'mpeg1', 'mpeg2', 'mpeg4', 'mpg',
  'mxf', 'ogm', 'qt', 'rm', 'unknown_video', 'vid', 'vob', 'vp9', 'wmv',
  'm4a', 'mka', 'opus', 'ogg', 'oga', 'mp3', 'aac', 'flac', 'wav', 'alac', 'aiff', 'weba', 'wma',
  '3ga', 'ac3', 'adts', 'aif', 'ape', 'asf', 'au', 'dts', 'f4a', 'f4b', 'isma', 'm4b', 'm4r', 'mp1', 'mp2', 'mp4a', 'mpa', 'mpga',
  'ogx', 'ra', 'shn', 'spx', 'vorbis'
])
const SUB_EXTS = new Set(['vtt', 'srt', 'ass', 'ssa', 'ttml', 'srv1', 'srv2', 'srv3', 'json3', 'lrc', 'dfxp', 'sbv'])
const THUMB_EXTS = new Set(['webp', 'jpg', 'jpeg', 'png'])
const MISC_EXTS = new Set(['part', 'ytdl', 'temp', 'description', 'info'])

const WORK_NAME = /\.yakala-[\da-f]{6}$/
const WORK_FILE = /\.yakala-[\da-f]{6}\./

/** What a new download's files are called while it works: of `base` as much as there is room for (`max` characters in all). */
export function newWorkName(base: string, max: number): string {
  const own = `.yakala-${randomBytes(3).toString('hex')}`
  return `${sanitizeFileName(base, max - own.length)}${own}`
}

export const isWorkName = (base: string): boolean => WORK_NAME.test(base)

const isExt = (t: string): boolean => MEDIA_EXTS.has(t) || SUB_EXTS.has(t) || THUMB_EXTS.has(t) || MISC_EXTS.has(t)

/**
 * Case folding as NTFS compares names, one character at a time through a table of simple pairs:
 * 'i' matches 'I' and 'ş' matches 'Ş', but the dotless 'ı' does not match 'I' (whose own lower
 * case is 'i'), the dotted 'İ' does not match 'i', and 'ß' has no single upper-case letter. So a
 * letter is folded only when its upper case is one letter that folds back to it. Folding 'ı' to
 * 'I' here once let cancelling "ışık" delete another download's "IŞIK.mp4". (manager.ts pathKey
 * folds by the same rule.)
 */
function fold(s: string): string {
  let out = ''
  for (const ch of s) {
    const up = ch.toUpperCase()
    out += up !== ch && up.length === ch.length && up.toLowerCase() === ch ? up : ch
  }
  return out
}

export function sameName(a: string, b: string): boolean {
  return a === b || fold(a) === fold(b)
}

/**
 * One key per folder however it is written (slashes, `.`, `..`, a trailing separator, case), so
 * two downloads into one folder see each other's reserved names.
 */
export function folderKey(dir: string): string {
  return fold(resolve(dir))
}

/** 'Q:' when the drive (or network share) of `dir` is not there at all: unplugged, unmapped, offline. */
export async function unavailableDrive(dir: string): Promise<string | undefined> {
  const root = parse(resolve(dir)).root
  if (!root) return undefined
  try {
    await access(root)
    return undefined
  } catch {
    return root.replace(/[\\/]+$/, '')
  }
}

/**
 * True when `name` is a file yt-dlp may have written for `base`.
 * `formatIds` — the format ids this download really used (from yt-dlp's before_dl print); when
 * given, a `f<id>` token must be one of them (so "<base>.final.mov" is never taken for format "inal"),
 * and it may have any characters ("video=4500000", "hls-2.5M").
 */
export function isOwnedName(name: string, base: string, formatIds?: ReadonlySet<string>): boolean {
  if (name.length <= base.length + 1) return false
  if (name[base.length] !== '.' || !sameName(name.slice(0, base.length), base)) return false
  if (isWorkName(base)) return true
  const rest = name.slice(base.length + 1).toLowerCase()
  const ids = [...(formatIds ?? [])].map((x) => `f${x.toLowerCase()}.`).filter((x) => rest.startsWith(x))
  const id = ids.sort((a, b) => b.length - a.length)[0]
  const tokens = rest.slice(id?.length ?? 0).split('.')
  if (!tokens.length || tokens.some((t) => !t)) return false
  // the token before a subtitle extension may be a language code: <base>.en.vtt, <base>.pt-BR.srt
  let langAllowedAt = -1
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (SUB_EXTS.has(tokens[i])) {
      langAllowedAt = i - 1
      break
    }
  }
  return tokens.every((t, i) => {
    // "parca.mp4.mp4" and "parca.mp4.srt" are of another video, which is called "parca.mp4". (But "rm" is Romansh, and "ts" is Tsonga.)
    if (i > 0 && MEDIA_EXTS.has(tokens[i - 1]) && !/^(?:part(?:-frag\d+)?|ytdl)$/.test(t) && !(SUB_EXTS.has(t) && /^(?:rm|ts)$/.test(tokens[i - 1]))) return false
    if (isExt(t)) return true
    if (/^part-frag\d+$/.test(t)) return true
    if (i === 0 && /^f[\w-]{1,60}$/.test(t)) return !formatIds?.size // f137, f251-drc, fhls-1080p
    if (i === langAllowedAt && /^[a-z]{2,3}(?:[-_][\w]{2,8})*$/i.test(t)) return true
    return false
  })
}

/** A process that was just ended may hold a file for a moment longer, or a virus scanner looks at a new one first. */
export async function stubborn<T>(act: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await act()
    } catch (e) {
      if (attempt > 6 || !/^(?:EPERM|EBUSY|EACCES)$/.test((e as NodeJS.ErrnoException).code ?? '')) throw e
      await new Promise((r) => setTimeout(r, 150 * attempt))
    }
  }
}

/** Undefined: there is none. When Windows does not say, that is an error: a file that only seems to be gone would begin anew. */
export const statOf = (path: string): Promise<Stats | undefined> =>
  stubborn(() => stat(path)).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return undefined
    throw e
  })
export const sizeOf = async (path: string): Promise<number | undefined> => (await statOf(path))?.size

/**
 * A file is on the disk before it is called finished: after a power cut it would have its size, and zeros. Throws when
 * the disk is full or broken; some drives cannot be asked, and a slow one is not waited for without end.
 */
export async function toDisk(path: string, ms = 60_000): Promise<void> {
  const fh = await stubborn(() => open(path, 'r+')).catch(() => undefined)
  const flushed = fh?.datasync().finally(() => fh.close())
  flushed?.catch(() => {})
  try {
    if (flushed) await within(flushed, ms)
  } catch (e) {
    if (/^(?:ENOSPC|EDQUOT|EIO)$/.test((e as NodeJS.ErrnoException).code ?? '')) throw e
  }
}

/** The owned files of `base` in `dir`. Throws when nobody can say which ones are there (the drive is gone). */
export async function ownFilesIn(dir: string, base: string, formatIds?: ReadonlySet<string>): Promise<string[]> {
  return (await readdir(dir)).filter((n) => isOwnedName(n, base, formatIds)).map((n) => join(dir, n))
}

/** As ownFilesIn(); none when nobody can say. */
export const listOwnedFiles = (dir: string, base: string, formatIds?: ReadonlySet<string>): Promise<string[]> => ownFilesIn(dir, base, formatIds).catch(() => [])

/**
 * What a download that 1.0.5 left unfinished has in `dir`. "<base>.mp4" is finished, so it may be anybody's, and so may the
 * subtitles and the picture beside it.
 */
export async function unfinishedOf105(dir: string, base: string, formatIds?: ReadonlySet<string>): Promise<string[]> {
  const files = (await listOwnedFiles(dir, base, formatIds)).map((path) => ({ path, tokens: basename(path).slice(base.length + 1).toLowerCase().split('.') }))
  const finished = files.some(({ tokens }) => tokens.length === 1 && MEDIA_EXTS.has(tokens[0]))
  return files.flatMap(({ path, tokens }) => {
    const last = tokens[tokens.length - 1]
    // yt-dlp's subtitles have their language in the name.
    const beside = (tokens.length === 1 ? THUMB_EXTS : SUB_EXTS).has(last)
    return (beside ? !finished : tokens.length > 1) ? [path] : []
  })
}

/**
 * Deletes everything a (non-completed) download of `base` left in `dir`.
 * `keep` — absolute paths that must survive (e.g. a completed final file).
 */
export async function deleteOwnedFiles(
  dir: string,
  base: string,
  keep: readonly string[] = [],
  formatIds?: ReadonlySet<string>
): Promise<string[]> {
  if (!base || !dir) return []
  const done = new Set(keep.map((k) => k.toLowerCase()))
  const removed: string[] = []
  // Until nothing new is there: an ffmpeg that was started when yt-dlp was ended goes on, and begins its file while the ones that
  // it reads cannot be deleted yet.
  for (;;) {
    const files = (await listOwnedFiles(dir, base, formatIds)).filter((p) => !done.has(p.toLowerCase()))
    if (!files.length) return removed
    for (const p of files) done.add(p.toLowerCase())
    removed.push(...(await removeFiles(dir, files)))
  }
}

/** By then every ffmpeg is done, however large the video. */
const LEFT_OVER_MS = 15 * 60_000

/**
 * Deletes a file that may still be written. When Yakala or yt-dlp is gone in the middle of a last step (a crash, "End task"), the
 * ffmpeg that yt-dlp had started goes on until it is done, and lets nobody delete what it writes (EBUSY). `waits` is called as
 * long as that takes; what it throws ends it.
 */
export async function removeOnceDone(path: string, waits: () => void = () => {}): Promise<void> {
  const until = Date.now() + LEFT_OVER_MS
  for (let refused = 0; ; ) {
    try {
      return await unlink(path)
    } catch (e) {
      const { code = '' } = e as NodeJS.ErrnoException
      if (code === 'ENOENT') return
      if (Date.now() > until || !(code === 'EBUSY' || (/^(?:EPERM|EACCES)$/.test(code) && ++refused < 10))) throw e
    }
    waits()
    await new Promise((r) => setTimeout(r, 300))
  }
}

/** Deletes `paths`, as far as they are in `dir`; which ones are gone. One that is still written goes later. */
export async function removeFiles(dir: string, paths: readonly string[]): Promise<string[]> {
  const removed: string[] = []
  for (const p of paths) {
    if (!isPathInside(p, dir)) continue
    // Windows can briefly hold handles of a just-killed process; retry a few times.
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await rm(p, { force: true, recursive: false })
        removed.push(p)
        break
      } catch {
        if (attempt === 5 && WORK_FILE.test(basename(p))) void removeOnceDone(p).catch(() => {})
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)))
      }
    }
  }
  return removed
}

/**
 * Leaves room for yt-dlp's suffixes (".f251-drc.webm.part-Frag123.part") inside a 255-char
 * component and keeps full paths under the classic 260-char MAX_PATH where possible.
 */
export function baseBudget(dir: string): number {
  const suffix = 32
  const pathBudget = 259 - dir.length - 1 - suffix
  return Math.max(40, Math.min(150, pathBudget))
}

/**
 * Base file name (no extension) for a new download: sanitized, length-limited, unique in `dir`
 * and not `reserved` (lower-cased bases of downloads that are starting right now in the same dir).
 */
export function decideBase(dir: string, wanted: string | undefined, fallback: string, reserved: ReadonlySet<string> = new Set()): string {
  const clean = sanitizeFileName(wanted?.trim() ? wanted : fallback || 'video', baseBudget(dir))
  if (!reserved.size) return uniqueBaseName(dir, clean)
  const free = (b: string): boolean => !reserved.has(b.toLowerCase()) && !baseNameTaken(dir, b)
  if (free(clean)) return clean
  for (let i = 2; i < 10_000; i++) {
    const candidate = `${clean} (${i})`
    if (free(candidate)) return candidate
  }
  return `${clean} (${Date.now()})`
}

/**
 * `base`, or with a number: no file in `dir` is called so, or so and a dot and anything. (The files of downloads that are still
 * at work do not count, this one's are among them.)
 */
export function freeBase(dir: string, base: string, reserved: ReadonlySet<string> = new Set()): string {
  let names: string[] = []
  try {
    names = readdirSync(dir).filter((n) => !WORK_FILE.test(n))
  } catch {
    /* the rename will say what is wrong */
  }
  const lower = names.map((n) => n.toLowerCase())
  const taken = (b: string): boolean => lower.some((n) => n === b.toLowerCase() || n.startsWith(`${b.toLowerCase()}.`))
  if (!taken(base)) return base
  for (let i = 2; ; i++) {
    const b = `${base} (${i})`
    if (!reserved.has(b.toLowerCase()) && !taken(b)) return b
  }
}
