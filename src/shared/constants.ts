import { subtitleLangsOf } from './languages'
import type { BrowserFamily, BrowserInfo, Lang, Settings } from './types'

export const APP_NAME = 'Yakala'
/**
 * electron-builder.yml's appId (tests/build/project.test.ts keeps them equal): the Windows
 * AppUserModelID of the process and its shortcuts, and the name of the autostart value.
 */
export const APP_ID = 'app.yakala.desktop'
/** Copyright line of the About screen and the licence notes (also electron-builder.yml's copyright). */
export const COPYRIGHT = 'Copyright © 2026 The Yakala Authors'
/**
 * Where Yakala's source code is published. The same address is in package.json, extension/lib/project.js
 * and the licence notes (scripts/collect-licenses.mjs), so it can be replaced in one go (a fork puts its
 * own account there; OWNER is the placeholder a build refuses to release with).
 */
export const SOURCE_URL = 'https://github.com/TheNeoPasha/yakala'
/** False while SOURCE_URL is the placeholder: the UI offers no link that leads nowhere. */
export const SOURCE_PUBLISHED = !/^https:\/\/github\.com\/OWNER\//.test(SOURCE_URL)
/** Custom URL protocol: yakala://download?url=<encoded>  |  yakala://open */
export const PROTOCOL = 'yakala'

/** Fixed ID of the bundled browser extension (derived from the "key" in extension/manifest.json). */
export const EXTENSION_ID = 'ofpkeioflbiakhjbmbpbnlipfndfddgd'
/**
 * Origins the local API trusts without pairing: the pinned Chromium extension (Chrome, Edge, Brave,
 * Opera … all use chrome-extension://<id>). Never a moz-extension:// origin: those pair first.
 */
export const EXTENSION_ORIGINS = [`chrome-extension://${EXTENSION_ID}`]
/**
 * The Firefox add-on's id (browser_specific_settings.gecko.id in the manifest that
 * scripts/build-firefox.mjs generates). Fixed for good: Mozilla signs the add-on under it, and
 * updates, settings and pairings depend on it.
 */
export const FIREFOX_ADDON_ID = 'yakala@yakala-project'
/**
 * Origins that may pair with Yakala (core/pairing.ts): Firefox gives every add-on install a random
 * moz-extension://<uuid>, so it cannot be pinned like the Chromium one. An unpaired one may only
 * call `ping` and `pair`.
 */
export const PAIRABLE_ORIGIN = /^moz-extension:\/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A paired add-on shows its secret in this header on every request. */
export const API_PAIR_HEADER = 'x-yakala-pair'
/** The file in the app's userData folder that holds the paired add-ons (secrets only as SHA-256). */
export const PAIRED_BROWSERS_FILE = 'paired-browsers.json'
/** The signed Firefox add-on that a build ships (resources/extension-firefox, see its README.md). */
export const FIREFOX_ADDON_FILE = 'yakala-firefox.xpi'

/**
 * Each browser's extensions page. Browsers refuse these internal addresses from other programs
 * (Chrome and Edge open only a new tab for `chrome.exe chrome://extensions`, `--new-window` or
 * `--app=` alike; checked 2026-11-06), so the guide puts the address on the clipboard instead.
 * Firefox and its forks install the signed add-on file instead (about:addons is only shown).
 */
export const EXTENSIONS_PAGE: Record<BrowserInfo['id'], string> = {
  chrome: 'chrome://extensions',
  edge: 'edge://extensions',
  brave: 'brave://extensions',
  opera: 'opera://extensions',
  'opera-gx': 'opera://extensions',
  'opera-air': 'opera://extensions',
  vivaldi: 'vivaldi://extensions',
  yandex: 'browser://extensions',
  chromium: 'chrome://extensions',
  thorium: 'chrome://extensions',
  comet: 'chrome://extensions',
  whale: 'whale://extensions',
  coccoc: 'coccoc://extensions',
  firefox: 'about:addons',
  librewolf: 'about:addons',
  waterfox: 'about:addons',
  zen: 'about:addons',
  floorp: 'about:addons'
}

/** Gecko browsers take the signed add-on file; every other one loads the unpacked extension folder. */
const GECKO: ReadonlySet<BrowserInfo['id']> = new Set(['firefox', 'librewolf', 'waterfox', 'zen', 'floorp'])

