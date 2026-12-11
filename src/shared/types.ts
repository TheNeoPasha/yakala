/**
 * Yakala — shared, cross-process contract.
 *
 * Everything in this file is imported by the main process, the preload script and the
 * renderer. It must stay free of runtime code that touches Node or DOM APIs (types only,
 * plus tiny pure constants in ./constants.ts).
 *
 * CHANGING THIS FILE CHANGES THE CONTRACT BETWEEN MODULES. Do not edit it from a module
 * agent; report the needed change instead.
 */
import type { AppUpdateStatus } from './app-update'

/* ------------------------------------------------------------------------------------ */
/* Basics                                                                                */
/* ------------------------------------------------------------------------------------ */

/** A language of the interface (src/shared/languages.ts lists them with their names). */
export type Lang = 'tr' | 'en' | 'de' | 'es' | 'id' | 'it' | 'pt-BR' | 'ru'
export type ThemePref = 'system' | 'dark' | 'light'

/** 'media' = resolved and downloaded by yt-dlp (+ffmpeg). 'file' = direct HTTP file (own multi-connection engine). */
export type DownloadKind = 'media' | 'file'

export type DownloadStatus =
  | 'queued' // waiting for a free slot
  | 'probing' // resolving info before the real download starts (quick downloads)
  | 'downloading'
  | 'merging' // ffmpeg is merging video + audio streams (stream copy, never re-encode)
  | 'processing' // other post-processing: embedding subtitles/thumbnail/metadata, audio extraction
  | 'paused'
  | 'completed'
  | 'failed'
  | 'canceled'

export type ErrorCode =
  | 'unsupported' // no extractor / nothing downloadable found
  | 'blocked-type' // the local API (AI connections) saves only video, audio, image and subtitle files
  | 'drm' // DRM protected (Netflix, Disney+, Spotify...). Never circumvented.
  | 'login-required' // needs a logged-in session / cookies
  | 'private' // private / removed / members-only
  | 'age-restricted'
  | 'geo-blocked'
  | 'not-found' // 404, deleted
  | 'rate-limited' // 429, "confirm you're not a bot"
  | 'network' // DNS, timeout, connection reset
  | 'pieces-refused' // the site gives some pieces of the video, and not the others
  | 'no-parts' // only the whole of this video can be downloaded, and it is large
  | 'live' // live stream not supported for this action
  | 'disk-full'
  | 'permission' // cannot write to the target folder
  | 'engine-missing' // yt-dlp / ffmpeg not available
  | 'invalid-url'
  | 'link-expired' // it worked before and is refused now, or its own time is over
  | 'browser-check' // "verify you are human": Cloudflare and the like, only a browser passes it
  | 'not-a-file' // a web page came where a file was expected
  | 'paused' // internal: task stopped by pause()
  | 'canceled' // internal: task stopped by cancel()
  | 'unknown'

export interface AppError {
  code: ErrorCode
  /** Short English technical message (the UI shows a localized text derived from `code`). */
  message: string
  /** Raw details for the "details" expander / logs (last stderr lines etc.). */
  detail?: string
}

/** Subset of chrome.cookies.Cookie — sent by the browser extension. Never persisted to disk. */
export interface CookieRecord {
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  hostOnly?: boolean
  /** Unix seconds; absent = session cookie. */
  expirationDate?: number
  sameSite?: 'no_restriction' | 'lax' | 'strict' | 'unspecified'
}

/* ------------------------------------------------------------------------------------ */
/* Probing                                                                               */
/* ------------------------------------------------------------------------------------ */

/**
 * Quality id vocabulary (engine maps these to yt-dlp format selectors):
 *   'best'              best video + best audio, original streams, lossless remux (mp4 if codecs allow, else mkv)
 *   'h2160' 'h1440' 'h1080' 'h720' 'h480' 'h360' 'h240' 'h144'
 *                       best streams at or below that height
 *   'compat-best' 'compat-h1080' ...
 *                       prefer H.264 (avc1) + AAC → MP4 that plays/edits everywhere. Still no re-encode.
 *   'audio'             best audio, original codec, no re-encode (.m4a / .opus / ...)
 *   'audio-m4a'         best AAC audio, original stream, no re-encode (.m4a)
 *   'audio-mp3'         MP3 320 kbps — the ONLY lossy conversion; always labelled as a conversion
 *   'fmt:<format_id>'   an exact yt-dlp format id (advanced list). Video-only formats get the best audio merged.
 *   'file'              direct file download (HTTP engine)
 */
