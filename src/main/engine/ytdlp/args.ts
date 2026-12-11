/**
 * yt-dlp command lines. Pure — every decision about flags lives here and is unit-tested.
 *
 * Lossless rules: original streams only, `--merge-output-format` / `--remux-video` are stream
 * copies, `-x --audio-format best` copies the audio stream; the single lossy path is the
 * explicit `audio-mp3` quality. Never `--recode-video`, never encoder postprocessor args.
 */
import { extname, win32 } from 'node:path'
import { ENGINE_DEFAULTS } from '../../../shared/constants'
import type { Settings, SubtitleOptions } from '../../../shared/types'
import { escapeOutputTemplate } from '../../util/files'
import { THUMBNAIL_EXTS } from './codecs'
import { headerArgs } from './headers'
import { itemOf } from './playlist'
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
  /** Folder with Yakala's plugin for yt-dlp (checkArgs): only for runs after which ffmpeg gets the files. */
  plugins?: string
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

/**
 * Every file of the page is looked at before yt-dlp hands it to ffmpeg and ffprobe: they go by what is in it, and open what a
 * DASH manifest names, also \\server\share (resources/plugins/yakala).
 */
export const checkArgs = (plugins: string | undefined): string[] => (plugins ? ['--plugin-dirs', plugins, '--use-postprocessor', 'YakalaCheck:when=before_dl'] : [])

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
  /** Format ids yt-dlp reported for this download in an earlier run: where there are several, its file names carry them. */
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
   * A YouTube download: no --throttled-rate. yt-dlp checks it on every single request (each fragment
   * connection gets a part of the line) and re-extracts without end on a slow line.
   */
  youtube?: boolean
  /** Another wait before a piece is asked for again (tests). */
  retrySleep?: string
  /**
   * The site did not have so many pieces of this video: for the next one that does not come it is not asked so often, and
   * what comes after them stays at its time.
   */
  gaps?: number
  /**
   * A piece of the subtitles does not come. 'alone': a run for nothing but them, that leaves such pieces out. 'there': the
   * one after it, for the video; it takes them as they are in the folder.
   */
  subtitlesFirst?: 'alone' | 'there'
  /**
   * A look (missing.ts): only this format, to the file it has in the folder, and pieces that do not come are left out. With
   * `upTo` it ends at the first of them instead: then all before it are in the file.
   */
  look?: { formatId: string; file: string; upTo?: boolean }
  /**
   * Only a part of the video is wanted. The picture is cut afterwards (clip/cut.ts); sound that
   * ExtractAudio rewrites is cut there, in the same step.
   */
  clip?: {
    start: number
    end?: number
    /** Only its pieces are fetched (clip/plan.ts). */
    pieces?: boolean
    /** …of an HLS stream. */
    hls?: boolean
    /** A file that the server says is larger is not fetched; yt-dlp then ends well, without one. */
    mostBytes?: number
  }
}

/** In these ffmpeg's seek does not land on the keyframe it is asked for: a part is cut out of a copy in MKV. */
const REMUX_FOR_CUT = ['ts', 'mts', 'm2ts', 'mpg', 'mpeg', 'flv', 'wmv', 'asf'].map((ext) => `${ext}>mkv`).join('/')
/**
 * MPEG-TS: ffmpeg closes a jump of more than 10 s in the timestamps, and has to: after an advertisement they may go on with
 * any other time. The gap between the first piece and the part must stay, and so must one where pieces are missing, or
 * picture, sound and subtitles would not belong together any more. Pieces are hardly ever longer than 10 s, never 30.
 */
const keepGap = (i: DownloadArgsInput): string[] => {
  const most = i.clip?.pieces && i.clip.hls ? 1_000_000 : 30 * (i.gaps ?? 0)
  return most ? [`-dts_delta_threshold ${most}`] : []
}
/**
 * An MP4 has 31 bits for the time from one frame to the next: 6.6 hours with the 90,000 ticks a second of MPEG-TS, and then
 * the part would be somewhere else. With these it is 19 hours. (48,000 Hz sound has 12.4 hours, whatever one says.)
 */
const longGap = (i: DownloadArgsInput): string[] => (i.clip?.pieces && i.clip.start > 20_000 ? ['-video_track_timescale 30000'] : [])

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

const seconds = (n: number): string => String(Math.round(n * 1000) / 1000)
const SUB_LANG_RE = /^[A-Za-z0-9][\w-]{0,31}$/

