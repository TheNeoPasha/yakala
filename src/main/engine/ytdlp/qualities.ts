/**
 * yt-dlp JSON → MediaInfo (quality picker rows, raw format list, subtitles). Pure.
 *
 * The rows mirror what yt-dlp itself will pick for the selectors we hand back (`bv*+ba/b` semantics,
 * incl. its "incomplete formats" fallback and the merge-container decision), so that what the
 * user sees — resolution, codecs, container, size — is what lands on disk.
 */
import type { Chapter, MediaInfo, QualityOption, RawFormat, Settings, SubtitleTrack } from '../../../shared/types'
import { chapterTitle } from '../../../shared/clip'
import { HEIGHT_QUALITIES } from '../../../shared/constants'
import { subtitleLangsOf, subtitleOrderOf } from '../../../shared/languages'
import { siteNameFromUrl, isHttpUrl } from '../../util/url'
import {
  displayAcodec,
  displayVcodec,
  extractAudioBestExt,
  isHdr,
  normalizeAcodec,
  normalizeVcodec
} from './codecs'
import { lengthOf, pieceKind } from './clip/plan'
import { audioRule, bestRule, compatRule, heightRule, withExactIds } from './selectors'
import type { YtFormat, YtInfo } from './types'

/* ------------------------------------------------------------------------------------ */
/* Internal format model                                                                  */
/* ------------------------------------------------------------------------------------ */

export interface Fmt {
  id: string
  /** Position in yt-dlp's (worst → best) order; higher is better. */
  rank: number
  ext: string
  vcodecRaw?: string | null
  acodecRaw?: string | null
  vcodec?: string
  acodec?: string
  hasVideo: boolean
  hasAudio: boolean
  audioOnly: boolean
  videoOnly: boolean
  width?: number
  height?: number
  fps?: number
  hdr: boolean
  tbr?: number
  abr?: number
  asr?: number
  channels?: number
  size?: number
  sizeApprox: boolean
  protocol?: string
  note?: string
  /** Ladder rung used for labels/grouping (1080 for 1920×1080, 1080×1920 and 1920×804). */
  rung?: number
  /** Short side in pixels. */
  short?: number
  /** A part of the video can be fetched without the rest (clip/plan.ts). */
  pieces: boolean
  portrait: boolean
}

/** Per-option facts the download needs (container prediction, -x or not). Not part of the contract. */
export interface QualityPlan {
  ext: string
  extractAudio: boolean
  parts: number
  /** --merge-output-format for merges (makes yt-dlp produce exactly `ext`). */
  merge?: 'mp4' | 'mkv'
}

export interface BuildHints {
  /** The URL that was probed (fallback for MediaInfo.url). */
  url?: string
  titleHint?: string
  headers?: Record<string, string>
}

export interface BuildResult {
  info: MediaInfo
  plans: Record<string, QualityPlan>
  formats: Fmt[]
  duration?: number
}

const STANDARD_RUNGS: readonly number[] = HEIGHT_QUALITIES.map((q) => q.height) // 4320 … 144
const MAX_VIDEO_ROWS = 7

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)

/** Floors to the nearest standard rung (3 % tolerance: 1072 → 1080, 608 → 480). */
export function snapRung(p: number): number {
  for (const r of STANDARD_RUNGS) if (p >= r * 0.97) return r
  return Math.round(p)
}

/** Rung of a frame size: the short side, or the 16:9 equivalent of the long side for scope/ultra-wide frames. */
export function rungOf(width?: number, height?: number): { rung: number; short: number; portrait: boolean } | undefined {
  if (width && height) {
    const short = Math.min(width, height)
    const long = Math.max(width, height)
    let p = short
    if (long / short > 16 / 9 + 0.02) p = Math.round((long * 9) / 16)
    return { rung: snapRung(p), short, portrait: height > width }
  }
  const only = height ?? width
  return only ? { rung: snapRung(only), short: only, portrait: false } : undefined
}

