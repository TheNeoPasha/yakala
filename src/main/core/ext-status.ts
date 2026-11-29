/**
 * What the app does when the browser extension shows up (a request from it reached the local
 * API), per browser install. Pure, so the rules are unit-tested; src/main/index.ts applies them.
 *
 * One record per install, keyed by the random instance id the extension keeps in storage.local
 * (since 1.1), so Chrome and Vivaldi (which calls itself Chrome) count as two browsers. Records of
 * a 1.0.x extension, which sends no id, share the key "legacy"; the first 1.1 install of that
 * family takes the legacy record over (an update is not a new browser).
 *
 * Only a request with the pinned Origin or a paired add-on's origin makes or changes a record (the
 * API server gives those a `family`): a request without an Origin records nothing, whatever it says
 * about itself. A local program that sends the pinned Origin cannot be told apart from the extension,
 * though (it has the extension's powers anyway): it can make records of its own, and on a profile
 * without a Chromium install its first one brings "Eklenti bağlandı". What it cannot do is push out
 * the installs seen lately: a full list takes a newcomer only in place of one not seen for EXT_FRESH_MS.
 */
import { PAIRABLE_ORIGIN } from '../../shared/constants'
import type { BrowserFamily, ExtensionBrowser, ExtensionStatus } from '../../shared/types'

/** The extension counts as connected while its last request is at most this old. */
export const EXT_FRESH_MS = 14 * 24 * 3600 * 1000
/** Installs not heard from for this long are forgotten (a removed extension, an old profile). */
export const EXT_FORGET_MS = 90 * 24 * 3600 * 1000
/** At most this many installs are remembered; the oldest go first. */
export const MAX_INSTALLS = 20
/** The record of extensions that send no instance id (1.0.x), and the one extension.json held before 1.1. */
export const LEGACY_KEY = 'legacy'

const INSTANCE = /^[A-Za-z0-9_-]{16,64}$/

export function isExtensionConnected(lastSeen: number | undefined, now: number): boolean {
  return !!lastSeen && now - lastSeen < EXT_FRESH_MS
}

export interface ExtensionRecord {
  lastSeen?: number
  version?: string
  browser?: string
}

/** One browser install of the extension (one entry of extension.json). */
export interface InstallRecord {
  key: string
  lastSeen: number
  version?: string
  browser?: string
  family: BrowserFamily
  /** A paired add-on's origin (Firefox): removing the pairing removes this record. */
  origin?: string
}

/** What the API server reports for one request (ExtensionSeen in contracts.ts). */
export interface SeenInstall {
  lastSeen?: number
  version?: string
  browser?: string
  instance?: string
  origin?: string
  family?: BrowserFamily
}

/**
 * extension.json of a 1.0.x Yakala (one record). A record without the extension's version was not
 * written by the extension: every request from it carries its version (ping body or the
 * "extension/<ver>" client header), and only those count now. Older builds also counted any local
 * program that pinged (seen for real on 2026-11-06: a script and a test harness made the guide say
 * "Eklenti bağlandı" with no extension installed), so such a record is dropped instead of trusted.
 */
export function loadExtensionRecord(raw: unknown): ExtensionRecord {
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Record<string, unknown>
  if (typeof r['lastSeen'] !== 'number' || !Number.isFinite(r['lastSeen'])) return {}
  if (typeof r['version'] !== 'string' || !r['version']) return {}
  const out: ExtensionRecord = { lastSeen: r['lastSeen'], version: r['version'] }
  if (typeof r['browser'] === 'string' && r['browser']) out.browser = r['browser']
  return out
}

/** Firefox and its forks name themselves; everything else the extension runs in is Chromium. */
export function familyOf(browser: string | undefined): BrowserFamily {
  return /^(firefox|librewolf|waterfox|zen|floorp|mullvad|tor)\b/i.test(browser ?? '') ? 'gecko' : 'chromium'
}

export function installKey(seen: Pick<SeenInstall, 'instance' | 'origin'>): string {
  if (seen.instance && INSTANCE.test(seen.instance)) return `i:${seen.instance}`
  if (seen.origin && PAIRABLE_ORIGIN.test(seen.origin)) return seen.origin
  return LEGACY_KEY
}

const byRecent = (a: { lastSeen: number }, b: { lastSeen: number }): number => b.lastSeen - a.lastSeen

/**
 * extension.json as loaded at start-up: the installs (most recent first), or the single record a
 * 1.0.x Yakala wrote, as the legacy install. Malformed, version-less and forgotten records go.
 */
