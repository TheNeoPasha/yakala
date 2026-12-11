/** HLS media playlists: the one that names only the first segment and those of a part. Pure. */
import type { Piece } from './pieces'

export interface Segment extends Piece {
  url: string
  /** Media sequence number: the IV of AES-128 without an IV attribute. */
  seq: number
  key?: string
  /** "length@offset", always with its offset. */
  range?: string
}

export interface MediaPlaylist {
  segments: Segment[]
  /** The header of fMP4 segments, and the key that applies to it. */
  map?: string
  mapKey?: string
  version?: string
}

/**
 * Why a playlist cannot be shortened: 'discontinuity' (the timestamps start anew somewhere, so the first
 * segment no longer says where the part is), 'live' (not finished), 'other' (no segments, several headers,
 * encryption that yt-dlp leaves to ffmpeg, lines that make no sense).
 */
export type PlaylistProblem = 'discontinuity' | 'live' | 'other'

/** 24 hours of 1 s segments come to 86 400. */
const MAX_SEGMENTS = 200_000
/** yt-dlp leaves out segments marked as ads; without the markers it would not. */
const AD_MARKER = /^#(?:ANVATO-SEGMENT-INFO|UPLYNK-SEGMENT)/

const withIv = (key: string, seq: number): string => (/METHOD=AES-128/.test(key) && !/[:,]IV=/i.test(key) ? `${key},IV=0x${seq.toString(16).padStart(32, '0')}` : key)

export function parseMediaPlaylist(text: string, baseUrl: string): MediaPlaylist | PlaylistProblem {
  const abs = (u: string): string | undefined => {
    try {
      const a = new URL(u, baseUrl)
      if (!/^https?:$/.test(a.protocol)) return undefined
      // Signed addresses: as they are written.
      return /^https?:\/\//i.test(u) ? u : a.toString()
    } catch {
      return undefined
    }
  }
  const withUrl = (line: string): string | undefined => {
    const m = /URI="([^"]*)"/.exec(line)
    const url = m && abs(m[1])
    return !m ? line : url ? line.replace(m[0], () => `URI="${url}"`) : undefined
  }
  /** "length@offset"; without an offset it goes on where the one before ended. */
  let rangeEnd = 0
  const rangeOf = (s: string): string | undefined => {
    const m = /^(\d{1,15})(?:@(\d{1,15}))?$/.exec(s.trim())
    if (!m || !Number(m[1])) return undefined
    const start = m[2] === undefined ? rangeEnd : Number(m[2])
    rangeEnd = start + Number(m[1])
    return `${Number(m[1])}@${start}`
  }
  const segments: Segment[] = []
  let seq = 0
  let time = 0
  let duration: number | undefined
  let range: string | undefined
  let key: string | undefined
  let map: string | undefined
  let mapKey: string | undefined
  let version: string | undefined
  let ended = false
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim()
    if (!l) continue
    if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) seq = /^\d{1,15}$/.test(l.slice(22).trim()) ? Number(l.slice(22)) : 0
    else if (/^#EXT-X-VERSION:\d+$/.test(l)) version = l
    else if (l.startsWith('#EXT-X-ENDLIST')) ended = true
    else if (l.startsWith('#EXTINF:')) duration = parseFloat(l.slice(8))
    else if (l.startsWith('#EXT-X-BYTERANGE:')) {
      if (!(range = rangeOf(l.slice(17)))) return 'other'
    } else if (l.startsWith('#EXT-X-KEY:')) {
      if (!/METHOD=(?:NONE|AES-128)/.test(l) || !(key = withUrl(l))) return 'other'
    } else if (l.startsWith('#EXT-X-MAP:')) {
      if (map !== undefined || !(map = withUrl(l))) return 'other'
      mapKey = key && withIv(key, seq)
      const part = /BYTERANGE="([^"]*)"/.exec(l)
      if (part && !rangeOf(part[1])) return 'other'
    } else if (AD_MARKER.test(l)) return 'other'
    else if (l.startsWith('#EXT-X-DISCONTINUITY') && !l.startsWith('#EXT-X-DISCONTINUITY-SEQUENCE')) {
      // One before the first segment changes nothing.
      if (segments.length) return 'discontinuity'
    } else if (!l.startsWith('#')) {
      const url = abs(l)
      if (!url || duration === undefined || !(duration >= 0 && duration < 86_400) || segments.length >= MAX_SEGMENTS) return 'other'
      segments.push({ url, time, duration, seq: seq++, ...(key ? { key } : {}), ...(range ? { range } : {}) })
      time += duration
      duration = undefined
      range = undefined
    }
  }
  if (!segments.length) return 'other'
  return ended ? { segments, map, mapKey, version } : 'live'
}

/** `[first, last]`: the part's segments; the first segment of all is always kept (it is the zero of the timeline). */
export function shortPlaylist(p: MediaPlaylist, [first, last]: [number, number]): string {
  const keep = p.segments.filter((_s, i) => i === 0 || (i >= first && i <= last))
  const longest = keep.reduce((n, s) => Math.max(n, s.duration), 0)
  // yt-dlp warns about a sequence that does not start at 0 in a "generic" stream; the IVs are written out instead.
  const out = ['#EXTM3U', ...(p.version ? [p.version] : []), `#EXT-X-TARGETDURATION:${Math.ceil(longest)}`, '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-MEDIA-SEQUENCE:0']
  let said = p.map ? p.mapKey : undefined
  if (said) out.push(said)
  if (p.map) out.push(p.map)
  for (const s of keep) {
    const key = s.key && withIv(s.key, s.seq)
    if (key && key !== said) out.push(key)
    said = key
    out.push(`#EXTINF:${s.duration},`)
    if (s.range) out.push(`#EXT-X-BYTERANGE:${s.range}`)
    out.push(s.url)
  }
  out.push('#EXT-X-ENDLIST')
  return `${out.join('\n')}\n`
}
