import { Notification, nativeImage } from 'electron'

export function notify(opts: { title: string; body: string; iconPath?: string; onClick?: () => void; silent?: boolean }): void {
  if (!Notification.isSupported()) return
  try {
    const n = new Notification({
      title: opts.title,
      body: opts.body.slice(0, 250),
      icon: opts.iconPath ? nativeImage.createFromPath(opts.iconPath) : undefined,
      silent: opts.silent ?? false
    })
    if (opts.onClick) n.on('click', opts.onClick)
    n.show()
  } catch {
    /* notifications are best effort */
  }
}
