/*
 * Yakala — turns what the page knows (a "context" from a content script or the popup) into
 * ProbeRequest / DownloadRequest bodies for the app. This is the only place that reads cookies,
 * and it only runs when the user clicked something. Cookies are never stored by the extension.
 */
import { candidatesFor, headersFor, toCandidate } from './sniff.js'

const U = globalThis.YakalaUtil
const MAX_COOKIES = 300
const MAX_COOKIE_URLS = 6

const num = (v, max) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined)
const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : undefined)

/** Validates a context coming from a content script (pages are untrusted territory). */
export function sanitizeCtx(raw) {
  if (!raw || typeof raw !== 'object') return null
  const url = U.httpOnly(raw.url)
  if (!url) return null
  const ctx = { url, isTop: raw.isTop === true }
  const frameUrl = U.httpOnly(raw.frameUrl)
  const titleHint = U.cleanText(str(raw.titleHint, 5000) || '', 300)
  const mediaSrc = U.httpOnly(raw.mediaSrc)
  const poster = U.httpOnly(raw.poster)
  if (frameUrl) ctx.frameUrl = frameUrl
  if (titleHint) ctx.titleHint = titleHint
  if (mediaSrc) ctx.mediaSrc = mediaSrc
  if (poster) ctx.poster = poster
  const width = num(raw.width, 100_000)
  const height = num(raw.height, 100_000)
  const duration = num(raw.duration, 1e8)
  if (width) ctx.width = Math.round(width)
  if (height) ctx.height = Math.round(height)
  if (duration) ctx.duration = duration
  if (raw.drm === true) ctx.drm = true
  if (typeof raw.how === 'string' && /^[a-z]{1,12}$/.test(raw.how)) ctx.how = raw.how
  return ctx
}

/**
 * The cookie store the tab uses: Firefox names it on the tab (a container such as
 * "firefox-container-1", or the private store), Chrome only has the incognito one to look up.
 */
export async function cookieStoreFor(tab) {
  if (tab && typeof tab.cookieStoreId === 'string' && tab.cookieStoreId) return tab.cookieStoreId
  if (!tab || !tab.incognito) return undefined
  try {
    const stores = await chrome.cookies.getAllCookieStores()
    const store = stores.find((s) => s.tabIds.includes(tab.id))
    return store ? store.id : undefined
  } catch {
    return undefined
  }
}

/** "https://example.com": the top-level site a Firefox cookie partition is keyed by. */
function topLevelSite(url) {
  try {
    return `${new URL(url).protocol}//${siteOf(url)}`
  } catch {
    return ''
  }
}

/**
 * cookies.getAll that copes with Firefox's first-party isolation (Tor Browser, Mullvad Browser, or
 * the privacy.firstparty.isolate setting): there a lookup without firstPartyDomain is refused, so it
 * is asked again for the page's own site. Any other failure: no cookies.
 */
async function getAllCookies(details, topUrl) {
  try {
    return await chrome.cookies.getAll(details)
  } catch (e) {
    if (!/firstPartyDomain/i.test(String((e && e.message) || e)) || !U.isHttpUrl(topUrl)) return []
    try {
      return await chrome.cookies.getAll({ ...details, firstPartyDomain: siteOf(topUrl) })
    } catch {
      return []
    }
  }
}

function toRecord(c) {
  const r = {
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path || '/',
    secure: !!c.secure,
    httpOnly: !!c.httpOnly,
    hostOnly: !!c.hostOnly
  }
  if (!c.session && typeof c.expirationDate === 'number') r.expirationDate = c.expirationDate
  if (c.sameSite) r.sameSite = c.sameSite
  return r
}

const GENERIC_SECOND_LEVEL = /^(com|net|org|gov|edu|co|ac|or|ne|go|gen|bel|biz|info|k12|av|dr|pol|tsk|bbs|name|nom|ltd|plc|me|mil|sch|res|web|tv)$/

/**
 * Registrable domain ("site") of a URL, close enough for SameSite decisions without the Public
 * Suffix List: the last two labels, three under a two-letter country code with a generic second
 * level (trt.com.tr, bbc.co.uk). IP addresses and single-label hosts stay as they are.
 */
