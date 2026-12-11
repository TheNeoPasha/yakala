/**
 * Yakala's own updates, wired to Electron: the network session, the installer's start, the end of the
 * app. What happens when is in src/main/update (no Electron there); docs/specs/app-update.md.
 */
import { app, net, Notification, powerMonitor, session, shell } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { release } from 'node:os'
import { dirname, join } from 'node:path'
import releaseNotes from '../../../release-notes.json'
import updateKeys from '../../../update-keys.json'
import type { AppUpdateOff, AppUpdateStatus } from '../../shared/app-update'
import { ACTIVE_STATUSES, APP_ID, SOURCE_PUBLISHED, SOURCE_URL } from '../../shared/constants'
import { isLang, langOf } from '../../shared/languages'
import type { Lang } from '../../shared/types'
import type { DownloadManager, Logger, SettingsStore } from '../contracts'
import { createChromiumFetch } from '../engine'
import { clearLeftovers } from '../update/leftovers'
import { createUpdateStore, readState, since } from '../update/state'
import { missingSpace } from '../update/space'
import { AT_WORK_MS, createUpdater, installerName, type AppUpdater } from '../update/updater'
import { MORE_NOTES, type TrustedKey } from '../update/manifest'
import { makeLink, openThroughExplorer } from './outside'
import { isRunningSync, waitUntilRunning } from './running'
import { strings } from './strings'

/** The release asset that says what is new: scripts/make-packages.mjs signs it, GitHub's "latest" leads to it. */
const MANIFEST_URL = `${SOURCE_URL}/releases/latest/download/yakala-update.json`
/** electron-builder puts it next to Yakala.exe; an unpacked copy of the app has none, and an installer would not update that copy. */
const UNINSTALLER = 'Uninstall Yakala.exe'

/** When an installed Yakala looks for what updates have left: this long after its start, and then every day. */
const LEFTOVERS_AFTER_MS = 60_000
const LEFTOVERS_EVERY_MS = 24 * 3600_000

/**
 * Only for a development build (never a packaged one): another release server and another key, for
 * scripts/smoke-update.mjs. {"url": "http://127.0.0.1:…", "keys": [{"id", "publicKey"}]}
 */
function testServer(): { url: string; keys: TrustedKey[] } | undefined {
  const raw = app.isPackaged ? undefined : process.env['YAKALA_UPDATE_TEST']
  return raw ? (JSON.parse(raw) as { url: string; keys: TrustedKey[] }) : undefined
}

/**
 * Asked at the very start: has Yakala closed for an installer that is still at work? Then this process must
 * go (leaveForInstaller): it would hold the files that are being replaced, and keep the new version from
 * opening. It only reads, and whatever is wrong here must not keep Yakala closed.
 */
export function installerAtWork(testProfile: boolean): boolean {
  try {
    if (!testServer() && (testProfile || !app.isPackaged)) return false
    const dir = app.getPath('userData')
    const { pending } = readState(join(dir, 'update.json'), [50, 100])
    if (pending?.from !== app.getVersion() || since(pending.at, Date.now()) >= AT_WORK_MS) return false
    return isRunningSync(join(dir, 'updates', installerName(pending.to)))
  } catch {
    return false
  }
}

/** This long after its start a Yakala that came while the installer is at work is gone, whatever happens. */
const GONE_AFTER_MS = 3000
/** Held here: one that nobody holds can be collected before Windows has shown it. */
let notice: Notification | undefined

/**
 * Ends this process for the installer, which opens the new version itself. Somebody who has just opened
 * Yakala (not `quiet`: Windows or a link did) reads that in a notification, nothing more: no window that
 * stays until it is answered, no single-instance lock, nothing written to the data folder.
 */
export async function leaveForInstaller(quiet: boolean): Promise<void> {
  const leave = (): void => app.exit(0)
  if (quiet) return leave()
  setTimeout(leave, Math.max(0, GONE_AFTER_MS - process.uptime() * 1000))
  // Without this Electron would say what went wrong in a box, which stays until somebody answers it.
  process.on('uncaughtException', leave)
  try {
    app.setAppUserModelId(APP_ID)
    // Chromium writes its caches at every start; the new version may be opening its own at this moment.
    app.setPath('sessionData', join(app.getPath('temp'), 'yakala', 'leaving'))
    await app.whenReady()
    if (!Notification.isSupported()) return leave()
    const T = strings(savedLanguage() ?? langOf(app.getLocale()))
    // Without an icon of its own: the file lies in the folder that is being replaced.
    notice = new Notification({ title: T.updateInstallingTitle, body: T.updateInstallingBody })
    notice.once('show', leave)
    notice.once('failed', leave)
    notice.show()
  } catch {
    leave()
  }
}

/** The language of the settings file, read past the settings store: that one would repair the file, and may wait for it. */
function savedLanguage(): Lang | undefined {
  try {
    const { language } = JSON.parse(readFileSync(join(app.getPath('userData'), 'settings.json'), 'utf8')) as { language?: unknown }
    return isLang(language) ? language : undefined
  } catch {
    return undefined
  }
}