export type QualityId = string

export interface QualityOption {
  id: QualityId
  kind: 'video' | 'audio' | 'file'
  /** Short headline, e.g. "4K", "1080p60", "Ses". Language neutral where possible. */
  label: string
  /** Secondary line, e.g. "AV1 · Opus · HDR" or "H.264 · AAC". */
  detail?: string
  width?: number
  height?: number
  fps?: number
  hdr?: boolean
  /** Normalized codec names: 'av1' | 'vp9' | 'h265' | 'h264' | 'vp8' | ... */
  vcodec?: string
  /** 'opus' | 'aac' | 'mp3' | 'flac' | 'vorbis' | 'ac3' | 'eac3' | ... */
  acodec?: string
  /** Container of the resulting file: 'mp4' | 'mkv' | 'webm' | 'm4a' | 'opus' | 'mp3' | ... */
  ext: string
  /** Estimated final size in bytes (video + audio). */
  filesize?: number
  filesizeApprox?: boolean
  /** Total bitrate in kbit/s. */
  bitrate?: number
  /** false only for conversions (audio-mp3). Everything else is the original stream. */
  lossless: boolean
  /** Plays and edits everywhere (H.264/AAC in MP4, or AAC in M4A). */
  compatible?: boolean
  /** Engine's suggestion for the default selection. Exactly one option should have it. */
  recommended?: boolean
  /** For a part, the whole of this quality may have to be downloaded first (the site may not serve it in pieces), and it is not small. */
  wholeFirst?: true
  /** Opaque, engine-generated yt-dlp selector. The UI passes it back unchanged in DownloadRequest.formatSelector. */
  formatSelector?: string
}

export interface SubtitleTrack {
  lang: string
  name?: string
  /** auto-generated (machine) captions */
  auto: boolean
}

/** One row of the "advanced / all formats" list. */
export interface RawFormat {
  id: string
  ext: string
  note?: string
  width?: number
  height?: number
  fps?: number
  vcodec?: string
  acodec?: string
  /** kbit/s */
  tbr?: number
  filesize?: number
  filesizeApprox?: boolean
  protocol?: string
  hasVideo: boolean
  hasAudio: boolean
  hdr?: boolean
  /** See QualityOption.wholeFirst. */
  wholeFirst?: true
}

/** One chapter of a video, in seconds from its beginning. */
export interface Chapter {
  start: number
  end: number
  title: string
}

/** A part of a video, in seconds from its beginning. Without `end`: to the end of the video. */
export interface ClipRange {
  start: number
  end?: number
  /** Title of the chapter it was picked from (file name, list). */
  chapter?: string
  /** The person was told that the whole video is downloaded first: its size does not matter then. */
  whole?: true
}

export interface MediaInfo {
  /** URL to hand to the engine for the actual download (webpage_url or the media URL). */
  url: string
  webpageUrl?: string
  id: string
  title: string
  /** yt-dlp extractor key, e.g. 'Youtube', 'Instagram', 'Generic'. */
  extractor: string
  /** Human readable site name: 'YouTube', 'Instagram', 'x.com' ... */
  site: string
  uploader?: string
  /** seconds */
  duration?: number
  thumbnail?: string
  isLive?: boolean
  qualities: QualityOption[]
  formats: RawFormat[]
  subtitles: SubtitleTrack[]
  /** The video's chapters, when it has at least two. */
  chapters?: Chapter[]
  /** HTTP headers the download needs (Referer etc.), carried over from sniffed streams. */
  headers?: Record<string, string>
}

