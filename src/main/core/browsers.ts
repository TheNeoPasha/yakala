/**
 * Finds installed browsers (for the extension setup guide) and gets the user to the extension.
 * Pure Node (no electron): the clipboard is passed in.
 *
 * Chromium browsers load the unpacked extension folder from their extensions page. Browsers do not
 * let other programs open their internal pages: `chrome.exe chrome://extensions` (also with
 * --new-window or --app=) opens only a new tab, in Chrome and Edge alike. So the guide opens a new
 * browser window and puts the page address on the clipboard for the address bar.
 *
 * Firefox and its forks (LibreWolf, Waterfox, Zen, Floorp) keep only add-ons Mozilla signed: they get
 * the signed .xpi Yakala ships, opened with that browser (`firefox.exe <file>`), which asks the user
 * to add it.
 *
 * Detection looks for each browser's stable install at its usual places; pre-release channels
 * (Beta, Dev, Canary, Nightly, Developer Edition …) are separate programs and are left out.
 */
import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, win32 } from 'node:path'
import { browserFamily, EXTENSIONS_PAGE } from '../../shared/constants'
import type { BrowserId, BrowserInfo, OpenExtensionsResult } from '../../shared/types'

interface Candidate {
  id: BrowserId
  name: string
  paths: string[]
}

function candidates(): Candidate[] {
  const pf = process.env['ProgramFiles'] ?? 'C:\\Program Files'
  const pf86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const local = process.env['LOCALAPPDATA'] ?? ''
  // Per-machine (both Program Files) and per-user (%LOCALAPPDATA%) installs.
  const anywhere = (rel: string): string[] => [join(pf, rel), join(pf86, rel), join(local, rel)]
  const perUser = (rel: string): string[] => [join(local, rel), join(pf, rel), join(pf86, rel)]
  return [
    { id: 'chrome', name: 'Google Chrome', paths: anywhere('Google\\Chrome\\Application\\chrome.exe') },
    {
      id: 'edge',
      name: 'Microsoft Edge',
      paths: [join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'), join(pf, 'Microsoft\\Edge\\Application\\msedge.exe')]
    },
    { id: 'brave', name: 'Brave', paths: anywhere('BraveSoftware\\Brave-Browser\\Application\\brave.exe') },
    // Opera, Opera GX and Opera Air are separate products, each in a folder of its own.
    { id: 'opera', name: 'Opera', paths: [join(local, 'Programs\\Opera\\opera.exe'), join(pf, 'Opera\\opera.exe')] },
    { id: 'opera-gx', name: 'Opera GX', paths: [join(local, 'Programs\\Opera GX\\opera.exe'), join(pf, 'Opera GX\\opera.exe')] },
    { id: 'opera-air', name: 'Opera Air', paths: [join(local, 'Programs\\Opera Air\\opera.exe'), join(pf, 'Opera Air\\opera.exe')] },
    { id: 'vivaldi', name: 'Vivaldi', paths: [join(local, 'Vivaldi\\Application\\vivaldi.exe'), join(pf, 'Vivaldi\\Application\\vivaldi.exe')] },
    { id: 'yandex', name: 'Yandex Browser', paths: perUser('Yandex\\YandexBrowser\\Application\\browser.exe') },
    // Chromium's own builds (also Ungoogled Chromium) install as chrome.exe under "Chromium".
    { id: 'chromium', name: 'Chromium', paths: perUser('Chromium\\Application\\chrome.exe') },
    { id: 'thorium', name: 'Thorium', paths: perUser('Thorium\\Application\\thorium.exe') },
    { id: 'comet', name: 'Comet', paths: [join(local, 'Perplexity\\Comet\\Application\\comet.exe')] },
    { id: 'whale', name: 'Naver Whale', paths: anywhere('Naver\\Naver Whale\\Application\\whale.exe') },
    { id: 'coccoc', name: 'Cốc Cốc', paths: perUser('CocCoc\\Browser\\Application\\browser.exe') },
    {
      id: 'firefox',
      name: 'Firefox',
      // The Microsoft Store build has no fixed folder; its app execution alias starts it.
      paths: [...anywhere('Mozilla Firefox\\firefox.exe'), join(local, 'Microsoft\\WindowsApps\\firefox.exe')]
    },
    { id: 'librewolf', name: 'LibreWolf', paths: anywhere('LibreWolf\\librewolf.exe') },
    { id: 'waterfox', name: 'Waterfox', paths: anywhere('Waterfox\\waterfox.exe') },
    { id: 'zen', name: 'Zen', paths: anywhere('Zen Browser\\zen.exe') },
    { id: 'floorp', name: 'Floorp', paths: anywhere('Ablaze Floorp\\floorp.exe') }
  ]
}

export function detectBrowsers(): BrowserInfo[] {
  if (process.platform !== 'win32') return []
  const found: BrowserInfo[] = []
  for (const c of candidates()) {
    const path = c.paths.find((p) => p && existsSync(p))
    if (path) found.push({ id: c.id, name: c.name, path })
  }
  return found
}

/** Windows' display names of the https handlers, most specific first ("Opera GX Stable" before "Opera"). */
const APP_NAMES: ReadonlyArray<[RegExp, BrowserId]> = [
  [/\bedge\b/, 'edge'],
  [/\bopera gx\b/, 'opera-gx'],
  [/\bopera air\b/, 'opera-air'],
  [/\bopera\b/, 'opera'],
  [/\bbrave\b/, 'brave'],
  [/\bvivaldi\b/, 'vivaldi'],
  [/\byandex\b/, 'yandex'],
  [/\bthorium\b/, 'thorium'],
  [/\bcomet\b/, 'comet'],
  [/\bwhale\b/, 'whale'],
  [/\b(c[ốo]c c[ốo]c|coccoc)\b/u, 'coccoc'],
  [/\blibrewolf\b/, 'librewolf'],
  [/\bwaterfox\b/, 'waterfox'],
  [/\bfloorp\b/, 'floorp'],
  [/\bzen\b/, 'zen'],
  [/\bfirefox\b/, 'firefox'],
  [/\bchromium\b/, 'chromium'],
  [/\bchrome\b/, 'chrome']
]

/**
 * The detected browser behind Windows' name for the https handler ("Google Chrome",
 * "Microsoft Edge", "Brave", "Opera GX Stable", "Firefox" …), or undefined. Only when that name is the
 * very install the guide would open: the "Varsayılan" button must never start a different browser.
 */
export function browserIdFromAppName(name: string | undefined, installed: readonly BrowserInfo[]): BrowserInfo['id'] | undefined {
  const n = (name ?? '').toLowerCase()
  if (!n) return undefined
  // Pre-release channels are separate programs; detection only finds the stable installs.
  if (/\b(beta|dev|developer|canary|nightly|snapshot|sxs|aurora)\b/.test(n)) return undefined
  const id = APP_NAMES.find(([re]) => re.test(n))?.[1]
  return id && installed.some((b) => b.id === id) ? id : undefined
}

/**
 * The detected browser Windows opens web links with. `path` is the handler's program
 * (app.getApplicationInfoForProtocol) and is compared by folder: every channel and product
 * (Chrome Beta, Edge Dev, Opera GX, Opera developer, Opera Air …) lives in a folder of its own,
 * and Opera registers launcher.exe next to opera.exe. Without a path, the display name decides.
 */
export function defaultBrowserId(handler: { name?: string; path?: string }, installed: readonly BrowserInfo[]): BrowserInfo['id'] | undefined {
  if (handler.path) {
    const folder = (p: string): string => win32.dirname(win32.normalize(p)).toLowerCase()
    const dir = folder(handler.path)
    return installed.find((b) => folder(b.path) === dir)?.id
  }
  return browserIdFromAppName(handler.name, installed)
}

export interface OpenExtensionsDeps {
  /** Puts text on the clipboard; true when it is there. */
  copy: (text: string) => Promise<boolean> | boolean
  spawn?: typeof nodeSpawn
  /** The signed Firefox add-on this build ships; without it Firefox and its forks get nothing to open. */
  addonPath?: string
}

/** Starts a browser (detached, visible, no shell); true once it is running. */
function start(spawn: typeof nodeSpawn, exe: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const done = (opened: boolean): void => {
      if (settled) return
      settled = true
      resolve(opened)
    }
    try {
      // windowsHide must stay false: a browser that was not running takes its first window's
      // show state from this process, so a hidden start would open an invisible window. No shell.
      const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false })
      child.once('error', () => done(false))
      child.once('spawn', () => {
        child.unref()
        done(true)
      })
    } catch {
      done(false)
    }
  })
}

