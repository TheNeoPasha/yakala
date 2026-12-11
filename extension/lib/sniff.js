/*
 * Yakala — media sniffing (service worker).
 *
 * Watches network responses for streams and media files, keeps a small per-tab list in
 * chrome.storage.session (survives service-worker restarts, never written to disk) and shows
 * the count on the toolbar badge. HLS/DASH manifests are re-read once (usually straight from
 * the HTTP cache) to learn the best resolution, duration, live/DRM status and which playlists
 * are only variants of a master — so the list shows one "HLS · 1080p" row instead of six.
 */

const MAX_ITEMS = 50
const MIN_MEDIA_BYTES = 200 * 1024
const BADGE_COLOR = '#7547FF'
const STORE_PREFIX = 'media:'
const SAVE_DELAY_MS = 400
const INSPECT_LIMIT_BYTES = 512 * 1024
const INSPECT_PER_TAB = 8

const HLS_MIME = new Set([
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'application/mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
  'video/mpegurl',
  'video/x-mpegurl'
])
const DASH_MIME = new Set(['application/dash+xml'])
const VIDEO_EXT = new Set(['mp4', 'm4v', 'webm', 'mov', 'mkv', 'flv', 'ogv', '3gp', 'avi', 'wmv', 'mpg', 'mpeg'])
const AUDIO_EXT = new Set(['mp3', 'm4a', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba'])
const SEGMENT_EXT = new Set(['ts', 'm4s', 'm4f', 'cmfv', 'cmfa', 'aac', 'vtt', 'webvtt', 'key', 'mp4a'])
const SEGMENT_MIME = new Set(['video/mp2t', 'video/iso.segment', 'audio/aac', 'text/vtt'])
/** Numbered DASH/HLS pieces ("seg-12.mp4", "chunk_3.webm", "frag-7.mp4") and init segments. */
const SEGMENT_NAME = /(^|[/_\-.])(seg(ment)?|chunk|frag(ment)?|part)[-_.]?\d+[^/]*$|(^|[/_\-.])init([-_.][^/]*)?\.(mp4|m4a|m4v|webm)$/i
const NOT_MEDIA_MIME = /^(text\/html|application\/json|application\/xml|text\/plain|image\/)/
/** Sites whose internal media URLs are useless on their own: yt-dlp handles them by page URL. */
const PAGE_HANDLED_CDNS = [
  'googlevideo.com',
  'cdninstagram.com',
  'fbcdn.net',
  'tiktokcdn.com',
  'tiktokcdn-us.com',
  'tiktokcdn-eu.com',
  'tiktokv.com',
  'tiktokv.us',
  'tiktokv.eu',
  'byteoversea.com',
  'ibytedtos.com',
  'muscdn.com',
  'video.twimg.com',
  'v.redd.it'
]
/** Ad / measurement servers whose video creatives should never show up as "media on this page". */
const AD_HOSTS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  '2mdn.net',
  'imasdk.googleapis.com',
  'adnxs.com',
  'moatads.com',
  'springserve.com',
  'spotxchange.com',
  'teads.tv',
  'innovid.com',
  'serving-sys.com',
  'adform.net',
  'smartadserver.com',
  'pubmatic.com',
  'rubiconproject.com',
  'criteo.com',
  'taboola.com',
  'outbrain.com'
]
/** Query parameters that change between otherwise identical requests (dedupe key only). */
const VOLATILE_PARAMS = new Set([
  '_',
  't',
  'ts',
  'time',
  'timestamp',
  'cb',
  'cachebust',
  'rnd',
  'random',
  'nocache',
  'r',
  'token',
  'hdnts',
  'hdnea',
  'exp',
  'expires',
  'e',
  'st',
  'sig',
  'signature',
  'policy',
  'key-pair-id',
  'auth',
  'acl',
  'hmac',
  'ttl',
  'validfrom',
  'validto',
  'nonce',
  'bytestart',
  'byteend',
  'range'
])
const DRM_UUIDS = /(edef8ba9-79d6-4ace-a3c8-27dcd51d21ed|9a04f079-9840-4286-ab92-e65be0885f95|94ce86fb-07ff-4f43-adb8-93d2fa968ca2)/i

const hostMatches = (host, list) => list.some((d) => host === d || host.endsWith(`.${d}`))

/* ------------------------------------------------------------------------------------ */
/* Classification (pure)                                                                 */
/* ------------------------------------------------------------------------------------ */

function headerMap(headers) {
  const out = {}
  for (const h of headers || []) if (h && h.name) out[h.name.toLowerCase()] = h.value || ''
  return out
}

/** Total size from Content-Range ("bytes 0-99/12345") or Content-Length (full responses only). */
function sizeOf(status, resp) {
  const range = /\/(\d+)\s*$/.exec(resp['content-range'] || '')
  if (range) return Number(range[1])
  const len = Number(resp['content-length'])
  if (status !== 206 && Number.isFinite(len) && len > 0) return len
  return undefined
}

export function dedupeKey(url) {
  try {
    const u = new URL(url)
    const params = [...u.searchParams.entries()]
      .filter(([k]) => !VOLATILE_PARAMS.has(k.toLowerCase()))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    const q = params.map(([k, v]) => `${k}=${v}`).join('&')
    return `${u.host}${u.pathname}${q ? `?${q}` : ''}`
  } catch {
    return url
  }
}

/** Returns a candidate {url, kind, mime, size, ext} or null when the response is not interesting. */
export function classify({ url, statusCode, responseHeaders, type, requestRange }) {
  let u
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (statusCode && (statusCode < 200 || statusCode >= 300)) return null
  const host = u.hostname.toLowerCase()
  if (hostMatches(host, AD_HOSTS) || hostMatches(host, PAGE_HANDLED_CDNS)) return null
  const path = u.pathname.toLowerCase()
  if (path.includes('/videoplayback')) return null

  const resp = headerMap(responseHeaders)
  const mime = (resp['content-type'] || '').split(';')[0].trim().toLowerCase()
  const extMatch = /\.([a-z0-9]{2,5})$/.exec(path)
  const ext = extMatch ? extMatch[1] : ''

  let kind = null
  let label
  if (ext === 'm3u8' || HLS_MIME.has(mime)) kind = 'hls'
  else if (ext === 'mpd' || DASH_MIME.has(mime)) kind = 'dash'
  else if (ext === 'f4m' || mime === 'application/f4m+xml') {
    kind = 'other'
    label = 'HDS'
  } else if (/\.isml?\/manifest/.test(path)) {
    kind = 'other'
    label = 'ISM'
  } else if (SEGMENT_EXT.has(ext) || SEGMENT_MIME.has(mime)) return null
  else if (VIDEO_EXT.has(ext) || (mime.startsWith('video/') && !ext)) kind = 'video'
  else if (AUDIO_EXT.has(ext) || (mime.startsWith('audio/') && !ext)) kind = 'audio'
  else if (mime.startsWith('video/')) kind = 'video'
  else if (mime.startsWith('audio/')) kind = 'audio'
  else if (type === 'media' && (mime === 'application/octet-stream' || mime === 'binary/octet-stream')) kind = 'video'
  else return null

  // A manifest's own Content-Length is a few hundred bytes of text, not the size of the video.
  const size = kind === 'video' || kind === 'audio' ? sizeOf(statusCode, resp) : undefined
  if (kind === 'video' || kind === 'audio') {
    if (NOT_MEDIA_MIME.test(mime)) return null // an error page or API answer behind a .mp4 URL
    if (size !== undefined && size < MIN_MEDIA_BYTES) return null
    // A byte-range request that does not start at 0 and gives no total size is a fragment.
    if (size === undefined && requestRange && !/^bytes=0-/.test(requestRange)) return null
    if (SEGMENT_NAME.test(path) && (size === undefined || size < 20 * 1024 * 1024)) return null
  }
  const cand = { url, kind, ext: ext || undefined, mime: mime || undefined, size }
  if (label) cand.label = label
  return cand
}

/* ------------------------------------------------------------------------------------ */
/* Manifest inspection (pure parsers + one fetch)                                        */
/* ------------------------------------------------------------------------------------ */

const shortSide = (w, h) => (w && h ? Math.min(w, h) : h || w || 0)

export function parseHls(text, baseUrl) {
  const body = (text || '').replace(/^﻿/, '').trimStart()
  if (!body.startsWith('#EXTM3U')) return null
  const lines = body.split(/\r?\n/).map((l) => l.trim())
  const facts = { master: lines.some((l) => l.startsWith('#EXT-X-STREAM-INF')) }
  const abs = (ref) => {
    try {
      return new URL(ref, baseUrl).href
    } catch {
      return null
    }
  }
  const drmLine = (l) => /KEYFORMAT="(com\.apple\.streamingkeydelivery|com\.microsoft\.playready|urn:uuid:[^"]+)"/i.test(l) && /METHOD=SAMPLE-AES/i.test(l)
  if (facts.master) {
    let maxHeight = 0
    let variants = 0
    const children = []
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      if (l.startsWith('#EXT-X-STREAM-INF')) {
        const res = /RESOLUTION=(\d+)x(\d+)/i.exec(l)
        if (res) maxHeight = Math.max(maxHeight, shortSide(Number(res[1]), Number(res[2])))
        variants++
        for (let j = i + 1; j < lines.length; j++) {
          if (!lines[j] || lines[j].startsWith('#')) continue
          const child = abs(lines[j])
          if (child) children.push(child)
          break
        }
      } else if (l.startsWith('#EXT-X-MEDIA') || l.startsWith('#EXT-X-I-FRAME-STREAM-INF')) {
        const uri = /URI="([^"]+)"/.exec(l)
        const child = uri && abs(uri[1])
        if (child) children.push(child)
      } else if (l.startsWith('#EXT-X-SESSION-KEY') && drmLine(l)) {
        facts.drm = true
      }
    }
    if (maxHeight) facts.height = maxHeight
    facts.variants = variants
    facts.children = children
  } else {
    let duration = 0
    for (const l of lines) {
      const m = /^#EXTINF:([\d.]+)/.exec(l)
      if (m) duration += Number(m[1])
      if (l.startsWith('#EXT-X-KEY') && drmLine(l)) facts.drm = true
    }
    if (duration > 0) facts.duration = Math.round(duration)
    facts.live = !lines.includes('#EXT-X-ENDLIST') && !lines.some((l) => /^#EXT-X-PLAYLIST-TYPE:VOD/i.test(l))
  }
  return facts
}