export function rungLabel(rung: number | undefined, fps?: number): string {
  if (!rung) return 'Video'
  const base = rung === 4320 ? '8K' : rung === 2160 ? '4K' : `${rung}p`
  const f = fps ? Math.round(fps) : 0
  return f > 30 ? `${base}${f}` : base
}

function parseDims(f: YtFormat): { width?: number; height?: number } {
  const width = num(f.width)
  const height = num(f.height)
  if (width || height) return { width, height }
  const res = str(f.resolution)
  const m = res && /^(\d{2,5})x(\d{2,5})$/.exec(res)
  if (m) return { width: Number(m[1]), height: Number(m[2]) }
  const note = str(f.format_note) ?? str(f.format_id)
  const n = note && /(?:^|\D)(\d{3,4})p(?:\d{2,3})?(?:\D|$)/i.exec(note)
  if (n) return { height: Number(n[1]) }
  return {}
}

function sizeOf(f: YtFormat, duration: number | undefined): { size?: number; approx: boolean } {
  const exact = num(f.filesize)
  if (exact) return { size: exact, approx: false }
  const approx = num(f.filesize_approx)
  if (approx) return { size: approx, approx: true }
  const tbr = num(f.tbr)
  if (tbr && duration) return { size: Math.round(tbr * duration * 125), approx: true }
  return { approx: true }
}

function isStoryboard(f: YtFormat): boolean {
  return f.ext === 'mhtml' || f.protocol === 'mhtml' || /storyboard/i.test(f.format_note ?? '')
}

export function toFmts(json: YtInfo): Fmt[] {
  const duration = lengthOf(json)
  const raw: YtFormat[] = Array.isArray(json.formats) && json.formats.length ? json.formats : json.url ? [json] : []
  const out: Fmt[] = []
  raw.forEach((f, rank) => {
    if (!f || typeof f !== 'object') return
    const id = str(f.format_id) ?? (raw.length === 1 ? '0' : undefined)
    if (!id || isStoryboard(f)) return
    if (f.has_drm === true) return
    const vcodec = normalizeVcodec(f.vcodec)
    const acodec = normalizeAcodec(f.acodec)
    const hasVideo = vcodec !== 'none'
    const hasAudio = acodec !== 'none'
    if (!hasVideo && !hasAudio) return
    const { width, height } = hasVideo ? parseDims(f) : {}
    const r = hasVideo ? rungOf(width, height) : undefined
    const { size, approx } = sizeOf(f, duration)
    out.push({
      id,
      rank,
      ext: (str(f.ext) ?? 'mp4').toLowerCase(),
      vcodecRaw: f.vcodec,
      acodecRaw: f.acodec,
      vcodec: vcodec === 'none' ? undefined : vcodec,
      acodec: acodec === 'none' ? undefined : acodec,
      hasVideo,
      hasAudio,
      audioOnly: !hasVideo && hasAudio,
      videoOnly: hasVideo && f.acodec === 'none',
      width,
      height,
      fps: num(f.fps),
      hdr: isHdr(f),
      tbr: num(f.tbr),
      abr: num(f.abr),
      asr: num(f.asr),
      channels: num(f.audio_channels),
      size,
      sizeApprox: approx,
      protocol: str(f.protocol),
      note: str(f.format_note),
      rung: r?.rung,
      short: r?.short,
      pieces: !!pieceKind(f, json.extractor_key === 'Youtube'),
      portrait: r?.portrait ?? false
    })
  })
  return out
}

const last = <T>(arr: readonly T[], pred: (x: T) => boolean): T | undefined => {
  for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i])) return arr[i]
  return undefined
}

/** All formats video-only, or all audio-only (yt-dlp's `incomplete_formats`). */
function isIncomplete(fs: readonly Fmt[]): boolean {
  return fs.length > 0 && (fs.every((f) => f.videoOnly) || fs.every((f) => f.audioOnly))
}

/**
 * Resolution of `bv*<vf>+ba<af>/b<bf>` over `fs`, exactly like yt-dlp: a progressive bv* collapses
 * the merge, and `b` falls back to any format when the *whole* list is incomplete (`incomplete`).
 */
