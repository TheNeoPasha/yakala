/**
 * File names for direct downloads: Content-Disposition (RFC 6266 + RFC 5987/8187 `filename*`,
 * RFC 2231 continuations), the final URL's last path segment, or `download` + MIME extension.
 */
import { sanitizeFileName, splitExt } from '../../util/files'

const MIME_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/x-m4v': 'm4v',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/quicktime': 'mov',
  'video/x-msvideo': 'avi',
  'video/x-ms-wmv': 'wmv',
  'video/x-flv': 'flv',
  'video/mp2t': 'ts',
  'video/mpeg': 'mpg',
  'video/3gpp': '3gp',
  'video/ogg': 'ogv',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/webm': 'weba',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/x-7z-compressed': '7z',
  'application/vnd.rar': 'rar',
  'application/x-rar-compressed': 'rar',
  'application/gzip': 'gz',
  'application/x-gzip': 'gz',
  'application/x-tar': 'tar',
  'application/x-xz': 'xz',
  'application/x-bzip2': 'bz2',
  'application/x-msdownload': 'exe',
  'application/vnd.microsoft.portable-executable': 'exe',
  'application/x-msi': 'msi',
  'application/x-ms-installer': 'msi',
  'application/x-iso9660-image': 'iso',
  'application/x-apple-diskimage': 'dmg',
  'application/vnd.android.package-archive': 'apk',
  'application/x-bittorrent': 'torrent',
  'application/epub+zip': 'epub',
  'application/json': 'json',
  'application/xml': 'xml',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'font/ttf': 'ttf',
  'font/otf': 'otf',
  'font/woff2': 'woff2'
}

/** Server-side script extensions that say nothing about the payload ("download.php"). */
const SCRIPT_EXT = new Set(['php', 'asp', 'aspx', 'jsp', 'cgi', 'pl', 'do', 'action', 'ashx', 'axd'])

/** Types of files that are never text: video, audio, pictures, archives, programs, disk images. */
export const BINARY_EXT =
  /^(?:mp4|m4v|m4a|mkv|webm|mov|avi|wmv|flv|ts|mp3|aac|ogg|opus|wav|flac|zip|rar|7z|gz|tgz|xz|bz2|tar|exe|msi|iso|dmg|apk|pdf|jpg|jpeg|png|gif|webp|bin|img)$/

const HLS_TYPES = new Set(['application/vnd.apple.mpegurl', 'application/x-mpegurl', 'audio/mpegurl', 'audio/x-mpegurl'])
const DASH_TYPES = new Set(['application/dash+xml'])
const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml'])

/** MIME types that do not tell us what the body is; worth sniffing the first bytes. */
export const AMBIGUOUS_TYPES = new Set([
  '',
  'application/octet-stream',
  'binary/octet-stream',
  'application/unknown',
  'application/force-download',
  'application/download',
  'text/plain'
])

/** `type/subtype` in lower case without parameters ('' when absent). */
export function mimeOf(contentType: string | string[] | undefined): string {
  const v = Array.isArray(contentType) ? contentType[0] : contentType
  return (v ?? '').split(';')[0].trim().toLowerCase()
}

export function extFromMime(mime: string): string | undefined {
  return MIME_EXT[mime]
}

export function isHtmlMime(mime: string): boolean {
  return HTML_TYPES.has(mime)
}

/** Extension of the last part of a link's path, lower case ('' without one). */
export function pathExt(url: string): string {
  try {
    const last = new URL(url).pathname.split('/').pop() ?? ''
    const dot = last.lastIndexOf('.')
    return dot > 0 ? last.slice(dot + 1).toLowerCase() : ''
  } catch {
    return ''
  }
}

/** HLS / DASH by MIME type or by the path extension of any of the given URLs. */
export function manifestKind(mime: string, urls: string[]): 'hls' | 'dash' | undefined {
  if (HLS_TYPES.has(mime)) return 'hls'
  if (DASH_TYPES.has(mime)) return 'dash'
  for (const u of urls) {
    const ext = pathExt(u)
    if (ext === 'm3u8') return 'hls'
    if (ext === 'mpd') return 'dash'
  }
  return undefined
}

