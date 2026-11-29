/**
 * yt-dlp command lines. Pure — every decision about flags lives here and is unit-tested.
 *
 * Lossless rules: original streams only, `--merge-output-format` / `--remux-video` are stream
 * copies, `-x --audio-format best` copies the audio stream; the single lossy path is the
 * explicit `audio-mp3` quality. Never `--recode-video`, never encoder postprocessor args.
 */
import { win32 } from 'node:path'
import { ENGINE_DEFAULTS } from '../../../shared/constants'
import type { Settings, SubtitleOptions } from '../../../shared/types'
import { escapeOutputTemplate } from '../../util/files'
import { THUMBNAIL_EXTS } from './codecs'
import { headerArgs } from './headers'
import { PROGRESS_ARGS } from './progress'
import { FORMAT_ID_RE, isValidSelector, parseQualityId, ruleSelector, type QualityKind } from './selectors'

export interface CommonArgsInput {
  /** Directory containing ffmpeg.exe + ffprobe.exe. */
  ffmpegDir?: string
  /** e.g. ['--js-runtimes', 'deno:C:\\…\\deno.exe'] */
  jsRuntimeArgs?: readonly string[]
  cacheDir?: string
  proxy?: string
  cookieFile?: string
  headers?: Array<[string, string]>
  /** `--extractor-args` values (EXTRACTOR_ARGS: YouTube's formats as range fragments). */
  extractorArgs?: readonly string[]
  /** `--force-ipv4`: the last fallback of a YouTube download that keeps being refused. */
  forceIpv4?: boolean
}

/**
 * What every probe and every download but a fallback passes: YouTube's formats as 10 MiB range
 * fragments ("dashy"), so -N fetches one format over several connections. The probe must already
 * have it: a download from the probe's info JSON extracts nothing, so it gets the formats the probe saw.
 */
export const EXTRACTOR_ARGS: readonly string[] = [ENGINE_DEFAULTS.youtubeExtractorArgs]

/** Flags every yt-dlp invocation gets (probe and download). */
export function buildCommonArgs(o: CommonArgsInput): string[] {
  const args = ['--ignore-config', '--no-plugin-dirs', '--color', 'never', '--encoding', 'utf-8', '--no-update']
  if (o.ffmpegDir) args.push('--ffmpeg-location', o.ffmpegDir)
  if (o.jsRuntimeArgs?.length) args.push(...o.jsRuntimeArgs)
  if (o.cacheDir) args.push('--cache-dir', o.cacheDir)
  if (o.proxy?.trim()) args.push('--proxy', o.proxy.trim())
  if (o.cookieFile) args.push('--cookies', o.cookieFile)
  if (o.headers?.length) args.push(...headerArgs(o.headers))
  for (const value of o.extractorArgs ?? []) args.push('--extractor-args', value)
  if (o.forceIpv4) args.push('--force-ipv4')
  return args
}

export interface DownloadPlan {
  /** Predicted container, when the probe told us (decides --embed-thumbnail). */
  ext?: string
  /** Pass -x for audio qualities (false: the stream is kept untouched, e.g. exotic codecs). */
  extractAudio?: boolean
  /** Container of a merge in 'auto' mode, as shown in the picker (forces yt-dlp to match it). */
  merge?: 'mp4' | 'mkv'
}

export interface DownloadArgsInput extends CommonArgsInput {
  url: string
  qualityId?: string
  formatSelector?: string
  settings: Settings
  outputDir: string
  /** Frozen base name (no extension). */
  base: string
  /** bytes/s, 0/undefined = unlimited */
  limitBytesPerSec?: number
  subtitles?: SubtitleOptions
  plan?: DownloadPlan
  /** Format ids yt-dlp reported for this download in an earlier run: its file names carry them. */
  formatIds?: readonly string[]
  /** Write the folder in the extended-length form whatever its length (a plain one failed). */
  extendedPaths?: boolean
  /**
   * The probe's info JSON: `--load-info-json <file>` instead of `-- <url>`, so the page is not
   * extracted a second time (when the stored URLs fail, the download runs again from the page).
   */
  infoJson?: string
  /** -N for this download; default the connections setting (YouTube: youtubeConnections()). */
  connections?: number
  /**
   * A YouTube download: a fragment that cannot be fetched fails the run (the fallback takes over)
   * instead of leaving a 10 MiB hole. No --throttled-rate: yt-dlp checks it on every single request
   * (each fragment connection gets a part of the line) and re-extracts without end on a slow line.
   */
  youtube?: boolean
}

export interface ResolvedFormat {
  kind: QualityKind
  selector: string
  audio: false | 'best' | 'm4a' | 'mp3'
}

