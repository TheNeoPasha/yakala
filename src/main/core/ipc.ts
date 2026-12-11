/**
 * IPC handlers: one per YakalaAPI method (see src/shared/ipc.ts and src/preload/index.ts).
 * The renderer is our own code, but inputs are still type-checked so a bug there cannot crash
 * the main process or open arbitrary files.
 */
import { BrowserWindow, clipboard, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { existsSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { IPC } from '../../shared/ipc'
import type {
  AppInfo,
  BrowserInfo,
  DownloadRequest,
  EngineStatus,
  ExtensionStatus,
  PairRequest,
  ProbeRequest,
  Settings
} from '../../shared/types'
import type { DownloadManager, Engine, Logger, SettingsStore } from '../contracts'
import { isPathInside } from '../util/files'
import { extractUrl, isHttpUrl } from '../util/url'
import { isAiAppId } from '../../shared/ai-setup'
import type { AiAppId } from '../../shared/types'
import type { AppUpdater } from '../update/updater'
import type { AiLink } from './ai-link'
import { openExtensionsPage } from './browsers'
import { filesToDelete } from './manager'

export interface IpcContext {
  getWindow: () => BrowserWindow | null
  manager: DownloadManager
  settings: SettingsStore
  engine: Engine
  log: Logger
  appInfo: () => AppInfo | Promise<AppInfo>
  extensionStatus: () => ExtensionStatus
  browsers: () => BrowserInfo[]
  extensionPath: string
  /** <install>\licenses (resources/licenses in development): the only folder open-licenses opens. */
  licensesDir: string
  /** The shipped, Mozilla-signed add-on for Firefox and its forks; undefined while there is none. */
  firefoxAddonPath: () => string | undefined
  /** Pairing of add-ons whose origin is not pinned (core/pairing.ts, wired in src/main/index.ts). */
  pairing: {
    pending: () => PairRequest | null
    decide: (id: string, allow: boolean) => boolean
    unpair: (key: string) => ExtensionStatus
  }
  /** Runs an engine update and broadcasts status changes. */
  updateEngine: () => Promise<EngineStatus>
  /** Yakala's own updates: the window says "look", "go on" or "stop", never what or from where. */
  appUpdate: AppUpdater
  restartOutside: () => Promise<void>
  /** Settings › Bağlantılar › Yapay zekâ bağlantısı. It already knows this install's paths: only an app id is passed to it. */
  aiLink: AiLink
}

const isStr = (v: unknown, max = 8192): v is string => typeof v === 'string' && v.length <= max
const idList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => isStr(x, 64)).slice(0, 5000) : [])

/** Origin only, for logs: a page URL can carry tokens in its query. */
function originOf(url: string | undefined): string {
  if (!url) return '?'
  try {
    const u = new URL(url)
    return u.origin === 'null' ? `${u.protocol}//` : u.origin
  } catch {
    return '?'
  }
}

function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