export interface PlaylistEntry {
  id: string
  url: string
  title: string
  /** 1-based position in the playlist */
  index: number
  duration?: number
  thumbnail?: string
  uploader?: string
  unavailable?: boolean
}

export interface PlaylistInfo {
  id: string
  url: string
  title: string
  site: string
  uploader?: string
  thumbnail?: string
  count: number
  entries: PlaylistEntry[]
}

export interface FileInfo {
  url: string
  finalUrl?: string
  filename: string
  size?: number
  mime?: string
  /** Server supports byte ranges → multi-connection + pause/resume. */
  resumable: boolean
  /** Extra request headers the file needs (Referer/Origin/User-Agent of a sniffed candidate). Pass on in DownloadRequest.headers. */
  headers?: Record<string, string>
}

/**
 * `fromCandidates`: built from streams the caller offered (`candidates`) because the page itself could not
 * be read. Such a result answers only a probe that offered the same streams, never one that reads the page.
 */
export type ProbeResult =
  | { type: 'video'; info: MediaInfo; fromCandidates?: true }
  /** `video` is set when the URL also points at one specific item (e.g. watch?v=..&list=..). */
  | { type: 'playlist'; playlist: PlaylistInfo; video?: MediaInfo }
  | { type: 'file'; file: FileInfo; fromCandidates?: true }
  | { type: 'error'; error: AppError }

/** A media stream the browser extension saw on the page (network sniffing / <video src>). */
export interface MediaCandidate {
  url: string
  kind: 'hls' | 'dash' | 'video' | 'audio' | 'other'
  mime?: string
  size?: number
  width?: number
  height?: number
  label?: string
  headers?: Record<string, string>
}

export interface ProbeRequest {
  url: string
  /** Page where the media was found (used as Referer). */
  pageUrl?: string
  /** Page / tab title — used as the file name for sniffed streams that have no title. */
  titleHint?: string
  headers?: Record<string, string>
  cookies?: CookieRecord[]
  /** Streams sniffed by the extension; used when `url` itself is not supported. */
  candidates?: MediaCandidate[]
  /** Treat watch?v=..&list=.. as the single video (default: false → report the playlist too). */
  noPlaylist?: boolean
  /** Skip auto detection. */
  force?: DownloadKind
}

/* ------------------------------------------------------------------------------------ */
/* Downloads                                                                             */
/* ------------------------------------------------------------------------------------ */

export interface SubtitleOptions {
  enabled: boolean
  /** BCP-47-ish language codes as reported by yt-dlp, e.g. ['tr', 'en'] (a first start: subtitleLangsOf the interface's language). */
  langs: string[]
  /** Embed into the video file (mp4/mkv/webm) instead of separate files. */
  embed: boolean
  /** Also accept auto-generated captions. */
  auto: boolean
}

export interface DownloadRequest {
  url: string
  /**
   * Files: where `url` led when it was looked at moments ago (FileInfo.finalUrl). Asked first; when it refuses
   * (it has expired, it works once), the link itself is. In memory only, like the cookies.
   */
  finalUrl?: string
  /** Absent → manager probes first (status 'probing'). */
  kind?: DownloadKind
  qualityId?: QualityId
  /** Engine-generated selector copied from QualityOption.formatSelector. */
  formatSelector?: string
  /** Display metadata known up-front (from probe) so the list looks right immediately. */
  title?: string
  thumbnail?: string
  site?: string
  duration?: number
  qualityLabel?: string
  /** Codec line of the chosen quality, e.g. "AV1 · Opus · HDR" (copied from QualityOption.detail). */
  qualityDetail?: string
  expectedSize?: number
  /** Target folder. Absent → settings.downloadDir (or a playlist sub-folder). */
  outputDir?: string
  /** Base file name without extension. Absent → derived from the title. */
  filename?: string
  pageUrl?: string
  headers?: Record<string, string>
  /** In memory only — stripped before anything is written to disk. */
  cookies?: CookieRecord[]
  subtitles?: SubtitleOptions
  /** Only this part of the video. `duration` stays the video's, `expectedSize` is the part's. */
  clip?: ClipRange
  playlist?: { id: string; title: string; index: number; count: number }
  /** When probing is needed: treat watch?v=..&list=.. as a single video. Default true. */
  noPlaylist?: boolean
  /** 'api': a program on this computer with the local key, through the local API (the MCP bridge for AI apps). A program without the key counts as 'extension'. */
  source: 'app' | 'extension' | 'clipboard' | 'protocol' | 'api'
  startPaused?: boolean
}

