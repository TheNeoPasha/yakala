/**
 * Main window: frameless with native Windows caption buttons (titleBarOverlay), remembered
 * bounds, theme-aware background/caption colors, locked-down navigation.
 */
import { BrowserWindow, Menu, nativeTheme, screen, shell } from 'electron'
import { readFileSync } from 'node:fs'
import type { Lang } from '../../shared/types'
import type { Logger } from '../contracts'
import { strings } from './strings'
import { writeFileAtomicSync } from './store'

export const TITLEBAR_HEIGHT = 40

const DARK_BG = '#0B0B10'
const LIGHT_BG = '#F5F5F8'

interface Bounds {
  x?: number
  y?: number
  width: number
  height: number
  maximized?: boolean
}

function loadBounds(file: string): Bounds {
  const fallback: Bounds = { width: 1180, height: 760 }
  try {
    const b = JSON.parse(readFileSync(file, 'utf8')) as Bounds
    if (typeof b.width !== 'number' || typeof b.height !== 'number') return fallback
    const width = Math.max(900, Math.min(b.width, 4000))
    const height = Math.max(600, Math.min(b.height, 3000))
    if (typeof b.x === 'number' && typeof b.y === 'number') {
      // Only restore the position if it is still on a connected display.
      const visible = screen.getAllDisplays().some((d) => {
        const a = d.workArea
        return b.x! + 100 > a.x && b.x! + 100 < a.x + a.width && b.y! + 20 > a.y && b.y! + 20 < a.y + a.height
      })
      if (visible) return { x: b.x, y: b.y, width, height, maximized: b.maximized }
    }
    return { width, height, maximized: b.maximized }
  } catch {
    return fallback
  }
}

export function overlayColors(): { color: string; symbolColor: string; height: number } {
  const dark = nativeTheme.shouldUseDarkColors
  return {
    color: '#00000000',
    symbolColor: dark ? '#E4E4E7' : '#27272A',
    height: TITLEBAR_HEIGHT
  }
}

export function createMainWindow(opts: {
  preloadPath: string
  iconPath: string
  boundsFile: string
  rendererUrl?: string
  rendererFile: string
  show: boolean
  isDev: boolean
  log: Logger
  /** UI language for the native text-field context menu. */
  language?: () => Lang
}): BrowserWindow {
  const bounds = loadBounds(opts.boundsFile)
  const win = new BrowserWindow({
    ...(bounds.x !== undefined ? { x: bounds.x, y: bounds.y } : {}),
    width: bounds.width,
    height: bounds.height,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Yakala',
    icon: opts.iconPath,
    backgroundColor: nativeTheme.shouldUseDarkColors ? DARK_BG : LIGHT_BG,
    titleBarStyle: 'hidden',
    titleBarOverlay: overlayColors(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: opts.preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      devTools: opts.isDev
    }
  })

  // maximize() also shows a window: one that starts in the tray is made large when it comes up.
  if (bounds.maximized && opts.show) win.maximize()
  else if (bounds.maximized) win.once('show', () => win.maximize())

  win.once('ready-to-show', () => {
    if (opts.show) win.show()
  })

  // Persist bounds (debounced).
  let saveTimer: NodeJS.Timeout | undefined
  const saveBounds = (): void => {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      if (win.isDestroyed()) return
      const maximized = win.isMaximized()
      const b = maximized ? win.getNormalBounds() : win.getBounds()
      try {
        // Atomic, and it clears a read-only attribute (a profile copied back from a backup).
        writeFileAtomicSync(opts.boundsFile, JSON.stringify({ ...b, maximized }))
      } catch (e) {
        opts.log.warn('could not save window bounds', e)
      }
    }, 400)
  }
  win.on('resize', saveBounds)
  win.on('move', saveBounds)
  win.on('maximize', saveBounds)
  win.on('unmaximize', saveBounds)

  // Keep the native caption buttons readable when the theme flips.
  const onTheme = (): void => {
    if (win.isDestroyed()) return
    try {
      win.setTitleBarOverlay(overlayColors())
      win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? DARK_BG : LIGHT_BG)
    } catch {
      /* not supported on this platform */
    }
  }
  nativeTheme.on('updated', onTheme)
  win.on('closed', () => nativeTheme.off('updated', onTheme))

  // Never navigate away from the app or open windows; open http(s) links in the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (opts.rendererUrl && url.startsWith(opts.rendererUrl)) return
    e.preventDefault()
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
  })
  win.webContents.session.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'clipboard-sanitized-write' || permission === 'notifications')
  })

  // Electron has no context menu by default; text fields (the paste bar above all) need one.
  win.webContents.on('context-menu', (_e, params) => {
    if (!params.isEditable && !params.selectionText.trim()) return
    const T = strings(opts.language?.() ?? 'tr')
    const f = params.editFlags
    const items: Electron.MenuItemConstructorOptions[] = params.isEditable
      ? [
          { label: T.menuCut, role: 'cut', enabled: f.canCut },
          { label: T.menuCopy, role: 'copy', enabled: f.canCopy },
          { label: T.menuPaste, role: 'paste', enabled: f.canPaste },
          { type: 'separator' },
          { label: T.menuSelectAll, role: 'selectAll', enabled: f.canSelectAll }
        ]
      : [{ label: T.menuCopy, role: 'copy', enabled: f.canCopy }]
    Menu.buildFromTemplate(items).popup({ window: win })
  })

  if (opts.isDev) {
    win.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools()
    })
  }

  if (opts.rendererUrl) void win.loadURL(opts.rendererUrl)
  else void win.loadFile(opts.rendererFile)
  return win
}

/** Bring the window to the front even when Windows' focus-stealing prevention is in the way. */
export function revealWindow(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()
  win.setAlwaysOnTop(true)
  win.show()
  win.focus()
  win.setAlwaysOnTop(false)
  win.moveTop()
}