function isoDuration(s) {
  const m = /^P(?:(\d+(?:\.\d+)?)D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(s || '')
  if (!m) return undefined
  const [, d, h, min, sec] = m.map((x) => (x === undefined ? 0 : Number(x)))
  const total = d * 86400 + h * 3600 + min * 60 + sec
  return total > 0 ? Math.round(total) : undefined
}

export function parseDash(text) {
  const body = text || ''
  if (!/<MPD[\s>]/.test(body)) return null
  const facts = {}
  if (/<ContentProtection\b[^>]*schemeIdUri="urn:uuid:/i.test(body) && DRM_UUIDS.test(body)) facts.drm = true
  let maxHeight = 0
  for (const m of body.matchAll(/<Representation\b[^>]*>/g)) {
    const w = Number((/\swidth="(\d+)"/.exec(m[0]) || [])[1] || 0)
    const h = Number((/\sheight="(\d+)"/.exec(m[0]) || [])[1] || 0)
    maxHeight = Math.max(maxHeight, shortSide(w, h))
  }
  for (const m of body.matchAll(/<AdaptationSet\b[^>]*\smaxHeight="(\d+)"[^>]*>/g)) {
    maxHeight = Math.max(maxHeight, Number(m[1]))
  }
  if (maxHeight) facts.height = maxHeight
  const dur = /mediaPresentationDuration="([^"]+)"/.exec(body)
  if (dur) facts.duration = isoDuration(dur[1])
  facts.live = /<MPD\b[^>]*\stype="dynamic"/.test(body)
  return facts
}