export interface DownloadProgress {
  downloadedBytes: number
  totalBytes?: number
  totalApprox?: boolean
  /** 0..100 overall (all parts together). */
  percent?: number
  /** bytes/s */
  speed?: number
  /** seconds */
  eta?: number
  stage?: 'video' | 'audio' | 'file' | 'merge' | 'post'
  /** 1-based index of the stream being downloaded (video = 1, audio = 2 ...). */
  partIndex?: number
  partCount?: number
  fragments?: { done: number; total: number }
  /** Active HTTP connections (file engine). */
  connections?: number
  /** It had begun and started over: what was there is not the server’s file (any more). */
  restarted?: true
}

export interface DownloadItem {
  id: string
  kind: DownloadKind
  status: DownloadStatus
  request: DownloadRequest
  title: string
  thumbnail?: string
  site?: string
  duration?: number
  qualityLabel?: string
  /** Codec line, e.g. "AV1 · Opus · HDR" (from the request, or filled by the manager when it probed itself). */
  qualityDetail?: string
  /** Final container / extension, once known. */
  ext?: string
  outputDir: string
  /** Final file path, once known. */
  filePath?: string
  progress: DownloadProgress
  error?: AppError
  createdAt: number
  updatedAt: number
  startedAt?: number
  completedAt?: number
  /** Completed, but the file is no longer on disk. */
  fileMissing?: boolean
  /** Completed, but the site did not have this many of the video's pieces: picture or sound may jump there. */
  missingPieces?: number
  /** Opaque, engine-owned resume state (persisted). */
  engineState?: Record<string, unknown>
  /**
   * Duplicate-guard key taken from the request as it was asked (the probe rewrites the request
   * later), saved so that a restart finds the same download. Opaque, manager-owned.
   */
  dedupeKey?: string
  /**
   * A program's download (request.source 'api') saved before Yakala had the local key (1.0.3 or older):
   * then every program on this computer got 'api', with or without a key. It keeps the program limits
   * (media only), but it is never taken as an AI app's own: not shown to an AI connection, not answered
   * as already downloaded, not merged into, and "Tekrar indir" queues it as the person's. Set by the
   * store when it reads a list saved before the key.
   */
  preKey?: true
}

/* ------------------------------------------------------------------------------------ */
/* Settings / engine / app                                                                */
/* ------------------------------------------------------------------------------------ */

export type DefaultQuality =
  | 'ask'
  | 'best'
  /** "En uyumlu": best H.264 + AAC original streams in MP4 — phones, TVs, messaging apps, players and editors open it. */
  | 'compat-best'
  | 'h2160'
  | 'h1440'
  | 'h1080'
  | 'h720'
  | 'h480'
  | 'audio'
  | 'audio-mp3'

export interface Settings {
  language: Lang
  theme: ThemePref
  downloadDir: string
  /** Used when a download request carries no quality (quick downloads). 'ask' → open the picker. */
  defaultQuality: DefaultQuality
  /**
   * 'auto' → best streams, MP4 when the codecs allow it, otherwise MKV (always lossless).
   * 'mp4'  → prefer MP4-compatible streams (H.264/H.265/AV1 + AAC); never re-encode.
   * 'mkv'  → always MKV.
   */
  container: 'auto' | 'mp4' | 'mkv'
  /** Simultaneous downloads, 1..10 */
  maxConcurrent: number
  /** Connections per HTTP file / parallel fragments per HLS-DASH download, 1..32 */
  connections: number
  /** Global speed limit in KiB/s, 0 = unlimited. */
  speedLimitKBps: number
  clipboardWatch: boolean
  subtitles: SubtitleOptions
  embedThumbnail: boolean
  embedMetadata: boolean
  embedChapters: boolean
  /** Put playlist items into a sub-folder named after the playlist. */
  playlistSubfolder: boolean
  notifyOnComplete: boolean
  closeToTray: boolean
  launchAtStartup: boolean
  autoUpdateEngine: boolean
  /** Look for a new version of Yakala at start and once a day (src/main/update). Nothing is installed by it. */
  checkAppUpdates: boolean
  engineChannel: 'stable' | 'nightly'
  /** e.g. 'http://127.0.0.1:8080' or 'socks5://…'. '' = none. */
  proxy: string
  /** Local API port for the browser extension. */
  apiPort: number
  /** Onboarding finished (extension guide shown). */
  onboarded: boolean
}

