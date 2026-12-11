/**
 * Browser-specific wording of the extension install guide. Kept free of React so it is unit-tested.
 *
 * Chromium browsers load the unpacked extension from their extensions page, so the guide names
 * buttons the user has to find there, and the names must be the ones that browser really shows:
 * Turkish Chrome and Brave (and every browser that shows Chromium's own page: Vivaldi, Chromium,
 * Thorium, Comet) say "Paketlenmemiş öğe yükle", Turkish Edge says "Açılmışı yükle"; Developer mode
 * sits top right in Chrome-like browsers but at the bottom of the left menu in Edge. Opera, Yandex,
 * Whale and Cốc Cốc draw a page of their own, whose labels were not checked: the guide says the
 * button may read a little differently there. Yandex turns such extensions off at every restart.
 *
 * Firefox and its forks install the signed add-on file and then pair with Yakala (a code to confirm).
 */
import { browserFamily } from '../../../../shared/constants'
import type { BrowserInfo, ExtensionStatus } from '../../../../shared/types'
import { isNewerVersion } from '../../../../shared/version'
import type { Dict } from '../../i18n'

type BrowserId = BrowserInfo['id']

/** The browser the guide talks about. */
export interface GuideBrowser {
  id: BrowserId
  /**
   * The user clicked it in step 1, or it is the only browser installed. Not certain when it only
   * comes from the Windows default: the user may set up the extension in another browser.
   */
  certain: boolean
}

export interface GuideCopy {
  step2Text: string
  /** Step 3 title, with the button name in “…” (shown bold). */
  step3: string
  /** Step 3 text (copy the path first, then the browser's button); may end with the other family's button name. */
  step3Text: string
  /** Button name drawn in the mini illustration. */
  loadUnpacked: string
  /** A caveat of this browser the user must know before setting it up (Yandex). */
  warning?: string
}

/** How a Chromium browser's extensions page looks. */
interface PageLook {
  /** Where "Developer mode" is: top right, or (Edge) at the bottom of the left menu. */
  devMode: 'right' | 'edge-menu'
  /** Whose name the "Load unpacked" button has. */
  button: 'chrome' | 'edge'
  /** Its labels are Chromium's (or Edge's) own, known to be what the guide says. */
  checked: boolean
  /** Turns extensions from outside its stores off at every restart. */
  restartsOff?: boolean
}

const CHROMIUM_PAGE: PageLook = { devMode: 'right', button: 'chrome', checked: true }
const OWN_PAGE: PageLook = { devMode: 'right', button: 'chrome', checked: false }

const LOOKS: Partial<Record<BrowserId, PageLook>> = {
  chrome: CHROMIUM_PAGE,
  brave: CHROMIUM_PAGE,
  vivaldi: CHROMIUM_PAGE,
  chromium: CHROMIUM_PAGE,
  thorium: CHROMIUM_PAGE,
  comet: CHROMIUM_PAGE,
  edge: { devMode: 'edge-menu', button: 'edge', checked: true },
  opera: OWN_PAGE,
  'opera-gx': OWN_PAGE,
  'opera-air': OWN_PAGE,
  whale: OWN_PAGE,
  coccoc: OWN_PAGE,
  yandex: { ...OWN_PAGE, restartsOff: true }
}

/** Gecko browsers get the Firefox steps; the rest are Chromium (an unknown id looks like Chrome). */
export const isGecko = (id: BrowserId): boolean => browserFamily(id) === 'gecko'

/**
 * The browser the guide talks about: the one the user opened, else the only one installed (both
 * certain), else the default browser when it is installed (not certain).
 */
export function guideBrowser(installed: readonly BrowserId[], opened: string | null | undefined, defaultBrowser?: BrowserId): GuideBrowser | undefined {
  if (opened && installed.includes(opened as BrowserId)) return { id: opened as BrowserId, certain: true }
  if (installed.length === 1) return { id: installed[0], certain: true }
  if (defaultBrowser && installed.includes(defaultBrowser)) return { id: defaultBrowser, certain: false }
  return undefined
}

/** "Chrome 158" → "chrome", "Edge 156.0.1" → "edge": the extension's browser name without its version. */
export function browserBrand(name: string | undefined): string {
  return brandOf(name).toLowerCase()
}

/** "Firefox 161" → "Firefox": the name without its version, as written. */
export function brandOf(name: string | undefined): string {
  return (name ?? '').trim().replace(/\s+\d+(?:\.\d+)*$/, '')
}

/** Installed browsers with the default one first (the rest keep their order). */
export function orderBrowsers<T extends { id: BrowserId }>(browsers: readonly T[], defaultBrowser?: BrowserId): T[] {
  const first = browsers.filter((b) => b.id === defaultBrowser)
  return [...first, ...browsers.filter((b) => b.id !== defaultBrowser)]
}

/**
 * The browsers step 1 offers, and the Gecko ones it cannot offer yet: Firefox and its forks only
 * once the build ships the signed add-on (an unsigned one is refused by Firefox).
 */
