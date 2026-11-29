/**
 * Codec helpers: normalization to the contract vocabulary, display names, and a faithful port
 * of yt-dlp's container decision (`yt_dlp.utils.get_compatible_ext`), so that the container we
 * show in the quality picker is exactly the one yt-dlp will produce.
 */
import type { YtFormat } from './types'

/** 'avc1.64001F' → 'h264', 'hvc1.1.6.L93' → 'h265', 'av01.0.08M.08' → 'av1', 'vp09.00…'/'vp9.2' → 'vp9' … */
export function normalizeVcodec(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined
  const s = raw.trim().toLowerCase()
  if (!s) return undefined
  if (s === 'none') return 'none'
  if (/^(avc|h\.?264|x264)/.test(s)) return 'h264'
  if (/^(hev1|hvc1|hevc|h\.?265|x265|dvh1|dvhe)/.test(s)) return 'h265'
  if (/^(av01|av1|dav1)/.test(s)) return 'av1'
  if (/^(vp09|vp9)/.test(s)) return 'vp9'
  if (/^(vp08|vp8)/.test(s)) return 'vp8'
  if (/^(mp4v|mpeg4|xvid|divx)/.test(s)) return 'mpeg4'
  if (/^(mpeg2|mp2v)/.test(s)) return 'mpeg2'
  if (/^theora/.test(s)) return 'theora'
  if (/^(flv1|sorenson|h263)/.test(s)) return s.startsWith('h263') ? 'h263' : 'flv1'
  if (/^prores|^apch|^apcn|^apcs|^apco|^ap4h/.test(s)) return 'prores'
  return s.split('.')[0]
}

/** 'mp4a.40.2' → 'aac', 'ec-3' → 'eac3', 'ac-3' → 'ac3', 'opus', 'vorbis', 'mp3', 'flac' … */
export function normalizeAcodec(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined
  const s = raw.trim().toLowerCase()
  if (!s) return undefined
  if (s === 'none') return 'none'
  // mp4a.6B / mp4a.69 / mp4a.40.34 are MPEG audio layer 3 inside MP4
  if (/^mp4a\.(6b|69|40\.34)\b/.test(s) || s === 'mp3' || s.startsWith('mp3')) return 'mp3'
  if (s.startsWith('mp4a') || s === 'aac' || s.startsWith('aac') || s === 'aacl') return 'aac'
  if (s.startsWith('opus')) return 'opus'
  if (s.startsWith('vorbis') || s === 'vrbs') return 'vorbis'
  if (s === 'ec-3' || s === 'eac3' || s.startsWith('ec-3') || s === 'e-ac-3') return 'eac3'
  if (s === 'ac-3' || s === 'ac3' || s.startsWith('ac-3')) return 'ac3'
  if (s === 'ac-4' || s === 'ac4') return 'ac4'
  if (s.startsWith('flac')) return 'flac'
  if (s.startsWith('alac')) return 'alac'
  if (s.startsWith('dts') || s.startsWith('dtsc') || s.startsWith('dtse')) return 'dts'
  if (s.startsWith('pcm') || s === 'lpcm' || s === 'wav') return 'pcm'
  if (s.startsWith('mp2') || s === 'mpga') return 'mp2'
  return s.split('.')[0]
}

const VIDEO_NAMES: Record<string, string> = {
  h264: 'H.264',
  h265: 'H.265',
  av1: 'AV1',
  vp9: 'VP9',
  vp8: 'VP8',
  mpeg4: 'MPEG-4',
  mpeg2: 'MPEG-2',
  theora: 'Theora',
  flv1: 'FLV',
  h263: 'H.263',
  prores: 'ProRes'
}

const AUDIO_NAMES: Record<string, string> = {
  aac: 'AAC',
  opus: 'Opus',
  vorbis: 'Vorbis',
  mp3: 'MP3',
  flac: 'FLAC',
  alac: 'ALAC',
  eac3: 'E-AC-3',
  ac3: 'AC-3',
  ac4: 'AC-4',
  dts: 'DTS',
  pcm: 'PCM',
  mp2: 'MP2'
}

export function displayVcodec(c: string | undefined): string | undefined {
  if (!c || c === 'none') return undefined
  return VIDEO_NAMES[c] ?? c.toUpperCase()
}

export function displayAcodec(c: string | undefined): string | undefined {
  if (!c || c === 'none') return undefined
  return AUDIO_NAMES[c] ?? c.toUpperCase()
}