export type EngineComponentName = 'yt-dlp' | 'ffmpeg' | 'ffprobe' | 'deno'

export interface EngineComponent {
  name: EngineComponentName
  ok: boolean
  version?: string
  path?: string
  source?: 'bundled' | 'downloaded' | 'system'
}

export interface EngineStatus {
  state: 'checking' | 'installing' | 'updating' | 'ready' | 'error'
  components: EngineComponent[]
  /** Present while installing / updating. */
  progress?: { component: EngineComponentName; percent?: number; message?: string }
  lastUpdateCheck?: number
  error?: AppError
  /** JavaScript runtime yt-dlp uses for YouTube's challenges (deno, or Electron/system Node as fallback). */
  jsRuntime?: { kind: 'deno' | 'node'; version?: string; source?: 'bundled' | 'downloaded' | 'system' | 'electron' }
}

/** The browsers the extension guide knows on Windows (core/browsers.ts finds the installed ones). */
export type BrowserId =
  | 'chrome'
  | 'edge'
  | 'brave'
  | 'opera'
  | 'opera-gx'
  | 'opera-air'
  | 'vivaldi'
  | 'yandex'
  | 'chromium'
  | 'thorium'
  | 'comet'
  | 'whale'
  | 'coccoc'
  | 'firefox'
  | 'librewolf'
  | 'waterfox'
  | 'zen'
  | 'floorp'

/** 'chromium': loads the unpacked extension folder; 'gecko': Firefox and its forks, the signed add-on file. */
export type BrowserFamily = 'chromium' | 'gecko'

export interface BrowserInfo {
  id: BrowserId
  name: string
  path: string
}

export interface AppInfo {
  name: string
  version: string
  platform: string
  isPackaged: boolean
  apiPort: number
  extensionId: string
  /** Folder containing the unpacked browser extension (for "Load unpacked"). */
  extensionPath: string
  /** The version of the extension in that folder: browsers that run an older one are told about it. */
  extensionVersion?: string
  userDataPath: string
  browsers: BrowserInfo[]
  /** The installed browser Windows opens web links with (listed first in the guide). */
  defaultBrowser?: BrowserInfo['id']
  /**
   * The Mozilla-signed add-on for Firefox and its forks that this build ships
   * (<resources>\extension-firefox\yakala-firefox.xpi). Absent while it is not signed yet.
   */
  firefoxAddonPath?: string
}

/** What "open the extensions page" managed to do (see EXTENSIONS_PAGE for why it cannot just open it). */
export interface OpenExtensionsResult {
  /** The browser was started with a new window. */
  opened: boolean
  /** `url` is on the clipboard, ready to paste into the address bar. */
  copied: boolean
  /** chrome://extensions, edge://extensions … ('' for a browser Yakala does not know, and for Firefox). */
  url: string
  /** Firefox (or a fork) was started with the add-on file: it asks the user to add it. */
  installPrompt?: boolean
}

/** One browser install the extension runs in (key: its random instance id, or a paired add-on's origin). */
export interface ExtensionBrowser {
  key: string
  /** "Chrome 142", "Firefox 161" …, as the extension names its browser. */
  browser?: string
  family: BrowserFamily
  version?: string
  lastSeen: number
  /** Seen within the last 14 days. */
  connected: boolean
  /** Connected through a pairing (Firefox): Settings › Bağlantılar can remove it. */
  paired?: boolean
}

