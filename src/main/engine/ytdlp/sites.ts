/**
 * Site-specific URL handling. Pure.
 *
 * Vimeo: yt-dlp extracts `vimeo.com/<id>` pages through Vimeo's "web" API client, which only
 * works with a logged-in account ("The web client only works when logged-in"). The public player
 * (`player.vimeo.com/video/<id>`) is what Vimeo itself serves to logged-out visitors of the same
 * page, and yt-dlp reads it without an account. Private / password / domain-restricted videos
 * still fail there, so nothing is bypassed.
 */

const VIMEO_HOST = /^(?:www\.)?vimeo\.com$/i

/** `vimeo.com/<id>`, `vimeo.com/<id>/<unlisted hash>` → `player.vimeo.com/video/<id>[?h=<hash>]`; else undefined. */
export function vimeoPlayerUrl(url: string): string | undefined {
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return undefined
  }
  if (!/^https?:$/.test(u.protocol) || !VIMEO_HOST.test(u.hostname)) return undefined
  const m = /^\/(\d{3,12})(?:\/([0-9a-f]{6,20}))?\/?$/i.exec(u.pathname)
  if (!m) return undefined
  const hash = m[2] ?? u.searchParams.get('h') ?? undefined
  const player = new URL(`https://player.vimeo.com/video/${m[1]}`)
  if (hash && /^[0-9a-f]{6,20}$/i.test(hash)) player.searchParams.set('h', hash.toLowerCase())
  return player.toString()
}

const YOUTUBE_HOST = /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/i

/** youtube.com (www, m, music), youtu.be and youtube-nocookie.com links. */
export function isYouTubeUrl(url: string | undefined): boolean {
  if (!url) return false
  try {
    const u = new URL(url.trim())
    return /^https?:$/.test(u.protocol) && YOUTUBE_HOST.test(u.hostname)
  } catch {
    return false
  }
}

/**
 * The URL yt-dlp should download for a media item. Without the user's cookies a Vimeo page can
 * only be read through the public player (see above); with cookies the page itself works.
 */
export function downloadUrlFor(url: string, hasCookies: boolean): string {
  if (hasCookies) return url
  return vimeoPlayerUrl(url) ?? url
}