function pick(
  fs: readonly Fmt[],
  vf: (f: Fmt) => boolean,
  af: (f: Fmt) => boolean,
  bf: (f: Fmt) => boolean,
  incomplete: boolean = isIncomplete(fs)
): Fmt[] | undefined {
  const v = last(fs, (f) => f.hasVideo && vf(f))
  const a = last(fs, (f) => f.audioOnly && af(f))
  if (v && a) return v.hasAudio ? [v] : [v, a]
  const b = last(fs, (f) => f.hasVideo && f.hasAudio && bf(f))
  if (b) return [b]
  if (incomplete) {
    const any = last(fs, bf)
    if (any) return [any]
  }
  return undefined
}

const always = (): boolean => true

/* ------------------------------------------------------------------------------------ */
/* Container prediction                                                                    */
/* ------------------------------------------------------------------------------------ */

const MP4_VIDEO = new Set(['h264', 'h265', 'av1'])
const MP4_AUDIO = new Set(['aac', 'mp3', 'ac3', 'eac3'])
const MP4ISH_EXTS = new Set(['mp4', 'm4v', 'm4a', 'mov', 'ts', 'aac', 'mp3'])

/**
 * Whether a video + audio pair goes into MP4 in 'auto' mode: H.264 / H.265 / AV1 with AAC / MP3 /
 * AC-3 / E-AC-3. Streams whose codec the site did not declare (common for HLS audio renditions)
 * count when their container is an MP4/TS one — those carry AAC in practice.
 *
 * yt-dlp's own `mp4/mkv` rule is narrower (it sends HEVC and undeclared codecs to MKV), so the
 * download passes the predicted container explicitly (`--merge-output-format mp4|mkv`): the
 * container shown in the picker is the one that lands on disk.
 */
export function mp4Compatible(v: Fmt, a: Fmt | undefined): boolean {
  const vOk = v.vcodec ? MP4_VIDEO.has(v.vcodec) : MP4ISH_EXTS.has(v.ext)
  if (!a) return vOk
  const aOk = a.acodec ? MP4_AUDIO.has(a.acodec) : MP4ISH_EXTS.has(a.ext)
  return vOk && aOk
}

/** Final container of a video download made of `parts` (1 = single format, 2 = merge). */
export function predictVideoExt(parts: readonly Fmt[], container: Settings['container']): string {
  if (container === 'mkv') return 'mkv' // --merge-output-format mkv + --remux-video mkv
  if (parts.length === 1) return parts[0].ext
  if (container === 'mp4') return 'mp4' // --merge-output-format mp4
  const v = parts.find((p) => p.hasVideo) ?? parts[0]
  const a = parts.find((p) => p !== v && p.hasAudio)
  return mp4Compatible(v, a) ? 'mp4' : 'mkv'
}

/** `--merge-output-format` that makes yt-dlp produce exactly `predictVideoExt` for a merge. */
export function mergeFormatFor(parts: readonly Fmt[], ext: string): 'mp4' | 'mkv' | undefined {
  return parts.length > 1 && (ext === 'mp4' || ext === 'mkv') ? ext : undefined
}

/** Guess for an audio file of unknown codec: yt-dlp ffprobes it at run time; containers tell us the usual codec. */
function guessAudioExt(source: Fmt): string {
  const viaCodec = extractAudioBestExt(source.ext, source.acodec)
  if (viaCodec) return viaCodec
  if (source.acodec) return source.ext // exotic codec (ac3/eac3/dts…): kept as-is, no -x
  if (['webm', 'weba'].includes(source.ext)) return 'opus'
  if (source.ext === 'ogg') return 'ogg'
  return 'm4a'
}

/* ------------------------------------------------------------------------------------ */
/* Rows                                                                                    */
/* ------------------------------------------------------------------------------------ */

/** Typical bitrate of an audio rendition whose size/bitrate the site does not declare (HLS audio groups). */
const ASSUMED_AUDIO_KBPS = 128