export interface ExtensionStatus {
  connected: boolean
  /** ms epoch of the last request from the extension */
  lastSeen?: number
  version?: string
  browser?: string
  /** Every browser install the extension was seen in (and every paired add-on), most recent first. */
  browsers?: ExtensionBrowser[]
}

/**
 * A browser add-on whose origin is not pinned (Firefox) asks to pair: the person compares `code`
 * with what the add-on shows and answers in Yakala's window.
 */
export interface PairRequest {
  id: string
  /** "Firefox 161", as the add-on reports it. */
  browser?: string
  /** "K7Q-2M9": shown by the add-on in its popup and in-page panel. */
  code: string
  /** ms epoch: the request is void after this. */
  expiresAt: number
}

/**
 * The AI apps Settings › Bağlantılar › Yapay zekâ bağlantısı connects with one click, each through
 * its own official way first (src/main/core/ai-link). Every other MCP client uses the manual setup.
 *   'claude-code'     Claude Code (its CLI, user scope)
 *   'claude-desktop'  Claude Desktop (claude_desktop_config.json)
 *   'codex'           the ChatGPT desktop app and OpenAI Codex, which share config.toml
 *   'cursor'          Cursor (%USERPROFILE%\.cursor\mcp.json)
 *   'vscode'          VS Code with GitHub Copilot (code --add-mcp, %APPDATA%\Code\User\mcp.json)
 *   'gemini'          Gemini CLI
 *   'copilot-cli'     GitHub Copilot CLI
 *   'lmstudio'        LM Studio
 *   'windsurf'        Windsurf, now Devin Desktop
 */
export type AiAppId = 'claude-code' | 'claude-desktop' | 'codex' | 'cursor' | 'vscode' | 'gemini' | 'copilot-cli' | 'lmstudio' | 'windsurf'

/**
 * Where one AI app stands with this install:
 *   'connected'      its "yakala" entry starts this install
 *   'restart'        connected, but the app was running when the entry was written and reads its
 *                    MCP servers when it starts: it has to be restarted (until that process is gone)
 *   'not-connected'  it has no "yakala" entry
 *   'other-install'  its "yakala" entry starts something else (another copy of Yakala, or this one
 *                    without ELECTRON_RUN_AS_NODE=1, which opens its window instead of the bridge:
 *                    then `incomplete` is set)
 *   'unreadable'     its settings file could not be read (not valid, too big, no access): nothing
 *                    is written to it, the manual setup is the way
 *   'no-cli'         Claude Code only: its program was not found, but its settings show it is used;
 *                    the command can be copied for a terminal
 */
export type AiLinkState = 'connected' | 'restart' | 'not-connected' | 'other-install' | 'unreadable' | 'no-cli'

/**
 * The app's own reasons why connecting / disconnecting did not work (the UI has a text for each):
 *   'unavailable'   not an installed build: there is no shipped bridge to point an app at
 *   'not-found'     the app is not (any more) on this computer
 *   'no-cli'        Claude Code's program was not found
 *   'unsafe-path'   the program is a .cmd file and a path has a character cmd.exe would interpret
 *   'start-failed'  the app's program could not be started
 *   'timeout'       the app's program did not finish in time
 *   'cli-failed'    the app's program ended with an error and said nothing
 *   'not-applied'   the app's program reported success, but its settings did not change
 *   'unreadable'    the settings file cannot be read or safely changed: nothing was written
 *   'write-failed'  the settings file could not be saved
 *   'app-running'   Claude Desktop is open: it rewrites its own settings, so it has to be quit first
 *   'foreign-entry' the entry starts another install: removing it needs the user's yes
 */
export type AiLinkFailure =
  | 'unavailable'
  | 'not-found'
  | 'no-cli'
  | 'unsafe-path'
  | 'start-failed'
  | 'timeout'
  | 'cli-failed'
  | 'not-applied'
  | 'unreadable'
  | 'write-failed'
  | 'app-running'
  | 'foreign-entry'

