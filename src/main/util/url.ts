/** URL helpers shared by main-process modules. Pure (no Node or electron APIs). */

export function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value.trim())
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname
  } catch {
    return false
  }
}

function ipv4Octets(host: string): number[] | undefined {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m) return undefined
  const o = m.slice(1).map(Number)
  return o.every((n) => n <= 255) ? o : undefined
}

function isLocalIPv4([a, b]: number[]): boolean {
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 || // this network, private, loopback, multicast / reserved
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  )
}

function isLocalIPv6(host: string): boolean {
  const h = host.toLowerCase()
  if (h === '::' || h === '::1') return true
  // IPv4-mapped (the URL parser writes ::ffff:127.0.0.1 as ::ffff:7f00:1)
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h)
  if (mapped) {
    const hi = parseInt(mapped[1], 16)
    const lo = parseInt(mapped[2], 16)
    return isLocalIPv4([hi >> 8, hi & 255, lo >> 8, lo & 255])
  }
  return /^f[cd][0-9a-f]{0,2}:/.test(h) || /^fe[89ab][0-9a-f]?:/.test(h) // unique local, link-local
}

/**
 * True when the URL points at this machine or the local network as far as the URL itself tells:
 * loopback, private / link-local / unique-local addresses, `localhost`, single-label names
 * ("router", "nas") and local-only suffixes. A web page can trigger requests through deep links;
 * those to such hosts wait for the user. (DNS can still map a public name to a private address.)
 */
export function isLocalNetworkUrl(value: string): boolean {
  let host: string
  try {
    host = new URL(value.trim()).hostname.toLowerCase()
  } catch {
    return false
  }
  if (host.startsWith('[') && host.endsWith(']')) return isLocalIPv6(host.slice(1, -1))
  host = host.replace(/\.$/, '')
  if (!host) return false
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  const v4 = ipv4Octets(host)
  if (v4) return isLocalIPv4(v4)
  if (!host.includes('.')) return true
  return /\.(local|lan|home|internal|intranet|home\.arpa)$/.test(host)
}

/** Finds the first http(s) URL inside arbitrary text (clipboard, drag & drop). */
export function extractUrl(text: string): string | null {
  if (!text) return null
  const m = text.match(/https?:\/\/[^\s<>"'`]+/i)
  if (!m) return null
  const cleaned = m[0].replace(/[),.;!?\]]+$/, '')
  return isHttpUrl(cleaned) ? cleaned : null
}

const SITE_NAMES: Record<string, string> = {
  'youtube.com': 'YouTube',
  'youtu.be': 'YouTube',
  'instagram.com': 'Instagram',
  'tiktok.com': 'TikTok',
  'twitter.com': 'X',
  'x.com': 'X',
  'facebook.com': 'Facebook',
  'fb.watch': 'Facebook',
  'vimeo.com': 'Vimeo',
  'dailymotion.com': 'Dailymotion',
  'twitch.tv': 'Twitch',
  'reddit.com': 'Reddit',
  'redd.it': 'Reddit',
  'pinterest.com': 'Pinterest',
  'linkedin.com': 'LinkedIn',
  'soundcloud.com': 'SoundCloud',
  'bilibili.com': 'Bilibili',
  'threads.net': 'Threads',
  'threads.com': 'Threads',
  'kick.com': 'Kick',
  'streamable.com': 'Streamable',
  'rumble.com': 'Rumble',
  'bsky.app': 'Bluesky',
  'snapchat.com': 'Snapchat',
  'tumblr.com': 'Tumblr',
  'imgur.com': 'Imgur',
  'ok.ru': 'OK',
  'vk.com': 'VK',
  'izlesene.com': 'İzlesene',
  'puhutv.com': 'puhutv'
}

/** "www.youtube.com" → "YouTube"; unknown hosts → bare hostname without www. */
export function siteNameFromUrl(value: string): string {
  let host: string
  try {
    host = new URL(value).hostname.toLowerCase()
  } catch {
    return ''
  }
  host = host.replace(/^www\.|^m\.|^mobile\./, '')
  for (const [domain, name] of Object.entries(SITE_NAMES)) {
    if (host === domain || host.endsWith('.' + domain)) return name
  }
  return host
}

/** Hosts where yt-dlp has a dedicated extractor — skip the HTTP pre-probe for these. */
export const KNOWN_MEDIA_HOSTS = Object.keys(SITE_NAMES)

export function isKnownMediaHost(value: string): boolean {
  try {
    const host = new URL(value).hostname.toLowerCase()
    return KNOWN_MEDIA_HOSTS.some((d) => host === d || host.endsWith('.' + d))
  } catch {
    return false
  }
}