async function readLimited(res, limit) {
  if (!res.body) return (await res.text()).slice(0, limit)
  const reader = res.body.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.length
    if (size >= limit) {
      reader.cancel().catch(() => {})
      break
    }
  }
  const all = new Uint8Array(Math.min(size, limit))
  let off = 0
  for (const c of chunks) {
    const part = c.subarray(0, Math.min(c.length, all.length - off))
    all.set(part, off)
    off += part.length
    if (off >= all.length) break
  }
  return new TextDecoder().decode(all)
}

/* ------------------------------------------------------------------------------------ */
/* Per-tab store                                                                          */
/* ------------------------------------------------------------------------------------ */

const tabs = new Map() // tabId → state
const loading = new Map() // tabId → Promise<state>
const requestHeaders = new Map() // requestId → {referer, origin, ua, range, at}
let onChange = () => {}
let seq = 0

function emptyState() {
  return { items: [], childKeys: new Set(), videoFrames: new Map(), inspected: 0, saveTimer: null }
}

function tabState(tabId) {
  const ready = tabs.get(tabId)
  if (ready) return Promise.resolve(ready)
  let p = loading.get(tabId)
  if (!p) {
    p = (async () => {
      const state = emptyState()
      try {
        const key = STORE_PREFIX + tabId
        const saved = (await chrome.storage.session.get(key))[key]
        if (saved && Array.isArray(saved.items)) {
          state.items = saved.items.filter((i) => i && typeof i.url === 'string')
          state.childKeys = new Set(Array.isArray(saved.childKeys) ? saved.childKeys : [])
          state.inspected = state.items.filter((i) => i.inspected).length
        }
      } catch {
        /* fresh state */
      }
      // a navigation may have created the state while we were loading
      const raced = tabs.get(tabId)
      if (raced) return raced
      tabs.set(tabId, state)
      return state
    })().finally(() => loading.delete(tabId))
    loading.set(tabId, p)
  }
  return p
}

