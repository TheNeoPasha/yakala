/**
 * Pure helpers that turn a probe result + the user's choices into DownloadRequests.
 * Kept free of React/DOM so they are unit-tested.
 */
import { clipBytes } from '../../../../shared/clip'
import { subtitleOrderOf } from '../../../../shared/languages'
import type {
  ClipRange,
  DownloadRequest,
  FileInfo,
  Lang,
  MediaInfo,
  PlaylistInfo,
  ProbeRequest,
  QualityOption,
  RawFormat,
  Settings,
  SubtitleOptions,
  SubtitleTrack
} from '../../../../shared/types'
import { siteNameFromUrl } from '../../lib/urls'

/** Where the add flow came from: carries cookies/headers/pageUrl from the extension intent. */
export interface AddContext {
  request: ProbeRequest
  source: DownloadRequest['source']
  /** Only set when the user picked another folder in the dialog. */
  outputDir?: string
  /** Only this part of the video (the dialog's "Bir kısmını indir"). */
  clip?: ClipRange
}

export type PlaylistPreset = 'best' | 'compat-best' | 'h1080' | 'h720' | 'audio' | 'audio-mp3'
export const PLAYLIST_PRESETS: readonly PlaylistPreset[] = ['best', 'compat-best', 'h1080', 'h720', 'audio', 'audio-mp3']

/**
 * Why an option is pre-selected:
 * - 'best'     — no specific preference: the original, highest quality ("Önerilen").
 * - 'default'  — it is what settings.defaultQuality asks for ("Varsayılan").
 * - 'fallback' — the preference cannot be met for this video (e.g. no H.264 version), so the
 *                best quality is pre-selected instead and the dialog says so.
 */
export type DefaultReason = 'best' | 'default' | 'fallback'

export interface DefaultPick {
  option: QualityOption
  reason: DefaultReason
}

/** Short side of a video option (a vertical 1080×1920 clip is "1080p"). */
function shortSide(o: QualityOption): number | undefined {
  if (o.width && o.height) return Math.min(o.width, o.height)
  return o.height
}

/**
 * The option to pre-select for settings.defaultQuality. Mirrors the engine's recommend(), but is
 * computed from the *current* settings: the manager caches probe results for a few minutes, so the
 * engine's `recommended` flag can be stale after the user changed the default.
 */
export function pickDefaultQuality(info: MediaInfo, settings: Pick<Settings, 'defaultQuality'>): DefaultPick | undefined {
  const q = info.qualities
  if (!q.length) return undefined
  const byId = (id: string): QualityOption | undefined => q.find((o) => o.id === id)
  const videos = q.filter((o) => o.kind !== 'audio')
  const best = byId('best') ?? q.find((o) => o.recommended && o.kind !== 'audio') ?? videos[0] ?? q[0]
  const pref = settings.defaultQuality
  const found = (option: QualityOption | undefined): DefaultPick =>
    option ? { option, reason: 'default' } : { option: best, reason: 'fallback' }

  switch (pref) {
    case 'ask':
    case 'best':
      return { option: best, reason: 'best' }
    case 'audio':
      return found(byId('audio') ?? byId('audio-m4a'))
    case 'audio-mp3':
      return found(byId('audio-mp3'))
    case 'compat-best':
      // Only a real H.264/AAC MP4 row counts; never pretend another codec is the most compatible one.
      return found(editFriendlyOption(q))
    default: {
      const exact = byId(pref)
      if (exact) return { option: exact, reason: 'default' }
      const limit = Number(/^h(\d+)$/.exec(pref)?.[1])
      if (!limit) return { option: best, reason: 'best' }
      const bestSide = shortSide(best)
      // The whole video is at or below the limit: the best quality already honours it.
      if (best.kind !== 'audio' && bestSide !== undefined && bestSide <= limit) return { option: best, reason: 'default' }
      const below = videos
        .filter((o) => /^h\d+$/.test(o.id) && (shortSide(o) ?? Infinity) <= limit)
        .sort((a, b) => (shortSide(b) ?? 0) - (shortSide(a) ?? 0))[0]
      return found(below)
    }
  }
}

/** The option to pre-select (see pickDefaultQuality). */
export function defaultQualityOption(info: MediaInfo, settings: Pick<Settings, 'defaultQuality'>): QualityOption | undefined {
  return pickDefaultQuality(info, settings)?.option
}

/** The most compatible video option (H.264 + AAC in MP4, opens on phones, TVs and in editors), when the video has one. */
export function editFriendlyOption(options: readonly QualityOption[]): QualityOption | undefined {
  return options.find((o) => o.id === 'compat-best' && o.kind !== 'audio') ?? options.find((o) => o.kind !== 'audio' && o.compatible)
}

export function defaultPlaylistPreset(settings: Pick<Settings, 'defaultQuality'>): PlaylistPreset {
  const d = settings.defaultQuality
  if (d === 'compat-best' || d === 'h1080' || d === 'h720' || d === 'audio' || d === 'audio-mp3') return d
  return 'best'
}

