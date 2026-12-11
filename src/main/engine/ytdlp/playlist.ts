/** yt-dlp flat playlist JSON → PlaylistInfo. Pure. */
import type { PlaylistEntry, PlaylistInfo } from '../../../shared/types'
import { isHttpUrl, siteNameFromUrl } from '../../util/url'
import type { YtInfo } from './types'

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', iexcl: '¡', iquest: '¿', laquo: '«', raquo: '»',
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', bull: '•',
  ccedil: 'ç', Ccedil: 'Ç', ouml: 'ö', Ouml: 'Ö', uuml: 'ü', Uuml: 'Ü', gbreve: 'ğ', Gbreve: 'Ğ', scedil: 'ş',
  Scedil: 'Ş', imath: 'ı', Idot: 'İ', eacute: 'é', egrave: 'è', aacute: 'á', agrave: 'à', iacute: 'í', oacute: 'ó',
  uacute: 'ú', ntilde: 'ñ', auml: 'ä', Auml: 'Ä', szlig: 'ß', copy: '©', reg: '®', trade: '™'
}

/**
 * Flat playlist entries come straight from listing pages, and some extractors (Vimeo channels)
 * leave their titles HTML-escaped ("Them That&#039;s Not"). Unknown entities stay as they are.
 */
export function unescapeHtml(s: string): string {
  if (!s.includes('&')) return s
  return s.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});/gi, (m, ent: string) => {
    if (ent[0] === '#') {
      const cp = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : m
    }
    return NAMED[ent] ?? m
  })
}

const text = (v: unknown): string | undefined => {
  const s = str(v)
  return s ? str(unescapeHtml(s)) : undefined
}

export function isPlaylistJson(json: YtInfo): boolean {
  return json._type === 'playlist' || json._type === 'multi_video'
}

function thumbOf(e: YtInfo): string | undefined {
  const direct = str(e.thumbnail)
  if (direct && isHttpUrl(direct)) return direct
  const list = Array.isArray(e.thumbnails) ? e.thumbnails : []
  // prefer a mid-size thumbnail for list rows (YouTube lists small → large)
  for (let i = list.length - 1; i >= 0; i--) {
    const u = str(list[i]?.url)
    if (u && isHttpUrl(u)) return u
  }
  return undefined
}

/**
 * A post with several videos (Instagram, X) has one address for all of them. A row of its list has that address with the video's
 * place and id behind it, in the part that no server sees: the queue, the extension and the AI connection can ask for that one
 * video like for any other. The engine takes it off again and asks yt-dlp for that one of the list (itemOf), and only if it is
 * still that video: a post can change after its list was read.
 */
const ITEM = /[#&]yakala-video=([1-9]\d{0,3})(?::([\w-]{1,80}))?$/
const ID = /^[\w-]{1,80}$/

/** What a row that cannot be found any more says. */
export const GONE = 'This video is not on the page any more'

/** The page's own address, and which of its videos is meant (1-based, as yt-dlp counts; undefined: the page as it is). */
export function itemOf(url: string): { page: string; item?: number; id?: string } {
  const m = ITEM.exec(url)
  if (!m || url.indexOf('#') === -1 || url.indexOf('#') > m.index) return { page: url }
  const page = url.slice(0, m.index)
  return m[2] ? { page, item: Number(m[1]), id: m[2] } : { page, item: Number(m[1]) }
}

/** An id that could not stand there as it is is left out: then only the place counts. One that is there already is replaced. */
export function withItem(page: string, item: number, id?: string): string {
  const bare = itemOf(page).page
  return `${bare}${bare.includes('#') ? '&' : '#'}yakala-video=${item}${id && ID.test(id) ? `:${id}` : ''}`
}

/** One key per link however it is written: without the part behind #, but with which of the page's videos it is. */
export function linkKey(url: string | undefined): string | undefined {
  if (!url) return undefined
  const { page, item, id } = itemOf(url.trim())
  try {
    const u = new URL(page)
    u.hash = ''
    return item ? withItem(u.toString(), item, id) : u.toString()
  } catch {
    return undefined
  }
}

/** A URL usable for a later download of the entry, or undefined. */
export function entryUrl(e: YtInfo): string | undefined {
  const u = str(e.url)
  if (u && isHttpUrl(u)) return u
  const w = str(e.webpage_url)
  if (w && isHttpUrl(w)) return w
  // Some extractors return bare ids; YouTube's are 11 chars.
  const ie = (str(e.ie_key) ?? str(e.extractor_key) ?? '').toLowerCase()
  const id = str(e.id) ?? u
  if (ie.startsWith('youtube') && id && /^[\w-]{11}$/.test(id)) return `https://www.youtube.com/watch?v=${id}`
  return undefined
}

const UNAVAILABLE_TITLE = /^\[(?:private|deleted|unavailable|removed)[^\]]*\]$/i