/** Quality id + optional engine selector → the selector we really run (validated). */
export function resolveFormat(qualityId: string | undefined, formatSelector: string | undefined, container: Settings['container']): ResolvedFormat {
  const kind = parseQualityId(qualityId) ?? { type: 'best' as const }
  const selector = isValidSelector(formatSelector) ? formatSelector.trim() : ruleSelector(kind, container)
  const audio = kind.type === 'audio' ? kind.variant : false
  return { kind, selector, audio }
}

const SUB_LANG_RE = /^[A-Za-z0-9][\w-]{0,31}$/

export function buildDownloadArgs(i: DownloadArgsInput): string[] {
  const s = i.settings
  const fmt = resolveFormat(i.qualityId, i.formatSelector, s.container)
  const isAudio = fmt.audio !== false
  const isCompat = fmt.kind.type === 'compat'
  const args = buildCommonArgs(i)

  args.push('-f', fmt.selector)

  if (isAudio) {
    const extract = fmt.audio === 'mp3' || i.plan?.extractAudio !== false
    if (extract) {
      args.push('-x', '--audio-format', fmt.audio === 'mp3' ? 'mp3' : 'best')
      if (fmt.audio === 'mp3') args.push('--audio-quality', '320K')
    }
  } else if (isCompat) {
    // H.264 + AAC always fits MP4: force it, independent of the container setting.
    args.push('--merge-output-format', 'mp4')
  } else if (s.container === 'mkv') {
    args.push('--merge-output-format', 'mkv', '--remux-video', 'mkv')
  } else if (s.container === 'mp4') {
    args.push('--merge-output-format', 'mp4')
  } else {
    args.push('--merge-output-format', i.plan?.merge ?? 'mp4/mkv')
  }

  // Container-level embedding only (lossless).
  if (s.embedMetadata) args.push('--embed-metadata')
  else args.push('--no-embed-metadata')
  // "En uyumlu" (most compatible) is exactly one video + one audio stream. In MP4, chapters
  // become an extra QuickTime text track, so they are left out of that file (metadata stays).
  if (s.embedChapters && !isCompat) args.push('--embed-chapters')
  else args.push('--no-embed-chapters')
  args.push('--no-embed-info-json')
  if (s.embedThumbnail && thumbnailAllowed(i, fmt)) args.push('--embed-thumbnail')

  const subs = i.subtitles ?? s.subtitles
  if (!isAudio && subs?.enabled) {
    const langs = (subs.langs ?? []).filter((l) => SUB_LANG_RE.test(l))
    if (langs.length) {
      args.push('--write-subs')
      if (subs.auto) args.push('--write-auto-subs')
      args.push('--sub-langs', langs.join(','))
      if (subs.embed) {
        // With --write-subs yt-dlp keeps the .vtt files after embedding them; the user asked for
        // the track inside the video only. (Both flags are needed for manual + auto captions.)
        args.push('--embed-subs', '--compat-options', 'no-keep-subs')
      } else {
        args.push('--convert-subs', 'srt')
      }
      // A subtitle that cannot be fetched (YouTube answers 429 to timedtext bursts) would abort the
      // whole video; with -i it is a warning. Real download / merge failures still exit non-zero.
      args.push('--ignore-errors')
    }
  }

  const connections = Math.max(1, Math.min(32, Math.round(i.connections || s.connections || 1)))
  args.push(
    '--no-playlist',
    '-N',
    String(connections),
    '--retries',
    '10',
    '--fragment-retries',
    '10',
    '--file-access-retries',
    '5',
    '--retry-sleep',
    'fragment:exp=1:4',
    '--no-mtime',
    '--windows-filenames',
    '--continue'
  )
  const limited = !!i.limitBytesPerSec && i.limitBytesPerSec > 0
  if (limited) args.push('--limit-rate', String(Math.max(1024, Math.floor(i.limitBytesPerSec ?? 0))))
  // yt-dlp skips a fragment it cannot fetch (fine for a live-ish HLS stream); in a YouTube format
  // that is 10 MiB missing from the middle of the video. Fail instead: the fallback fetches it whole.
  if (i.youtube) args.push('--abort-on-unavailable-fragments')
  args.push(...PROGRESS_ARGS)
  const ids = [...selectorIds(fmt.selector), ...(i.formatIds ?? [])]
  args.push('-o', outputTemplate(i.outputDir, i.base, ids, i.extendedPaths === true))
  if (i.infoJson) args.push('--load-info-json', i.infoJson)
  else args.push('--', i.url)
  return args
}

/** Windows' classic limit: a full path of 260 characters or more fails where long paths are off. */
const MAX_PATH = 260
/**
 * What yt-dlp appends to the base besides a format id, at the longest: ".f" + <id> + ".webm" +
 * ".part-Frag123456" + ".part" (a fragment of one part of a merge). ".temp.mp4", ".pt-BR.vtt" and
 * the other names it writes are shorter.
 */
