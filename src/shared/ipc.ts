/**
 * IPC channel names shared by main (ipcMain.handle / webContents.send) and preload.
 * `invoke` channels map 1:1 to YakalaAPI methods; `event` channels feed the on*() subscriptions.
 */
export const IPC = {
  invoke: {
    probe: 'yk:probe',
    add: 'yk:add',
    pause: 'yk:pause',
    resume: 'yk:resume',
    cancel: 'yk:cancel',
    retry: 'yk:retry',
    remove: 'yk:remove',
    pauseAll: 'yk:pause-all',
    resumeAll: 'yk:resume-all',
    clearFinished: 'yk:clear-finished',
    list: 'yk:list',
    stats: 'yk:stats',
    openFile: 'yk:open-file',
    showInFolder: 'yk:show-in-folder',
    openPath: 'yk:open-path',
    chooseDirectory: 'yk:choose-directory',
    openExternal: 'yk:open-external',
    openLicenses: 'yk:open-licenses',
    getSettings: 'yk:get-settings',
    updateSettings: 'yk:update-settings',
    getEngineStatus: 'yk:get-engine-status',
    updateEngine: 'yk:update-engine',
    getAppInfo: 'yk:get-app-info',
    getExtensionStatus: 'yk:get-extension-status',
    openExtensionsPage: 'yk:open-extensions-page',
    showExtensionFolder: 'yk:show-extension-folder',
    showFirefoxAddon: 'yk:show-firefox-addon',
    getPairRequest: 'yk:get-pair-request',
    decidePairing: 'yk:decide-pairing',
    unpairBrowser: 'yk:unpair-browser',
    readClipboardUrl: 'yk:read-clipboard-url',
    getAiLinks: 'yk:get-ai-links',
    connectAi: 'yk:connect-ai',
    disconnectAi: 'yk:disconnect-ai'
  },
  event: {
    items: 'yk:ev:items',
    itemsRemoved: 'yk:ev:items-removed',
    stats: 'yk:ev:stats',
    settings: 'yk:ev:settings',
    engineStatus: 'yk:ev:engine-status',
    extensionStatus: 'yk:ev:extension-status',
    pairRequest: 'yk:ev:pair-request',
    clipboard: 'yk:ev:clipboard',
    intent: 'yk:ev:intent'
  }
} as const