function sumSize(parts: readonly Fmt[], duration: number | undefined): { size?: number; approx: boolean } {
  let size = 0
  let approx = false
  for (const p of parts) {
    if (p.size) {
      size += p.size
      approx ||= p.sizeApprox
    } else if (p.audioOnly && duration && parts.length > 1) {
      size += Math.round(ASSUMED_AUDIO_KBPS * duration * 125)
      approx = true
    } else {
      return { approx: true }
    }
  }
  return { size, approx }
}

/** Below this nobody minds that a part is cut out of the whole: the dialog does not mention it. */
const SMALL_WHOLE = 30 * 1024 * 1024

function wholeFirst(parts: readonly Fmt[], size: number | undefined): boolean {
  return parts.some((p) => !p.pieces) && !(size && size <= SMALL_WHOLE)
}

function sumBitrate(parts: readonly Fmt[]): number | undefined {
  let total = 0
  for (const p of parts) {
    const b = p.audioOnly ? (p.abr ?? p.tbr) : p.tbr
    if (!b) return undefined
    total += b
  }
  return Math.round(total)
}

function videoDetail(parts: readonly Fmt[]): string {
  const v = parts.find((p) => p.hasVideo)
  const a = parts.find((p) => p.audioOnly) ?? (v?.hasAudio ? v : undefined)
  return [displayVcodec(v?.vcodec), a ? displayAcodec(a.acodec) : undefined, v?.hdr ? 'HDR' : undefined]
    .filter(Boolean)
    .join(' · ')
}

function isCompatible(parts: readonly Fmt[], ext: string): boolean {
  const v = parts.find((p) => p.hasVideo)
  const audio = parts.map((p) => p.acodec).filter((c): c is string => !!c)
  return ext === 'mp4' && v?.vcodec === 'h264' && audio.every((c) => c === 'aac')
}

function videoOption(
  id: string,
  parts: Fmt[],
  settings: Settings,
  selector: string,
  duration: number | undefined
): { option: QualityOption; plan: QualityPlan } {
  const v = parts.find((p) => p.hasVideo) ?? parts[0]
  const a = parts.find((p) => p.audioOnly) ?? (v.hasAudio ? v : undefined)
  const ext = predictVideoExt(parts, settings.container)
  const { size, approx } = sumSize(parts, duration)
  const option: QualityOption = {
    id,
    kind: 'video',
    label: rungLabel(v.rung, v.fps),
    detail: videoDetail(parts) || undefined,
    width: v.width,
    height: v.height,
    fps: v.fps ? Math.round(v.fps * 100) / 100 : undefined,
    hdr: v.hdr || undefined,
    vcodec: v.vcodec,
    acodec: a?.acodec,
    ext,
    filesize: size,
    filesizeApprox: size ? approx : undefined,
    bitrate: sumBitrate(parts),
    lossless: true,
    compatible: isCompatible(parts, ext) || undefined,
    ...(wholeFirst(parts, size) ? { wholeFirst: true as const } : {}),
    formatSelector: selector
  }
  return { option, plan: { ext, extractAudio: false, parts: parts.length, merge: mergeFormatFor(parts, ext) } }
}

/** Audio bitrate; for a progressive source only an explicit abr counts (its tbr includes the video). */
function kbps(f: Fmt): number | undefined {
  const b = f.audioOnly ? (f.abr ?? f.tbr) : f.abr
  return b ? Math.round(b) : undefined
}

function channelLabel(n?: number): string | undefined {
  if (!n || n <= 2) return undefined
  return n === 6 ? '5.1' : n === 8 ? '7.1' : `${n} ch`
}

