/**
 * The main window (src/main/core/windows.ts) when Yakala starts in the tray, at sign-in or after an update: it must not come
 * up. maximize() does more than its name says: it also shows a window that is hidden. The real Electron was asked.
 */
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import type { Logger } from '../../src/main/contracts'

vi.mock('electron', () => ({
  BrowserWindow: class extends EventEmitter {
    visible = false
    maximized = false
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: () => undefined, session: { setPermissionRequestHandler: () => undefined } })
    isVisible = (): boolean => this.visible
    isMinimized = (): boolean => false
    isMaximized = (): boolean => this.maximized
    isDestroyed = (): boolean => false
    show(): void {
      if (this.visible) return
      this.visible = true
      this.emit('show')
    }
    maximize(): void {
      this.maximized = true
      this.show()
    }
    getNormalBounds = (): object => ({ width: 1200, height: 800 })
    getBounds = this.getNormalBounds
    loadFile = async (): Promise<void> => undefined
    setAlwaysOnTop(): void {}
    focus(): void {}
    moveTop(): void {}
  },
  nativeTheme: Object.assign(new EventEmitter(), { shouldUseDarkColors: true }),
  screen: { getAllDisplays: () => [] },
  Menu: {},
  shell: {}
}))
const { createMainWindow, revealWindow } = await import('../../src/main/core/windows')

const dir = mkdtempSync(join(tmpdir(), 'yakala-window-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

it.each([
  ['it was as large as the screen', true],
  ['it was not', false]
])('started in the tray, %s: hidden until somebody opens it, then as it was', (_, maximized) => {
  const boundsFile = join(dir, 'window-state.json')
  writeFileSync(boundsFile, JSON.stringify({ width: 1200, height: 800, maximized }))
  const o = { preloadPath: '', iconPath: '', boundsFile, rendererFile: 'x', isDev: false, log: {} as Logger }
  const win = createMainWindow({ ...o, show: false })
  win.emit('ready-to-show')
  expect([win.isVisible(), win.isMaximized()]).toEqual([false, false])
  revealWindow(win)
  expect([win.isVisible(), win.isMaximized()]).toEqual([true, maximized])
  // Made smaller, and put into the tray: it does not grow again.
  ;(win as unknown as { maximized: boolean; visible: boolean }).maximized = false
  ;(win as unknown as { visible: boolean }).visible = false
  revealWindow(win)
  expect([win.isVisible(), win.isMaximized()]).toEqual([true, false])
  // Started by a person: at once.
  expect(createMainWindow({ ...o, show: true }).isMaximized()).toBe(maximized)
})