/** Key of a subtitle chip: language + whether it is an auto caption. */
export const subtitleKey = (t: Pick<SubtitleTrack, 'lang' | 'auto'>): string => `${t.lang}|${t.auto ? 'a' : 'm'}`

function langRank(lang: string, first: readonly string[]): number {
  const base = lang.toLowerCase().split(/[-_]/)[0]
  const i = first.indexOf(base)
  return i < 0 ? first.length : i
}

/**
 * The tracks in the subtitle languages of the interface's language first (subtitleOrderOf: a German window de, then
 * en; Turkish and English windows tr, then en), manual before auto, then alphabetical; duplicates removed.
 */
export function sortSubtitleTracks(tracks: readonly SubtitleTrack[], uiLang: Lang): SubtitleTrack[] {
  const first = subtitleOrderOf(uiLang)
  const seen = new Set<string>()
  const unique = tracks.filter((t) => {
    const k = subtitleKey(t)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return unique.sort((a, b) => langRank(a.lang, first) - langRank(b.lang, first) || Number(a.auto) - Number(b.auto) || a.lang.localeCompare(b.lang))
}

/** Chips selected by default, from the subtitle settings. */
export function defaultSubtitleKeys(tracks: readonly SubtitleTrack[], subs: SubtitleOptions): string[] {
  if (!subs.enabled) return []
  const wanted = subs.langs.map((l) => l.toLowerCase())
  const out: string[] = []
  for (const lang of wanted) {
    const manual = tracks.find((t) => !t.auto && t.lang.toLowerCase() === lang)
    const auto = tracks.find((t) => t.auto && t.lang.toLowerCase() === lang)
    if (manual) out.push(subtitleKey(manual))
    else if (auto && subs.auto) out.push(subtitleKey(auto))
  }
  return out
}

/** The SubtitleOptions to send, or undefined when the video has no subtitles at all. */
export function buildSubtitleOptions(tracks: readonly SubtitleTrack[], keys: ReadonlySet<string>, embed: boolean): SubtitleOptions | undefined {
  if (!tracks.length) return undefined
  const chosen = tracks.filter((t) => keys.has(subtitleKey(t)))
  if (!chosen.length) return { enabled: false, langs: [], embed, auto: false }
  const langs = Array.from(new Set(chosen.map((t) => t.lang)))
  return { enabled: true, langs, embed, auto: chosen.some((t) => t.auto) }
}

/** Short headline for a raw format row: "1080p60", "720p", "Ses" handled by caller. */
export function formatHeadline(f: RawFormat): string {
  if (!f.hasVideo) return f.tbr ? `${Math.round(f.tbr)} kbps` : f.ext.toUpperCase()
  const w = f.width ?? 0
  const h = f.height ?? 0
  const short = w && h ? Math.min(w, h) : h || w
  if (!short) return f.note ?? f.id
  const base = short >= 4320 ? '8K' : short >= 2160 ? '4K' : `${short}p`
  return f.fps && f.fps > 30 ? `${base}${Math.round(f.fps)}` : base
}

export function shortCodec(codec: string | undefined): string {
  if (!codec || codec === 'none') return ''
  const c = codec.toLowerCase()
  if (c.startsWith('avc') || c === 'h264') return 'H.264'
  if (c.startsWith('hev') || c.startsWith('hvc') || c === 'h265') return 'H.265'
  if (c.startsWith('av01') || c === 'av1') return 'AV1'
  if (c.startsWith('vp09') || c.startsWith('vp9')) return 'VP9'
  if (c.startsWith('vp8')) return 'VP8'
  if (c.startsWith('mp4a') || c === 'aac') return 'AAC'
  if (c.startsWith('opus')) return 'Opus'
  if (c.startsWith('vorbis')) return 'Vorbis'
  if (c.startsWith('ec-3') || c === 'eac3') return 'E-AC-3'
  if (c.startsWith('ac-3') || c === 'ac3') return 'AC-3'
  if (c.startsWith('mp3')) return 'MP3'
  if (c.startsWith('flac')) return 'FLAC'
  return codec.split('.')[0].toUpperCase()
}

function common(ctx: AddContext): Pick<DownloadRequest, 'source' | 'pageUrl' | 'cookies' | 'outputDir'> {
  const out: Pick<DownloadRequest, 'source' | 'pageUrl' | 'cookies' | 'outputDir'> = { source: ctx.source }
  if (ctx.request.pageUrl) out.pageUrl = ctx.request.pageUrl
  if (ctx.request.cookies?.length) out.cookies = ctx.request.cookies
  if (ctx.outputDir) out.outputDir = ctx.outputDir
  return out
}

function headersFor(info: { headers?: Record<string, string> } | undefined, ctx: AddContext): Record<string, string> | undefined {
  const h = info?.headers ?? ctx.request.headers
  return h && Object.keys(h).length ? h : undefined
}

export type VideoChoice = { kind: 'option'; option: QualityOption } | { kind: 'format'; format: RawFormat }

export interface BuiltRequest {
  request: DownloadRequest
  /** Codec line remembered for the list row ("AV1 · Opus"). */
  detail?: string
}

export function buildVideoRequest(info: MediaInfo, choice: VideoChoice, subtitles: SubtitleOptions | undefined, ctx: AddContext): BuiltRequest {
  const req: DownloadRequest = {
    url: info.url,
    kind: 'media',
    title: info.title,
    site: info.site || siteNameFromUrl(info.webpageUrl ?? info.url),
    ...common(ctx)
  }
  if (info.thumbnail) req.thumbnail = info.thumbnail
  if (info.duration) req.duration = info.duration
  const headers = headersFor(info, ctx)
  if (headers) req.headers = headers
  let detail: string | undefined
  if (choice.kind === 'option') {
    const o = choice.option
    req.qualityId = o.id
    if (o.formatSelector) req.formatSelector = o.formatSelector
    req.qualityLabel = o.label
    if (o.filesize) req.expectedSize = o.filesize
    detail = o.detail
  } else {
    const f = choice.format
    req.qualityId = `fmt:${f.id}`
    req.qualityLabel = formatHeadline(f)
    if (f.filesize) req.expectedSize = f.filesize
    detail = [shortCodec(f.vcodec), shortCodec(f.acodec)].filter(Boolean).join(' · ') || undefined
  }
  if (detail) req.qualityDetail = detail
  // Subtitles only make sense for video downloads.
  const isAudio = choice.kind === 'option' ? choice.option.kind === 'audio' : !choice.format.hasVideo
  if (subtitles && !isAudio) req.subtitles = subtitles
  if (ctx.clip) {
    // The dialog said that the whole may have to be downloaded first: its size is no reason to refuse then.
    const whole = choice.kind === 'option' ? choice.option.wholeFirst : choice.format.wholeFirst
    req.clip = whole ? { ...ctx.clip, whole: true } : ctx.clip
    const bytes = clipBytes(req.expectedSize, info.duration, ctx.clip, !isAudio)
    if (bytes) req.expectedSize = bytes
    else delete req.expectedSize
  }
  return { request: req, detail }
}

/**
 * A list with more videos than were listed (the engine lists at most the first 1,000; YouTube also
 * leaves hidden videos out): the dialog says so instead of quietly downloading fewer.
 */
export function playlistShortfall(playlist: Pick<PlaylistInfo, 'count' | 'entries'>): { listed: number; total: number } | null {
  const listed = playlist.entries.length
  return listed > 0 && playlist.count > listed ? { listed, total: playlist.count } : null
}

const PRESET_LABEL: Record<PlaylistPreset, string | undefined> = {
  best: undefined,
  'compat-best': undefined,
  h1080: '1080p',
  h720: '720p',
  audio: undefined,
  'audio-mp3': 'MP3'
}

export function buildPlaylistRequests(
  playlist: PlaylistInfo,
  entryIds: ReadonlySet<string>,
  preset: PlaylistPreset,
  ctx: AddContext,
  labels: { audio: string }
): BuiltRequest[] {
  const out: BuiltRequest[] = []
  for (const e of playlist.entries) {
    if (e.unavailable || !entryIds.has(e.id)) continue
    const req: DownloadRequest = {
      url: e.url,
      kind: 'media',
      qualityId: preset,
      title: e.title,
      site: playlist.site,
      playlist: { id: playlist.id, title: playlist.title, index: e.index, count: playlist.count },
      ...common(ctx)
    }
    if (e.thumbnail) req.thumbnail = e.thumbnail
    if (e.duration) req.duration = e.duration
    const label = preset === 'audio' ? labels.audio : PRESET_LABEL[preset]
    if (label) req.qualityLabel = label
    const headers = headersFor(undefined, ctx)
    if (headers) req.headers = headers
    const detail = preset === 'audio-mp3' ? 'MP3' : preset === 'compat-best' ? 'H.264 · AAC' : undefined
    if (detail) req.qualityDetail = detail
    out.push({ request: req, detail })
  }
  return out
}

/**
 * The site a file link belongs to: the host of the link itself, not of the server it redirected
 * to (archive.org/download/… is served by "dn710604.ca.archive.org", GitHub releases by
 * "release-assets.githubusercontent.com" — names the user never saw).
 */
export function fileSite(file: Pick<FileInfo, 'url' | 'finalUrl'>): string {
  return siteNameFromUrl(file.url) || siteNameFromUrl(file.finalUrl ?? '')
}

export function buildFileRequest(file: FileInfo, baseName: string, ext: string, originalBase: string, ctx: AddContext): BuiltRequest {
  const cleanBase = baseName.trim()
  const req: DownloadRequest = {
    url: file.url,
    kind: 'file',
    qualityId: 'file',
    title: ext ? `${cleanBase || originalBase}.${ext}` : cleanBase || originalBase,
    site: fileSite(file),
    ...common(ctx)
  }
  if (cleanBase && cleanBase !== originalBase) req.filename = cleanBase
  if (file.size) req.expectedSize = file.size
  if (file.finalUrl && file.finalUrl !== file.url) req.finalUrl = file.finalUrl
  const headers = headersFor(file, ctx)
  if (headers) req.headers = headers
  return { request: req }
}