function scheduleSave(tabId, state) {
  clearTimeout(state.saveTimer)
  state.saveTimer = setTimeout(() => {
    state.saveTimer = null
    chrome.storage.session
      .set({ [STORE_PREFIX + tabId]: { v: 1, items: state.items, childKeys: [...state.childKeys].slice(-500) } })
      .catch(() => {})
  }, SAVE_DELAY_MS)
}

function visibleItems(state) {
  return state.items.filter((i) => !i.hidden)
}

const KIND_RANK = { hls: 0, dash: 0, video: 1, audio: 2, other: 3 }

/** Current-page items first, best kinds first, biggest first. */
export function sortItems(items) {
  return [...items].sort(
    (a, b) =>
      (a.older ? 1 : 0) - (b.older ? 1 : 0) ||
      (KIND_RANK[a.kind] ?? 9) - (KIND_RANK[b.kind] ?? 9) ||
      (b.height || 0) - (a.height || 0) ||
      (b.size || 0) - (a.size || 0) ||
      a.ts - b.ts
  )
}

function badgeCount(state) {
  const sniffed = visibleItems(state).filter((i) => !i.older).length
  if (sniffed) return sniffed
  let videos = 0
  for (const n of state.videoFrames.values()) videos += n
  return videos
}

async function updateBadge(tabId, state) {
  const n = badgeCount(state)
  const text = n ? (n > 99 ? '99+' : String(n)) : ''
  try {
    await chrome.action.setBadgeText({ tabId, text })
    if (text) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR })
      if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ tabId, color: '#FFFFFF' })
    }
  } catch {
    /* tab closed */
  }
}

function changed(tabId, state) {
  scheduleSave(tabId, state)
  void updateBadge(tabId, state)
  try {
    onChange(tabId)
  } catch {
    /* listener bug must not break sniffing */
  }
}

function applyFacts(tabId, state, item, facts) {
  if (!facts) return
  if (facts.height) item.height = facts.height
  if (facts.duration) item.duration = facts.duration
  if (facts.variants) item.variants = facts.variants
  if (facts.drm) item.drm = true
  if (facts.live) item.live = true
  if (facts.master && Array.isArray(facts.children)) {
    for (const child of facts.children) state.childKeys.add(dedupeKey(child))
    for (const other of state.items) if (other !== item && state.childKeys.has(other.key)) other.hidden = true
  }
  changed(tabId, state)
}

/**
 * Whether the tab is in a private window (or gone). What such a page loads is asked for by that page
 * only: a request of the extension would come from the normal profile.
 */
async function isPrivateTab(tabId) {
  try {
    return (await chrome.tabs.get(tabId)).incognito === true
  } catch {
    return true
  }
}

/**
 * Reads a playlist once more to learn its resolution. Always without cookies: no click has happened, any
 * page can name any address here, and a request of the extension would carry even the SameSite=Strict
 * cookies that the browser itself never sends from another site.
 */
async function inspect(tabId, state, item) {
  if (item.inspected || state.inspected >= INSPECT_PER_TAB) return
  item.inspected = true
  state.inspected++
  if (await isPrivateTab(tabId)) return
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 5_000)
  try {
    // force-cache: the page just fetched this manifest, so it normally comes from the HTTP cache.
    const res = await fetch(item.url, { credentials: 'omit', cache: 'force-cache', referrerPolicy: 'no-referrer', signal: ctrl.signal })
    if (!res.ok) return
    const text = await readLimited(res, INSPECT_LIMIT_BYTES)
    const facts = item.kind === 'hls' ? parseHls(text, res.url || item.url) : parseDash(text)
    if (tabs.get(tabId) === state) applyFacts(tabId, state, item, facts)
  } catch {
    /* CORS, auth, timeout: keep the candidate without details */
  } finally {
    clearTimeout(timer)
  }
}

