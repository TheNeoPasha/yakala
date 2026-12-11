/*
 * Yakala — small pure helpers shared by the service worker, the content scripts and the popup.
 * Same loading model as i18n.js: no exports, attaches itself to globalThis.YakalaUtil.
 */
;(() => {

  /** The locale of a language of the app (src/shared/languages.ts); Turkish for anything else. */
  const LOCALES = { tr: 'tr-TR', en: 'en-US', de: 'de-DE', es: 'es-ES', id: 'id-ID', it: 'it-IT', 'pt-BR': 'pt-BR', ru: 'ru-RU' }
  const locale = (lang) => (Object.prototype.hasOwnProperty.call(LOCALES, lang) ? LOCALES[lang] : 'tr-TR')
  /** Russian browsers and Windows write the units in Cyrillic, as the app does. */
  const UNITS = { ru: ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'] }
  const formatters = new Map()
  function nf(lang, digits) {
    const key = `${lang}:${digits}`
    let f = formatters.get(key)
    if (!f) {
      f = new Intl.NumberFormat(locale(lang), { maximumFractionDigits: digits, minimumFractionDigits: 0 })
      formatters.set(key, f)
    }
    return f
  }

  /** 1288490188 → "1,2 GB" (tr) / "1.2 GB" (en). Binary units, like Windows Explorer. */
  function formatBytes(n, lang) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return ''
    const units = (Object.prototype.hasOwnProperty.call(UNITS, lang) && UNITS[lang]) || ['B', 'KB', 'MB', 'GB', 'TB']
    let v = n
    let i = 0
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024
      i++
    }
    const digits = i === 0 || v >= 100 ? 0 : 1
    return `${nf(lang, digits).format(v)} ${units[i]}`
  }

  function formatSpeed(bytesPerSec, lang, perSecond) {
    const s = formatBytes(bytesPerSec, lang)
    return s ? `${s}${perSecond}` : ''
  }

  /** 225 → "3:45", 3723 → "1:02:03". */
  function formatDuration(sec) {
    if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return ''
    const s = Math.round(sec)
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const r = s % 60
    const mm = h ? String(m).padStart(2, '0') : String(m)
    return `${h ? `${h}:` : ''}${mm}:${String(r).padStart(2, '0')}`
  }

  /** 45.7 → "%45" (tr), "45%" (en), "45 %" (de): where each language puts the sign. */
  function formatPercent(p, lang) {
    if (typeof p !== 'number' || !Number.isFinite(p)) return ''
    const v = Math.max(0, Math.min(100, p))
    return new Intl.NumberFormat(locale(lang), { style: 'percent', maximumFractionDigits: 0 }).format(Math.floor(v) / 100)
  }

  function isHttpUrl(value) {
    if (typeof value !== 'string' || value.length > 16384) return false
    try {
      const u = new URL(value)
      return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname
    } catch {
      return false
    }
  }

  const httpOnly = (value) => (isHttpUrl(value) ? value : undefined)

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '')
    } catch {
      return ''
    }
  }

  /** Lower-case extension of the URL path ("" when none). */
  function extOf(url) {
    try {
      const m = /\.([a-z0-9]{2,5})$/i.exec(new URL(url).pathname)
      return m ? m[1].toLowerCase() : ''
    } catch {
      return ''
    }
  }

  /** Last path segment, percent-decoded ("" when none). */
  function fileNameOf(url) {
    try {
      const seg = new URL(url).pathname.split('/').filter(Boolean).pop() || ''
      try {
        return decodeURIComponent(seg)
      } catch {
        return seg
      }
    } catch {
      return ''
    }
  }

  /** Short type badge for a sniffed media candidate: HLS / DASH / MP4 / WEBM / MP3 … */
  /** `words`: { audio, video } in the extension's language, for a file that shows neither its type nor its extension. */
  function mediaBadge(c, words) {
    if (!c) return ''
    if (c.kind === 'hls') return 'HLS'
    if (c.kind === 'dash') return 'DASH'
    const ext = c.ext || extOf(c.url)
    if (ext) return ext.toUpperCase()
    const mime = (c.mime || '').split('/')[1] || ''
    if (mime) return mime.replace(/^x-/, '').toUpperCase().slice(0, 5)
    return c.kind === 'audio' ? (words && words.audio) || 'AUDIO' : (words && words.video) || 'VIDEO'
  }

  /** "1080p" from a height (the short side for vertical videos is passed in by the caller). */
  function heightLabel(h) {
    if (!h) return ''
    if (h >= 4320) return '8K'
    if (h >= 2160) return '4K'
    return `${h}p`
  }

  function truncate(s, max) {
    if (typeof s !== 'string') return ''
    if (s.length <= max) return s
    let cut = max - 1
    const code = s.charCodeAt(cut - 1)
    if (code >= 0xd800 && code <= 0xdbff) cut -= 1
    return `${s.slice(0, cut)}…`
  }

  /** Collapses whitespace/control characters in titles. */
  function cleanText(s, max = 300) {
    if (typeof s !== 'string') return ''
    // eslint-disable-next-line no-control-regex
    return truncate(s.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim(), max)
  }

  /* ------------------------------ remembered places of the "İndir" pill ------------------------------ */

  /*
   * chrome.storage.local "buttonSpots": { [host]: spot, '*': spot } — where the user dropped the
   * pill, per site, plus '*' for the latest drop on any site (used where a site has no own entry).
   * spot = { anchor: 'video' | 'page', corner: 'tl' | 'tr' | 'bl' | 'br', dx, dy }: the pill's
   * centre in CSS px, measured from that corner of the video (or of the viewport).
   * chrome.storage hands object keys back sorted by name, so the order of the drops is lost: each
   * spot also carries a drop counter `n`, only to know which sites are the oldest.
   */
  const SPOT_MAX_OFFSET = 5000
  const SPOT_MAX_HOSTS = 200
  const SPOT_ANY_SITE = '*'
  const SPOT_CORNERS = ['tl', 'tr', 'bl', 'br']

  const isPlainObject = (v) => Object.prototype.toString.call(v) === '[object Object]'
  const isOffset = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= SPOT_MAX_OFFSET
  const isSpotKey = (k) => typeof k === 'string' && k.length > 0 && k.length <= 255

  /** A valid spot (a fresh object with the known fields only), or null: storage may hold anything. */
  function cleanSpot(raw) {
    if (!isPlainObject(raw)) return null
    if (raw.anchor !== 'video' && raw.anchor !== 'page') return null
    if (!SPOT_CORNERS.includes(raw.corner)) return null
    if (!isOffset(raw.dx) || !isOffset(raw.dy)) return null
    return { anchor: raw.anchor, corner: raw.corner, dx: raw.dx, dy: raw.dy, n: Number.isSafeInteger(raw.n) && raw.n > 0 ? raw.n : 0 }
  }

  /**
   * The stored map with everything invalid left out. No prototype: a host may be called
   * "constructor" or "__proto__", and must neither find nor change anything inherited.
   */
  function cleanSpots(raw) {
    const out = Object.create(null)
    if (!isPlainObject(raw)) return out
    for (const key of Object.keys(raw)) {
      const spot = isSpotKey(key) ? cleanSpot(raw[key]) : null
      if (spot) out[key] = spot
    }
    return out
  }

  /** The spot for a site: its own, else the latest drop anywhere, else null (automatic placement). */
  function spotFor(spots, host) {
    const own = (key) => (spots && isSpotKey(key) && Object.hasOwn(spots, key) ? spots[key] : null)
    return own(host) || own(SPOT_ANY_SITE) || null
  }

  /**
   * The map to store after a drop on `host`: that site and '*' get the spot; beyond 200 sites the
   * oldest drops go. Without a host (a sandboxed frame has no site name) only '*' is written.
   */
  function withSpot(raw, host, spot) {
    const out = cleanSpots(raw)
    const next = cleanSpot(spot)
    if (next) {
      next.n = 1 + Object.keys(out).reduce((max, key) => Math.max(max, out[key].n), 0)
      if (isSpotKey(host) && host !== SPOT_ANY_SITE) out[host] = next
      out[SPOT_ANY_SITE] = { ...next }
      const hosts = Object.keys(out).filter((key) => key !== SPOT_ANY_SITE)
      hosts.sort((a, b) => out[a].n - out[b].n)
      for (const key of hosts.slice(0, Math.max(0, hosts.length - SPOT_MAX_HOSTS))) delete out[key]
    }
    return { ...out }
  }

  /* ------------------------------ browser differences ------------------------------ */

  /**
   * Firefox and its forks (LibreWolf, Waterfox, Zen, Floorp): every Gecko browser keeps the
   * "Firefox/<n>" token in its user agent. The same files run in Chromium and in Gecko; only a
   * few behaviours differ, and they are chosen by this or by feature detection.
   */
  const isFirefox = (() => {
    try {
      return typeof navigator !== 'undefined' && /\bFirefox\/\d/.test(navigator.userAgent || '')
    } catch {
      return false
    }
  })()

  /**
   * The page's shadow root on `el`, open or closed (content scripts may look into both): Chrome
   * offers chrome.dom.openOrClosedShadowRoot(), Firefox the element's openOrClosedShadowRoot.
   */
  function shadowRootOf(el) {
    try {
      if (!el) return null
      if (el.shadowRoot) return el.shadowRoot
      const dom = globalThis.chrome && globalThis.chrome.dom
      if (dom && typeof dom.openOrClosedShadowRoot === 'function') return dom.openOrClosedShadowRoot(el) || null
      return el.openOrClosedShadowRoot || null
    } catch {
      return null
    }
  }

  globalThis.YakalaUtil = Object.freeze({
    isFirefox,
    shadowRootOf,
    formatBytes,
    formatSpeed,
    formatDuration,
    formatPercent,
    isHttpUrl,
    httpOnly,
    hostOf,
    extOf,
    fileNameOf,
    mediaBadge,
    heightLabel,
    truncate,
    cleanText,
    cleanSpot,
    cleanSpots,
    spotFor,
    withSpot
  })
})()