/** One AI app found on this computer, as Settings shows it. */
export interface AiAppLink {
  id: AiAppId
  state: AiLinkState
  /** The settings file that holds (or would hold) the entry, for the UI's hints. */
  file?: string
  /**
   * Claude Code only: the command line that connects this install by hand, with its real paths,
   * for a terminal. When another install's entry has the name (`replaces`), two lines: the old
   * entry is removed first, as Claude Code refuses to add a name that is taken.
   */
  command?: string
  /** `command` removes another install's "yakala" entry before it adds this one. */
  replaces?: boolean
  /**
   * With 'other-install': the entry starts this install's Yakala.exe and script, but without
   * ELECTRON_RUN_AS_NODE=1 (added by hand, the variable missed). It is no other install's entry:
   * the row says the connection is incomplete, and "Yeniden bağla" writes it anew.
   */
  incomplete?: true
  /** The app's program that was found (Claude Code, codex, code, gemini, copilot). */
  cliPath?: string
  /**
   * Only after a connect / disconnect that did not work: the short reason in English. Either one
   * of the app's own (then `errorCode` names it) or the first line of what the app's program printed.
   */
  error?: string
  /** `error` as one of the app's own reasons, so the UI can say it in its language. */
  errorCode?: AiLinkFailure
}

/** Settings › Bağlantılar › Yapay zekâ bağlantısı as the main process reads it. */
export interface AiLinks {
  /** false in a development run: nothing is shipped there that an app could be pointed at. */
  available: boolean
  /** This install's bridge (what the manual setup shows); null when not available. */
  target: { exe: string; script: string } | null
  /** The AI apps found on this computer, in a fixed order; apps that are not found are not listed. */
  apps: AiAppLink[]
}

export interface ClipboardHit {
  url: string
  /** Hostname-derived display name. */
  site?: string
  at: number
}

/** Something outside the renderer wants the UI to do something. */
export type ExternalIntent =
  /** Open the add dialog prefilled; autoProbe → start probing immediately. */
  | { type: 'add'; request: ProbeRequest; autoProbe: boolean; source: DownloadRequest['source'] }
  /** `notes`: the list of what is new in the version that runs. */
  | { type: 'show'; view?: 'downloads' | 'settings' | 'extension'; notes?: boolean }

/** Aggregate numbers (tray tooltip, taskbar progress, sidebar). */
export interface ManagerStats {
  active: number
  queued: number
  paused: number
  completed: number
  failed: number
  /** bytes/s across all active downloads */
  speed: number
  /** 0..100 across active downloads with a known size; undefined if none */
  percent?: number
}

/* ------------------------------------------------------------------------------------ */
/* Renderer API — exposed by the preload script as `window.yakala`                        */
/* ------------------------------------------------------------------------------------ */

export type Unsubscribe = () => void

export interface YakalaAPI {
  /* probing & adding */
  probe(req: ProbeRequest): Promise<ProbeResult>
  add(reqs: DownloadRequest[]): Promise<DownloadItem[]>

  /* control — all accept several ids */
  pause(ids: string[]): Promise<void>
  resume(ids: string[]): Promise<void>
  cancel(ids: string[]): Promise<void>
  retry(ids: string[]): Promise<void>
  remove(ids: string[], opts?: { deleteFiles?: boolean }): Promise<void>
  pauseAll(): Promise<void>
  resumeAll(): Promise<void>
  /** Removes completed / canceled / failed items from the list (files are kept). */
  clearFinished(): Promise<void>
  list(): Promise<DownloadItem[]>
  stats(): Promise<ManagerStats>

  /* files & shell */
  openFile(id: string): Promise<boolean>
  showInFolder(id: string): Promise<void>
  openPath(path: string): Promise<void>
  chooseDirectory(defaultPath?: string): Promise<string | null>
  openExternal(url: string): Promise<void>
  /**
   * Settings › Hakkında: Yakala's licence text ('text', LICENSE.txt) or the folder with every licence
   * ('folder'). The main process knows the paths; false when they are missing.
   */
  openLicenses(what: 'text' | 'folder'): Promise<boolean>