function audioOption(
  id: 'audio' | 'audio-m4a',
  source: Fmt,
  duration: number | undefined,
  selector: string
): { option: QualityOption; plan: QualityPlan } {
  const extracted = extractAudioBestExt(source.ext, source.acodec)
  // Unknown codec: yt-dlp detects it with ffprobe and copies it; exotic known codecs are kept untouched.
  const extractAudio = !!extracted || !source.acodec
  const ext = guessAudioExt(source)
  const k = kbps(source)
  // A progressive source's size includes the video; estimate the audio part from its bitrate.
  const size = source.audioOnly ? source.size : source.abr && duration ? Math.round(source.abr * duration * 125) : undefined
  const option: QualityOption = {
    id,
    kind: 'audio',
    label: displayAcodec(source.acodec) ?? ext.toUpperCase(),
    detail: [k ? `${k} kbps` : undefined, channelLabel(source.channels)].filter(Boolean).join(' · ') || undefined,
    acodec: source.acodec,
    ext,
    filesize: size,
    filesizeApprox: size ? source.sizeApprox || !source.audioOnly : undefined,
    bitrate: k,
    lossless: true,
    compatible: (source.acodec === 'aac' && ext === 'm4a') || undefined,
    ...(wholeFirst([source], source.size) ? { wholeFirst: true as const } : {}),
    formatSelector: selector
  }
  return { option, plan: { ext, extractAudio, parts: 1 } }
}

function mp3Option(source: Fmt, duration: number | undefined, selector: string): { option: QualityOption; plan: QualityPlan } {
  const size = duration ? Math.round(320 * duration * 125) : undefined
  return {
    option: {
      id: 'audio-mp3',
      kind: 'audio',
      label: 'MP3',
      detail: '320 kbps',
      acodec: 'mp3',
      ext: 'mp3',
      filesize: size,
      filesizeApprox: size ? true : undefined,
      bitrate: 320,
      lossless: source.acodec === 'mp3',
      ...(wholeFirst([source], source.size) ? { wholeFirst: true as const } : {}),
      formatSelector: selector
    },
    plan: { ext: 'mp3', extractAudio: true, parts: 1 }
  }
}

/* ------------------------------------------------------------------------------------ */
/* Titles, subtitles, misc                                                                */
/* ------------------------------------------------------------------------------------ */

const GENERIC_TITLE =
  /^(master|index|playlist|chunklist|manifest|videoplayback|video|media|stream|live|play|output|default|main|source|hls|dash|mp4|prog_index|stream_?\d+|chunklist_[\w-]+|index_?\d+|\d+p?|[0-9a-f]{12,}|[\w-]{24,})$/i

export function isGenericTitle(title: string | undefined, id?: string, url?: string): boolean {
  const t = (title ?? '').trim()
  if (!t) return true
  if (GENERIC_TITLE.test(t)) return true
  if (id && t === id) return true
  if (url) {
    try {
      const seg = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '')
      const base = seg.replace(/\.[a-z0-9]{2,5}$/i, '')
      if (base && (t === base || t === seg)) return true
    } catch {
      /* not a URL */
    }
  }
  return false
}

const SKIP_SUB_LANGS = new Set(['live_chat', 'rechat', 'danmaku', 'comments'])

/** Place of a track among the languages that come first (subtitleOrderOf); the others after them. */
function langOrder(lang: string, first: readonly string[]): number {
  const l = lang.toLowerCase()
  const i = first.findIndex((f) => l === f || l.startsWith(`${f}-`))
  return i < 0 ? first.length : i
}

/**
 * The subtitles a video offers. Every manual one; of the automatic captions (YouTube translates into ~150 languages,
 * plain codes such as "pt" while probing) the original ones ("-orig"), the video's own language and the languages that
 * go with the interface's (subtitleLangsOf), plus those picked in Settings › Subtitles. Turkish and English
 * interfaces keep exactly what Yakala always offered them: tr and en only. Manual first, the interface's languages
 * first among each.
 */
