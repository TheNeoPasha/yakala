/**
 * Yakala — Electron main process: wires settings, engine, download manager, local API server
 * (browser extension), IPC, window, tray, clipboard watcher, notifications and deep links.
 */
import { app, BrowserWindow, dialog, Menu, nativeTheme, net, powerSaveBlocker, session, shell } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { APP_ID, DEFAULT_SETTINGS, EXTENSION_ID, EXTENSION_ORIGINS, FIREFOX_ADDON_FILE, PAIRED_BROWSERS_FILE, PROTOCOL } from '../shared/constants'
import { IPC } from '../shared/ipc'
import type {
  AppInfo,
  BrowserInfo,
  ClipboardHit,
  EngineStatus,
  ExtensionStatus,
  ExternalIntent,
  Lang,
  ManagerStats
} from '../shared/types'
import type { ApiServer, ExtensionSeen, Logger, SavedFileProblem, SavedFileProblemKind } from './contracts'
import { createChromiumFetch, createEngine } from './engine'
import { startApiServer } from './core/api-server'
import { loadApiToken } from './core/api-token'
import { createAppUpdate, installerAtWork, leaveForInstaller, relaunch } from './core/app-update'
import { defaultBrowserId, detectBrowsers } from './core/browsers'
import { createAiLink, installTarget } from './core/ai-link'
import {
  extensionSeenEffects,
  extensionStatusOf,
  lastSeenOf,
  loadInstallRecords,
  recordSeen,
  serializeInstallRecords,
  unpairInstall,
  type InstallRecord
} from './core/ext-status'
import { createPairing } from './core/pairing'
import { startClipboardWatcher } from './core/clipboard'
import { registerIpc } from './core/ipc'
import { createRateLimiter } from './core/limiter'
import { createLoginItem, runReg } from './core/login-item'
import { createDownloadManager } from './core/manager'
import { notify } from './core/notify'
import { packageAround } from './core/outside'
import { findProtocolArg, parseProtocolUrl } from './core/protocol'
import { createSettingsStore } from './core/settings'
import { restampShortcuts } from './core/shortcuts'
import { arrivedOutside, startOutside } from './core/start-outside'
import { formatSpeed, strings } from './core/strings'
import { createTray, type AppTray } from './core/tray'
import { createMainWindow, revealWindow } from './core/windows'
import { createLogger } from './util/logger'
import { siteNameFromUrl } from './util/url'

const isDev = !app.isPackaged
// Keep development data apart from an installed copy of the app; tests may point it elsewhere.
const testProfile = !!process.env['YAKALA_USER_DATA']
if (testProfile) app.setPath('userData', process.env['YAKALA_USER_DATA']!)
else if (isDev) app.setPath('userData', join(app.getPath('appData'), 'Yakala-dev'))

const startHidden = process.argv.includes('--hidden')
/** Is there a window and an icon by now? */
let opened = false
let startLog: Logger | undefined

/**
 * Can Yakala write its data folder? If not, the single-instance lock below fails exactly as if
 * Yakala were already running, and the app would quit without a word (a folder with denied rights,
 * a path that is too long). Answers what went wrong, and the package of another app in whose private
 * copy of AppData the file really landed (core/outside.ts).
 */
function checkDataFolder(): { problem?: string; insidePackage?: string } {
  const dir = app.getPath('userData')
  try {
    mkdirSync(dir, { recursive: true })
    const probe = join(dir, `.write-test-${process.pid}`)
    writeFileSync(probe, '')
    const insidePackage = packageAround(probe)
    rmSync(probe, { force: true })
    return { insidePackage }
  } catch (e) {
    return { problem: `${dir}\n\n${e instanceof Error ? e.message : String(e)}` }
  }
}

/*
 * The start, in this order: an installer at work comes first, because nothing may be held or written for
 * it, and the question only reads. Then the data folder, without which the lock cannot be had. Then the
 * lock: from here on this is the only Yakala. Then the way out of another app's package.
 */
const link = findProtocolArg(process.argv)
const cameOutside = arrivedOutside()
if (installerAtWork(testProfile)) void leaveForInstaller(startHidden || !!link)
else start()