export function guideBrowsers<T extends { id: BrowserId }>(browsers: readonly T[], addonShipped: boolean): { offered: T[]; coming: T[] } {
  const offered = browsers.filter((b) => !isGecko(b.id) || addonShipped)
  const coming = addonShipped ? [] : browsers.filter((b) => isGecko(b.id))
  return { offered, coming }
}

export function guideCopy(t: Dict, browser: GuideBrowser | undefined, installed: readonly BrowserId[]): GuideCopy {
  const x = t.extension
  const look = (browser && LOOKS[browser.id]) || undefined
  const edge = look?.button === 'edge'
  // No browser known (several installed, no default): Chrome's wording.
  const button = edge ? x.loadUnpackedEdge : x.loadUnpacked
  const step3 = x.step3(button)
  const step3Text = x.step3Text(button)
  const warning = look?.restartsOff ? x.yandexNote : undefined
  if (browser?.certain) {
    const note = look && !look.checked ? x.step3LabelNote : ''
    const copy: GuideCopy = {
      step2Text: look?.devMode === 'edge-menu' ? x.step2TextEdge : x.step2TextRight,
      step3,
      step3Text: [step3Text, note].filter(Boolean).join(' '),
      loadUnpacked: button
    }
    if (warning) copy.warning = warning
    return copy
  }
  // Not sure which browser the user is in: Developer mode for both families, and the other
  // family's button name when such a browser is installed and the two names differ.
  const chromium = installed.filter((id) => !isGecko(id))
  const otherInstalled = edge ? chromium.some((id) => id !== 'edge') : chromium.includes('edge')
  const note = otherInstalled && x.loadUnpackedEdge !== x.loadUnpacked ? (edge ? x.step3ChromeNote : x.step3EdgeNote) : ''
  const copy: GuideCopy = {
    step2Text: x.step2Text,
    step3,
    step3Text: [step3Text, note].filter(Boolean).join(' '),
    loadUnpacked: button
  }
  if (warning) copy.warning = warning
  return copy
}

export interface GeckoCopy {
  step1: string
  step1Text: string
  step2: string
  step2Text: string
  step3: string
  step3Text: string
}

/** The Firefox steps for one Gecko browser ("Firefox", "Zen" …): add the signed file, click "Ekle", confirm the code. */
export function geckoCopy(t: Dict, browserName: string): GeckoCopy {
  const f = t.extension.firefox
  return {
    step1: f.step1(browserName),
    step1Text: f.step1Text(browserName),
    step2: f.step2(browserName),
    step2Text: f.step2Text(browserName),
    step3: f.step3,
    step3Text: f.step3Text(browserName)
  }
}

/** What the guide remembers when "Başka bir tarayıcıya kur" starts: the installs connected so far. */
export interface SetupStart {
  /** Install keys (absent from an older main, which lists no installs). */
  keys?: string[]
  browser?: string
}

export function setupStart(status: ExtensionStatus): SetupStart {
  const start: SetupStart = {}
  if (status.browsers) start.keys = status.browsers.map((b) => b.key)
  if (status.browser) start.browser = status.browser
  return start
}

/**
 * Setting the extension up in another browser is done once an install connects that was not there
 * when it started. By install, not by the browser's name: Vivaldi calls itself Chrome, and two
 * Chrome profiles are two installs. Without install keys (an older main) the names are compared,
 * as before ("Chrome 141" → "Chrome 142" is the same browser updating, not a second one).
 */
export function anotherBrowserConnected(status: ExtensionStatus, start: SetupStart): boolean {
  if (!status.connected) return false
  if (status.browsers && start.keys) {
    const known = new Set(start.keys)
    return status.browsers.some((b) => b.connected && !known.has(b.key))
  }
  return browserBrand(status.browser) !== browserBrand(start.browser)
}

/** "1:45": how long a pairing request still waits (PairDialog). */
export function remaining(expiresAt: number, now: number): string {
  const s = Math.max(0, Math.ceil((expiresAt - now) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * A Chromium browser that was seen today with an older extension than this Yakala ships. Since 1.2 the
 * extension renews itself (extension/lib/self-update.js); an older one waits for a restart of its browser.
 */
export function outdatedBrowser(status: ExtensionStatus, shipped: string | undefined, now: number): { browser: string; version: string } | undefined {
  for (const b of status.browsers ?? []) {
    if (b.family === 'chromium' && b.browser && b.version && now - b.lastSeen < 24 * 3600_000 && isNewerVersion(shipped, b.version)) return { browser: b.browser, version: b.version }
  }
  return undefined
}

/** "Chrome 142, Firefox 161": the connected installs' browsers (Settings › Bağlantılar), newest first. */
export function connectedBrowsers(status: ExtensionStatus): string | undefined {
  const names = (status.browsers ?? []).filter((b) => b.connected && b.browser).map((b) => b.browser as string)
  const unique = [...new Set(names)]
  return unique.length ? unique.join(', ') : status.browser
}