export function siteOf(url) {
  let host
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return ''
  }
  if (!host.includes('.') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) return host
  const labels = host.split('.')
  const n = labels.length >= 3 && labels[labels.length - 1].length === 2 && GENERIC_SECOND_LEVEL.test(labels[labels.length - 2]) ? 3 : 2
  return labels.slice(-n).join('.')
}

/**
 * Cookies the browser would send to these URLs (deduped by domain/path/name). With `topUrl` (the
 * page the user clicked on), a URL of another site gets no SameSite=Strict cookies — a page can
 * point its <video> anywhere, and the browser itself never sends Strict cookies on a cross-site
 * request or link click. Lax/None ones still go, exactly as a click on a link would send them.
 * `strict` false: the page is not known, so it may be one of another site.
 * `partitions` (Firefox): a URL of another site also gets its cookies of the page's partition.
 */
export async function collectCookies(urls, tab, { topUrl, strict = true, partitions = U.isFirefox } = {}) {
  const storeId = await cookieStoreFor(tab)
  // A private window whose own cookies cannot be found gets none: the lookup without a store would
  // answer with the normal profile's.
  if (tab && tab.incognito && !storeId) return []
  const unique = [...new Set(urls.filter((u) => U.isHttpUrl(u)))].slice(0, MAX_COOKIE_URLS)
  const topSite = U.isHttpUrl(topUrl) ? siteOf(topUrl) : ''
  const out = new Map()
  for (const url of unique) {
    const crossSite = !!topSite && siteOf(url) !== topSite
    const details = storeId ? { url, storeId } : { url }
    const lists = [await getAllCookies(details, topUrl)]
    // Firefox keeps an embedded player's own cookies in a partition of the page's site (Total Cookie
    // Protection): what the browser sends that frame is in there. Only that partition, never all of them.
    if (crossSite && partitions) lists.push(await getAllCookies({ ...details, partitionKey: { topLevelSite: topLevelSite(topUrl) } }, topUrl))
    for (const list of lists) {
      for (const c of Array.isArray(list) ? list : []) {
        if ((crossSite || !strict) && c.sameSite === 'strict') continue
        const key = `${c.domain}\t${c.path}\t${c.name}`
        if (!out.has(key)) out.set(key, toRecord(c))
      }
    }
    if (out.size >= MAX_COOKIES) break
  }
  return [...out.values()].slice(0, MAX_COOKIES)
}

