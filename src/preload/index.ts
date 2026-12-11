import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC } from '../shared/ipc'
import type { YakalaAPI } from '../shared/types'

const inv = IPC.invoke
const ev = IPC.event

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: YakalaAPI = {
  probe: (req) => ipcRenderer.invoke(inv.probe, req),
  add: (reqs) => ipcRenderer.invoke(inv.add, reqs),

  pause: (ids) => ipcRenderer.invoke(inv.pause, ids),
  resume: (ids) => ipcRenderer.invoke(inv.resume, ids),
  cancel: (ids) => ipcRenderer.invoke(inv.cancel, ids),
  retry: (ids) => ipcRenderer.invoke(inv.retry, ids),
  remove: (ids, opts) => ipcRenderer.invoke(inv.remove, ids, opts),
  pauseAll: () => ipcRenderer.invoke(inv.pauseAll),
  resumeAll: () => ipcRenderer.invoke(inv.resumeAll),
  clearFinished: () => ipcRenderer.invoke(inv.clearFinished),
  list: () => ipcRenderer.invoke(inv.list),
  stats: () => ipcRenderer.invoke(inv.stats),

  openFile: (id) => ipcRenderer.invoke(inv.openFile, id),
  showInFolder: (id) => ipcRenderer.invoke(inv.showInFolder, id),
  openPath: (path) => ipcRenderer.invoke(inv.openPath, path),
  chooseDirectory: (defaultPath) => ipcRenderer.invoke(inv.chooseDirectory, defaultPath),
  openExternal: (url) => ipcRenderer.invoke(inv.openExternal, url),
  openLicenses: (what) => ipcRenderer.invoke(inv.openLicenses, what),

  getSettings: () => ipcRenderer.invoke(inv.getSettings),
  updateSettings: (patch) => ipcRenderer.invoke(inv.updateSettings, patch),

  getEngineStatus: () => ipcRenderer.invoke(inv.getEngineStatus),
  updateEngine: () => ipcRenderer.invoke(inv.updateEngine),

  getAppUpdate: () => ipcRenderer.invoke(inv.getAppUpdate),
  checkAppUpdate: () => ipcRenderer.invoke(inv.checkAppUpdate),
  startAppUpdate: (when) => ipcRenderer.invoke(inv.startAppUpdate, when),
  stopAppUpdate: () => ipcRenderer.invoke(inv.stopAppUpdate),
  hideAppUpdate: (what) => ipcRenderer.invoke(inv.hideAppUpdate, what),
  restartOutside: () => ipcRenderer.invoke(inv.restartOutside),

  getAppInfo: () => ipcRenderer.invoke(inv.getAppInfo),
  getExtensionStatus: () => ipcRenderer.invoke(inv.getExtensionStatus),
  openExtensionsPage: (browserId) => ipcRenderer.invoke(inv.openExtensionsPage, browserId),
  showExtensionFolder: () => ipcRenderer.invoke(inv.showExtensionFolder),
  showFirefoxAddon: () => ipcRenderer.invoke(inv.showFirefoxAddon),
  getPairRequest: () => ipcRenderer.invoke(inv.getPairRequest),
  decidePairing: (id, allow) => ipcRenderer.invoke(inv.decidePairing, id, allow),
  unpairBrowser: (key) => ipcRenderer.invoke(inv.unpairBrowser, key),
  readClipboardUrl: () => ipcRenderer.invoke(inv.readClipboardUrl),

  getAiLinks: () => ipcRenderer.invoke(inv.getAiLinks),
  connectAi: (app) => ipcRenderer.invoke(inv.connectAi, app),
  disconnectAi: (app, opts) => ipcRenderer.invoke(inv.disconnectAi, app, opts),

  onItems: (cb) => subscribe(ev.items, cb),
  onItemsRemoved: (cb) => subscribe(ev.itemsRemoved, cb),
  onStats: (cb) => subscribe(ev.stats, cb),
  onSettings: (cb) => subscribe(ev.settings, cb),
  onEngineStatus: (cb) => subscribe(ev.engineStatus, cb),
  onAppUpdate: (cb) => subscribe(ev.appUpdate, cb),
  onExtensionStatus: (cb) => subscribe(ev.extensionStatus, cb),
  onPairRequest: (cb) => subscribe(ev.pairRequest, cb),
  onClipboard: (cb) => subscribe(ev.clipboard, cb),
  onIntent: (cb) => subscribe(ev.intent, cb)
}

contextBridge.exposeInMainWorld('yakala', api)
