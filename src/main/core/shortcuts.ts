/**
 * The AppUserModelID on Yakala's shortcuts. Windows joins a window to its pinned taskbar button
 * through the id on the shortcut, and the process uses APP_ID (app.setAppUserModelId).
 *
 * Builds before the open-source release had another id, and an upgrade keeps the existing links
 * (electron-builder's keepShortcuts): the Start-menu link, the desktop link and taskbar pins copied
 * from them keep the old id, so the running window gets a second taskbar button next to its pin.
 * At start, those links that open this exe under another id get APP_ID.
 *
 * Only an installed (packaged) build on Windows touches them, and never with a YAKALA_USER_DATA
 * test profile. Electron is injected (a fake in the tests).
 */
import { win32 } from 'node:path'
import type { Logger } from '../contracts'
import { samePath } from './ai-link/system'

/** electron-builder.yml nsis.shortcutName: the installer's links are "<name>.lnk". */
export const SHORTCUT_NAME = 'Yakala'

/** The parts of Electron's shell (and the file system) this needs. */
export interface ShortcutHost {
  /** shell.readShortcutLink: throws when the file is missing or not a shortcut. */
  readShortcutLink(path: string): { target: string; appUserModelId?: string }
  /** shell.writeShortcutLink(path, 'update', fields): changes only the given fields. */
  updateShortcutLink(path: string, fields: { appUserModelId: string }): boolean
  /** The names in a folder; throws when it cannot be read. */
  readdir(dir: string): string[]
}

export interface ShortcutOptions {
  platform: NodeJS.Platform
  /** An installed build. A development run's exe is node_modules' electron.exe. */
  packaged: boolean
  /** A YAKALA_USER_DATA profile: the user's shortcuts are not this run's to change. */
  testProfile: boolean
  /** The program the links must open (process.execPath). */
  execPath: string
  /** APP_ID */
  appId: string
  /** app.getPath('appData'): %APPDATA%, which holds the Start menu and the taskbar pins. */
  appData: string
  /** app.getPath('desktop') */
  desktop: string
  host: ShortcutHost
  log?: Pick<Logger, 'info' | 'warn'>
}

/** The Start-menu and desktop links of the installer, then the taskbar pins. */
export function shortcutPaths(o: Pick<ShortcutOptions, 'appData' | 'desktop' | 'host'>): string[] {
  const pins = win32.join(o.appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar')
  let pinned: string[] = []
  try {
    pinned = o.host
      .readdir(pins)
      .filter((name) => /\.lnk$/i.test(name))
      .map((name) => win32.join(pins, name))
  } catch {
    /* nothing pinned */
  }
  return [
    win32.join(o.appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${SHORTCUT_NAME}.lnk`),
    win32.join(o.desktop, `${SHORTCUT_NAME}.lnk`),
    ...pinned
  ]
}

/** Gives APP_ID to the links that open this exe under another id. Answers the links it changed. */
export function restampShortcuts(o: ShortcutOptions): string[] {
  if (o.platform !== 'win32' || !o.packaged || o.testProfile) return []
  const changed: string[] = []
  for (const link of shortcutPaths(o)) {
    let details: { target: string; appUserModelId?: string }
    try {
      details = o.host.readShortcutLink(link)
    } catch {
      continue // no such link, or not a shortcut
    }
    if (!details.target || !samePath(details.target, o.execPath) || details.appUserModelId === o.appId) continue
    try {
      if (o.host.updateShortcutLink(link, { appUserModelId: o.appId })) changed.push(link)
      else o.log?.warn(`could not give the shortcut "${win32.basename(link)}" the app id`)
    } catch (e) {
      o.log?.warn(`could not give the shortcut "${win32.basename(link)}" the app id`, e)
    }
  }
  if (changed.length) o.log?.info(`gave ${changed.length} shortcut(s) the app id ${o.appId}: ${changed.map((l) => win32.basename(l)).join(', ')}`)
  return changed
}
