/**
 * URL helpers for the renderer. The parsing rules are the shared, pure helpers from
 * src/main/util/url.ts (no Node APIs) so the UI and the main process agree on what a link is.
 */
import { extractUrl, isHttpUrl, siteNameFromUrl } from '../../../main/util/url'

export { extractUrl, isHttpUrl, siteNameFromUrl }

/** "https://www.youtube.com/watch?v=x" → "youtube.com" */
export function hostOf(url: string | undefined): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
}

/** Compact display form: "youtube.com/watch?v=dQw4w9…" (max chars). */
export function displayUrl(url: string, max = 52): string {
  let s = url
  try {
    const u = new URL(url)
    s = `${u.hostname.replace(/^www\./i, '')}${u.pathname === '/' ? '' : u.pathname}${u.search}`
  } catch {
    /* keep raw */
  }
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}