export function buildSubtitles(json: YtInfo, settings: Pick<Settings, 'language' | 'subtitles'>): SubtitleTrack[] {
  const tracks: SubtitleTrack[] = []
  const manual = json.subtitles && typeof json.subtitles === 'object' ? json.subtitles : {}
  for (const [lang, entries] of Object.entries(manual)) {
    if (!Array.isArray(entries) || !entries.length || SKIP_SUB_LANGS.has(lang)) continue
    tracks.push({ lang, name: str(entries.find((e) => str(e?.name))?.name), auto: false })
  }
  const auto = json.automatic_captions && typeof json.automatic_captions === 'object' ? json.automatic_captions : {}
  const asBefore = settings.language === 'tr' || settings.language === 'en'
  // Codes in any case: Settings › Subtitles writes "pt-br", sites say "pt-BR".
  const keep = new Set([...subtitleLangsOf(settings.language), ...(asBefore ? [] : settings.subtitles.langs)].map((l) => l.toLowerCase()))
  const videoLang = str(json.language)
  if (videoLang) keep.add(videoLang.toLowerCase())
  for (const lang of Object.keys(auto)) {
    const entries = auto[lang]
    if (!(lang.endsWith('-orig') || keep.has(lang.toLowerCase())) || !Array.isArray(entries) || !entries.length) continue
    tracks.push({ lang, name: str(entries.find((e) => str(e?.name))?.name), auto: true })
  }
  const first = subtitleOrderOf(settings.language)
  return tracks.sort(
    (a, b) => Number(a.auto) - Number(b.auto) || langOrder(a.lang, first) - langOrder(b.lang, first) || a.lang.localeCompare(b.lang)
  )
}

/** The advanced list in yt-dlp's own order (worst → best), like `yt-dlp -F`; the UI shows it best-first. */
function rawFormats(fs: readonly Fmt[]): RawFormat[] {
  return fs.map((f) => ({
    id: f.id,
    ext: f.ext,
    note: f.note,
    width: f.width,
    height: f.height,
    fps: f.fps,
    vcodec: f.vcodec,
    acodec: f.acodec,
    tbr: f.tbr ? Math.round(f.tbr) : undefined,
    filesize: f.size,
    filesizeApprox: f.size ? f.sizeApprox : undefined,
    protocol: f.protocol,
    hasVideo: f.hasVideo,
    hasAudio: f.hasAudio,
    hdr: f.hdr || undefined,
    ...(wholeFirst([f], f.size) ? { wholeFirst: true as const } : {})
  }))
}

const MAX_CHAPTERS = 300

/** The video's chapters as yt-dlp found them (site data or the description), when there are at least two. */
export function buildChapters(json: YtInfo, duration: number | undefined): Chapter[] | undefined {
  const out: Chapter[] = []
  for (const c of Array.isArray(json.chapters) ? json.chapters : []) {
    const start = c?.start_time
    if (typeof start !== 'number' || !(start >= 0) || (duration !== undefined && start >= duration)) continue
    const end = typeof c?.end_time === 'number' && c.end_time > start ? c.end_time : duration
    if (end === undefined) continue
    out.push({ start, end: duration === undefined ? end : Math.min(end, duration), title: chapterTitle(c?.title) || String(out.length + 1) })
    if (out.length >= MAX_CHAPTERS) break
  }
  return out.length >= 2 ? out : undefined
}

function bestThumbnail(json: YtInfo): string | undefined {
  const direct = str(json.thumbnail)
  if (direct && isHttpUrl(direct)) return direct
  const list = Array.isArray(json.thumbnails) ? json.thumbnails : []
  for (let i = list.length - 1; i >= 0; i--) {
    const u = str(list[i]?.url)
    if (u && isHttpUrl(u)) return u
  }
  return undefined
}

function prettyExtractor(key: string): string {
  return key.replace(/(IE|Extractor)$/, '')
}

/* ------------------------------------------------------------------------------------ */
/* Main                                                                                    */
/* ------------------------------------------------------------------------------------ */

export function buildMediaInfo(json: YtInfo, settings: Settings, hints: BuildHints = {}): MediaInfo {
  return buildMedia(json, settings, hints).info
}