export function registerIpc(ctx: IpcContext): void {
  const { manager, settings, log } = ctx
  const inv = IPC.invoke

  const handle = (channel: string, fn: (...args: unknown[]) => unknown): void => {
    ipcMain.handle(channel, async (e: IpcMainInvokeEvent, ...args: unknown[]) => {
      // Only the main frame of our own window may call in (defence in depth: no other webContents
      // or sub-frame should ever get the preload, but if one did it must not reach the shell).
      const win = ctx.getWindow()
      if (!win || win.isDestroyed() || e.sender !== win.webContents || (e.senderFrame && e.senderFrame !== e.sender.mainFrame)) {
        log.warn(`ipc ${channel} refused: unexpected sender ${originOf(e.senderFrame?.url)}`)
        throw new Error('IPC from an unexpected sender')
      }
      try {
        return await fn(...args)
      } catch (err) {
        log.error(`ipc ${channel} failed`, err)
        throw err
      }
    })
  }

  /**
   * Folders the UI may open: the download folder and the folders of listed downloads. Checked on
   * the path alone, before touching the disk — even a stat of \\host\share sends the user's
   * Windows credentials (NTLM) to that host.
   */
  const isOurFolder = (p: string): boolean => {
    if (!isAbsolute(p)) return false
    const roots = new Set([settings.get().downloadDir, ...manager.list().map((i) => i.outputDir)])
    for (const root of roots) if (root && isAbsolute(root) && isPathInside(p, root)) return true
    return false
  }

  handle(inv.probe, (req) => {
    const r = req as ProbeRequest
    if (!r || !isStr(r.url) || !isHttpUrl(r.url)) {
      return { type: 'error', error: { code: 'invalid-url', message: 'Not an http(s) URL' } }
    }
    return manager.probe(r)
  })

  handle(inv.add, (reqs) => {
    if (!Array.isArray(reqs)) return []
    const list = (reqs as DownloadRequest[])
      .filter((r) => r && isStr(r.url))
      .slice(0, 2000)
      .map((r) => ({ ...r, source: r.source ?? 'app' }))
    return manager.add(list)
  })

  handle(inv.pause, (ids) => manager.pause(idList(ids)))
  handle(inv.resume, (ids) => manager.resume(idList(ids)))
  handle(inv.cancel, (ids) => manager.cancel(idList(ids)))
  handle(inv.retry, (ids) => manager.retry(idList(ids)))
  handle(inv.remove, async (ids, opts) => {
    const list = idList(ids)
    const deleteFiles = !!(opts as { deleteFiles?: boolean } | undefined)?.deleteFiles
    if (deleteFiles) {
      // Prefer the recycle bin over a permanent delete. Which files go is the manager's rule: only
      // files of finished rows that no remaining row still claims (a newer download may have been
      // saved under the same name after the old file was deleted by hand).
      for (const file of filesToDelete(manager.list(), list)) {
        if (!existsSync(file)) continue
        try {
          await shell.trashItem(file)
        } catch (e) {
          log.warn('trashItem failed, manager will delete the file', e)
        }
      }
    }
    return manager.remove(list, { deleteFiles })
  })
  handle(inv.pauseAll, () => manager.pauseAll())
  handle(inv.resumeAll, () => manager.resumeAll())
  handle(inv.clearFinished, () => manager.clearFinished())
  handle(inv.list, () => manager.list())
  handle(inv.stats, () => manager.stats())

  handle(inv.openFile, async (id) => {
    if (!isStr(id, 64)) return false
    const item = manager.get(id)
    if (!item?.filePath || item.status !== 'completed' || !existsSync(item.filePath)) {
      void manager.refreshFiles()
      return false
    }
    const err = await shell.openPath(item.filePath)
    return err === ''
  })

  handle(inv.showInFolder, (id) => {
    if (!isStr(id, 64)) return
    const item = manager.get(id)
    if (!item) return
    if (item.filePath && existsSync(item.filePath)) shell.showItemInFolder(item.filePath)
    else if (isDirectory(item.outputDir)) void shell.openPath(item.outputDir)
  })

  // Only our folders, and only folders (shell.openPath on an .exe would run it).
  handle(inv.openPath, async (p) => {
    if (!isStr(p, 4096) || !isOurFolder(p) || !isDirectory(p)) return
    await shell.openPath(p)
  })

  handle(inv.chooseDirectory, async (defaultPath) => {
    const win = ctx.getWindow()
    // A network path is only looked at when it is one of ours (see isOurFolder: a stat of
    // \\host\share already authenticates to that host).
    const usable = (p: unknown): p is string =>
      isStr(p, 4096) && isAbsolute(p) && (!/^[\\/]{2}/.test(p) || isOurFolder(p)) && isDirectory(p)
    const opts: Electron.OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
      defaultPath: usable(defaultPath) ? defaultPath : settings.get().downloadDir
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled || !res.filePaths[0] ? null : res.filePaths[0]
  })

  handle(inv.openExternal, async (url) => {
    if (isStr(url) && isHttpUrl(url)) await shell.openExternal(url)
  })

  // One of two fixed paths: the renderer names which, never a path.
  handle(inv.openLicenses, async (what) => {
    const target = what === 'text' ? join(ctx.licensesDir, 'LICENSE.txt') : what === 'folder' ? ctx.licensesDir : null
    if (!target || !existsSync(target) || isDirectory(target) !== (what === 'folder')) return false
    return (await shell.openPath(target)) === ''
  })

  handle(inv.getSettings, () => settings.get())
  handle(inv.updateSettings, (patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return settings.get()
    return settings.update(patch as Partial<Settings>)
  })

  handle(inv.getEngineStatus, () => ctx.engine.getStatus())
  handle(inv.updateEngine, () => ctx.updateEngine())

  handle(inv.getAppUpdate, () => ctx.appUpdate.status())
  handle(inv.checkAppUpdate, () => ctx.appUpdate.check())
  handle(inv.startAppUpdate, (when) => ctx.appUpdate.start(when === 'now' ? 'now' : 'idle'))
  handle(inv.stopAppUpdate, () => ctx.appUpdate.stop())
  handle(inv.hideAppUpdate, (what) => (what === 'offer' || what === 'news' || what === 'problem' ? ctx.appUpdate.hide(what) : ctx.appUpdate.status()))
  handle(inv.restartOutside, () => ctx.restartOutside())

  handle(inv.getAppInfo, () => ctx.appInfo())
  handle(inv.getExtensionStatus, () => ctx.extensionStatus())
  handle(inv.openExtensionsPage, (id) =>
    isStr(id, 32)
      ? openExtensionsPage(ctx.browsers(), id as BrowserInfo['id'], {
          copy: async (text) => {
            await clipboard.writeText(text)
            return (await clipboard.readText()) === text
          },
          // Our own file, never a path from the renderer.
          addonPath: ctx.firefoxAddonPath()
        })
      : { opened: false, copied: false, url: '' }
  )
  handle(inv.showExtensionFolder, () => {
    // Selected in its parent folder, so it can be dragged onto the browser's extensions page.
    if (isDirectory(ctx.extensionPath)) shell.showItemInFolder(ctx.extensionPath)
  })
  handle(inv.showFirefoxAddon, () => {
    // Selected in Explorer, so it can be dragged onto a Firefox window.
    const file = ctx.firefoxAddonPath()
    if (file && existsSync(file)) shell.showItemInFolder(file)
  })
  handle(inv.getPairRequest, () => ctx.pairing.pending())
  handle(inv.decidePairing, (id, allow) => (isStr(id, 64) && typeof allow === 'boolean' ? ctx.pairing.decide(id, allow) : false))
  handle(inv.unpairBrowser, (key) => (isStr(key, 200) ? ctx.pairing.unpair(key) : ctx.extensionStatus()))
  handle(inv.readClipboardUrl, async () => {
    try {
      return extractUrl(await clipboard.readText())
    } catch {
      return null
    }
  })

  // These end in a command line (an AI app's own program) or in another app's settings file, so
  // they take nothing from the renderer but an app id from the fixed list (anything else is
  // refused before anything runs) and, for removing another install's entry, a plain yes.
  const aiApp = (v: unknown): AiAppId => {
    if (!isAiAppId(v)) throw new Error('Unknown AI app')
    return v
  }
  handle(inv.getAiLinks, () => ctx.aiLink.status())
  handle(inv.connectAi, (app) => ctx.aiLink.connect(aiApp(app)))
  handle(inv.disconnectAi, (app, opts) =>
    ctx.aiLink.disconnect(aiApp(app), { confirmed: !!opts && typeof opts === 'object' && (opts as { confirmed?: unknown }).confirmed === true })
  )
}
