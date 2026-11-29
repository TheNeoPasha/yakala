/**
 * Polls the clipboard for newly copied video links (Electron's clipboard has no change event).
 * Only links that very likely point at a video trigger a hit, so copying ordinary links stays quiet.
 */
import { clipboard } from 'electron'
import { extractUrl, isKnownMediaHost } from '../util/url'

const MEDIA_EXT = /\.(mp4|m4v|mkv|webm|mov|avi|flv|wmv|m3u8|mpd|mp3|m4a|aac|flac|wav|ogg|opus)(\?|#|$)/i

export function looksLikeVideoUrl(url: string): boolean {
  if (isKnownMediaHost(url)) {
    try {
      const u = new URL(url)
      // Skip obvious non-video pages on media sites (home pages, search, settings …).
      const path = u.pathname.replace(/\/+$/, '')
      if (!path && !u.search) return false
      if (/^\/(results|feed|account|settings|search|explore)?$/i.test(path) && !u.searchParams.has('v')) return false
    } catch {
      return false
    }
    return true
  }
  return MEDIA_EXT.test(url)
}

export interface ClipboardWatcher {
  stop(): void
  /** Do not report this URL (e.g. it is already in the download list). */
  isIgnored(url: string): boolean
}

export function startClipboardWatcher(opts: {
  intervalMs?: number
  isEnabled: () => boolean
  /** Return false to suppress (e.g. URL already in the list). */
  shouldReport: (url: string) => boolean
  onUrl: (url: string) => void
}): ClipboardWatcher {
  const seen = new Set<string>()
  let last: string | null = null
  let stopped = false
  let timer: NodeJS.Timeout | undefined

  const tick = async (): Promise<void> => {
    if (stopped) return
    try {
      if (opts.isEnabled() || last === null) {
        const text = await safeRead()
        if (last === null) {
          // Whatever was in the clipboard before the app started is not "new".
          last = text
          const initial = extractUrl(text)
          if (initial) seen.add(initial)
        } else if (text !== last) {
          last = text
          const url = extractUrl(text)
          if (url && !seen.has(url)) {
            seen.add(url)
            if (seen.size > 500) seen.delete(seen.values().next().value as string)
            if (looksLikeVideoUrl(url) && opts.shouldReport(url)) opts.onUrl(url)
          }
        }
      }
    } finally {
      // Re-arm only after the async read finished, so ticks never overlap.
      if (!stopped) {
        timer = setTimeout(() => void tick(), opts.intervalMs ?? 900)
        timer.unref?.()
      }
    }
  }
  void tick()

  return {
    stop: () => {
      stopped = true
      clearTimeout(timer)
    },
    isIgnored: (url) => seen.has(url)
  }
}

async function safeRead(): Promise<string> {
  try {
    const t = await clipboard.readText()
    return t.length > 4096 ? t.slice(0, 4096) : t
  } catch {
    return ''
  }
}