function start(): void {
  const { problem, insidePackage } = checkDataFolder()
  if (problem) {
    // Before the settings are read, so in both languages.
    dialog.showErrorBox(
      'Yakala açılamadı / Yakala cannot start',
      `Yakala veri klasörüne yazamıyor. / Yakala cannot write to its data folder.\n\n${problem}`
    )
    app.exit(1)
  } else if (!app.requestSingleInstanceLock()) {
    app.quit()
  } else if (insidePackage && app.isPackaged && !testProfile && !cameOutside) {
    // Started by an AI app that is a package (MSIX): Windows shows this process a private copy of AppData and
    // the registry, so settings and downloads changed here would be missing in every other Yakala.
    void startOutside([...(startHidden ? ['--hidden'] : []), ...(link ? [link] : [])]).then((started) => {
      if (!started) run(insidePackage)
    })
  } else {
    run(insidePackage)
  }
}

/**
 * A start that breaks off before there is anything to see must not stay: it holds the lock, so that every
 * later click on Yakala would end for it, without a word. After that a mistake is written down and Yakala goes on.
 */
function run(insidePackage: string | undefined): void {
  main(insidePackage).catch((e: unknown) => {
    if (opened) throw e
    startLog?.error('the start broke off', e)
    dialog.showErrorBox(
      'Yakala açılamadı / Yakala cannot start',
      `${e instanceof Error ? e.message : String(e)}\n\nAyrıntılar / Details: ${join(app.getPath('userData'), 'logs', 'yakala.log')}`
    )
    app.exit(1)
  })
}

/** Windows' own folder for downloads. Electron throws when it is not there (deleted, or moved to a drive that is away): the usual place then. */
function downloadsFolder(): string {
  try {
    return app.getPath('downloads')
  } catch {
    return join(app.getPath('home'), 'Downloads')
  }
}