/**
 * Chromium: copies the browser's extensions page address and opens a new window of that browser,
 * whose address bar the user pastes it into. Never passes the address itself: the browser ignores
 * it. The address is on the clipboard before the window appears.
 * Firefox and its forks: opens the shipped add-on file with that browser, which asks to add it.
 */
export async function openExtensionsPage(browsers: readonly BrowserInfo[], id: string, deps: OpenExtensionsDeps): Promise<OpenExtensionsResult> {
  const browser = browsers.find((b) => b.id === id)
  const spawn = deps.spawn ?? nodeSpawn
  if (browser && browserFamily(browser.id) === 'gecko') {
    // Only the signed file: Firefox refuses an unsigned add-on, so there is nothing else to offer.
    if (!deps.addonPath) return { opened: false, copied: false, url: '' }
    const opened = await start(spawn, browser.path, [deps.addonPath])
    return { opened, copied: false, url: '', installPrompt: opened }
  }
  const url = browser ? EXTENSIONS_PAGE[browser.id] : undefined
  if (!browser || !url) return { opened: false, copied: false, url: '' }
  let copied = false
  try {
    copied = (await deps.copy(url)) === true
  } catch {
    copied = false
  }
  const opened = await start(spawn, browser.path, ['--new-window'])
  return { opened, copied, url }
}