export function loadInstallRecords(raw: unknown, now: number): InstallRecord[] {
  if (!raw || typeof raw !== 'object') return []
  const installs = (raw as { installs?: unknown }).installs
  if (!Array.isArray(installs)) {
    const old = loadExtensionRecord(raw)
    if (old.lastSeen === undefined || now - old.lastSeen > EXT_FORGET_MS) return []
    const rec: InstallRecord = { key: LEGACY_KEY, lastSeen: old.lastSeen, family: familyOf(old.browser) }
    if (old.version) rec.version = old.version
    if (old.browser) rec.browser = old.browser
    return [rec]
  }
  const out = new Map<string, InstallRecord>()
  for (const item of installs) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const key = r['key']
    const lastSeen = r['lastSeen']
    const version = r['version']
    if (typeof key !== 'string' || !key || key.length > 200) continue
    if (typeof lastSeen !== 'number' || !Number.isFinite(lastSeen) || now - lastSeen > EXT_FORGET_MS) continue
    if (typeof version !== 'string' || !version || version.length > 64) continue
    const family: BrowserFamily = r['family'] === 'gecko' ? 'gecko' : 'chromium'
    const rec: InstallRecord = { key, lastSeen, version, family }
    if (typeof r['browser'] === 'string' && r['browser'] && r['browser'].length <= 100) rec.browser = r['browser']
    if (typeof r['origin'] === 'string' && PAIRABLE_ORIGIN.test(r['origin'])) rec.origin = r['origin']
    const known = out.get(key)
    if (!known || known.lastSeen < rec.lastSeen) out.set(key, rec)
  }
  return [...out.values()].sort(byRecent).slice(0, MAX_INSTALLS)
}

/** extension.json's content for these records. */
export function serializeInstallRecords(records: readonly InstallRecord[]): string {
  return JSON.stringify({ version: 2, installs: records })
}

export interface RecordSeenResult {
  records: InstallRecord[]
  /** This install's record; none when the request had no pinned or paired Origin (nothing was recorded). */
  record?: InstallRecord
  /**
   * No record of this install existed (nor a legacy one it took over): a browser set up just now.
   * 'another' when an install of the same family (chromium, gecko) is known already: the guide is
   * told at once, but no notification says so (after an update from 1.0.x, a second Chromium
   * browser was set up long ago).
   */
  isNew: boolean | 'another'
}

/**
 * The records after a request from an install: its record first, updated with what it said. A new
 * install while MAX_INSTALLS are known takes the place of the one seen longest ago, but only of one not
 * seen for EXT_FRESH_MS: while all of them were seen lately it is not recorded (new instance ids sent
 * with the pinned Origin must not push the real installs out).
 */
export function recordSeen(records: readonly InstallRecord[], seen: SeenInstall, now: number): RecordSeenResult {
  // No pinned or paired Origin: the request says nothing that can be told apart from a program's.
  const family = seen.family
  if (!family) return { records: [...records], isNew: false }
  const key = installKey(seen)
  let base = records.find((r) => r.key === key)
  let rest = records.filter((r) => r.key !== key)
  let isNew: RecordSeenResult['isNew'] = !base
  if (!base && key !== LEGACY_KEY) {
    // A 1.0.x extension updated to 1.1 in the same browser: its old record becomes this install's.
    const legacy = rest.find((r) => r.key === LEGACY_KEY && r.family === family)
    if (legacy) {
      base = legacy
      rest = rest.filter((r) => r !== legacy)
      isNew = false
    }
  }
  const kept = rest.filter((r) => now - r.lastSeen <= EXT_FORGET_MS)
  if (!base && kept.length >= MAX_INSTALLS && !kept.some((r) => now - r.lastSeen > EXT_FRESH_MS)) return { records: [...records], isNew: false }
  if (isNew && kept.some((r) => r.family === family)) isNew = 'another'
  const record: InstallRecord = { key, lastSeen: seen.lastSeen ?? now, family }
  const version = seen.version ?? base?.version
  const browser = seen.browser ?? base?.browser
  const origin = seen.origin && PAIRABLE_ORIGIN.test(seen.origin) ? seen.origin : base?.origin
  if (version) record.version = version
  if (browser) record.browser = browser
  if (origin) record.origin = origin
  const list = [record, ...kept].sort(byRecent).slice(0, MAX_INSTALLS)
  return { records: list, record, isNew }
}