export function buildMedia(json: YtInfo, settings: Settings, hints: BuildHints = {}): BuildResult {
  const duration = lengthOf(json)
  const all = toFmts(json)
  const mp4Mode = settings.container === 'mp4'
  const mp4V = (f: Fmt): boolean => !!f.vcodec && !f.vcodec.startsWith('vp') && f.vcodecRaw != null
  const mp4A = (f: Fmt): boolean => f.acodec === 'aac'

  const options: QualityOption[] = []
  const plans: Record<string, QualityPlan> = {}
  const add = (r: { option: QualityOption; plan: QualityPlan }): void => {
    if (plans[r.option.id]) return
    options.push(r.option)
    plans[r.option.id] = r.plan
  }

  /* ---- video rows ---- */
  const videos = all.filter((f) => f.hasVideo)
  let best: Fmt[] | undefined
  if (mp4Mode) best = pick(all, mp4V, mp4A, (f) => f.ext === 'mp4')
  best ??= pick(all, always, always, always)
  const bestVideo = best?.find((p) => p.hasVideo)

  if (best && bestVideo) {
    const ids = best.map((p) => p.id)
    add(videoOption('best', best, settings, withExactIds(ids, bestRule(settings.container)), duration))

    // One row per lower rung: best format of that rung (+ best audio), like `bv*[height<=N]+ba/b[height<=N]`.
    const rungs = new Map<number, Fmt[]>()
    for (const f of videos) if (f.rung) rungs.set(f.rung, [...(rungs.get(f.rung) ?? []), f])
    const lower = [...rungs.keys()].filter((r) => r < (bestVideo.rung ?? Infinity)).sort((a, b) => b - a)
    const standardFirst = [...lower.filter((r) => STANDARD_RUNGS.includes(r)), ...lower.filter((r) => !STANDARD_RUNGS.includes(r))]
    const chosen = standardFirst.slice(0, MAX_VIDEO_ROWS - 2).sort((a, b) => b - a)
    const incomplete = isIncomplete(all)
    for (const r of chosen) {
      const group = rungs.get(r) ?? []
      const shortMax = Math.max(...group.map((f) => f.short ?? r))
      const candidates = all.filter((f) => !f.hasVideo || f.rung === r)
      let parts: Fmt[] | undefined
      if (mp4Mode) parts = pick(candidates, mp4V, mp4A, (f) => f.ext === 'mp4', incomplete)
      parts ??= pick(candidates, always, always, always, incomplete)
      if (!parts) continue
      const rule = heightRule(r, settings.container, shortMax)
      add(videoOption(`h${r}`, parts, settings, withExactIds(parts.map((p) => p.id), rule), duration))
    }

    // H.264 + AAC row when the best one is not already that.
    const bestOpt = options[0]
    if (!(bestOpt.vcodec === 'h264' && bestOpt.ext === 'mp4' && (!bestOpt.acodec || bestOpt.acodec === 'aac'))) {
      const compat = pick(
        all,
        (f) => f.vcodec === 'h264',
        (f) => f.acodec === 'aac',
        (f) => f.vcodec === 'h264' && (f.acodec === 'aac' || !f.acodec)
      )
      const cv = compat?.find((p) => p.hasVideo)
      if (compat && cv?.vcodec === 'h264') {
        const r = videoOption('compat-best', compat, { ...settings, container: 'auto' }, withExactIds(compat.map((p) => p.id), compatRule()), duration)
        if (r.option.ext === 'mp4') {
          r.option.compatible = true
          add(r)
        }
      }
    }
  }

  /* ---- audio rows ---- */
  const audioBest = last(all, (f) => f.audioOnly) ?? last(all, (f) => f.hasVideo && f.hasAudio && f.acodec !== undefined) ?? last(all, (f) => f.hasVideo && f.hasAudio)
  if (audioBest) {
    const exotic = !audioBest.audioOnly && !!audioBest.acodec && !extractAudioBestExt(audioBest.ext, audioBest.acodec)
    if (!exotic) add(audioOption('audio', audioBest, duration, withExactIds([audioBest.id], audioRule('best'))))
    if (audioBest.acodec !== 'aac') {
      const aac = last(all, (f) => f.audioOnly && f.acodec === 'aac')
      if (aac) add(audioOption('audio-m4a', aac, duration, withExactIds([aac.id], audioRule('m4a'))))
    }
    if (audioBest.acodec !== 'mp3') add(mp3Option(audioBest, duration, withExactIds([audioBest.id], audioRule('mp3'))))
  }

  /* ---- recommendation ---- */
  const rec = recommend(options, settings.defaultQuality)
  if (rec) rec.recommended = true

  /* ---- metadata ---- */
  const extractor = str(json.extractor_key) ?? str(json.extractor) ?? 'Generic'
  const webpage = str(json.webpage_url)
  const url = (webpage && isHttpUrl(webpage) ? webpage : undefined) ?? hints.url ?? str(json.original_url) ?? ''
  const id = str(json.id) ?? str(json.display_id) ?? ''
  let title = str(json.title) ?? str(json.fulltitle) ?? ''
  const hint = str(hints.titleHint)
  if (hint && (extractor === 'Generic' || isGenericTitle(title, id, url))) title = hint
  if (!title) title = id || 'video'
  const site = siteNameFromUrl(url) || str(json.webpage_url_domain) || prettyExtractor(extractor)

  const chapters = buildChapters(json, duration)
  const info: MediaInfo = {
    url,
    webpageUrl: webpage,
    id,
    title,
    extractor,
    site,
    uploader: str(json.uploader) ?? str(json.channel) ?? str(json.creator),
    duration,
    thumbnail: bestThumbnail(json),
    isLive: json.is_live === true || json.live_status === 'is_live' || json.live_status === 'is_upcoming' || undefined,
    qualities: options,
    formats: rawFormats(all),
    subtitles: buildSubtitles(json, settings),
    ...(chapters ? { chapters } : {}),
    headers: hints.headers && Object.keys(hints.headers).length ? { ...hints.headers } : undefined
  }
  return { info, plans, formats: all, duration }
}