const MAX_ENTRIES = 1000

/**
 * A complete video whose only address is that of the page itself: which one it is, says its place in the list. Not for one in a
 * list within the list: yt-dlp's --playlist-items counts in both.
 */
function itemUrl(e: YtInfo, json: YtInfo, inputUrl: string): string | undefined {
  const n = e.playlist_index
  if ((e._type ?? 'video') !== 'video' || typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 9999) return undefined
  if (!(Array.isArray(json.entries) && json.entries.includes(e))) return undefined
  const own = linkKey(entryUrl(e))
  return own && [linkKey(itemOf(inputUrl).page), linkKey(str(json.webpage_url))].includes(own) ? withItem(inputUrl, n, str(e.id)) : undefined
}

/** Nested playlists (a channel root lists its Videos / Live / Shorts tabs) are flattened one level, de-duplicated. */
function flatEntries(json: YtInfo): YtInfo[] {
  const out: YtInfo[] = []
  const seen = new Set<string>()
  for (const e of Array.isArray(json.entries) ? json.entries : []) {
    if (!e || typeof e !== 'object') continue
    const children = e._type === 'playlist' && Array.isArray(e.entries) ? e.entries : [e]
    for (const c of children) {
      if (!c || typeof c !== 'object') continue
      const id = str(c.id)
      const url = str(c.url)
      const key = id || url ? `${id ?? ''}|${url ?? ''}` : `#${out.length}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(c)
      if (out.length >= MAX_ENTRIES) return out
    }
  }
  return out
}

export function buildPlaylist(json: YtInfo, inputUrl: string): PlaylistInfo {
  const entries: PlaylistEntry[] = []
  flatEntries(json).forEach((e, i) => {
    const url = itemUrl(e, json, inputUrl) ?? entryUrl(e)
    const title = text(e.title) ?? str(e.id) ?? `#${i + 1}`
    const availability = str(e.availability)
    const unavailable =
      !url || UNAVAILABLE_TITLE.test(title) || availability === 'private' || availability === 'premium_only' || availability === 'subscriber_only'
    entries.push({
      id: str(e.id) ?? String(i + 1),
      url: url ?? '',
      title,
      index: i + 1,
      duration: num(e.duration),
      thumbnail: thumbOf(e),
      uploader: text(e.uploader) ?? text(e.channel),
      unavailable: unavailable || undefined
    })
  })
  const webpage = str(json.webpage_url)
  const url = webpage && isHttpUrl(webpage) ? webpage : inputUrl
  const id = str(json.id) ?? ''
  return {
    id,
    url,
    title: text(json.title) ?? (id || 'Playlist'),
    site: siteNameFromUrl(url) || str(json.extractor_key) || '',
    uploader: text(json.uploader) ?? text(json.channel),
    thumbnail: thumbOf(json) ?? entries.find((e) => e.thumbnail)?.thumbnail,
    count: Math.max(num(json.playlist_count) ?? 0, entries.length),
    entries
  }
}

/** YouTube "watch?v=…&list=…" (or youtu.be/ID?list=…): the URL names a playlist AND one of its videos. */
export function namesVideoInPlaylist(url: string): boolean {
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '')
    if (!u.searchParams.get('list')) return false
    if (host === 'youtube.com') return !!u.searchParams.get('v') || /^\/(shorts|live)\//.test(u.pathname)
    if (host === 'youtu.be') return u.pathname.length > 1
    return false
  } catch {
    return false
  }
}

/** URLs that probably resolve to a (large) list — they get a longer probe timeout. */
export function looksLikeList(url: string): boolean {
  try {
    const u = new URL(url)
    return u.searchParams.has('list') || /\/(playlist|channel|c|user|videos|shorts|streams|sets|albums?|collections?)\b/i.test(u.pathname) || /\/@[\w.-]+\/?$/.test(u.pathname)
  } catch {
    return false
  }
}
