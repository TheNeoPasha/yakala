/*
 * Yakala — the quality menu, shared by the in-page panel (inside a closed Shadow DOM) and the
 * popup. Plain DOM building (no innerHTML: Trusted-Types pages such as YouTube would throw) and
 * one CSS string that both hosts adopt as a constructable stylesheet (immune to page CSP).
 *
 * render(container, state, opts) — state.view ∈ loading | result | error | offline | launching |
 * launch-failed | success | pair (state.pair: the pairing state of lib/pairing.js, Firefox).
 * opts: { onAction(action), lang, compact }.
 */
;(() => {
  const I18N = globalThis.YakalaI18n
  const U = globalThis.YakalaUtil
  const t = (k, v) => I18N.t(k, v)
  const SVG_NS = 'http://www.w3.org/2000/svg'

  /* -------------------------------- DOM helpers -------------------------------- */

  function h(tag, props, ...children) {
    const el = document.createElement(tag)
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null || v === false) continue
        if (k === 'class') el.className = v
        else if (k === 'text') el.textContent = v
        else if (k === 'style') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val)
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v)
        else if (k === 'dataset') for (const [dk, dv] of Object.entries(v)) el.dataset[dk] = dv
        else el.setAttribute(k, v === true ? '' : String(v))
      }
    }
    for (const c of children.flat()) {
      if (c === undefined || c === null || c === false) continue
      el.append(c instanceof Node ? c : document.createTextNode(String(c)))
    }
    return el
  }

  // Icon paths adapted from Lucide (https://lucide.dev, ISC) and Feather (MIT); see ../THIRD-PARTY-NOTICES.txt
  const ICONS = {
    download: ['M12 3v12', 'm7 10 5 5 5-5', 'M5 21h14'],
    check: ['M20 6 9 17l-5-5'],
    external: ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
    alert: ['M12 8v5', 'M12 16.5h.01', 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z'],
    lock: ['M7 11V7a5 5 0 0 1 10 0v4', 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z'],
    power: ['M12 2v10', 'M18.4 6.6a9 9 0 1 1-12.8 0'],
    music: ['M9 18V5l12-2v13', 'M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z', 'M21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'],
    play: ['M7 4.5v15a1 1 0 0 0 1.5.9l12-7.5a1 1 0 0 0 0-1.8l-12-7.5A1 1 0 0 0 7 4.5Z'],
    list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
    file: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z', 'M14 2v6h6'],
    x: ['M18 6 6 18', 'm6 6 12 12'],
    refresh: ['M21 12a9 9 0 1 1-2.6-6.4L21 8', 'M21 3v5h-5'],
    wifiOff: ['m2 2 20 20', 'M8.5 16.5a5 5 0 0 1 7 0', 'M2 8.8a15 15 0 0 1 4.2-2.6', 'M10.7 5.1A15 15 0 0 1 22 8.8', 'M5 12.9a10 10 0 0 1 5.2-2.8', 'M16.8 10.7a10 10 0 0 1 2.2 2.2', 'M12 20h.01'],
    user: ['M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z'],
    globe: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M2 12h20', 'M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20Z'],
    clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 6v6l4 2'],
    search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Z', 'm21 21-4.3-4.3'],
    reload: ['M3 12a9 9 0 0 1 15.4-6.4L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-15.4 6.4L3 16', 'M8 16H3v5'],
    sparkle: ['M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z'],
    chevronLeft: ['m15 18-6-6 6-6'],
    link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
    grip: ['M9 5h.01', 'M9 12h.01', 'M9 19h.01', 'M15 5h.01', 'M15 12h.01', 'M15 19h.01'],
    radio: ['M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z', 'M16.2 7.8a6 6 0 0 1 0 8.4', 'M7.8 16.2a6 6 0 0 1 0-8.4', 'M19.1 4.9a10 10 0 0 1 0 14.2', 'M4.9 19.1a10 10 0 0 1 0-14.2']
  }

  function icon(name, size = 16, strokeWidth = 2) {
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('width', String(size))
    svg.setAttribute('height', String(size))
    svg.setAttribute('fill', name === 'play' ? 'currentColor' : 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', String(strokeWidth))
    svg.setAttribute('stroke-linecap', 'round')
    svg.setAttribute('stroke-linejoin', 'round')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('focusable', 'false')
    for (const d of ICONS[name] || []) {
      const p = document.createElementNS(SVG_NS, 'path')
      p.setAttribute('d', d)
      svg.append(p)
    }
    return svg
  }

  let logoSeq = 0
  /** The Yakala app icon (resources/icon.svg) as inline SVG. */
  function logo(size = 18) {
    const id = `ykg${++logoSeq}${Math.random().toString(36).slice(2, 6)}`
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('viewBox', '0 0 512 512')
    svg.setAttribute('width', String(size))
    svg.setAttribute('height', String(size))
    svg.setAttribute('aria-hidden', 'true')
    const defs = document.createElementNS(SVG_NS, 'defs')
    const grad = document.createElementNS(SVG_NS, 'linearGradient')
    grad.setAttribute('id', id)
    grad.setAttribute('x1', '64')
    grad.setAttribute('y1', '32')
    grad.setAttribute('x2', '448')
    grad.setAttribute('y2', '480')
    grad.setAttribute('gradientUnits', 'userSpaceOnUse')
    for (const [off, color] of [
      ['0', '#8F72FF'],
      ['0.55', '#7547FF'],
      ['1', '#FF4F9A']
    ]) {
      const s = document.createElementNS(SVG_NS, 'stop')
      s.setAttribute('offset', off)
      s.setAttribute('stop-color', color)
      grad.append(s)
    }
    defs.append(grad)
    svg.append(defs)
    const rect = document.createElementNS(SVG_NS, 'rect')
    for (const [k, v] of Object.entries({ x: 24, y: 24, width: 464, height: 464, rx: 120, fill: `url(#${id})` })) rect.setAttribute(k, String(v))
    const tri = document.createElementNS(SVG_NS, 'path')
    tri.setAttribute('d', 'M168 150 L344 150 L256 296 Z')
    tri.setAttribute('fill', '#fff')
    tri.setAttribute('stroke', '#fff')
    tri.setAttribute('stroke-width', '44')
    tri.setAttribute('stroke-linejoin', 'round')
    const bar = document.createElementNS(SVG_NS, 'rect')
    for (const [k, v] of Object.entries({ x: 148, y: 352, width: 216, height: 44, rx: 22, fill: '#fff' })) bar.setAttribute(k, String(v))
    svg.append(rect, tri, bar)
    return svg
  }

  /* -------------------------------- model helpers -------------------------------- */

  const GENERIC_NAME = /^(video|videos|file|media|movie|clip|stream|master|index|playlist|download|output|source|default|v|vid|hd|sd|play|watch)?[\W_\d]*$/i

  function isGenericName(filename) {
    const base = String(filename || '').replace(/\.[a-z0-9]{1,5}$/i, '')
    return base.length <= 2 || GENERIC_NAME.test(base) || /^[a-f0-9-]{16,}$/i.test(base)
  }

  function mediaOf(result) {
    if (!result) return null
    if (result.type === 'video') return result.info
    if (result.type === 'playlist') return result.video || null
    return null
  }

  /** Partial DownloadRequest for a choice (the service worker adds page URL, Referer and cookies). */
  function requestFor(result, option, ctx) {
    if (result.type === 'file') {
      const f = result.file
      const generic = isGenericName(f.filename)
      const req = { url: f.finalUrl || f.url, kind: 'file', qualityId: 'file' }
      const title = generic && ctx && ctx.titleHint ? ctx.titleHint : f.filename
      if (title) req.title = title
      if (generic && ctx && ctx.titleHint) req.filename = ctx.titleHint
      if (f.size) req.expectedSize = f.size
      // Referer/Origin a sniffed stream needs (FileInfo.headers): the download must send them too.
      if (f.headers && typeof f.headers === 'object') req.headers = { ...f.headers }
      // the <video>'s poster: the app's list shows a picture instead of a generic file icon
      if (ctx && U.isHttpUrl(ctx.poster)) req.thumbnail = ctx.poster
      return req
    }
    const info = mediaOf(result)
    const req = { url: info.url || (ctx && ctx.url), kind: 'media', noPlaylist: true }
    const o = option || { id: 'best', label: '' }
    req.qualityId = o.id
    if (o.formatSelector) req.formatSelector = o.formatSelector
    if (o.label) req.qualityLabel = o.label
    if (o.detail) req.qualityDetail = o.detail
    if (o.filesize) req.expectedSize = o.filesize
    if (info.title) req.title = info.title
    // sniffed HLS/DASH streams have no thumbnail of their own: the page's poster stands in
    if (info.thumbnail) req.thumbnail = info.thumbnail
    else if (ctx && U.isHttpUrl(ctx.poster)) req.thumbnail = ctx.poster
    if (info.site) req.site = info.site
    if (info.duration) req.duration = info.duration
    if (info.headers) req.headers = { ...info.headers }
    return req
  }

  /**
   * Resolution of a direct-file result when it is exactly what the page's <video> plays (the
   * browser decoded it, so videoWidth/videoHeight are real). 0 when unknown.
   */
  function knownHeight(result, ctx) {
    if (!result || result.type !== 'file' || !ctx || !ctx.mediaSrc || !ctx.width || !ctx.height) return 0
    const f = result.file
    if (f.url !== ctx.mediaSrc && f.finalUrl !== ctx.mediaSrc) return 0
    return Math.min(ctx.width, ctx.height)
  }

  function sizeText(o, lang) {
    if (!o.filesize) return ''
    return `${o.filesizeApprox ? '~' : ''}${U.formatBytes(o.filesize, lang)}`
  }

  function detailText(o) {
    const parts = []
    if (o.detail) parts.push(o.detail)
    const ext = (o.ext || '').toUpperCase()
    if (ext && !(o.detail || '').toUpperCase().includes(ext)) parts.push(ext)
    return parts.join(' · ')
  }

  /* -------------------------------- building blocks -------------------------------- */

  function header({ title, thumbnail, site, duration, live, lossless }, lang) {
    const thumbBox = h('div', { class: 'ykm-thumb' }, h('span', { class: 'ykm-thumb-glyph' }, icon('play', 14)))
    if (thumbnail && U.isHttpUrl(thumbnail)) {
      const img = h('img', { alt: '', referrerpolicy: 'no-referrer', decoding: 'async', draggable: 'false' })
      img.addEventListener('load', () => thumbBox.classList.add('ykm-thumb-ok'))
      img.addEventListener('error', () => img.remove())
      img.src = thumbnail
      thumbBox.append(img)
    }
    const dur = U.formatDuration(duration)
    if (dur) thumbBox.append(h('span', { class: 'ykm-dur' }, dur))
    const meta = h('div', { class: 'ykm-meta' })
    const bits = [site].filter(Boolean)
    meta.append(bits.join(' · '))
    if (live) meta.append(h('span', { class: 'ykm-chip ykm-chip-live' }, h('i', { class: 'ykm-live-dot' }), t('badgeLive')))
    if (lossless) {
      meta.append(
        h('span', { class: 'ykm-chip ykm-chip-lossless', title: lang === 'en' ? 'Original video and audio, saved without re-encoding.' : 'Orijinal görüntü ve ses, yeniden kodlanmadan kaydedilir.' }, t('badgeLossless'))
      )
    }
    return h(
      'div',
      { class: 'ykm-head' },
      thumbBox,
      h('div', { class: 'ykm-head-text' }, h('div', { class: 'ykm-title', title: title || '' }, title || '…'), meta)
    )
  }

  function badge(text, kind) {
    return h('span', { class: `ykm-badge ykm-badge-${kind}` }, text)
  }

  function qualityRow(o, lang, onPick) {
    const top = h('span', { class: 'ykm-row-top' }, h('span', { class: 'ykm-q' }, o.label || o.id))
    if (o.recommended) top.append(badge(t('badgeRecommended'), 'rec'))
    if (o.hdr) top.append(badge(t('badgeHdr'), 'hdr'))
    if (o.compatible && o.kind === 'video') top.append(badge(t('badgeCompat'), 'compat'))
    if (o.lossless === false) top.append(badge(t('badgeConverted'), 'conv'))
    const detail = detailText(o)
    const size = sizeText(o, lang)
    return h(
      'button',
      {
        class: `ykm-row${o.recommended ? ' ykm-row-rec' : ''}`,
        type: 'button',
        role: 'menuitem',
        'data-nav': true,
        'data-quality': o.id,
        onclick: (e) => onPick(e, o)
      },
      h('span', { class: 'ykm-row-main' }, top, detail ? h('span', { class: 'ykm-row-sub' }, detail) : null),
      h('span', { class: 'ykm-row-side' }, h('span', { class: 'ykm-size' }, size), h('span', { class: 'ykm-go' }, icon('download', 14, 2.4)))
    )
  }

  function group(label) {
    return h('div', { class: 'ykm-group', role: 'presentation' }, label)
  }

  function footer(onAction, extra) {
    return h(
      'div',
      { class: 'ykm-foot' },
      h('span', { class: 'ykm-brand' }, logo(16), 'Yakala'),
      extra || null,
      h(
        'button',
        { class: 'ykm-link', type: 'button', 'data-nav': true, title: t('openInAppHint'), onclick: () => onAction({ type: 'open' }) },
        t('openInApp'),
        icon('external', 13)
      )
    )
  }

  function button(label, kind, onClick, iconName) {
    return h('button', { class: `ykm-btn ykm-btn-${kind}`, type: 'button', 'data-nav': true, onclick: onClick }, iconName ? icon(iconName, 15) : null, label)
  }

  const ERROR_ICON = {
    drm: 'lock',
    'login-required': 'user',
    'age-restricted': 'user',
    private: 'lock',
    'geo-blocked': 'globe',
    'not-found': 'search',
    unsupported: 'search',
    'rate-limited': 'clock',
    network: 'wifiOff',
    timeout: 'clock',
    busy: 'clock',
    live: 'radio',
    'ext-updated': 'reload'
  }

  function stateCard({ tone, iconName, title, body, actions, spinner }) {
    const badgeEl = spinner ? h('div', { class: 'ykm-spinner ykm-spinner-lg' }) : h('div', { class: `ykm-state-icon ykm-tone-${tone}` }, icon(iconName, 22, 2))
    return h(
      'div',
      { class: 'ykm-state' },
      badgeEl,
      h('div', { class: 'ykm-state-title' }, title),
      body ? h('div', { class: 'ykm-state-body' }, body) : null,
      actions && actions.length ? h('div', { class: 'ykm-actions' }, ...actions) : null
    )
  }

  /* -------------------------------- views -------------------------------- */

  function viewLoading(state, opts) {
    const rows = h('div', { class: 'ykm-list ykm-skeleton', 'aria-hidden': 'true' })
    for (let i = 0; i < 4; i++) rows.append(h('div', { class: 'ykm-skel-row' }, h('span', { class: 'ykm-skel ykm-skel-a' }), h('span', { class: 'ykm-skel ykm-skel-b' })))
    return [
      header({ title: state.title, thumbnail: state.thumbnail, site: state.site }, opts.lang),
      h('div', { class: 'ykm-status', role: 'status' }, h('span', { class: 'ykm-spinner' }), t('loading')),
      rows
    ]
  }

  function viewResult(state, opts) {
    const { result } = state
    const onAction = opts.onAction
    const pick = (e, o) => {
      e.preventDefault()
      onAction({ type: 'download', option: o })
    }

    if (result.type === 'file') {
      const f = result.file
      const name = f.filename || U.fileNameOf(f.url) || f.url
      const res = state.height ? U.heightLabel(state.height) : ''
      const row = h(
        'button',
        { class: 'ykm-row ykm-row-rec', type: 'button', role: 'menuitem', 'data-nav': true, onclick: (e) => pick(e, null) },
        h(
          'span',
          { class: 'ykm-row-main' },
          h('span', { class: 'ykm-row-top' }, h('span', { class: 'ykm-q' }, t('fileLabel')), badge(t('badgeLossless'), 'compat')),
          h('span', { class: 'ykm-row-sub', title: name }, res ? `${res} · ${U.truncate(name, 40)}` : U.truncate(name, 48))
        ),
        h('span', { class: 'ykm-row-side' }, h('span', { class: 'ykm-size' }, f.size ? U.formatBytes(f.size, opts.lang) : t('unknownSize')), h('span', { class: 'ykm-go' }, icon('download', 14, 2.4)))
      )
      return [
        header({ title: state.titleHint || name, thumbnail: state.thumbnail, site: U.hostOf(f.finalUrl || f.url) }, opts.lang),
        h('div', { class: 'ykm-list', role: 'menu' }, group(t('fileDirect')), row),
        footer(onAction)
      ]
    }

    if (result.type === 'playlist' && !result.video) {
      const p = result.playlist
      return [
        header({ title: p.title, thumbnail: p.thumbnail, site: p.site }, opts.lang),
        stateCard({
          tone: 'brand',
          iconName: 'list',
          title: t('playlistTitle'),
          body: `${t('playlistCount', { n: p.count })} · ${t('playlistOnlyBody')}`,
          actions: [button(t('playlistOpen', { n: p.count }), 'primary', () => onAction({ type: 'open-playlist' }), 'external')]
        })
      ]
    }

    const info = mediaOf(result)
    const qualities = Array.isArray(info.qualities) ? info.qualities : []
    const video = qualities.filter((q) => q.kind === 'video' || q.kind === 'file')
    const audio = qualities.filter((q) => q.kind === 'audio')
    const list = h('div', { class: 'ykm-list', role: 'menu' })
    if (result.type === 'playlist') {
      list.append(
        h(
          'button',
          { class: 'ykm-note', type: 'button', 'data-nav': true, onclick: () => onAction({ type: 'open-playlist' }) },
          icon('list', 14),
          h('span', null, t('playlistOpen', { n: result.playlist.count })),
          icon('external', 12)
        )
      )
    }
    if (!qualities.length) {
      list.append(qualityRow({ id: 'best', kind: 'video', label: t('downloadBest'), lossless: true, recommended: true }, opts.lang, pick))
    }
    if (video.length) {
      list.append(group(t('groupVideo')))
      for (const o of video) list.append(qualityRow(o, opts.lang, pick))
    }
    if (audio.length) {
      list.append(group(t('groupAudio')))
      for (const o of audio) list.append(qualityRow(o, opts.lang, pick))
    }
    return [
      header({ title: info.title, thumbnail: info.thumbnail || state.thumbnail, site: info.site, duration: info.duration, live: info.isLive, lossless: true }, opts.lang),
      list,
      footer(onAction)
    ]
  }

  function viewError(state, opts) {
    const code = state.code || 'unknown'
    const { title, body } = I18N.errorText(code)
    const onAction = opts.onAction
    const actions = []
    const close = () => button(t('close'), 'secondary', () => onAction({ type: 'close' }))
    if (code === 'drm' && state.hint) {
      // detected in the page (DRM keys attached to the element): the app may still disagree
      actions.push(button(t('tryAnyway'), 'secondary', () => onAction({ type: 'retry', force: true }), 'refresh'), close())
    } else if (['drm', 'private', 'geo-blocked', 'invalid-url', 'ext-updated'].includes(code)) {
      actions.push(close()) // nothing to retry
    } else {
      actions.push(button(t('retry'), 'secondary', () => onAction({ type: 'retry' }), 'refresh'))
    }
    const tone = code === 'drm' || code === 'private' ? 'danger' : 'warn'
    const parts = [stateCard({ tone, iconName: ERROR_ICON[code] || 'alert', title, body, actions })]
    if (code !== 'ext-updated' && code !== 'drm') parts.push(footer(onAction))
    return parts
  }

  function viewOffline(_state, opts) {
    return [
      stateCard({
        tone: 'brand',
        iconName: 'power',
        title: t('offlineTitle'),
        body: t('offlineBody'),
        actions: [button(t('launch'), 'primary', () => opts.onAction({ type: 'launch' }), 'power')]
      })
    ]
  }

  function viewLaunching() {
    // Firefox asks in a dialog of its own (and only from a web page): it gets its own words.
    return [stateCard({ spinner: true, title: t('launching'), body: t(U.isFirefox ? 'launchingHintFirefox' : 'launchingHint') })]
  }

  /** The words of each pairing state that is not a code on its way: [icon, tone, title, body]. */
  const PAIR_STATES = {
    denied: ['x', 'warn', 'pairDeniedTitle', 'pairDeniedBody'],
    expired: ['clock', 'warn', 'pairExpiredTitle', 'pairExpiredBody'],
    busy: ['clock', 'warn', 'pairBusyTitle', 'pairBusyBody'],
    hold: ['clock', 'warn', 'pairHoldTitle', 'pairHoldBody'],
    wait: ['clock', 'warn', 'pairWaitTitle', 'pairWaitBody'],
    error: ['alert', 'warn', 'pairErrorTitle', 'pairErrorBody']
  }

  /**
   * Pairing with Yakala (Firefox): a button to start, then the code to compare with Yakala's
   * window, then the answer. state.pair = { status, code?, lost? } from lib/pairing.js.
   */
  function viewPair(state, opts) {
    const p = state.pair || { status: 'idle' }
    const start = (label, kind) => button(t(label), kind, () => opts.onAction({ type: 'pair-start' }), 'link')
    if (p.status === 'offline') return viewOffline(state, opts)
    if (p.status === 'requesting') return [stateCard({ spinner: true, title: t('pairRequesting') })]
    if (p.status === 'pending') {
      return [
        h(
          'div',
          { class: 'ykm-state ykm-pair' },
          h('div', { class: 'ykm-state-icon ykm-tone-brand' }, icon('link', 22, 2)),
          h('div', { class: 'ykm-state-title' }, t('pairPendingTitle')),
          h('div', { class: 'ykm-code', 'data-pair-code': p.code || '' }, p.code || ''),
          h('div', { class: 'ykm-state-body', role: 'status' }, t('pairPendingBody'))
        )
      ]
    }
    if (p.status === 'paired') {
      return [
        h(
          'div',
          { class: 'ykm-state ykm-success', role: 'status' },
          h('div', { class: 'ykm-check' }, icon('check', 24, 3)),
          h('div', { class: 'ykm-state-title' }, t('pairDoneTitle')),
          h('div', { class: 'ykm-state-body' }, t('pairDoneBody'))
        )
      ]
    }
    const known = PAIR_STATES[p.status]
    if (known) {
      const [iconName, tone, title, body] = known
      return [stateCard({ tone, iconName, title: t(title), body: t(body), actions: [start('retry', 'secondary')] })]
    }
    return [
      stateCard({
        tone: 'brand',
        iconName: 'link',
        title: t('pairTitle'),
        body: t(p.lost ? 'pairLostBody' : 'pairBody'),
        actions: [start(p.lost ? 'pairReconnect' : 'pairStart', 'primary')]
      })
    ]
  }

  function viewLaunchFailed(_state, opts) {
    return [
      stateCard({
        tone: 'warn',
        iconName: 'power',
        title: t('launchFailedTitle'),
        body: t('launchFailedBody'),
        actions: [button(t('retry'), 'primary', () => opts.onAction({ type: 'launch' }), 'refresh')]
      })
    ]
  }

  function viewSuccess(state, opts) {
    const kind = state.kind || 'queued'
    const title = kind === 'opened' ? t('openedTitle') : kind === 'duplicate' ? t('duplicateTitle') : t('successTitle')
    const body = kind === 'opened' ? t('openedBody') : kind === 'duplicate' ? t('duplicateBody') : state.title || ''
    return [
      h(
        'div',
        { class: 'ykm-state ykm-success', role: 'status' },
        h('div', { class: 'ykm-check' }, icon('check', 24, 3)),
        h('div', { class: 'ykm-state-title' }, title),
        body ? h('div', { class: 'ykm-state-body ykm-clamp' }, body) : null,
        kind === 'opened'
          ? null
          : h(
              'button',
              { class: 'ykm-link ykm-link-center', type: 'button', 'data-nav': true, onclick: () => opts.onAction({ type: 'follow' }) },
              t('successFollow'),
              icon('external', 13)
            )
      )
    ]
  }

  const VIEWS = {
    loading: viewLoading,
    result: viewResult,
    error: viewError,
    offline: viewOffline,
    launching: viewLaunching,
    'launch-failed': viewLaunchFailed,
    success: viewSuccess,
    pair: viewPair
  }

  function render(container, state, opts) {
    const lang = opts.lang || I18N.getLang()
    container.classList.add('ykm')
    container.setAttribute('lang', lang)
    container.dataset.view = state.view
    const build = VIEWS[state.view] || viewError
    container.replaceChildren(...build(state, { ...opts, lang }).filter(Boolean))
  }

  /** ↑/↓/Home/End move between [data-nav] elements inside `root`. */
  function attachKeyboard(root) {
    root.addEventListener('keydown', (e) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
      const items = [...root.querySelectorAll('[data-nav]')].filter((el) => !el.disabled && el.offsetParent !== null)
      if (!items.length) return
      const active = root.getRootNode().activeElement
      let i = items.indexOf(active)
      if (e.key === 'ArrowDown') i = i < 0 ? 0 : (i + 1) % items.length
      else if (e.key === 'ArrowUp') i = i < 0 ? items.length - 1 : (i - 1 + items.length) % items.length
      else if (e.key === 'Home') i = 0
      else i = items.length - 1
      e.preventDefault()
      items[i].focus({ preventScroll: false })
    })
  }

  /** The element to focus first: the recommended quality, else the first actionable element. */
  function initialFocus(root) {
    return root.querySelector('.ykm-row-rec[data-nav]') || root.querySelector('.ykm-btn-primary') || root.querySelector('[data-nav]')
  }

  const CSS = `
.ykm {
  --ykm-bg: rgba(255, 255, 255, 0.97);
  --ykm-solid: #ffffff;
  --ykm-fg: #111114;
  --ykm-muted: #5b5b66;
  --ykm-subtle: #8a8a96;
  --ykm-border: rgba(17, 17, 20, 0.08);
  --ykm-hover: rgba(17, 17, 20, 0.045);
  --ykm-press: rgba(17, 17, 20, 0.08);
  --ykm-chip: rgba(17, 17, 20, 0.055);
  --ykm-skel: rgba(17, 17, 20, 0.06);
  --ykm-skel-hi: rgba(17, 17, 20, 0.11);
  --ykm-thumb: linear-gradient(135deg, #ece9ff, #ffe4f0);
  --ykm-shadow: 0 24px 60px -18px rgba(28, 20, 60, 0.32), 0 3px 10px rgba(28, 20, 60, 0.08);
  --ykm-rec-tint: linear-gradient(90deg, rgba(117, 71, 255, 0.09), rgba(255, 79, 154, 0.05));
  --ykm-ok: #15803d;
  --ykm-ok-bg: rgba(34, 197, 94, 0.13);
  --ykm-warn: #b45309;
  --ykm-warn-bg: rgba(245, 158, 11, 0.15);
  --ykm-danger: #dc2626;
  --ykm-danger-bg: rgba(239, 68, 68, 0.12);
  --ykm-hdr: #a16207;
  --ykm-hdr-bg: rgba(234, 179, 8, 0.16);
  --ykm-accent: #7547ff;
  --ykm-accent-2: #ff4f9a;
  --ykm-grad: linear-gradient(135deg, #7547ff 0%, #a64dff 52%, #ff4f9a 100%);
  --ykm-ring: 0 0 0 2px rgba(117, 71, 255, 0.55);
  color-scheme: light;
  box-sizing: border-box;
  width: 100%;
  max-height: inherit;
  display: flex;
  flex-direction: column;
  background: var(--ykm-bg);
  color: var(--ykm-fg);
  border: 1px solid var(--ykm-border);
  border-radius: 14px;
  box-shadow: var(--ykm-shadow);
  backdrop-filter: blur(24px) saturate(1.5);
  -webkit-backdrop-filter: blur(24px) saturate(1.5);
  font: 400 13px/1.4 "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif;
  letter-spacing: normal;
  text-align: left;
  -webkit-font-smoothing: antialiased;
  overflow: hidden;
}
.ykm[data-theme="dark"] {
  --ykm-bg: rgba(22, 22, 29, 0.94);
  --ykm-solid: #16161d;
  --ykm-fg: #f4f4f6;
  --ykm-muted: #a1a1aa;
  --ykm-subtle: #71717a;
  --ykm-border: rgba(255, 255, 255, 0.09);
  --ykm-hover: rgba(255, 255, 255, 0.055);
  --ykm-press: rgba(255, 255, 255, 0.09);
  --ykm-chip: rgba(255, 255, 255, 0.07);
  --ykm-skel: rgba(255, 255, 255, 0.06);
  --ykm-skel-hi: rgba(255, 255, 255, 0.12);
  --ykm-thumb: linear-gradient(135deg, #2a2342, #3a2033);
  --ykm-shadow: 0 28px 64px -16px rgba(0, 0, 0, 0.7), 0 3px 12px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.04);
  --ykm-rec-tint: linear-gradient(90deg, rgba(117, 71, 255, 0.2), rgba(255, 79, 154, 0.08));
  --ykm-ok: #4ade80;
  --ykm-ok-bg: rgba(34, 197, 94, 0.14);
  --ykm-warn: #fbbf24;
  --ykm-warn-bg: rgba(245, 158, 11, 0.14);
  --ykm-danger: #f87171;
  --ykm-danger-bg: rgba(239, 68, 68, 0.15);
  --ykm-hdr: #facc15;
  --ykm-hdr-bg: rgba(234, 179, 8, 0.14);
  --ykm-ring: 0 0 0 2px rgba(150, 115, 255, 0.75);
  color-scheme: dark;
}
.ykm *, .ykm *::before, .ykm *::after { box-sizing: border-box; }
/* zero-specificity resets, so every component class below wins */
:where(.ykm) button { font: inherit; color: inherit; letter-spacing: inherit; margin: 0; }
:where(.ykm) svg { flex: none; display: block; }

.ykm-head { display: flex; gap: 11px; align-items: center; padding: 12px 12px 10px; }
.ykm-thumb {
  position: relative; flex: none; width: 76px; height: 43px; border-radius: 8px; overflow: hidden;
  background: var(--ykm-thumb); display: grid; place-items: center; color: var(--ykm-accent);
  box-shadow: inset 0 0 0 1px var(--ykm-border);
}
.ykm-thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0; transition: opacity .2s ease; }
.ykm-thumb-ok img { opacity: 1; }
.ykm-thumb-ok .ykm-thumb-glyph { opacity: 0; }
.ykm-dur {
  position: absolute; right: 3px; bottom: 3px; padding: 1px 4px; border-radius: 4px;
  background: rgba(0, 0, 0, 0.72); color: #fff; font-size: 10px; font-weight: 600; line-height: 14px;
  font-variant-numeric: tabular-nums;
}
.ykm-head-text { min-width: 0; flex: 1; }
.ykm-title {
  font-size: 13.5px; font-weight: 600; line-height: 1.3; color: var(--ykm-fg);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word;
}
.ykm-meta { margin-top: 3px; display: flex; align-items: center; gap: 6px; min-width: 0; color: var(--ykm-muted); font-size: 12px; white-space: nowrap; overflow: hidden; }
.ykm-chip { display: inline-flex; align-items: center; gap: 4px; padding: 0 6px; height: 17px; border-radius: 999px; font-size: 10.5px; font-weight: 650; line-height: 1; background: var(--ykm-chip); color: var(--ykm-muted); }
.ykm-chip-lossless { background: var(--ykm-ok-bg); color: var(--ykm-ok); cursor: help; }
.ykm-chip-live { background: var(--ykm-danger-bg); color: var(--ykm-danger); }
.ykm-live-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; animation: ykm-pulse 1.4s ease-in-out infinite; }

.ykm-list { position: relative; padding: 2px 6px 6px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; min-height: 0; flex: 1 1 auto; border-top: 1px solid var(--ykm-border); }
.ykm-group { padding: 10px 8px 4px; font-size: 10.5px; font-weight: 650; letter-spacing: 0.07em; text-transform: uppercase; color: var(--ykm-subtle); }
.ykm-row {
  position: relative; width: 100%; display: flex; align-items: center; gap: 10px; min-height: 46px;
  padding: 6px 8px 6px 10px; border: 0; border-radius: 10px; background: transparent; cursor: pointer; text-align: left;
  transition: background-color .14s ease;
  outline: none;
}
.ykm-row:hover { background: var(--ykm-hover); }
.ykm-row:active { background: var(--ykm-press); }
.ykm-row:focus-visible { background: var(--ykm-hover); box-shadow: var(--ykm-ring); }
.ykm-row-rec { background: var(--ykm-rec-tint); }
.ykm-row-rec:hover { background: var(--ykm-rec-tint), var(--ykm-hover); }
.ykm-row-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
.ykm-row-top { display: flex; align-items: center; gap: 6px; min-width: 0; flex-wrap: wrap; }
.ykm-q { font-size: 14px; font-weight: 650; letter-spacing: -0.005em; font-variant-numeric: tabular-nums; color: var(--ykm-fg); }
.ykm-row-sub { font-size: 12px; color: var(--ykm-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ykm-row-side { position: relative; flex: none; display: flex; align-items: center; justify-content: flex-end; min-width: 72px; height: 28px; }
.ykm-size { font-size: 12.5px; color: var(--ykm-muted); font-variant-numeric: tabular-nums; white-space: nowrap; transition: transform .2s cubic-bezier(.2, .8, .2, 1), color .14s ease; }
.ykm-go {
  position: absolute; right: 0; top: 1px; width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; color: #fff; background: var(--ykm-grad);
  box-shadow: 0 4px 12px -4px rgba(117, 71, 255, 0.7);
  opacity: 0; transform: translateX(-6px) scale(.8); transition: opacity .16s ease, transform .2s cubic-bezier(.2, .8, .2, 1);
}
.ykm-row:hover .ykm-go, .ykm-row:focus-visible .ykm-go { opacity: 1; transform: none; }
.ykm-row:hover .ykm-size, .ykm-row:focus-visible .ykm-size { transform: translateX(-34px); color: var(--ykm-fg); }
.ykm-badge { display: inline-flex; align-items: center; height: 17px; padding: 0 6px; border-radius: 999px; font-size: 10.5px; font-weight: 650; line-height: 1; white-space: nowrap; }
.ykm-badge-rec { color: #fff; background: var(--ykm-grad); box-shadow: 0 2px 8px -3px rgba(117, 71, 255, 0.8); }
.ykm-badge-compat { color: var(--ykm-ok); background: var(--ykm-ok-bg); }
.ykm-badge-hdr { color: var(--ykm-hdr); background: var(--ykm-hdr-bg); }
.ykm-badge-conv { color: var(--ykm-warn); background: var(--ykm-warn-bg); }

.ykm-note {
  width: calc(100% - 4px); margin: 8px 2px 2px; display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 10px;
  border: 1px dashed var(--ykm-border); background: transparent; color: var(--ykm-muted); font-size: 12.5px; cursor: pointer; text-align: left;
  transition: background-color .14s ease, color .14s ease; outline: none;
}
.ykm-note span { flex: 1; min-width: 0; }
.ykm-note:hover, .ykm-note:focus-visible { background: var(--ykm-hover); color: var(--ykm-fg); }
.ykm-note:focus-visible { box-shadow: var(--ykm-ring); }

.ykm-foot { display: flex; align-items: center; gap: 8px; padding: 8px 10px 8px 12px; border-top: 1px solid var(--ykm-border); }
.ykm-brand { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 650; color: var(--ykm-muted); margin-right: auto; }
.ykm-link {
  display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent;
  font-size: 12.5px; font-weight: 600; color: var(--ykm-accent); cursor: pointer; transition: background-color .14s ease; outline: none;
}
.ykm[data-theme="dark"] .ykm-link { color: #a98bff; }
.ykm-link:hover { background: var(--ykm-hover); }
.ykm-link:focus-visible { box-shadow: var(--ykm-ring); }
.ykm-link-center { margin-top: 6px; }

.ykm-status { display: flex; align-items: center; gap: 8px; padding: 9px 14px; border-top: 1px solid var(--ykm-border); color: var(--ykm-muted); font-size: 12.5px; }
.ykm-skeleton { border-top: 0; padding-top: 0; }
.ykm-skel-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; height: 44px; padding: 0 10px; }
.ykm-skel { display: block; height: 10px; border-radius: 6px; background: linear-gradient(90deg, var(--ykm-skel) 0%, var(--ykm-skel-hi) 50%, var(--ykm-skel) 100%); background-size: 220% 100%; animation: ykm-shimmer 1.3s ease-in-out infinite; }
.ykm-skel-a { width: 46%; height: 12px; }
.ykm-skel-b { width: 54px; }
.ykm-skel-row:nth-child(2) .ykm-skel-a { width: 38%; }
.ykm-skel-row:nth-child(3) .ykm-skel-a { width: 52%; }
.ykm-skel-row:nth-child(4) .ykm-skel-a { width: 30%; }

.ykm-spinner { width: 14px; height: 14px; flex: none; border-radius: 50%; background: conic-gradient(from 0deg, transparent 0 18%, #7547ff 55%, #ff4f9a); -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px)); mask: radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 2px)); animation: ykm-spin .8s linear infinite; }
.ykm-spinner-lg { width: 38px; height: 38px; -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3.5px)); mask: radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 3.5px)); }

.ykm-state { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 22px 20px 18px; gap: 6px; }
.ykm-state-icon { width: 46px; height: 46px; border-radius: 14px; display: grid; place-items: center; margin-bottom: 4px; }
.ykm-tone-brand { color: #fff; background: var(--ykm-grad); box-shadow: 0 8px 22px -8px rgba(117, 71, 255, 0.8); }
.ykm-tone-warn { color: var(--ykm-warn); background: var(--ykm-warn-bg); }
.ykm-tone-danger { color: var(--ykm-danger); background: var(--ykm-danger-bg); }
.ykm-state-title { font-size: 15px; font-weight: 650; color: var(--ykm-fg); }
.ykm-state-body { font-size: 12.5px; color: var(--ykm-muted); max-width: 280px; }
.ykm-clamp { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.ykm-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 10px; }
.ykm-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 34px; padding: 0 14px; border-radius: 10px;
  border: 1px solid var(--ykm-border); background: var(--ykm-chip); font-size: 13px; font-weight: 600; cursor: pointer; outline: none;
  transition: filter .14s ease, background-color .14s ease, transform .14s ease;
}
.ykm-btn:hover { background: var(--ykm-press); }
.ykm-btn:active { transform: scale(.98); }
.ykm-btn:focus-visible { box-shadow: var(--ykm-ring); }
.ykm-btn-primary { border-color: transparent; color: #fff; background: var(--ykm-grad); box-shadow: 0 8px 20px -8px rgba(117, 71, 255, 0.9); }
.ykm-btn-primary:hover { background: var(--ykm-grad); filter: brightness(1.08); }

.ykm-code {
  margin: 6px 0 2px; padding: 8px 16px; border-radius: 10px; background: var(--ykm-chip); color: var(--ykm-fg);
  font: 650 22px/1.2 "Cascadia Mono", Consolas, ui-monospace, monospace; letter-spacing: 0.16em; font-variant-numeric: tabular-nums;
  user-select: all; -webkit-user-select: all;
}

.ykm-success { padding-top: 24px; }
.ykm-check {
  width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; color: #fff; background: var(--ykm-grad);
  box-shadow: 0 10px 26px -8px rgba(117, 71, 255, 0.85); margin-bottom: 4px; animation: ykm-pop .38s cubic-bezier(.2, 1.4, .4, 1) both;
}
.ykm-check svg path { stroke-dasharray: 26; stroke-dashoffset: 26; animation: ykm-draw .34s .12s ease-out forwards; }

@keyframes ykm-spin { to { transform: rotate(360deg); } }
@keyframes ykm-shimmer { 0% { background-position: 100% 0; } 100% { background-position: -120% 0; } }
@keyframes ykm-pulse { 50% { opacity: .35; } }
@keyframes ykm-pop { from { transform: scale(.4); opacity: 0; } to { transform: none; opacity: 1; } }
@keyframes ykm-draw { to { stroke-dashoffset: 0; } }
@media (prefers-reduced-motion: reduce) {
  .ykm *, .ykm *::before, .ykm *::after { animation-duration: 1ms !important; animation-iteration-count: 1 !important; transition-duration: 1ms !important; }
  .ykm-spinner { animation: ykm-spin 1.6s linear infinite !important; }
}
`

  globalThis.YakalaView = Object.freeze({ CSS, h, icon, logo, render, requestFor, knownHeight, attachKeyboard, initialFocus, isGenericName, mediaOf })
})()
