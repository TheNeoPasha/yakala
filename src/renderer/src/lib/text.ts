/** Small, pure text helpers (Unicode / Turkish aware). */

/**
 * Folds text for forgiving search: Turkish-aware lower-casing, then diacritics removed and
 * dotless ı → i, so "sarki", "ŞARKI" and "şarkı" all match each other.
 */
export function foldForSearch(input: string): string {
  return input
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Stable 32-bit FNV-1a hash (palette picking, deterministic mock data). */
export function hashString(input: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** First letter for avatar-style fallbacks: "instagram.com" → "I" (an address is no Turkish word), "istanbul gezisi" → "İ". */
export function initialOf(input: string | undefined): string {
  const s = (input ?? '').replace(/^(https?:\/\/)?(www\.)?/i, '').trim()
  const first = Array.from(s)[0] ?? '?'
  return /^[^\s/]+\.[a-z]{2,}(?:[/:?#]|$)/i.test(s) ? first.toUpperCase() : first.toLocaleUpperCase('tr-TR')
}

/**
 * Shortens a long Windows path in the middle, keeping the drive and the last folders:
 * "C:\Users\Kullanici\Videos\Yakala\Belgeseller" → "C:\Users\…\Yakala\Belgeseller".
 */
export function shortenPath(path: string, max = 48): string {
  if (!path || path.length <= max) return path
  const sep = path.includes('\\') ? '\\' : '/'
  const parts = path.split(sep).filter((p, i) => p !== '' || i === 0)
  if (parts.length <= 3) return `${path.slice(0, Math.ceil(max / 2) - 1)}…${path.slice(-Math.floor(max / 2))}`
  const head = parts.slice(0, 2).join(sep)
  let tail = parts[parts.length - 1]
  for (let i = parts.length - 2; i >= 2; i--) {
    const next = `${parts[i]}${sep}${tail}`
    if (head.length + next.length + 3 > max) break
    tail = next
  }
  const out = `${head}${sep}…${sep}${tail}`
  return out.length < path.length ? out : path
}

/** Splits "name.ext" into ["name", "ext"]; extensions longer than 8 chars are not treated as such. */
export function splitFileName(fileName: string): [string, string] {
  const i = fileName.lastIndexOf('.')
  if (i <= 0 || i === fileName.length - 1) return [fileName, '']
  const ext = fileName.slice(i + 1)
  if (ext.length > 8 || /\s/.test(ext)) return [fileName, '']
  return [fileName.slice(0, i), ext]
}

// Characters Windows forbids in file names, plus control characters.
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f\u007f]/g

/** True when the base name contains characters Windows does not allow. */
export function hasForbiddenFileChars(name: string): boolean {
  FORBIDDEN.lastIndex = 0
  return FORBIDDEN.test(name)
}

/** Mirrors the main-process sanitizer closely enough for live feedback in inputs. */
export function cleanFileBaseName(name: string): string {
  return name
    .normalize('NFC')
    .replace(FORBIDDEN, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
    .slice(0, 180)
}
