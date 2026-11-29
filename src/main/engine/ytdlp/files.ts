/**
 * Output naming and partial-file cleanup for yt-dlp downloads.
 *
 * A download owns exactly the files `<base>.<tokens…>` in its output folder whose tokens are all
 * things yt-dlp writes: format ids (`f137`), `temp`, media / subtitle / thumbnail extensions,
 * `part`, `part-Frag12`, `ytdl`, and a subtitle language. Anything else that merely starts with
 * the base (e.g. the user's own "Video.notes.docx") is never touched.
 */
import { access, readdir, rm } from 'node:fs/promises'
import { join, parse, resolve } from 'node:path'
import { baseNameTaken, isPathInside, sanitizeFileName, uniqueBaseName } from '../../util/files'

const MEDIA_EXTS = new Set([
  'mp4', 'm4v', 'mkv', 'webm', 'mov', 'flv', '3gp', 'ts', 'mts', 'avi', 'ogv',
  'm4a', 'mka', 'opus', 'ogg', 'oga', 'mp3', 'aac', 'flac', 'wav', 'alac', 'aiff', 'weba', 'wma'
])
const SUB_EXTS = new Set(['vtt', 'srt', 'ass', 'ssa', 'ttml', 'srv1', 'srv2', 'srv3', 'json3', 'lrc', 'dfxp', 'sbv'])
const THUMB_EXTS = new Set(['webp', 'jpg', 'jpeg', 'png'])
const MISC_EXTS = new Set(['part', 'ytdl', 'temp', 'description', 'info'])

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

function sameName(a: string, b: string): boolean {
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
 * given, a `f<id>` token must be one of them (so "<base>.final.mov" is never taken for format "inal").
 */
export function isOwnedName(name: string, base: string, formatIds?: ReadonlySet<string>): boolean {
  if (name.length <= base.length + 1) return false
  if (name[base.length] !== '.' || !sameName(name.slice(0, base.length), base)) return false
  const tokens = name.slice(base.length + 1).toLowerCase().split('.')
  if (!tokens.length || tokens.some((t) => !t)) return false
  // the token before a subtitle extension may be a language code: <base>.en.vtt, <base>.pt-BR.srt
  let langAllowedAt = -1
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (SUB_EXTS.has(tokens[i])) {
      langAllowedAt = i - 1
      break
    }
  }
  const ids = formatIds && formatIds.size ? new Set([...formatIds].map((x) => x.toLowerCase())) : undefined
  return tokens.every((t, i) => {
    if (isExt(t)) return true
    if (/^part-frag\d+$/.test(t)) return true
    if (i === 0 && /^f[\w-]{1,60}$/.test(t)) return ids ? ids.has(t.slice(1)) : true // f137, f251-drc, fhls-1080p
    if (i === langAllowedAt && /^[a-z]{2,3}(?:[-_][\w]{2,8})*$/i.test(t)) return true
    return false
  })
}

/** Lists the owned files of `base` in `dir`. */
export async function listOwnedFiles(dir: string, base: string, formatIds?: ReadonlySet<string>): Promise<string[]> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  return names.filter((n) => isOwnedName(n, base, formatIds)).map((n) => join(dir, n))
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
  const keepLower = new Set(keep.map((k) => k.toLowerCase()))
  const removed: string[] = []
  for (const p of await listOwnedFiles(dir, base, formatIds)) {
    if (keepLower.has(p.toLowerCase()) || !isPathInside(p, dir)) continue
    // Windows can briefly hold handles of a just-killed process; retry a few times.
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await rm(p, { force: true, recursive: false })
        removed.push(p)
        break
      } catch {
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