  /* settings */
  getSettings(): Promise<Settings>
  updateSettings(patch: Partial<Settings>): Promise<Settings>

  /* engine (yt-dlp / ffmpeg / deno) */
  getEngineStatus(): Promise<EngineStatus>
  updateEngine(): Promise<EngineStatus>

  /* Yakala's own updates (src/main/update). The window names no version, address or file. */
  getAppUpdate(): Promise<AppUpdateStatus>
  /** "Güncellemeleri denetle". */
  checkAppUpdate(): Promise<AppUpdateStatus>
  /** "Güncelle": fetches and checks the installer, then installs once no download runs ('now': at once, pausing them). */
  startAppUpdate(when: 'idle' | 'now'): Promise<AppUpdateStatus>
  /** "İptal", or "Sonra" while it waits: what was fetched stays for the next time. */
  stopAppUpdate(): Promise<AppUpdateStatus>
  /** "Sonra" (the offer, for three days), the notice after an update, a problem that was read. */
  hideAppUpdate(what: 'offer' | 'news' | 'problem'): Promise<AppUpdateStatus>
  /** Only for the problem 'inside-package': starts Yakala again from the desktop. */
  restartOutside(): Promise<void>

  /* app / browser integration */
  getAppInfo(): Promise<AppInfo>
  getExtensionStatus(): Promise<ExtensionStatus>
  /**
   * Opens a new window of the browser and puts its extensions page address on the clipboard
   * (browsers do not let other programs open chrome://extensions directly).
   */
  openExtensionsPage(browserId: BrowserInfo['id']): Promise<OpenExtensionsResult>
  showExtensionFolder(): Promise<void>
  /** Selects the shipped Firefox add-on file in Explorer (to drag onto a Firefox window). */
  showFirefoxAddon(): Promise<void>
  /** The pairing request waiting for the person's answer, or null. */
  getPairRequest(): Promise<PairRequest | null>
  /** "Bağla" (allow) or "Reddet": true when that request was still waiting. */
  decidePairing(id: string, allow: boolean): Promise<boolean>
  /** "Bağlantıyı kaldır": forgets a paired browser (an ExtensionBrowser key); answers the new status. */
  unpairBrowser(key: string): Promise<ExtensionStatus>
  /** Current clipboard text if it is an http(s) URL. */
  readClipboardUrl(): Promise<string | null>

  /* AI connection (the MCP bridge registered with AI apps). Only an app id from a fixed list goes in. */
  /** Looks at files and programs only: nothing is started, nothing is written. */
  getAiLinks(): Promise<AiLinks>
  /** Registers this install with the app. Failing is an answer too: `error` says why. */
  connectAi(app: AiAppId): Promise<AiAppLink>
  /**
   * Removes this install's entry from the app. An entry that starts another install is only removed
   * with `confirmed` (otherwise the answer is errorCode 'foreign-entry').
   */
  disconnectAi(app: AiAppId, opts?: { confirmed?: boolean }): Promise<AiAppLink>

  /* subscriptions — each returns an unsubscribe function */
  /** Batched upserts of changed items (throttled ~4/s per item; status changes immediately). */
  onItems(cb: (items: DownloadItem[]) => void): Unsubscribe
  onItemsRemoved(cb: (ids: string[]) => void): Unsubscribe
  onStats(cb: (stats: ManagerStats) => void): Unsubscribe
  onSettings(cb: (settings: Settings) => void): Unsubscribe
  onEngineStatus(cb: (status: EngineStatus) => void): Unsubscribe
  onAppUpdate(cb: (status: AppUpdateStatus) => void): Unsubscribe
  onExtensionStatus(cb: (status: ExtensionStatus) => void): Unsubscribe
  /** A pairing request arrived (or the waiting one was answered / expired: null). */
  onPairRequest(cb: (request: PairRequest | null) => void): Unsubscribe
  onClipboard(cb: (hit: ClipboardHit) => void): Unsubscribe
  onIntent(cb: (intent: ExternalIntent) => void): Unsubscribe
}