function guessKind(url) {
  const ext = U.extOf(url)
  if (ext === 'm3u8') return 'hls'
  if (ext === 'mpd') return 'dash'
  if (['mp3', 'm4a', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba'].includes(ext)) return 'audio'
  return 'video'
}

const pageUrlOf = (tab, ctx) => U.httpOnly(tab && tab.url) || (ctx && ctx.frameUrl) || undefined

function titleFor(ctx, tab) {
  const tabTitle = U.cleanText((tab && tab.title) || '', 300)
  if (ctx.isTop) return ctx.titleHint || tabTitle || undefined
  // An embedded player's own title is often generic; the tab title describes the page better.
  return tabTitle || ctx.titleHint || undefined
}

/**
 * ProbeRequest for a context. `extra.media` is a sniffed item picked in the popup;
 * `sameFrameOnly` keeps candidates to the frame the click came from (ads live in other frames).
 */
export async function buildProbeRequest(ctx, tab, frameId, extra = {}) {
  const pageUrl = pageUrlOf(tab, ctx)
  let candidates = []
  if (extra.media) candidates = [toCandidate(extra.media)]
  else if (tab && tab.id !== undefined) candidates = await candidatesFor(tab.id, frameId, { sameFrameOnly: !!extra.sameFrameOnly })
  if (ctx.mediaSrc && !candidates.some((c) => c.url === ctx.mediaSrc)) {
    const own = { url: ctx.mediaSrc, kind: guessKind(ctx.mediaSrc) }
    if (ctx.width) own.width = ctx.width
    if (ctx.height) own.height = ctx.height
    if (ctx.frameUrl) own.headers = { Referer: ctx.frameUrl }
    candidates.unshift(own)
  }
  const request = { url: ctx.url }
  if (pageUrl) request.pageUrl = pageUrl
  const titleHint = titleFor(ctx, tab)
  if (titleHint) request.titleHint = titleHint
  if (extra.media && extra.media.headers) request.headers = { ...extra.media.headers }
  else if (tab && tab.id !== undefined) {
    // Probing the very stream the page plays (a direct <video src>): send the headers the browser
    // used for it, or the app's first request already fails on hot-link protected CDNs.
    const sniffed = await headersFor(tab.id, ctx.url)
    if (sniffed) request.headers = sniffed
  }
  if (candidates.length) request.candidates = candidates.slice(0, 20)
  const cookies = await collectCookies([ctx.url, pageUrl, ...candidates.slice(0, 3).map((c) => c.url)], tab, { topUrl: pageUrl })
  if (cookies.length) request.cookies = cookies
  if (extra.noPlaylist === true) request.noPlaylist = true
  return request
}

function cleanHeaders(raw) {
  if (!raw || typeof raw !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(raw).slice(0, 30)) {
    if (/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/.test(k) && typeof v === 'string' && v.length <= 4096 && !/[\r\n\0]/.test(v)) out[k] = v
  }
  return out
}

/** Later sources win, case-insensitively ("referer" from one source replaces "Referer" from another). */
function mergeHeaders(...sources) {
  const out = {}
  const names = new Map()
  for (const src of sources) {
    for (const [k, v] of Object.entries(cleanHeaders(src))) {
      const prev = names.get(k.toLowerCase())
      if (prev !== undefined && prev !== k) delete out[prev]
      names.set(k.toLowerCase(), k)
      out[k] = v
    }
  }
  return out
}

/**
 * Completes a download request built by the page/popup from a probe result: adds the page URL,
 * a Referer when the result carried none, and the cookies for the media and the page.
 */
export async function buildDownloadRequest(partial, tab, ctx = {}, extra = {}) {
  if (!partial || typeof partial !== 'object') throw Object.assign(new Error('bad request'), { code: 'invalid-url' })
  const url = U.httpOnly(partial.url)
  if (!url) throw Object.assign(new Error('bad url'), { code: 'invalid-url' })
  const req = { url, source: 'extension' }
  if (partial.kind === 'media' || partial.kind === 'file') req.kind = partial.kind
  const finalUrl = req.kind === 'file' ? U.httpOnly(partial.finalUrl) : undefined
  if (finalUrl) req.finalUrl = finalUrl
  const qualityId = str(partial.qualityId, 200)
  const formatSelector = str(partial.formatSelector, 1000)
  if (qualityId) req.qualityId = qualityId
  if (formatSelector) req.formatSelector = formatSelector
  const title = U.cleanText(str(partial.title, 5000) || '', 500)
  if (title) req.title = title
  const thumbnail = U.httpOnly(partial.thumbnail)
  if (thumbnail) req.thumbnail = thumbnail
  const site = U.cleanText(str(partial.site, 500) || '', 100)
  if (site) req.site = site
  const duration = num(partial.duration, 1e8)
  if (duration) req.duration = duration
  const qualityLabel = U.cleanText(str(partial.qualityLabel, 200) || '', 60)
  if (qualityLabel) req.qualityLabel = qualityLabel
  const qualityDetail = U.cleanText(str(partial.qualityDetail, 400) || '', 120)
  if (qualityDetail) req.qualityDetail = qualityDetail
  const expectedSize = num(partial.expectedSize, Number.MAX_SAFE_INTEGER)
  if (expectedSize) req.expectedSize = expectedSize
  const filename = U.cleanText(str(partial.filename, 1000) || '', 200)
  if (filename) req.filename = filename
  if (typeof partial.noPlaylist === 'boolean') req.noPlaylist = partial.noPlaylist

  const pageUrl = pageUrlOf(tab, ctx)
  if (pageUrl) req.pageUrl = pageUrl
  // What the browser itself sent for this stream (picked in the popup, or sniffed on the page),
  // then what the probe result says the download needs.
  const sniffed = extra.media ? extra.media.headers : tab && tab.id !== undefined ? await headersFor(tab.id, url) : null
  const headers = mergeHeaders(sniffed, partial.headers)
  if (pageUrl && !Object.keys(headers).some((k) => k.toLowerCase() === 'referer')) headers.Referer = pageUrl
  if (Object.keys(headers).length) req.headers = headers
  const cookies = await collectCookies([url, finalUrl, pageUrl], tab, { topUrl: pageUrl })
  if (cookies.length) req.cookies = cookies
  return req
}
