import { Menu, Tray, nativeImage } from 'electron'
import type { Strings } from './strings'

export interface AppTray {
  setTooltip(text: string): void
  setStrings(s: Strings): void
  destroy(): void
}

export function createTray(opts: {
  iconPath: string
  strings: Strings
  onShow: () => void
  /** Opens the browser extension setup guide. */
  onExtension: () => void
  onPauseAll: () => void
  onResumeAll: () => void
  onQuit: () => void
}): AppTray {
  const image = nativeImage.createFromPath(opts.iconPath)
  const tray = new Tray(image)
  let s = opts.strings

  const rebuild = (): void => {
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: s.trayOpen, click: opts.onShow },
        { label: s.trayExtension, click: opts.onExtension },
        { type: 'separator' },
        { label: s.trayPauseAll, click: opts.onPauseAll },
        { label: s.trayResumeAll, click: opts.onResumeAll },
        { type: 'separator' },
        { label: s.trayQuit, click: opts.onQuit }
      ])
    )
  }

  rebuild()
  tray.setToolTip(s.trayIdle)
  tray.on('click', opts.onShow)
  tray.on('double-click', opts.onShow)

  return {
    setTooltip: (text) => {
      if (!tray.isDestroyed()) tray.setToolTip(text.slice(0, 120))
    },
    setStrings: (next) => {
      s = next
      if (!tray.isDestroyed()) rebuild()
    },
    destroy: () => {
      if (!tray.isDestroyed()) tray.destroy()
    }
  }
}
