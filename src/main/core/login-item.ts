/**
 * Yakala's autostart entry (Settings › Uygulama › "Windows açılınca başlat"): a value under
 * HKCU\Software\Microsoft\Windows\CurrentVersion\Run that Electron's app.setLoginItemSettings writes
 * ("<Yakala.exe> --hidden"), named after the login-item name (APP_ID).
 *
 * That name follows the app id, and builds before the open-source release had another one. Their
 * value would stay after an upgrade and start Yakala a second time at sign-in, and a second start
 * shows the window. So at start, values that start this exe under any other name are removed first.
 * Electron lists them (getLoginItemSettings().launchItems); reg.exe reads the key when it cannot.
 *
 * Only an installed (packaged) build on Windows touches the entry, and never with a YAKALA_USER_DATA
 * test profile: a test run of a packaged build must not rewrite the real autostart entry.
 */
import { execFileSync } from 'node:child_process'
import { join, win32 } from 'node:path'
import type { Logger } from '../contracts'

export const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
/** Where Task Manager keeps a Run value's enabled / disabled state, under the same name. */
export const STARTUP_APPROVED_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
/** Started by Windows at sign-in: no window, only the tray icon. */
export const LOGIN_ARGS = ['--hidden']

/** The parts of Electron's `app` this needs (a fake in the tests). */
export interface LoginItemHost {
  getLoginItemSettings(): { launchItems?: ReadonlyArray<{ name: string; path: string; scope?: string }> }
  setLoginItemSettings(settings: { openAtLogin: boolean; name: string; args?: string[] }): void
}

/** Runs reg.exe with these arguments and returns what it printed; throws when reg.exe fails. */
export type RegRunner = (args: string[]) => string

export interface LoginItemOptions {
  platform: NodeJS.Platform
  /** An installed build. A development run's exe is node_modules' electron.exe. */
  packaged: boolean
  /** A YAKALA_USER_DATA profile: the real autostart entry is not this run's to change. */
  testProfile: boolean
  /** The program Windows starts (process.execPath). */
  execPath: string
  /** The value name this build writes (APP_ID). */
  name: string
  host: LoginItemHost
  /** For when Electron cannot list the entries (runReg in the app). */
  reg?: RegRunner
  log?: Pick<Logger, 'info' | 'warn'>
}

export interface LoginItem {
  /** At start: removes the values that start this exe under another name, then applies the setting. */
  start(openAtLogin: boolean): void
  /** The setting changed. */
  apply(openAtLogin: boolean): void
}

export function createLoginItem(o: LoginItemOptions): LoginItem {
  const active = o.platform === 'win32' && o.packaged && !o.testProfile
  const apply = (openAtLogin: boolean): void => {
    if (active) o.host.setLoginItemSettings({ openAtLogin, args: LOGIN_ARGS, name: o.name })
  }
  return {
    start(openAtLogin) {
      if (!active) return
      try {
        removeOtherNames(o)
      } catch (e) {
        o.log?.warn('could not look for older autostart entries', e)
      }
      apply(openAtLogin)
    },
    apply
  }
}

/** Registry value names are case-insensitive. */
const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

const samePath = (a: string, b: string): boolean => win32.normalize(a).toLowerCase() === win32.normalize(b).toLowerCase()

/**
 * Electron's entries for this exe, or null when its list cannot be used. Electron compares the program
 * part of each value, and it writes the exe without quotes: a path with a space then parses as the
 * part before the space on both sides, so other programs' values may match. Its list is used only
 * when every entry names this exact exe; otherwise reg.exe reads the key.
 */
function listedByElectron(host: LoginItemHost, execPath: string): ReadonlyArray<{ name: string; scope?: string }> | null {
  let items: unknown
  try {
    items = host.getLoginItemSettings().launchItems
  } catch {
    return null
  }
  if (!Array.isArray(items)) return null
  const exact = items.every((i) => !!i && typeof i.name === 'string' && typeof i.path === 'string' && samePath(i.path, execPath))
  return exact ? (items as Array<{ name: string; scope?: string }>) : null
}

function removeOtherNames(o: LoginItemOptions): void {
  const listed = listedByElectron(o.host, o.execPath)
  if (listed) {
    for (const item of listed) {
      if (sameName(item.name, o.name)) continue
      // HKEY_LOCAL_MACHINE: never written by Yakala, and not changeable without elevation.
      if (item.scope && item.scope !== 'user') continue
      // Deletes the Run value and its StartupApproved state.
      o.host.setLoginItemSettings({ openAtLogin: false, name: item.name })
      o.log?.info(`removed the autostart entry "${item.name}" that also started this Yakala`)
    }
    return
  }
  if (!o.reg) return
  for (const v of parseRegQuery(o.reg(['query', RUN_KEY]))) {
    if (sameName(v.name, o.name) || !/^REG_(EXPAND_)?SZ$/.test(v.type) || !startsExe(v.data, o.execPath, true)) continue
    // The key's unnamed default value ("(Default)", translated) and names reg.exe cannot be given.
    if (/^\(.*\)$/.test(v.name) || v.name.includes('"')) continue
    try {
      o.reg(['delete', RUN_KEY, '/v', v.name, '/f'])
      o.log?.info(`removed the autostart entry "${v.name}" that also started this Yakala`)
    } catch (e) {
      o.log?.warn(`could not remove the autostart entry "${v.name}"`, e)
      continue
    }
    try {
      o.reg(['delete', STARTUP_APPROVED_KEY, '/v', v.name, '/f'])
    } catch {
      /* Task Manager never changed this entry */
    }
  }
}

/** The values in what `reg.exe query <key>` prints: "    <name>    <type>    <data>" lines. */
export function parseRegQuery(text: string): Array<{ name: string; type: string; data: string }> {
  const out: Array<{ name: string; type: string; data: string }> = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^ {4}(.+?) {4}(REG_[A-Z_]+)(?: {4}(.*))?$/.exec(line)
    if (m) out.push({ name: m[1], type: m[2], data: m[3] ?? '' })
  }
  return out
}

/**
 * Whether a Run value's command line starts `exe`, quoted ("C:\…\Yakala.exe" --hidden) or not, as
 * Electron writes it (C:\…\Yakala.exe --hidden, where the path itself may hold spaces).
 * `lossy`: the text came from reg.exe, which prints in the console's code page, so a letter outside
 * ASCII may arrive as another letter, several bytes or '?'. Any run of such letters then matches
 * any other.
 */
export function startsExe(commandLine: string, exe: string, lossy = false): boolean {
  const fold = (s: string): string => (lossy ? s.replace(/(?:[^\x00-\x7f]|\?)+/g, '?') : s).toLowerCase()
  const want = fold(win32.normalize(exe))
  const line = commandLine.trim()
  const quoted = /^"([^"]*)"/.exec(line)
  if (quoted) return fold(win32.normalize(quoted[1])) === want
  const got = fold(line)
  return got === want || got.startsWith(`${want} `) || got.startsWith(`${want}\t`)
}

/** reg.exe prints in the console's code page; text that is not UTF-8 is kept byte for byte. */
export function decodeRegOutput(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return Buffer.from(bytes).toString('latin1')
  }
}

/** reg.exe from System32, without a window. */
export const runReg: RegRunner = (args) =>
  decodeRegOutput(
    execFileSync(join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'reg.exe'), args, {
      windowsHide: true,
      timeout: 10_000,
      stdio: ['ignore', 'pipe', 'pipe']
    })
  )