async function main(insidePackage: string | undefined): Promise<void> {
  app.setAppUserModelId(APP_ID)
  // Test runs (isolated profiles, private build folders) and development runs (npm run dev) must not
  // re-point the user's yakala:// handler away from the installed app. YAKALA_REGISTER_PROTOCOL=1 forces it.
  if ((!testProfile && !isDev) || process.env['YAKALA_REGISTER_PROTOCOL'] === '1') registerProtocolClient()

  const userData = app.getPath('userData')
  mkdirSync(userData, { recursive: true })
  const log = createLogger({ filePath: join(userData, 'logs', 'yakala.log'), debug: isDev, console: isDev })
  startLog = log
  process.on('uncaughtException', (e) => log.error('uncaughtException', e))
  process.on('unhandledRejection', (e) => log.error('unhandledRejection', e))
  log.info(`Yakala ${app.getVersion()} starting (electron ${process.versions.electron}, dev=${isDev})`)
  const apiToken = loadApiToken(userData, (e) => log.error('the local key could not be saved: AI connections (the MCP bridge) will be refused', e))

  // Deep link that launched us (yakala://download?url=…), handled once the UI is up.
  const pendingIntents: ExternalIntent[] = []
  const launchIntent = link ? parseProtocolUrl(link) : null
  if (launchIntent) pendingIntents.push(launchIntent)

  // Dev/test builds may run from a private folder (test-output/runs/<name>/app); resources stay in the repo.
  const appRoot = (!app.isPackaged && process.env['YAKALA_APP_ROOT']) || app.getAppPath()
  const resourcesDir = app.isPackaged ? process.resourcesPath : join(appRoot, 'resources')
  const iconPath = join(resourcesDir, 'icon.png')
  const trayIconPath = join(resourcesDir, 'tray.png')
  const bundledBinDir = existsSync(join(resourcesDir, 'bin')) ? join(resourcesDir, 'bin') : null
  const extensionPath = app.isPackaged ? join(process.resourcesPath, 'extension') : join(appRoot, 'extension')
  // The Mozilla-signed add-on for Firefox and its forks, when this build ships one (resources/extension-firefox/README.md).
  const firefoxAddonFile = join(resourcesDir, 'extension-firefox', FIREFOX_ADDON_FILE)
  const firefoxAddonPath = (): string | undefined => (existsSync(firefoxAddonFile) ? firefoxAddonFile : undefined)

  await app.whenReady()
  Menu.setApplicationMenu(null)
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-attach-webview', (ev) => ev.preventDefault())
  })

  // Links an upgrade kept from a build with another app id get APP_ID (core/shortcuts.ts). Before
  // the first notification: Electron then rewrites the Start-menu link itself, on another thread.
  try {
    restampShortcuts({
      platform: process.platform,
      packaged: app.isPackaged,
      testProfile,
      execPath: process.execPath,
      appId: APP_ID,
      appData: app.getPath('appData'),
      desktop: app.getPath('desktop'),
      host: {
        readShortcutLink: (path) => shell.readShortcutLink(path),
        // 'update' writes only the fields given; Electron's type asks for a target all the same.
        updateShortcutLink: (path, fields) => shell.writeShortcutLink(path, 'update', fields as Electron.ShortcutDetails),
        readdir: (dir) => readdirSync(dir)
      },
      log: log.child('shortcuts')
    })
  } catch (e) {
    log.warn('could not check the shortcuts', e)
  }

  /* ---------------- settings ---------------- */
  // What a saved file recovered from is told as a Windows notification: there may be no window yet
  // (settings problems arrive right after the store is made), and the user must learn that their
  // list or settings were kept aside. A click shows the kept copy in Explorer.
  const savedFileNotice =
    (which: 'settings' | 'list' | 'pairings') =>
    (kind: SavedFileProblemKind, detail: SavedFileProblem): void => {
      if (kind === 'moved-aside' && !detail.backup) return
      let lang: Lang = app.getLocale().toLowerCase().startsWith('tr') ? 'tr' : 'en'
      try {
        // Problems found while loading arrive after the store is made; this only guards a future change.
        lang = settings.get().language
      } catch {
        /* the store is not made yet: the system language */
      }
      const T = strings(lang)
      // paired-browsers.json in the words of Settings › Bağlantılar ("Eşleştirilen tarayıcılar").
      const pairings = lang === 'en' ? 'The list of paired browsers' : 'Eşleştirilen tarayıcıların listesi'
      const what = which === 'settings' ? T.savedSettings : which === 'list' ? T.savedList : pairings
      const backup = detail.backup ?? ''
      const [title, body] =
        kind === 'unreadable'
          ? [T.unreadableTitle(what), T.unreadableBody]
          : kind === 'moved-aside'
            ? [T.movedAsideTitle(what), T.movedAsideBody(backup)]
            : kind === 'corrupt'
              ? [T.corruptTitle(what), T.corruptBody(backup || detail.file)]
              : [T.saveFailedTitle(what), T.saveFailedBody(detail.code ?? '?')]
      notify({ title, body, iconPath, onClick: detail.backup ? () => shell.showItemInFolder(detail.backup as string) : undefined })
    }
  const settings = createSettingsStore({
    filePath: join(userData, 'settings.json'),
    defaults: {
      ...DEFAULT_SETTINGS,
      downloadDir: join(downloadsFolder(), 'Yakala'),
      language: app.getLocale().toLowerCase().startsWith('tr') ? 'tr' : 'en'
    },
    log: log.child('settings'),
    onProblem: savedFileNotice('settings')
  })
  let S = strings(settings.get().language)
  nativeTheme.themeSource = settings.get().theme
  // Start at sign-in: an installed build only, never a test profile (it would rewrite the real entry).
  // Values that start this exe under an older name (an earlier app id) are removed first.
  const loginItem = createLoginItem({
    platform: process.platform,
    packaged: app.isPackaged,
    testProfile,
    execPath: process.execPath,
    name: APP_ID,
    host: app,
    reg: runReg,
    log: log.child('autostart')
  })
  loginItem.start(settings.get().launchAtStartup)

  /* ---------------- core services ---------------- */
  const limiter = createRateLimiter(settings.get().speedLimitKBps * 1024)
  // The engines' own downloads (setup, updates) over Chromium's network, on a session of their own
  // (in memory): the proxy setting, else HTTPS_PROXY / HTTP_PROXY / ALL_PROXY, else the Windows proxy settings.
  const engineNet = session.fromPartition('yakala-engine')
  const engine = createEngine({
    userDataDir: userData,
    bundledBinDir,
    // Test profiles get their own temp folder (short path under %TEMP%) so parallel runs never share
    // yt-dlp's runtime files; the installed app keeps %TEMP%\yakala.
    tempDir: testProfile
      ? join(app.getPath('temp'), 'yakala', createHash('sha1').update(userData.toLowerCase()).digest('hex').slice(0, 8))
      : join(app.getPath('temp'), 'yakala'),
    log: log.child('engine'),
    // Electron can act as Node: fallback JS runtime for yt-dlp's YouTube challenge solver.
    nodeRuntime: { path: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } },
    netFetch: createChromiumFetch({ setProxy: (config) => engineNet.setProxy(config), request: (options) => net.request({ ...options, session: engineNet }) }),
    proxy: () => settings.get().proxy
  })
  const manager = createDownloadManager({
    engine,
    settings,
    limiter,
    storePath: join(userData, 'downloads.json'),
    log: log.child('manager'),
    onStoreProblem: savedFileNotice('list')
  })

  /* ---------------- Yakala's own updates (core/app-update.ts, src/main/update) ---------------- */
  const appUpdate = createAppUpdate({
    userData,
    testProfile,
    settings,
    manager,
    log: log.child('update'),
    insidePackage,
    window: () => {
      const minimized = !!win && !win.isDestroyed() && win.isMinimized()
      const visible = !!win && !win.isDestroyed() && win.isVisible() && !minimized
      return { visible, minimized, focused: visible && !!win?.isFocused() }
    },
    push: (status) => send(IPC.event.appUpdate, status),
    notify: (what, version) => {
      const [title, body] =
        what === 'offer'
          ? [S.updateOfferTitle(version), S.updateOfferBody]
          : what === 'installing'
            ? [S.updateInstallingTitle, S.updateInstallingBody]
            : [S.updateInstalledTitle(version), S.updateInstalledBody]
      const onClick = {
        offer: () => revealWindow(win),
        installing: undefined,
        installed: () => {
          appUpdate.hide('news')
          deliverIntent({ type: 'show', notes: true })
        }
      }[what]
      notify({ title, body, iconPath, onClick })
    },
    shutDown: () => shutDown()
  })

  /* ---------------- window ---------------- */
  let win: BrowserWindow | null = null
  let quitting = false
  let rendererReady = false
  let shownBackgroundHint = false

  const send = (channel: string, payload: unknown): void => {
    if (win && !win.isDestroyed() && rendererReady) win.webContents.send(channel, payload)
  }

  const deliverIntent = (intent: ExternalIntent): void => {
    revealWindow(win)
    if (rendererReady) send(IPC.event.intent, intent)
    else pendingIntents.push(intent)
  }

  const createWindow = (): void => {
    win = createMainWindow({
      preloadPath: join(__dirname, '../preload/index.js'),
      iconPath,
      boundsFile: join(userData, 'window-state.json'),
      rendererUrl: isDev ? process.env['ELECTRON_RENDERER_URL'] : undefined,
      rendererFile: join(__dirname, '../renderer/index.html'),
      show: !startHidden && !appUpdate.startHidden,
      isDev,
      log: log.child('window'),
      language: () => settings.get().language
    })
    rendererReady = false
    win.webContents.on('did-start-loading', () => {
      rendererReady = false
    })
    win.webContents.on('did-finish-load', () => {
      // Give React a moment to mount and subscribe before replaying queued events.
      setTimeout(() => {
        rendererReady = true
        send(IPC.event.items, manager.list())
        send(IPC.event.stats, manager.stats())
        send(IPC.event.engineStatus, engineStatus)
        send(IPC.event.extensionStatus, extensionStatus())
        send(IPC.event.pairRequest, pairing.pending())
        appUpdate.windowShown()
        while (pendingIntents.length) send(IPC.event.intent, pendingIntents.shift())
      }, 700)
    })
    // After an update in the tray: what is new is told when somebody can see it.
    const shown = (): void => appUpdate.windowShown()
    win.on('show', shown)
    win.on('restore', shown)
    win.on('close', (e) => {
      // While an update closes Yakala the window is only hidden: it alone hears that Windows signs out.
      if (appUpdate.closing) {
        e.preventDefault()
        win?.hide()
        return
      }
      if (quitting) return
      if (settings.get().closeToTray) {
        e.preventDefault()
        win?.hide()
        if (!shownBackgroundHint && manager.stats().active > 0) {
          shownBackgroundHint = true
          notify({ title: S.backgroundTitle, body: S.backgroundBody, iconPath, silent: true })
        }
      } else {
        e.preventDefault()
        void requestQuit()
      }
    })
    win.on('closed', () => {
      win = null
      rendererReady = false
    })
    // Windows shutdown / restart / log-off: before-quit never runs and the process may end as soon
    // as these handlers return, so the resume state is saved synchronously. Nothing delays the
    // session end (the user's choice is respected); downloads continue from here on next start.
    const saveForSessionEnd = (e: Electron.WindowSessionEndEvent): void => {
      try {
        manager.flushSync?.()
        log.info(`session ending (${e.reasons?.join(', ') || '?'}): download list saved`)
      } catch (err) {
        log.error('could not save the download list before the session ended', err)
      }
      appUpdate.sessionEnds()
    }
    win.on('query-session-end', saveForSessionEnd)
    win.on('session-end', (e) => {
      saveForSessionEnd(e)
      // The session ends now ('session-end' cannot be cancelled, 'query-session-end' can): the
      // temporary files with the video details and the browser's cookies go too, synchronously.
      engine.disposeSync()
    })
  }

  /* ---------------- engine status ---------------- */
  let engineStatus: EngineStatus = engine.getStatus()
  const onEngineStatus = (s: EngineStatus): void => {
    engineStatus = s
    send(IPC.event.engineStatus, s)
  }
  let updating: Promise<EngineStatus> | null = null
  const updateEngine = (): Promise<EngineStatus> => {
    if (updating) return updating
    const run = engine.update(settings.get(), onEngineStatus).finally(() => {
      updating = null
    })
    updating = run
    return run
  }

  /* ---------------- extension status (persisted so "installed" survives restarts) ---------------- */
  // One record per browser install (core/ext-status.ts); a 1.0.x file holds one record and loads as it.
  const extFile = join(userData, 'extension.json')
  let installs: InstallRecord[] = []
  try {
    installs = loadInstallRecords(JSON.parse(readFileSync(extFile, 'utf8')), Date.now())
  } catch {
    /* first run */
  }
  const saveExt = (): void => {
    try {
      writeFileSync(extFile, serializeInstallRecords(installs))
    } catch {
      /* ignore */
    }
  }
  let extSaveTimer: NodeJS.Timeout | undefined
  // The paired add-ons are listed too (Settings › Bağlantılar removes them); `pairing` is made below.
  const extensionStatus = (): ExtensionStatus => extensionStatusOf(installs, Date.now(), pairing.list())
  const onExtensionSeen = (s: ExtensionSeen): void => {
    const now = Date.now()
    const previousLastSeen = lastSeenOf(installs)
    const next = recordSeen(installs, s, now)
    const effects = extensionSeenEffects({
      previousLastSeen,
      newInstall: next.isNew,
      now,
      testProfile,
      windowFocused: !!win && !win.isDestroyed() && win.isVisible() && win.isFocused()
    })
    installs = next.records
    if (effects.pushStatus) send(IPC.event.extensionStatus, extensionStatus())
    if (effects.persistNow) saveExt()
    // The extension announces itself right after "Load unpacked", while the user is in the
    // browser: say once that it worked.
    if (effects.welcome) {
      notify({
        title: S.extConnectedTitle,
        body: S.extConnectedBody,
        iconPath,
        onClick: () => deliverIntent({ type: 'show', view: 'extension' })
      })
    }
    clearTimeout(extSaveTimer)
    extSaveTimer = setTimeout(() => {
      saveExt()
      send(IPC.event.extensionStatus, extensionStatus())
    }, 1000)
  }

  /* ---------------- pairing of add-ons whose origin is not pinned (Firefox) ---------------- */
  // The person confirms the add-on's code in Yakala's window (features/extension/PairDialog.tsx).
  const pairing = createPairing({
    filePath: join(userData, PAIRED_BROWSERS_FILE),
    log: log.child('pairing'),
    onRequest: (request) => {
      send(IPC.event.pairRequest, request)
      if (!request) return
      const hidden = !win || win.isDestroyed() || !win.isVisible() || win.isMinimized()
      if (!win) createWindow()
      revealWindow(win)
      // Windows may refuse to bring a hidden window forward: a notification says why it wants attention.
      if (hidden) {
        notify({
          title: S.pairRequestTitle,
          body: S.pairRequestBody(request.browser ?? S.pairRequestUnknownBrowser, request.code),
          iconPath,
          onClick: () => revealWindow(win)
        })
      }
    },
    onChange: () => send(IPC.event.extensionStatus, extensionStatus()),
    // A damaged file, or one that stayed unreadable, set aside: the add-ons pair again.
    onProblem: savedFileNotice('pairings')
  })
  const decidePairing = (id: string, allow: boolean): boolean => {
    const decision = pairing.decide(id, allow)
    if (!decision) return false
    // Approved in the window: that add-on is a connected browser install from now on.
    if (decision.allowed) {
      const seen: ExtensionSeen = { connected: true, lastSeen: Date.now(), origin: decision.origin, paired: true, family: 'gecko' }
      if (decision.browser) seen.browser = decision.browser
      if (decision.version) seen.version = decision.version
      if (decision.instance) seen.instance = decision.instance
      onExtensionSeen(seen)
    }
    return true
  }
  /**
   * Bağlantıyı kaldır in Settings: the pairing goes, then its install record; the add-on has to pair
   * again. A pairing that cannot be removed (its file cannot be saved) throws, and its record stays.
   */
  const unpairBrowser = (key: string): ExtensionStatus => {
    const next = unpairInstall(installs, key, (origin) => pairing.unpair(origin))
    if (next) {
      installs = next
      saveExt()
      // After the push that removing the pairing made (onChange), which still had the record.
      send(IPC.event.extensionStatus, extensionStatus())
    }
    return extensionStatus()
  }

  /* ---------------- local API for the browser extension ---------------- */
  // The extension in the install folder: after an update it is newer than the one a browser still runs.
  let extensionVersion: string | undefined
  try {
    extensionVersion = (JSON.parse(readFileSync(join(extensionPath, 'manifest.json'), 'utf8')) as { version?: string }).version
  } catch {
    /* no extension folder */
  }
  let apiServer: ApiServer | null = null
  // Settled once manager.init() has loaded the saved list (or failed): see ApiServerDeps.ready.
  let listLoaded!: () => void
  const listReady = new Promise<void>((done) => (listLoaded = done))
  const startApi = async (): Promise<void> => {
    try {
      const server: ApiServer = await startApiServer({
        manager,
        settings,
        log: log.child('api'),
        appVersion: app.getVersion(),
        extensionVersion,
        allowedOrigins: EXTENSION_ORIGINS,
        localToken: apiToken,
        ready: listReady,
        emitIntent: deliverIntent,
        onExtensionSeen,
        pairing
      })
      apiServer = server
      log.info(`local API listening on 127.0.0.1:${server.port}`)
    } catch (e) {
      apiServer = null
      log.error('local API could not start', e)
    }
  }

  let browsers = detectBrowsers()
  // The browser Windows opens web links with, matched by program folder (see defaultBrowserId).
  let defaultBrowser: BrowserInfo['id'] | undefined
  const defaultBrowserKnown = (async (): Promise<void> => {
    try {
      const info = await app.getApplicationInfoForProtocol('https://')
      defaultBrowser = defaultBrowserId({ name: info.name, path: info.path }, browsers)
    } catch {
      try {
        defaultBrowser = defaultBrowserId({ name: app.getApplicationNameForProtocol('https://') }, browsers)
      } catch {
        defaultBrowser = undefined
      }
    }
  })()
  const appInfo = (): AppInfo => ({
    name: 'Yakala',
    version: app.getVersion(),
    platform: process.platform,
    isPackaged: app.isPackaged,
    apiPort: apiServer?.port ?? settings.get().apiPort,
    extensionId: EXTENSION_ID,
    extensionPath,
    extensionVersion,
    userDataPath: userData,
    browsers,
    defaultBrowser,
    firefoxAddonPath: firefoxAddonPath()
  })

  /* ---------------- IPC ---------------- */
  registerIpc({
    getWindow: () => win,
    manager,
    settings,
    engine,
    log: log.child('ipc'),
    // The renderer asks once at start-up: answer after the default browser lookup (milliseconds).
    appInfo: async () => {
      await defaultBrowserKnown
      return appInfo()
    },
    extensionStatus,
    browsers: () => (browsers = detectBrowsers()),
    extensionPath,
    // Licence texts: <install>\licenses next to Yakala.exe (electron-builder.yml extraFiles), the
    // repository's resources/licenses (npm run licenses) in development.
    licensesDir: app.isPackaged ? join(process.execPath, '..', 'licenses') : join(appRoot, 'resources', 'licenses'),
    firefoxAddonPath,
    pairing: { pending: () => pairing.pending(), decide: decidePairing, unpair: unpairBrowser },
    updateEngine,
    appUpdate,
    restartOutside: async () => {
      await shutDown()
      if (!(await startOutside([]))) relaunch()
    },
    aiLink: createAiLink({
      // Only an installed build ships the bridge; the paths are this process's own, never the renderer's.
      target: installTarget(app.isPackaged, process.execPath, process.resourcesPath),
      env: process.env,
      // Like the AI apps themselves find the home folder (%USERPROFILE%).
      homeDir: homedir(),
      log: log.child('ai')
    })
  })

  /* ---------------- manager → UI, taskbar, tray, notifications ---------------- */
  let tray: AppTray | null = null
  let sleepBlocker: number | null = null
  const onStats = (stats: ManagerStats): void => {
    send(IPC.event.stats, stats)
    if (win && !win.isDestroyed()) {
      if (stats.active > 0) win.setProgressBar(stats.percent !== undefined ? Math.max(0.01, stats.percent / 100) : 2)
      else win.setProgressBar(-1)
    }
    tray?.setTooltip(stats.active > 0 ? S.trayActive(stats.active, formatSpeed(stats.speed, settings.get().language)) : S.trayIdle)
    // Don't let Windows sleep in the middle of downloads.
    if (stats.active > 0 && sleepBlocker === null) sleepBlocker = powerSaveBlocker.start('prevent-app-suspension')
    else if (stats.active === 0 && sleepBlocker !== null) {
      powerSaveBlocker.stop(sleepBlocker)
      sleepBlocker = null
    }
  }
  manager.onItems((items) => send(IPC.event.items, items))
  manager.onRemoved((ids) => send(IPC.event.itemsRemoved, ids))
  manager.onStats(onStats)
  manager.onCompleted((item) => {
    if (!settings.get().notifyOnComplete) return
    if (win && win.isVisible() && win.isFocused()) return
    notify({
      title: S.doneTitle(item.missingPieces),
      body: item.title,
      iconPath,
      onClick: () => revealWindow(win)
    })
  })
  manager.onFailed((item) => {
    if (!settings.get().notifyOnComplete) return
    if (win && win.isVisible() && win.isFocused()) return
    notify({ title: S.failedTitle, body: item.title, iconPath, onClick: () => revealWindow(win) })
  })

  /* ---------------- settings side effects ---------------- */
  settings.onChange((next, prev) => {
    send(IPC.event.settings, next)
    if (next.theme !== prev.theme) nativeTheme.themeSource = next.theme
    if (next.language !== prev.language) {
      S = strings(next.language)
      tray?.setStrings(S)
    }
    if (next.launchAtStartup !== prev.launchAtStartup) loginItem.apply(next.launchAtStartup)
    if (next.apiPort !== prev.apiPort) {
      void (async () => {
        await apiServer?.close().catch(() => undefined)
        await startApi()
      })()
    }
  })

  /* ---------------- clipboard ---------------- */
  const clip = startClipboardWatcher({
    isEnabled: () => settings.get().clipboardWatch,
    // No list() here: it sorts and deep-copies every item (≈ 15–30 ms with 2,000 downloads).
    shouldReport: (url) => !manager.hasUrl?.(url),
    onUrl: (url) => {
      const hit: ClipboardHit = { url, site: siteNameFromUrl(url), at: Date.now() }
      send(IPC.event.clipboard, hit)
      if (!win || !win.isVisible()) {
        notify({
          title: S.clipboardTitle,
          body: `${hit.site ? hit.site + ' · ' : ''}${S.clipboardBody}`,
          iconPath,
          silent: true,
          onClick: () => deliverIntent({ type: 'add', request: { url }, autoProbe: true, source: 'clipboard' })
        })
      }
    }
  })

  /* ---------------- quit ---------------- */
  let disposed = false
  const requestQuit = async (): Promise<void> => {
    if (appUpdate.closing) return
    if (manager.stats().active > 0 && win && !win.isDestroyed()) {
      revealWindow(win)
      const { response } = await dialog.showMessageBox(win, {
        type: 'question',
        buttons: [S.quitConfirmQuit, S.quitConfirmCancel],
        defaultId: 0,
        cancelId: 1,
        title: 'Yakala',
        message: S.quitConfirmTitle,
        detail: S.quitConfirmBody,
        noLink: true
      })
      if (response !== 0) return
    }
    quitting = true
    app.quit()
  }

  /** Stops and saves everything, once, and never fails; the window stays until the caller ends the process. */
  let stopping: Promise<void> | undefined
  const shutDown = (): Promise<void> =>
    (stopping ??= (async () => {
      quitting = true
      try {
        clip.stop()
        await Promise.race([
          (async () => {
            await manager.dispose()
            await engine.dispose()
            await apiServer?.close()
            await settings.flush()
          })(),
          new Promise((r) => setTimeout(r, 6000))
        ])
      } catch (err) {
        log.error('shutdown error', err)
      }
      try {
        // What a shutdown cut short (the 6 s above) left of the video details and cookie files.
        engine.disposeSync()
        tray?.destroy()
      } catch (err) {
        log.error('shutdown error', err)
      }
      disposed = true
    })())

  app.on('before-quit', (e) => {
    // Yakala closes for the installer already: the updater starts it and ends this process. A sign-out
    // of Windows does not come through here (saveForSessionEnd).
    if (appUpdate.closing) return e.preventDefault()
    quitting = true
    if (disposed) return
    e.preventDefault()
    appUpdate.dispose()
    void shutDown().then(() => app.quit())
  })

  app.on('second-instance', (_e, argv) => {
    const arg = findProtocolArg(argv)
    const intent = arg ? parseProtocolUrl(arg) : null
    if (intent) deliverIntent(intent)
    // --hidden: started by Windows at sign-in, not by a person.
    else if (!argv.includes('--hidden')) revealWindow(win)
  })

  /* ---------------- start ---------------- */
  createWindow()
  tray = createTray({
    iconPath: trayIconPath,
    strings: S,
    onShow: () => {
      if (!win) createWindow()
      revealWindow(win)
    },
    onExtension: () => {
      if (!win) createWindow()
      deliverIntent({ type: 'show', view: 'extension' })
    },
    onPauseAll: () => void manager.pauseAll(),
    onResumeAll: () => void manager.resumeAll(),
    onQuit: () => void requestQuit()
  })
  opened = true

  void startApi()
  appUpdate.begin()

  engineStatus = await engine.init(onEngineStatus)
  onEngineStatus(engineStatus)
  try {
    await manager.init()
  } finally {
    // The API answers everything but ping only now: it must know the saved list first.
    listLoaded()
  }
  send(IPC.event.items, manager.list())
  onStats(manager.stats())
  // What was paused for an update goes on.
  void appUpdate.listLoaded()

  // Keep yt-dlp fresh — sites change all the time. Never in the middle of downloads.
  const maybeAutoUpdate = (): void => {
    const s = settings.get()
    if (!s.autoUpdateEngine) return
    const last = engine.getStatus().lastUpdateCheck ?? 0
    if (Date.now() - last < 24 * 3600 * 1000) return
    if (manager.stats().active > 0) return
    void updateEngine()
  }
  setTimeout(maybeAutoUpdate, 20_000)
  setInterval(maybeAutoUpdate, 3 * 3600 * 1000).unref()
}

function registerProtocolClient(): void {
  try {
    if (process.defaultApp && process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [resolve(process.argv[1] ?? '.')])
    } else {
      app.setAsDefaultProtocolClient(PROTOCOL)
    }
  } catch {
    /* not fatal */
  }
}