/** The newest request of any install (undefined: the extension was never seen on this profile). */
export function lastSeenOf(records: readonly InstallRecord[]): number | undefined {
  return records.reduce<number | undefined>((max, r) => (max === undefined || r.lastSeen > max ? r.lastSeen : max), undefined)
}

/** A paired add-on as the pairing store lists it (core/pairing.ts PairedBrowser). */
export interface PairedInstall {
  origin: string
  browser?: string
  lastSeen: number
}

/**
 * The status for the renderer: connected while any install is fresh; the top-level fields describe
 * the most recent one (the guide's "Chrome 142 · v1.1.0"). Paired add-ons without a record yet
 * are listed too, so that Settings can remove every pairing.
 */
export function extensionStatusOf(records: readonly InstallRecord[], now: number, paired: readonly PairedInstall[] = []): ExtensionStatus {
  const pairedOrigins = new Set(paired.map((p) => p.origin))
  const browsers: ExtensionBrowser[] = records.map((r) => {
    const b: ExtensionBrowser = { key: r.key, family: r.family, lastSeen: r.lastSeen, connected: isExtensionConnected(r.lastSeen, now) }
    if (r.browser) b.browser = r.browser
    if (r.version) b.version = r.version
    if (r.origin && pairedOrigins.has(r.origin)) b.paired = true
    return b
  })
  for (const p of paired) {
    if (records.some((r) => r.origin === p.origin)) continue
    const b: ExtensionBrowser = { key: p.origin, family: 'gecko', lastSeen: p.lastSeen, connected: isExtensionConnected(p.lastSeen, now), paired: true }
    if (p.browser) b.browser = p.browser
    browsers.push(b)
  }
  browsers.sort(byRecent)
  const latest = records.length ? [...records].sort(byRecent)[0] : undefined
  const status: ExtensionStatus = { connected: browsers.some((b) => b.connected), browsers }
  if (latest) {
    status.lastSeen = latest.lastSeen
    if (latest.version) status.version = latest.version
    if (latest.browser) status.browser = latest.browser
  }
  return status
}

/** The pairing behind an install key: a paired add-on's origin, else undefined (Chromium installs do not pair). */
export function pairedOriginOf(records: readonly InstallRecord[], key: string): string | undefined {
  const rec = records.find((r) => r.key === key)
  if (rec?.origin) return rec.origin
  return PAIRABLE_ORIGIN.test(key) ? key : undefined
}

/**
 * Bağlantıyı kaldır in Settings: the records without the install behind `key`, or undefined when
 * no pairing is behind it. The pairing goes first: `unpair` throws when that cannot be saved, and the
 * record then stays as well, so that the add-on, which still works, is not taken for a browser set up
 * just now at its next request ("Eklenti bağlandı" again).
 */
export function unpairInstall(records: readonly InstallRecord[], key: string, unpair: (origin: string) => boolean): InstallRecord[] | undefined {
  const origin = pairedOriginOf(records, key)
  if (!origin) return undefined
  unpair(origin)
  return records.filter((r) => r.origin !== origin && r.key !== key)
}

export interface ExtensionSeenEffects {
  /** Tell the renderer at once (it was not connected, or a browser was set up): the guide flips to "connected". */
  pushStatus: boolean
  /** Write extension.json now instead of after the usual debounce. */
  persistNow: boolean
  /** Show the one-time Windows notification "Eklenti bağlandı". */
  welcome: boolean
}

export function extensionSeenEffects(o: {
  /** The newest request of any install before this one (undefined: the extension was never seen on this profile). */
  previousLastSeen: number | undefined
  /**
   * This request came from an install that was not known yet (recordSeen's isNew; default: only when
   * nothing ever was). 'another': one of a family that is set up here already.
   */
  newInstall?: boolean | 'another'
  now: number
  /** Isolated test profile: never notify the developer's desktop. */
  testProfile: boolean
  /** The Yakala window is visible and focused: its own success screen says it already. */
  windowFocused: boolean
}): ExtensionSeenEffects {
  const firstEver = !o.previousLastSeen
  const newInstall = o.newInstall ?? firstEver
  // The first install of each family is news; a returning one, an update or a request that made no record is not.
  const news = newInstall === true
  return {
    pushStatus: !isExtensionConnected(o.previousLastSeen, o.now) || newInstall !== false,
    // The welcome must stay one-time even if Yakala quits within the debounce.
    persistNow: news,
    welcome: news && !o.testProfile && !o.windowFocused
  }
}