/** Ends this process and starts Yakala again, without this run's arguments: a yakala:// link must not be opened a second time. */
export function relaunch(): void {
  app.relaunch({ args: app.isPackaged ? [] : [app.getAppPath()] })
  app.exit(0)
}

export interface AppUpdateShell {
  userData: string
  testProfile: boolean
  settings: SettingsStore
  manager: DownloadManager
  log: Logger
  /** The package whose private copy of AppData this process sees (core/outside.ts), if any. */
  insidePackage: string | undefined
  window(): { visible: boolean; focused: boolean; minimized: boolean }
  push(status: AppUpdateStatus): void
  notify(what: 'offer' | 'installing' | 'installed', version: string): void
  /** What a quit does (index.ts), except closing the window: it shows what happens until the end. */
  shutDown(): Promise<void>
}

export function createAppUpdate(s: AppUpdateShell): AppUpdater {
  const test = testServer()
  // A fork that wants no updates says so: {"updates": "off"}, with or without a list of keys.
  const own: { keys?: readonly TrustedKey[]; updates?: string } = updateKeys
  const keys = test?.keys ?? (own.updates === 'off' ? [] : (own.keys ?? []))
  const install = dirname(process.execPath)
  const installed = app.isPackaged && !s.testProfile && existsSync(join(install, UNINSTALLER))
  const off: AppUpdateOff | undefined = test
    ? undefined
    : s.testProfile
      ? 'test'
      : !app.isPackaged
        ? 'development'
        : !keys.length || !SOURCE_PUBLISHED
          ? 'no-key'
          : installed
            ? undefined
            : 'not-installed'
  const dir = join(s.userData, 'updates')
  let chromium: ReturnType<typeof createChromiumFetch> | undefined
  const { version, date, tr, en } = releaseNotes
  const more = Object.fromEntries(MORE_NOTES.flatMap((l) => (l in releaseNotes ? [[l, (releaseNotes as Record<string, unknown>)[l] as string[]]] : [])))
  const updater = createUpdater({
    off,
    installed: { version: app.getVersion(), date: version === app.getVersion() ? date : '', notes: { tr, en, ...more } },
    onboarded: s.settings.get().onboarded,
    appId: APP_ID,
    manifestUrl: test?.url ?? MANIFEST_URL,
    releasePage: (v) => `${SOURCE_URL}/releases/tag/v${v}`,
    keys,
    dir,
    store: createUpdateStore(join(s.userData, 'update.json'), s.log),
    // Like the engine's downloads, on a session of its own (in memory: no cookies, no cache), made when it is first needed.
    fetch: (url, init, proxy) => {
      if (!chromium) {
        const ses = session.fromPartition('yakala-update')
        chromium = createChromiumFetch({ setProxy: (c) => ses.setProxy(c), request: (o) => net.request({ ...o, session: ses, cache: 'no-store' }) })
      }
      return chromium(url, init, proxy)
    },
    proxy: () => s.settings.get().proxy || undefined,
    allowLoopback: !!test,
    automatic: () => s.settings.get().checkAppUpdates,
    online: () => net.isOnline(),
    windows: release(),
    insidePackage: s.insidePackage,
    byInstaller: process.argv.includes('--updated'),
    running: () => {
      const { active, queued } = s.manager.stats()
      return active + queued
    },
    runningIds: () =>
      s.manager
        .list()
        .filter((i) => (ACTIVE_STATUSES as readonly string[]).includes(i.status))
        .map((i) => i.id),
    resume: (ids) => s.manager.resume(ids),
    window: s.window,
    missingSpace: (need) => missingSpace(need, { updates: dir, temp: app.getPath('temp'), install }),
    installer: {
      // --updated: the installer closes what still runs without asking, keeps a deleted desktop shortcut
      // deleted, and starts Yakala again when it is done. Not /S: its window shows that something
      // happens, and its messages are the only ones left when something goes wrong.
      prepare: (exe) => makeLink(exe, ['--updated'], join(dir, 'install.lnk'), (path, link) => shell.writeShortcutLink(path, 'create', link)),
      open: (link) => openThroughExplorer(link),
      running: (exe) => waitUntilRunning(exe)
    },
    shutDown: s.shutDown,
    exit: () => app.exit(0),
    relaunch,
    tell: s.notify,
    onStatus: s.push,
    log: s.log
  })
  if (!off) {
    s.manager.onStats(() => updater.downloadsChanged())
    powerMonitor.on('resume', () => setTimeout(() => updater.tick(), 60_000).unref())
    s.settings.onChange((next, prev) => {
      if (next.checkAppUpdates !== prev.checkAppUpdates) {
        s.push(updater.status())
        updater.tick()
      }
    })
  }
  if (installed) {
    const clear = (): void => {
      // Not while it closes for an installer, which moves the old version to such a folder itself.
      if (updater.closing) return
      // Beside Yakala's own folder when %TEMP% is on another drive (build/installer.nsh, yakalaStaysOnDrive).
      for (const folder of [app.getPath('temp'), dirname(install)]) void clearLeftovers(folder, s.log)
    }
    setTimeout(clear, LEFTOVERS_AFTER_MS).unref()
    setInterval(clear, LEFTOVERS_EVERY_MS).unref()
  }
  return updater
}