async function addCandidate(tabId, frameId, cand, headers, ts) {
  const state = await tabState(tabId)
  const key = dedupeKey(cand.url)
  const existing = state.items.find((i) => i.key === key)
  if (existing) {
    existing.url = cand.url // freshest tokens win
    existing.ts = ts
    existing.older = false
    if (cand.size && !existing.size) existing.size = cand.size
    if (headers && Object.keys(headers).length) existing.headers = headers
    changed(tabId, state)
    return
  }
  const item = { id: `m${Date.now().toString(36)}${(seq++).toString(36)}`, key, ...cand, frameId, ts }
  if (headers && Object.keys(headers).length) item.headers = headers
  if (state.childKeys.has(key)) item.hidden = true
  state.items.push(item)
  if (state.items.length > MAX_ITEMS) {
    const drop = state.items.find((i) => i.older) || state.items.find((i) => i.hidden) || state.items[0]
    state.items.splice(state.items.indexOf(drop), 1)
  }
  changed(tabId, state)
  if (item.kind === 'hls' || item.kind === 'dash') void inspect(tabId, state, item)
}

function resetTab(tabId, sinceTs) {
  const state = tabs.get(tabId) || emptyState()
  state.items = state.items.filter((i) => sinceTs !== undefined && i.ts >= sinceTs)
  state.childKeys = new Set()
  state.videoFrames = new Map()
  state.inspected = 0
  tabs.set(tabId, state)
  changed(tabId, state)
}

/* ------------------------------------------------------------------------------------ */
/* Public API                                                                             */
/* ------------------------------------------------------------------------------------ */