const SUFFIX_ROOM = 28
/**
 * The format id length assumed when the selector names none (a rule): the ids are only known once
 * yt-dlp runs, and some sites' are long (Vimeo's "dash-akfire_interconnect_quic_sep-video-6f4f6a76"
 * has 48 characters). files.ts recognises the files of ids of up to 60 characters.
 */
const UNKNOWN_ID = 60

/** yt-dlp's own words in a selector (b, bv*, ba, best, worstaudio.2, mergeall …): they name no format. */
const SELECTOR_WORD = /^(?:(?:b|w|best|worst)(?:v|a|video|audio)?\*?(?:\.\d+)?|all|mergeall)$/

/**
 * The format ids a selector names: "616+251-drc/bv*+ba/b" → 616, 251-drc. A rule names none. The
 * picker's rows name the ids they were probed with, so their length is that site's.
 */
export function selectorIds(selector: string): string[] {
  const ids = new Set<string>()
  for (const token of selector.replace(/\[[^\]]*\]/g, '').split(/[/+,()]/)) {
    const t = token.trim()
    if (t && !SELECTOR_WORD.test(t) && FORMAT_ID_RE.test(t)) ids.add(t)
  }
  return [...ids]
}

/** Room for what yt-dlp appends to the base: its suffixes and the longest of `formatIds` (assumed when none). */
export function suffixRoom(formatIds: readonly string[] = []): number {
  const longest = formatIds.reduce((n, id) => Math.max(n, id.length), 0)
  return SUFFIX_ROOM + (longest || UNKNOWN_ID)
}

/**
 * `<dir>\<escaped base>.%(ext)s` — the base is a literal, so '%' must be escaped. A folder deep
 * enough for yt-dlp's names to reach MAX_PATH is written in the extended-length form (`\\?\E:\…`):
 * Windows' long paths are off by default, and there yt-dlp, Python and ffmpeg pass the limit only
 * with that prefix. The names hold a format id (".f<id>.mp4.part"), so `formatIds` — the ones
 * known for this download — decide how deep is too deep. `extended` asks for that form anyway.
 * Every shorter path is passed exactly as before.
 */
export function outputTemplate(outputDir: string, base: string, formatIds?: readonly string[], extended = false): string {
  let dir = outputDir.replace(/[\\/]+$/, '')
  if (extended || dir.length + 1 + base.length + suffixRoom(formatIds) >= MAX_PATH) dir = extendedPath(dir)
  const sep = dir.includes('\\') || /^[A-Za-z]:/.test(dir) ? '\\' : '/'
  return `${escapeOutputTemplate(dir)}${sep}${escapeOutputTemplate(base)}.%(ext)s`
}

/** True for a path in the extended-length form (`\\?\E:\…`, `\\?\UNC\…`). */
export function isExtendedPath(p: string): boolean {
  return /^\\\\\?\\/.test(p)
}

/** `\\?\E:\…` or `\\?\UNC\server\share\…` for an absolute Windows path; anything else as it is. */
export function extendedPath(p: string): string {
  if (/^\\\\[?.]\\/.test(p)) return p
  if (!/^[A-Za-z]:[\\/]/.test(p) && !/^[\\/]{2}[^\\/?.]/.test(p)) return p
  return win32.toNamespacedPath(win32.resolve(p))
}

/** The ordinary spelling of a path yt-dlp reports in the extended-length form (see outputTemplate). */
export function plainPath(p: string): string {
  if (/^\\\\\?\\UNC\\/i.test(p)) return `\\\\${p.slice(8)}`
  if (/^\\\\\?\\[A-Za-z]:\\/.test(p)) return p.slice(4)
  return p
}

/** Video containers that store a cover as an extra attached_pic *video* stream. */
const MP4_FAMILY: ReadonlySet<string> = new Set(['mp4', 'm4v', 'mov'])

/**
 * Where the cover image goes:
 *  - audio files (m4a / opus / ogg / mp3 / flac): yes, as cover art;
 *  - MKV videos: yes, as a file attachment (not a stream);
 *  - MP4 / MOV videos: no. There the cover is a second "video" stream, which DaVinci Resolve,
 *    Premiere and other editors can import as an extra still-image track.
 * yt-dlp's EmbedThumbnail also *fails the whole download* for containers it cannot embed into
 * (webm, flv, ts, …), so without a known container nothing is embedded into video.
 */
function thumbnailAllowed(i: DownloadArgsInput, fmt: ResolvedFormat): boolean {
  if (fmt.audio !== false) return i.plan?.ext ? THUMBNAIL_EXTS.has(i.plan.ext) : true
  if (fmt.kind.type === 'compat') return false // always MP4
  if (i.plan?.ext) return THUMBNAIL_EXTS.has(i.plan.ext) && !MP4_FAMILY.has(i.plan.ext)
  if (fmt.kind.type === 'format') return false // exact single format of unknown container
  // A merge without a probe: only when the result is certain to be MKV.
  return i.settings.container === 'mkv' || i.plan?.merge === 'mkv'
}