/** Recognizes a manifest or HTML page from the first bytes of a body. */
export function sniffBody(head: Buffer): 'hls' | 'dash' | 'html' | undefined {
  const text = head.subarray(0, 1024).toString('utf8').replace(/^﻿/, '').trimStart()
  if (text.startsWith('#EXTM3U')) return 'hls'
  const lower = text.slice(0, 512).toLowerCase()
  if (lower.startsWith('<mpd') || (lower.startsWith('<?xml') && lower.includes('<mpd'))) return 'dash'
  if (lower.startsWith('<!doctype html') || lower.startsWith('<html')) return 'html'
  return undefined
}

/** Undici decodes header bytes as latin1; repair raw UTF-8 that servers put into headers. */
export function repairLatin1(value: string): string {
  // eslint-disable-next-line no-control-regex
  if (!/[\u0080-ÿ]/.test(value) || /[^\u0000-ÿ]/.test(value)) return value
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(value, 'latin1'))
  } catch {
    return value
  }
}

function percentDecodeBytes(s: string): Uint8Array | null {
  const out: number[] = []
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i)
    if (s[i] === '%') {
      const hex = s.slice(i + 1, i + 3)
      if (!/^[0-9a-fA-F]{2}$/.test(hex)) return null
      out.push(parseInt(hex, 16))
      i += 2
    } else if (ch < 0x80) {
      out.push(ch)
    } else {
      // Non-ASCII in an ext-value is invalid; tolerate it as UTF-8.
      out.push(...Buffer.from(s[i], 'utf8'))
    }
  }
  return Uint8Array.from(out)
}

function decodeBytes(bytes: Uint8Array, charset: string): string | null {
  const cs = charset.trim().toLowerCase()
  try {
    if (cs === '' || cs === 'utf-8' || cs === 'utf8') return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (cs === 'iso-8859-1' || cs === 'latin1' || cs === 'us-ascii') return Buffer.from(bytes).toString('latin1')
    return new TextDecoder(cs, { fatal: true }).decode(bytes)
  } catch {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      return null
    }
  }
}