export function buildDownloadArgs(i: DownloadArgsInput): string[] {
  if (i.look) return lookArgs(i, i.look)
  const s = i.settings
  const fmt = resolveFormat(i.qualityId, i.formatSelector, s.container)
  const isAudio = fmt.audio !== false
  const isCompat = fmt.kind.type === 'compat'
  const args = [...buildCommonArgs(i), ...checkArgs(i.plugins)]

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
  if (i.clip && !isAudio && !args.includes('--remux-video')) args.push('--remux-video', REMUX_FOR_CUT)

  // Container-level embedding only (lossless).
  if (s.embedMetadata) args.push('--embed-metadata')
  else args.push('--no-embed-metadata')
  // "En uyumlu" (most compatible) is exactly one video + one audio stream. In MP4, chapters
  // become an extra QuickTime text track, so they are left out of that file (metadata stays).
  // The sound of a part is cut before yt-dlp would write the chapters of the whole video into it.
  if (s.embedChapters && !isCompat && !(i.clip && isAudio)) args.push('--embed-chapters')
  else args.push('--no-embed-chapters')
  args.push('--no-embed-info-json')
  const alone = i.subtitlesFirst === 'alone'
  if (s.embedThumbnail && !alone && thumbnailAllowed(i, fmt)) args.push('--embed-thumbnail')

  const subs = i.subtitles ?? s.subtitles
  if (!isAudio && subs?.enabled) {
    const langs = (subs.langs ?? []).filter((l) => SUB_LANG_RE.test(l))
    if (langs.length) {
      args.push('--write-subs')
      if (subs.auto) args.push('--write-auto-subs')
      args.push('--sub-langs', langs.join(','))
      if (i.subtitlesFirst === 'there') args.push('--no-overwrites')
      if (alone) {
        // It says which pieces it goes on without (Heard).
        args.push('--skip-download', '--no-quiet')
      } else if (subs.embed) {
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
    // A page with several videos of its own (an Instagram post) is a list all the same: one of them, and yt-dlp ends with 101.
    ...which(i.url),
    '--max-downloads',
    '1',
    '-N',
    String(connections),
    '--retries',
    '10',
    '--fragment-retries',
    // About 35 s for a piece that is refused. A part has better ways on than asking again (the page, the whole): 7 s.
    alone ? '2' : i.clip?.pieces || i.gaps ? '3' : '10',
    '--retry-sleep',
    `fragment:${i.retrySleep ?? (alone ? '0.5' : 'exp=1:4')}`,
    // No connection, or an error of the server's own: ten tries in 17 s instead of ten at once.
    '--retry-sleep',
    `http:${i.retrySleep ?? 'exp=0.5:2'}`,
    ...FILE_ACCESS,
    '--no-mtime',
    '--windows-filenames',
    '--continue'
  )
  if (i.limitBytesPerSec) args.push('--limit-rate', limitRate(i.limitBytesPerSec))
  // yt-dlp would go on without a piece it cannot fetch and say that the video is done. What happens instead: for
  // YouTube the fallback (YouTubeTransport), for a part clip/, for everything else missing.ts.
  if (!alone) args.push('--abort-on-unavailable-fragments')
  // Yakala deletes the pieces once they are in the file, see joined.ts.
  args.push('--keep-fragments')
  const gap = keepGap(i)
  const ffmpeg = [...gap, ...longGap(i)]
  if (ffmpeg.length) args.push('--ppa', `ffmpeg:${ffmpeg.join(' ')}`)
  if (i.clip) {
    if (i.clip.mostBytes) args.push('--max-filesize', String(i.clip.mostBytes))
    if (isAudio) {
      const length = i.clip.end === undefined ? [] : [`-t ${seconds(i.clip.end - i.clip.start)}`]
      // After the input (not a seek): a WebM file put together from pieces can only be read from the front.
      args.push('--ppa', `ExtractAudio+ffmpeg_o:${[...gap, `-ss ${seconds(i.clip.start)}`, ...length].join(' ')}`)
    }
  }
  args.push(...PROGRESS_ARGS)
  const ids = [...selectorIds(fmt.selector), ...(i.formatIds ?? [])]
  args.push('-o', outputTemplate(i.outputDir, i.base, ids, i.extendedPaths === true))
  if (i.infoJson) args.push('--load-info-json', i.infoJson)
  else args.push('--', itemOf(i.url).page)
  return args
}

/** Which of the page's videos: the one that the address names (playlist.ts), else the first or only one. */
function which(url: string): string[] {
  const { item, id } = itemOf(url)
  if (!item) return ['--no-playlist']
  // Only that very video: when the post has changed, yt-dlp passes over another one at that place (download.ts says so).
  return ['--playlist-items', String(item), ...(id ? ['--match-filter', `id='${id}'`] : [])]
}

/** It puts nothing together and rewrites nothing: what it leaves is the file as it was, with more pieces after it. */
function lookArgs(i: DownloadArgsInput, look: NonNullable<DownloadArgsInput['look']>): string[] {
  const args = [...buildCommonArgs(i), '-f', look.formatId, '--fixup', 'never', ...which(i.url), '-N', '1']
  // About one second for each piece that does not come.
  const wait = i.retrySleep ?? '0.5'
  args.push('--retries', '1', '--fragment-retries', '2', '--retry-sleep', `fragment:${wait}`, '--retry-sleep', `http:${wait}`)
  args.push(...FILE_ACCESS, '--no-mtime', '--windows-filenames', '--continue', '--keep-fragments')
  // It says which pieces it goes on without, and why (Heard).
  args.push(look.upTo ? '--abort-on-unavailable-fragments' : '--no-quiet')
  if (i.limitBytesPerSec) args.push('--limit-rate', limitRate(i.limitBytesPerSec))
  const ext = extname(look.file)
  const name = outputTemplate(i.outputDir, look.file.slice(0, -ext.length), [...(i.formatIds ?? []), look.formatId], i.extendedPaths === true)
  return [...args, ...PROGRESS_ARGS, '-o', name.replace(/%\(ext\)s$/, escapeOutputTemplate(ext.slice(1))), '--', itemOf(i.url).page]
}

/** A file that another program has open when it gets its name, or when it goes on: ten tries in 6 s. */
const FILE_ACCESS = ['--file-access-retries', '10', '--retry-sleep', 'file_access:exp=0.05:1']

const limitRate = (bytesPerSec: number): string => String(Math.max(1024, Math.floor(bytesPerSec)))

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