/** HDR per yt-dlp's `dynamic_range` (HDR10, HDR10+, HLG, DV …); 'SDR' or missing → false. */
export function isHdr(f: Pick<YtFormat, 'dynamic_range'>): boolean {
  const dr = (f.dynamic_range ?? '').toString().trim().toUpperCase()
  return !!dr && dr !== 'SDR'
}

/* ------------------------------------------------------------------------------------ */
/* yt-dlp's get_compatible_ext (yt_dlp/utils/_utils.py), ported 1:1                       */
/* ------------------------------------------------------------------------------------ */

const COMPATIBLE_CODECS: Record<string, ReadonlySet<string>> = {
  mp4: new Set(['av1', 'hevc', 'avc1', 'mp4a', 'ac-4', 'h264', 'aacl', 'ec-3']),
  webm: new Set(['av1', 'vp9', 'vp8', 'opus', 'vrbs', 'vp9x', 'vp8x'])
}

const COMPATIBLE_EXTS: ReadonlyArray<ReadonlySet<string>> = [
  new Set(['mp3', 'mp4', 'm4a', 'm4p', 'm4b', 'm4r', 'm4v', 'ismv', 'isma', 'mov']),
  new Set(['webm', 'weba'])
]

/** Python: `x[0].split('.')[0].replace('0', '').lower()` guarded by try_get. */
function sanitizeCodec(list: ReadonlyArray<string | null | undefined>): string | undefined {
  const first = list[0]
  if (typeof first !== 'string') return undefined
  return first.split('.')[0].replace(/0/g, '').toLowerCase()
}

export interface CompatibleExtInput {
  vcodecs: ReadonlyArray<string | null | undefined>
  acodecs: ReadonlyArray<string | null | undefined>
  vexts: ReadonlyArray<string>
  aexts: ReadonlyArray<string>
  /** `--merge-output-format` split on '/', e.g. ['mp4', 'mkv'] */
  preferences?: ReadonlyArray<string> | null
}

export function getCompatibleExt({ vcodecs, acodecs, vexts, aexts, preferences }: CompatibleExtInput): string {
  const prefs = preferences && preferences.length ? preferences : null
  const allowMkv = !prefs || prefs.includes('mkv')
  if (allowMkv && Math.max(acodecs.length, vcodecs.length) > 1) return 'mkv'

  const vcodec = sanitizeCodec(vcodecs)
  const acodec = sanitizeCodec(acodecs)
  for (const ext of prefs ?? Object.keys(COMPATIBLE_CODECS)) {
    const set = COMPATIBLE_CODECS[ext]
    if (ext === 'mkv' || (set && vcodec !== undefined && acodec !== undefined && set.has(vcodec) && set.has(acodec))) {
      return ext
    }
  }
  for (const ext of prefs ?? vexts) {
    const current = new Set([ext, ...vexts, ...aexts])
    const isOnly = current.size === 1 && current.has(ext)
    const fits = COMPATIBLE_EXTS.some((group) => [...current].every((e) => group.has(e)))
    if (ext === 'mkv' || isOnly || fits) return ext
  }
  return allowMkv ? 'mkv' : (prefs ? prefs[prefs.length - 1] : 'mkv')
}

/** Extensions yt-dlp's ExtractAudio treats as "already a common audio format" (no conversion with 'best'). */
export const COMMON_AUDIO_EXTS: ReadonlySet<string> = new Set([
  'm4a', 'mka', 'mp3', 'ogg', 'opus', 'flac', 'wav', 'aac', 'aiff', 'alac', 'wma'
])

/**
 * What `-x --audio-format best` produces from a source file, or null when yt-dlp would fall back to
 * an MP3 *conversion* (codecs ExtractAudio cannot copy) — then we must not pass -x at all.
 */
export function extractAudioBestExt(sourceExt: string | undefined, acodec: string | undefined): string | null {
  const ext = (sourceExt ?? '').toLowerCase()
  if (COMMON_AUDIO_EXTS.has(ext)) return ext
  switch (acodec) {
    case 'aac':
      return 'm4a'
    case 'opus':
      return 'opus'
    case 'vorbis':
      return 'ogg'
    case 'mp3':
      return 'mp3'
    case 'flac':
      return 'flac'
    case 'alac':
      return 'm4a'
    default:
      return null
  }
}

/** Containers yt-dlp's EmbedThumbnail supports; anything else makes the post-processor fail. */
export const THUMBNAIL_EXTS: ReadonlySet<string> = new Set(['mp3', 'mkv', 'mka', 'ogg', 'opus', 'flac', 'm4a', 'mp4', 'm4v', 'mov'])