/** RFC 5987 ext-value: charset'lang'pct-encoded. */
function decodeExtValue(value: string): string | null {
  const m = /^([^']*)'([^']*)'(.*)$/s.exec(value)
  if (!m) {
    // Some servers omit charset/lang; treat as UTF-8 percent-encoding.
    const bytes = percentDecodeBytes(value)
    return bytes ? decodeBytes(bytes, 'utf-8') : null
  }
  const bytes = percentDecodeBytes(m[3])
  return bytes ? decodeBytes(bytes, m[1]) : null
}

interface Param {
  name: string
  value: string
}

/** Splits `type; a=b; c="d;e"` into parameters, honouring quoted strings and escapes. */
function scanParams(header: string): Param[] {
  const out: Param[] = []
  const n = header.length
  let i = header.indexOf(';')
  if (i < 0) return out
  i++
  while (i < n) {
    while (i < n && (header[i] === ' ' || header[i] === '\t' || header[i] === ';')) i++
    let start = i
    while (i < n && header[i] !== '=' && header[i] !== ';') i++
    const name = header.slice(start, i).trim().toLowerCase()
    if (i >= n || header[i] === ';') continue
    i++ // '='
    while (i < n && (header[i] === ' ' || header[i] === '\t')) i++
    let value = ''
    if (header[i] === '"') {
      i++
      while (i < n && header[i] !== '"') {
        if (header[i] === '\\' && i + 1 < n) {
          value += header[i + 1]
          i += 2
        } else {
          value += header[i]
          i++
        }
      }
      i++ // closing quote
      while (i < n && header[i] !== ';') i++
    } else {
      start = i
      while (i < n && header[i] !== ';') i++
      value = header.slice(start, i).trim()
    }
    if (name) out.push({ name, value })
  }
  return out
}

/** Drops any directory part: browsers only use the last path component. */
function lastComponent(name: string): string {
  const parts = name.split(/[/\\]/).filter((p) => p.trim() !== '')
  return parts.length ? parts[parts.length - 1] : ''
}

/** File name from a Content-Disposition header, or undefined. */
export function parseContentDisposition(header: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(header) ? header[0] : header
  if (!raw) return undefined
  const params = scanParams(raw)
  let extended: string | undefined
  let plain: string | undefined
  const continuation: { index: number; value: string; encoded: boolean }[] = []
  for (const p of params) {
    if (p.name === 'filename*') {
      extended ??= decodeExtValue(p.value) ?? undefined
    } else if (p.name === 'filename') {
      plain ??= p.value
    } else {
      const m = /^filename\*(\d+)(\*?)$/.exec(p.name)
      if (m) continuation.push({ index: Number(m[1]), value: p.value, encoded: m[2] === '*' })
    }
  }
  if (!extended && continuation.length) {
    continuation.sort((a, b) => a.index - b.index)
    if (continuation[0].index === 0) {
      const first = continuation[0]
      if (first.encoded) {
        // Only the first segment carries charset'lang'; join the encoded parts and decode once.
        const joined = continuation.map((c, i) => (i === 0 || c.encoded ? c.value : encodeURIComponent(c.value))).join('')
        extended = decodeExtValue(joined) ?? undefined
      } else {
        extended = continuation.map((c) => (c.encoded ? (decodeExtValue(`utf-8''${c.value}`) ?? c.value) : c.value)).join('')
      }
    }
  }
  let name = extended?.trim() ? extended : undefined
  if (!name && plain) {
    name = repairLatin1(plain)
    // Non-standard but common: percent-encoded UTF-8 inside filename="…".
    if (/%[0-9a-fA-F]{2}/.test(name)) {
      const bytes = percentDecodeBytes(name)
      const decoded = bytes ? decodeBytes(bytes, 'utf-8') : null
      if (decoded) name = decoded
    }
  }
  if (!name) return undefined
  const last = lastComponent(name.normalize('NFC'))
  return last || undefined
}

/** Last path segment of a URL, percent-decoded (UTF-8, falling back to latin1). */
export function fileNameFromUrl(url: string): string | undefined {
  let pathname: string
  try {
    pathname = new URL(url).pathname
  } catch {
    return undefined
  }
  const seg = pathname.split('/').filter(Boolean).pop()
  if (!seg) return undefined
  const bytes = percentDecodeBytes(seg)
  const decoded = bytes ? (decodeBytes(bytes, 'utf-8') ?? Buffer.from(bytes).toString('latin1')) : seg
  const last = lastComponent(decoded.normalize('NFC'))
  return last || undefined
}

/** Sanitized "base.ext" (Windows-safe, Unicode kept, extension preserved). */
export function sanitizeWithExt(name: string): string {
  const [rawBase, rawExt] = splitExt(name.trim())
  const ext = rawExt.replace(/[^a-z0-9]/g, '')
  const base = rawBase.trim() ? sanitizeFileName(rawBase) : 'download'
  return ext ? `${base}.${ext}` : base
}

/**
 * Picks the file name for a response: Content-Disposition → last URL segment →
 * `download` + extension from the MIME type.
 */
export function chooseFileName(input: { disposition?: string | string[]; url: string; mime?: string }): string {
  const mimeExt = input.mime ? extFromMime(input.mime) : undefined
  let name = parseContentDisposition(input.disposition)
  if (!name) name = fileNameFromUrl(input.url)
  if (!name) return sanitizeWithExt(`download${mimeExt ? `.${mimeExt}` : ''}`)
  const [base, ext] = splitExt(name)
  if (mimeExt && (!ext || SCRIPT_EXT.has(ext))) name = `${ext ? base : name}.${mimeExt}`
  return sanitizeWithExt(name)
}
