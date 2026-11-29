/**
 * Shared file-name helpers for every engine and the manager. Pure Node (no electron).
 */
import { existsSync, readdirSync } from 'node:fs'
import { join, relative, resolve, isAbsolute, extname, basename } from 'node:path'

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i
// Characters Windows forbids in file names, plus control characters.
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f\u007f]/g
/**
 * Bidi embeddings / overrides / isolates: in a file name they disguise the extension
 * ("Fatura\u202Efdp.exe" shows in Explorer as "Faturaexe.pdf"). Real RTL text does not need them.
 */
export const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g

/**
 * Turns any title into a safe Windows file name (no extension handling).
 * Keeps Unicode (Turkish letters, emoji, RTL text) — only strips what Windows rejects and bidi
 * controls (see BIDI_CONTROLS).
 */
export function sanitizeFileName(input: string, maxLength = 180): string {
  let s = (input ?? '').normalize('NFC').replace(BIDI_CONTROLS, '')
  s = s.replace(FORBIDDEN, (ch) => (ch === ':' ? ' -' : ch === '"' ? "'" : ch === '/' || ch === '\\' || ch === '|' ? '-' : ''))
  s = s.replace(/\s+/g, ' ').trim()
  // Windows strips trailing dots/spaces; leading dots make hidden-looking files.
  s = s.replace(/^[.\s]+/, '').replace(/[.\s]+$/, '')
  if (!s) s = 'video'
  if (RESERVED.test(s)) s = `_${s}`
  // Trim by UTF-16 length but never cut a surrogate pair in half.
  if (s.length > maxLength) {
    let cut = maxLength
    const code = s.charCodeAt(cut - 1)
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1
    s = s.slice(0, cut).replace(/[.\s]+$/, '')
  }
  return s
}

/** Splits "name.ext" → ["name", "ext"] (ext without dot, lower-case; "" if none). */
export function splitExt(fileName: string): [string, string] {
  const ext = extname(fileName)
  if (!ext || ext.length > 8) return [fileName, '']
  return [fileName.slice(0, -ext.length), ext.slice(1).toLowerCase()]
}

/**
 * True when some file in `dir` already uses this base name with any extension
 * (covers final files and yt-dlp intermediates like "<base>.f137.mp4", "<base>.mp4.part").
 */
export function baseNameTaken(dir: string, base: string): boolean {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return false
  }
  const lower = base.toLowerCase()
  return entries.some((e) => {
    const l = e.toLowerCase()
    return l === lower || l.startsWith(lower + '.')
  })
}

/**
 * Returns a base name that is free in `dir`: "Title", "Title (2)", "Title (3)" …
 * When `ext` is given only "<base>.<ext>" (+ ".part") collisions are checked; otherwise any extension counts.
 */
export function uniqueBaseName(dir: string, base: string, ext?: string): string {
  const taken = (b: string): boolean =>
    ext ? existsSync(join(dir, `${b}.${ext}`)) || existsSync(join(dir, `${b}.${ext}.part`)) : baseNameTaken(dir, b)
  if (!taken(base)) return base
  for (let i = 2; i < 10_000; i++) {
    const candidate = `${base} (${i})`
    if (!taken(candidate)) return candidate
  }
  return `${base} (${Date.now()})`
}

/** true if `child` is `parent` itself or inside it (after resolving). */
export function isPathInside(child: string, parent: string): boolean {
  const rel = relative(resolve(parent), resolve(child))
  return rel === '' || (!!rel && !rel.startsWith('..') && !isAbsolute(rel))
}

/** Escapes a literal path for use inside a yt-dlp output template (% → %%). */
export function escapeOutputTemplate(literal: string): string {
  return literal.replace(/%/g, '%%')
}

export { basename, extname, join }