export function browserFamily(id: BrowserInfo['id']): BrowserFamily {
  return GECKO.has(id) ? 'gecko' : 'chromium'
}

/** Local API for the browser extension. The app tries DEFAULT, DEFAULT+1 … DEFAULT+9. */
export const API_PORT_DEFAULT = 47821
export const API_PORT_RANGE = 10
/** Every API request must carry this header (blocks CSRF from web pages: forces a CORS preflight). */
export const API_CLIENT_HEADER = 'x-yakala-client'
/** Carries the local key (src/main/core/api-token.ts): what a program on this computer shows to be trusted. */
export const API_TOKEN_HEADER = 'x-yakala-token'
/** The file in the app's userData folder that holds the local key. */
export const API_TOKEN_FILE = 'api-token'
export const API_VERSION = 'v1'

/** Height-based quality ids, best first. */
export const HEIGHT_QUALITIES = [
  { id: 'h4320', height: 4320, label: '8K' },
  { id: 'h2160', height: 2160, label: '4K' },
  { id: 'h1440', height: 1440, label: '1440p' },
  { id: 'h1080', height: 1080, label: '1080p' },
  { id: 'h720', height: 720, label: '720p' },
  { id: 'h480', height: 480, label: '480p' },
  { id: 'h360', height: 360, label: '360p' },
  { id: 'h240', height: 240, label: '240p' },
  { id: 'h144', height: 144, label: '144p' }
] as const

/**
 * Defaults. `downloadDir` is filled in by the main process (app.getPath('downloads') + '\\Yakala').
 */
export const DEFAULT_SETTINGS: Settings = {
  language: 'tr',
  theme: 'system',
  downloadDir: '',
  defaultQuality: 'best',
  container: 'auto',
  maxConcurrent: 3,
  connections: 8,
  speedLimitKBps: 0,
  clipboardWatch: true,
  subtitles: { enabled: false, langs: ['tr', 'en'], embed: true, auto: false },
  embedThumbnail: true,
  embedMetadata: true,
  embedChapters: true,
  playlistSubfolder: true,
  notifyOnComplete: true,
  closeToTray: true,
  launchAtStartup: false,
  autoUpdateEngine: true,
  checkAppUpdates: true,
  engineChannel: 'stable',
  proxy: '',
  apiPort: API_PORT_DEFAULT,
  onboarded: false
}

/**
 * The defaults of a profile that has saved no settings yet, in a language of the interface (the one of Windows at
 * a first start, langOf): subtitles in that language and in English (subtitleLangsOf). DEFAULT_SETTINGS are the
 * Turkish ones, and the English ones are the same apart from the language.
 */
export function defaultSettingsFor(language: Lang): Settings {
  return { ...DEFAULT_SETTINGS, language, subtitles: { ...DEFAULT_SETTINGS.subtitles, langs: subtitleLangsOf(language) } }
}

/** Status groups used by the UI and the manager. */
export const ACTIVE_STATUSES = ['probing', 'downloading', 'merging', 'processing'] as const
export const FINISHED_STATUSES = ['completed', 'failed', 'canceled'] as const

/** Engine defaults (src/main/engine/ytdlp): how yt-dlp is asked to fetch. */
export const ENGINE_DEFAULTS = {
  /**
   * YouTube serves its formats as plain files, which yt-dlp fetches over one connection; "dashy" makes
   * every format with a known size a list of 10 MiB range fragments (same format ids), so -N fetches
   * one format over several connections. Probe and download must both pass it.
   */
  youtubeExtractorArgs: 'youtube:formats=dashy',
  /** -N on YouTube: half the connections setting (8 → 4), never more than this; many parallel requests earn 403/429. */
  youtubeMaxConnections: 8,
  /** A probe's info JSON starts the download (no second extraction) while it is younger than this… */
  infoJsonMaxAgeMs: 60 * 60_000,
  /** …and its signed format URLs stay valid at least this long (YouTube's expire after about 6 h). */
  infoJsonMinUrlLifeMs: 15 * 60_000
} as const

/** yt-dlp's -N on YouTube for the connections setting: half of it, 1 … youtubeMaxConnections. */
export function youtubeConnections(setting: number): number {
  const n = Math.round((Number.isFinite(setting) && setting > 0 ? setting : 1) / 2)
  return Math.max(1, Math.min(ENGINE_DEFAULTS.youtubeMaxConnections, n))
}