function recommend(options: QualityOption[], dq: Settings['defaultQuality']): QualityOption | undefined {
  const byId = (id: string): QualityOption | undefined => options.find((o) => o.id === id)
  const best = byId('best') ?? options[0]
  if (dq === 'audio') return byId('audio') ?? byId('audio-m4a') ?? best
  if (dq === 'audio-mp3') return byId('audio-mp3') ?? byId('audio') ?? best
  // "En uyumlu" (most compatible): the H.264/AAC row; when the site has no H.264 at all, the
  // original is the honest pick.
  if (dq === 'compat-best') return byId('compat-best') ?? options.find((o) => o.compatible && o.kind === 'video') ?? best
  const m = /^h(\d+)$/.exec(dq)
  if (m && best) {
    const limit = Number(m[1])
    const exact = byId(dq)
    if (exact) return exact
    const bestRung = best.height && best.width ? rungOf(best.width, best.height)?.rung : best.height
    if (!bestRung || bestRung <= limit) return best
    const below = options
      .filter((o) => o.kind === 'video' && /^h\d+$/.test(o.id))
      .map((o) => ({ o, r: Number(o.id.slice(1)) }))
      .filter((x) => x.r <= limit)
      .sort((a, b) => b.r - a.r)[0]
    return below?.o ?? best
  }
  return best
}

/** Plan for an exact format id from the advanced list (`fmt:<id>`), mirroring `<id>+ba/<id>`. */
export function planForFormat(formats: readonly Fmt[], formatId: string, settings: Settings): QualityPlan | undefined {
  const f = formats.find((x) => x.id === formatId)
  if (!f) return undefined
  const audio = last(formats, (x) => x.audioOnly)
  const parts = f.videoOnly && audio ? [f, audio] : [f]
  if (f.audioOnly) return { ext: f.ext, extractAudio: false, parts: 1 }
  const ext = predictVideoExt(parts, settings.container)
  return { ext, extractAudio: false, parts: parts.length, merge: mergeFormatFor(parts, ext) }
}