const FILTER = { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest', 'other', 'object'] }

/** Must run synchronously during service-worker start-up (MV3 event registration rule). */
/**
 * The options for reading request headers. Chrome shows Referer and Origin only with
 * 'extraHeaders' and lists it in OnSendHeadersOptions; Firefox shows them anyway and has no such
 * option: an unknown option makes addListener throw there, and the whole background would stop.
 */
export function sendHeadersOptions(webRequest) {
  const known = webRequest && webRequest.OnSendHeadersOptions
  // Listed (Chrome), or no list at all (try it; initSniffer falls back when it throws).
  return !known || known.EXTRA_HEADERS ? ['requestHeaders', 'extraHeaders'] : ['requestHeaders']
}

export function initSniffer(opts = {}) {
  if (opts.onChange) onChange = opts.onChange

  const onSendHeaders = (d) => {
    if (d.tabId < 0) return
    let referer
    let origin
    let ua
    let range
    for (const h of d.requestHeaders || []) {
      const n = h.name.toLowerCase()
      if (n === 'referer') referer = h.value
      else if (n === 'origin') origin = h.value
      else if (n === 'user-agent') ua = h.value
      else if (n === 'range') range = h.value
    }
    requestHeaders.set(d.requestId, { referer, origin, ua, range, at: d.timeStamp })
    if (requestHeaders.size > 600) {
      const cutoff = d.timeStamp - 60_000
      for (const [id, v] of requestHeaders) if (v.at < cutoff) requestHeaders.delete(id)
    }
  }
  const options = sendHeadersOptions(chrome.webRequest)
  try {
    chrome.webRequest.onSendHeaders.addListener(onSendHeaders, FILTER, options)
  } catch (e) {
    if (options.length === 1) throw e
    chrome.webRequest.onSendHeaders.addListener(onSendHeaders, FILTER, ['requestHeaders'])
  }

  chrome.webRequest.onResponseStarted.addListener(
    (d) => {
      const req = requestHeaders.get(d.requestId)
      requestHeaders.delete(d.requestId)
      if (d.tabId < 0 || d.documentLifecycle === 'prerender') return
      const cand = classify({ url: d.url, statusCode: d.statusCode, responseHeaders: d.responseHeaders, type: d.type, requestRange: req && req.range })
      if (!cand) return
      const headers = {}
      if (req && req.referer) headers.Referer = req.referer
      if (req && req.origin && req.origin !== 'null') headers.Origin = req.origin
      if (req && req.ua) headers['User-Agent'] = req.ua
      void addCandidate(d.tabId, d.frameId, cand, headers, d.timeStamp)
    },
    FILTER,
    ['responseHeaders']
  )

  chrome.webRequest.onErrorOccurred.addListener((d) => requestHeaders.delete(d.requestId), FILTER)

  chrome.webNavigation.onCommitted.addListener((d) => {
    if (d.documentLifecycle === 'prerender') return
    if (d.frameId === 0) {
      resetTab(d.tabId, d.timeStamp)
    } else {
      const state = tabs.get(d.tabId)
      if (state && state.videoFrames.delete(d.frameId)) changed(d.tabId, state)
    }
  })

  chrome.webNavigation.onHistoryStateUpdated.addListener(async (d) => {
    if (d.frameId !== 0) return
    const state = await tabState(d.tabId)
    // SPA navigation: keep what we saw, but it belongs to the previous "page" now.
    for (const i of state.items) if (i.ts < d.timeStamp) i.older = true
    changed(d.tabId, state)
  })

  chrome.tabs.onRemoved.addListener((tabId) => {
    const state = tabs.get(tabId)
    if (state) clearTimeout(state.saveTimer)
    tabs.delete(tabId)
    chrome.storage.session.remove(STORE_PREFIX + tabId).catch(() => {})
  })

  chrome.tabs.onReplaced.addListener((_added, removed) => {
    tabs.delete(removed)
    chrome.storage.session.remove(STORE_PREFIX + removed).catch(() => {})
  })
}

/** Media list for the popup (sorted, without hidden variant playlists). */
export async function listMedia(tabId) {
  const state = await tabState(tabId)
  return sortItems(visibleItems(state))
}

/** Candidates for a probe request, same frame first. */
export async function candidatesFor(tabId, frameId, { sameFrameOnly = false, limit = 20 } = {}) {
  const state = await tabState(tabId)
  let items = visibleItems(state).filter((i) => !i.older)
  if (sameFrameOnly && frameId !== undefined) {
    const own = items.filter((i) => i.frameId === frameId)
    if (own.length) items = own
  }
  const sorted = sortItems(items).sort((a, b) => (a.frameId === frameId ? 0 : 1) - (b.frameId === frameId ? 0 : 1))
  return sorted.slice(0, limit).map(toCandidate)
}

export function toCandidate(i) {
  const c = { url: i.url, kind: i.kind }
  if (i.mime) c.mime = i.mime
  if (i.size) c.size = i.size
  if (i.width) c.width = i.width
  if (i.height) c.height = i.height
  if (i.label) c.label = i.label
  if (i.headers && Object.keys(i.headers).length) c.headers = { ...i.headers }
  return c
}

export async function findMedia(tabId, id) {
  const state = await tabState(tabId)
  return state.items.find((i) => i.id === id) || null
}

/**
 * The request headers (Referer / Origin / User-Agent) the browser sent when this tab loaded
 * `url`, if it was sniffed — hot-link protected CDNs refuse the same URL without them.
 */
export async function headersFor(tabId, url) {
  if (!Number.isInteger(tabId) || tabId < 0 || typeof url !== 'string') return null
  const state = await tabState(tabId)
  const key = dedupeKey(url)
  const item = state.items.find((i) => i.key === key && i.headers && Object.keys(i.headers).length)
  return item ? { ...item.headers } : null
}

const finite = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0)

/**
 * A frame's content script reports its video-element count (badge fallback when nothing was
 * sniffed) and the real dimensions/duration of directly played files (labels for the popup).
 */
export async function setVideoCount(tabId, frameId, count, sources) {
  const state = await tabState(tabId)
  let dirty = false
  const n = Math.max(0, Math.min(99, Number(count) || 0))
  if ((state.videoFrames.get(frameId) || 0) !== n) {
    if (n) state.videoFrames.set(frameId, n)
    else state.videoFrames.delete(frameId)
    dirty = true
  }
  if (Array.isArray(sources)) {
    for (const s of sources.slice(0, 10)) {
      if (!s || typeof s.url !== 'string') continue
      const item = state.items.find((i) => i.key === dedupeKey(s.url))
      if (!item) continue
      const h = shortSide(finite(s.width), finite(s.height))
      if (h && item.height !== h) {
        item.height = h
        dirty = true
      }
      const d = Math.round(finite(s.duration))
      if (d && item.duration !== d) {
        item.duration = d
        dirty = true
      }
    }
  }
  if (dirty) changed(tabId, state)
}

export async function refreshBadge(tabId) {
  await updateBadge(tabId, await tabState(tabId))
}
