/*
 * Yakala — content script (all frames): finds the video under the pointer, shows the "İndir"
 * pill (where the user last dragged it on this site, if they did), and drives the quality menu
 * through the service worker.
 *
 * Cheap by design: no work at all until the pointer moves; one throttled hit test (≤ ~16/s)
 * that pierces shadow roots; a MutationObserver that only looks at added nodes. Players stack
 * overlays above <video>, so we hit-test the whole stack under the pointer instead of relying
 * on the event target, and ignore videos that something unrelated covers (headers, modals).
 */
;(() => {
  const previous = globalThis.__yakalaContent
  if (previous && typeof previous.dispose === 'function') {
    try {
      previous.dispose()
    } catch {
      /* ignore */
    }
  }
  // Instances from an older extension version may live in another world: tell them to leave.
  document.dispatchEvent(new CustomEvent('yakala:dispose'))
  for (const stale of document.querySelectorAll('yakala-ui')) stale.remove()

  const I18N = globalThis.YakalaI18n
  const U = globalThis.YakalaUtil
  const V = globalThis.YakalaView
  const Sites = globalThis.YakalaSites
  const UI = globalThis.YakalaUI

  const MIN_W = 200
  const MIN_H = 112
  const HIDE_MS = 1500
  const IDLE_MS = 2600
  const EVAL_MS = 60
  const VERSION = (() => {
    try {
      return chrome.runtime.getManifest().version
    } catch {
      return '0'
    }
  })()

  let disposed = false
  const settings = { showButton: true, disabledSites: [] }
  let enabled = false
  let session = null
  let closeTimer = 0
  // where the user dropped the pill on this site (or, failing that, last on any site); null = automatic
  let spot = null

  // The UI (shadow host + stylesheet) is only built the first time something must be shown, so the
  // many frames that never show a video (ads, widgets) pay nothing for it.
  let uiInst = null
  function uiReal() {
    if (!uiInst) {
      uiInst = UI.create({
        onButtonClick: (video) => startSession(video),
        onAction: (a) => void onAction(a),
        onClose: () => {
          clearTimeout(closeTimer)
          session = null
        },
        onDrop: (s) => void saveSpot(s)
      })
      uiInst.setSpot(spot)
    }
    return uiInst
  }
  const ui = {
    get panelOpen() {
      return !!uiInst && uiInst.panelOpen
    },
    get host() {
      return uiInst ? uiInst.host : null
    },
    isOverUI: (x, y) => !!uiInst && uiInst.isOverUI(x, y),
    hide: () => uiInst && uiInst.hide(),
    keep: () => uiInst && uiInst.keep(),
    dim: (on) => uiInst && uiInst.dim(on),
    scheduleHide: (ms) => uiInst && uiInst.scheduleHide(ms),
    relabel: () => uiInst && uiInst.relabel(),
    setSpot: (s) => uiInst && uiInst.setSpot(s),
    close: () => uiInst && uiInst.close(),
    destroy: () => uiInst && uiInst.destroy(),
    showFor: (video) => uiReal().showFor(video),
    setTheme: (theme) => uiReal().setTheme(theme),
    open: (state) => uiReal().open(state),
    render: (state) => uiReal().render(state),
    toast: (text, tone) => uiReal().toast(text, tone)
  }

  /* ------------------------------ messaging ------------------------------ */

  function contextAlive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id)
    } catch {
      return false
    }
  }

  function send(msg) {
    return new Promise((resolve) => {
      if (!contextAlive()) {
        resolve({ ok: false, error: { code: 'ext-updated' } })
        return
      }
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          const err = chrome.runtime.lastError
          if (err) resolve({ ok: false, error: { code: /invalidated|closed before/i.test(err.message || '') ? 'ext-updated' : 'unknown', message: err.message } })
          else resolve(res || { ok: false, error: { code: 'unknown' } })
        })
      } catch (e) {
        resolve({ ok: false, error: { code: 'ext-updated', message: String(e) } })
      }
    })
  }

  /* ------------------------------ settings & language ------------------------------ */

  function topHost() {
    try {
      const anc = location.ancestorOrigins
      if (anc && anc.length) return new URL(anc[anc.length - 1]).hostname.replace(/^www\./, '')
    } catch {
      /* ignore */
    }
    return location.hostname.replace(/^www\./, '')
  }

  function recompute() {
    const was = enabled
    enabled = settings.showButton && !settings.disabledSites.includes(topHost())
    if (was && !enabled) ui.hide()
  }

  /** The stored "buttonSpots" (anything: it is checked) → the place for this site. */
  function applySpots(raw) {
    spot = U.spotFor(U.cleanSpots(raw), topHost())
    ui.setSpot(spot)
  }

  /** Remembers a drop for this site, and as the place on sites the user has not arranged yet. */
  async function saveSpot(next) {
    try {
      const { buttonSpots } = await chrome.storage.local.get('buttonSpots')
      await chrome.storage.local.set({ buttonSpots: U.withSpot(buttonSpots, topHost(), next) })
    } catch {
      /* context invalidated (extension updated): the pill still stays where it was dropped on this page */
    }
  }

  async function loadSettings() {
    try {
      const s = await chrome.storage.local.get(['showButton', 'disabledSites', 'appLang', 'buttonSpots'])
      settings.showButton = s.showButton !== false
      settings.disabledSites = Array.isArray(s.disabledSites) ? s.disabledSites : []
      if (s.appLang === 'tr' || s.appLang === 'en') I18N.setLang(s.appLang)
      ui.relabel()
      applySpots(s.buttonSpots)
    } catch {
      /* context invalidated: keep defaults */
    }
    recompute()
  }

  function onStorage(changes, area) {
    if (area !== 'local') return
    if (changes.showButton) settings.showButton = changes.showButton.newValue !== false
    if (changes.disabledSites) settings.disabledSites = Array.isArray(changes.disabledSites.newValue) ? changes.disabledSites.newValue : []
    if (changes.appLang) {
      const l = changes.appLang.newValue
      I18N.setLang(l === 'tr' || l === 'en' ? l : I18N.browserDefault())
      ui.relabel()
    }
    // a drop in another tab, or "Düğme konumunu sıfırla" in the popup: this page follows at once
    if (changes.buttonSpots) applySpots(changes.buttonSpots.newValue)
    recompute()
  }

  /* ------------------------------ theme ------------------------------ */

  function luminance(rgb) {
    const [r, g, b] = rgb.map((v) => {
      const c = v / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }

  function opaqueColor(css) {
    const m = /rgba?\(([^)]+)\)/.exec(css || '')
    if (!m) return null
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
    if (parts.length < 3 || parts.some((p) => Number.isNaN(p))) return null
    if (parts.length >= 4 && parts[3] < 0.5) return null
    return parts.slice(0, 3)
  }

  /** Matches the panel to the page: dark pages get the dark panel, light pages the light one. */
  function pageTheme() {
    try {
      for (const el of [document.body, document.documentElement]) {
        if (!el) continue
        const rgb = opaqueColor(getComputedStyle(el).backgroundColor)
        if (rgb) return luminance(rgb) < 0.3 ? 'dark' : 'light'
      }
      const scheme = getComputedStyle(document.documentElement).colorScheme || ''
      if (/dark/.test(scheme) && matchMedia('(prefers-color-scheme: dark)').matches) return 'dark'
    } catch {
      /* ignore */
    }
    return 'light'
  }

  /* ------------------------------ video discovery ------------------------------ */

  const registry = new Set()
  let countTimer = 0
  // starts as "no videos" so frames without any never message the service worker
  let lastReport = JSON.stringify([0, []])

  function register(v) {
    if (v && v.localName === 'video') registry.add(v)
  }

  function scanInitial() {
    const list = document.getElementsByTagName('video')
    for (let i = 0; i < list.length; i++) register(list[i])
  }

  const observer = new MutationObserver((records) => {
    let added = false
    for (const rec of records) {
      for (const n of rec.addedNodes) {
        if (n.nodeType !== 1) continue
        if (n.localName === 'video') {
          register(n)
          added = true
        } else if (n.firstElementChild) {
          const list = n.getElementsByTagName('video')
          for (let i = 0; i < list.length; i++) {
            register(list[i])
            added = true
          }
        }
      }
    }
    if (added) scheduleCount()
  })

  function scheduleCount() {
    clearTimeout(countTimer)
    countTimer = setTimeout(reportCount, 1500)
  }

  /**
   * Number of real (big enough) videos in this frame → toolbar badge when nothing was sniffed —
   * plus the real size/duration of directly played files, so the popup can say "720p · 0:42".
   */
  function reportCount() {
    let n = 0
    const sources = []
    for (const v of registry) {
      if (!v.isConnected) {
        registry.delete(v)
        continue
      }
      const r = v.getBoundingClientRect()
      if (r.width >= MIN_W && r.height >= MIN_H) n++
      const src = U.httpOnly(v.currentSrc || v.src)
      if (src && v.videoWidth && v.videoHeight && sources.length < 10) {
        const d = numberOr(v.duration)
        sources.push({ url: src, width: v.videoWidth, height: v.videoHeight, duration: d && d !== Infinity ? d : undefined })
      }
    }
    const report = JSON.stringify([n, sources.map((s) => [s.url, s.height, Math.round(s.duration || 0)])])
    if (report === lastReport) return
    lastReport = report
    void send({ type: 'yk:videos', count: n, sources })
  }

  function eligible(v) {
    if (!v || !v.isConnected) return false
    const r = v.getBoundingClientRect()
    if (r.width < MIN_W || r.height < MIN_H) return false
    if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false
    const cs = getComputedStyle(v)
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05
  }

  /** Open and closed shadow roots alike (Chrome: chrome.dom; Firefox: element.openOrClosedShadowRoot). */
  function shadowOf(el) {
    return U.shadowRootOf(el)
  }

  /** elementsFromPoint, descending into (open and closed) shadow roots; topmost first. */
  function deepStack(x, y) {
    const out = []
    const seen = new Set()
    const visit = (root, depth) => {
      let list
      try {
        list = root.elementsFromPoint(x, y)
      } catch {
        return
      }
      for (let i = 0; i < list.length && i < 40; i++) {
        const el = list[i]
        if (seen.has(el) || (uiInst && el === uiInst.host)) continue
        if (depth < 4 && el.localName !== 'video') {
          const sr = shadowOf(el)
          if (sr) visit(sr, depth + 1)
        }
        if (!seen.has(el)) {
          seen.add(el)
          out.push(el)
        }
      }
    }
    visit(document, 0)
    return out
  }

  function within(el, vr) {
    const r = el.getBoundingClientRect()
    const padX = vr.width * 0.25 + 40
    const padY = vr.height * 0.25 + 40
    return r.left >= vr.left - padX && r.right <= vr.right + padX && r.top >= vr.top - padY && r.bottom <= vr.bottom + padY
  }

  function containsComposed(outer, inner) {
    let n = inner
    while (n) {
      if (n === outer) return true
      n = n.parentNode || (n.host instanceof Element ? n.host : null)
    }
    return false
  }

  function findVideoAt(x, y) {
    const stack = deepStack(x, y)
    for (let i = 0; i < stack.length; i++) {
      const el = stack[i]
      if (el.localName !== 'video') continue
      register(el)
      if (!eligible(el)) continue
      const vr = el.getBoundingClientRect()
      let covered = false
      for (let j = 0; j < i; j++) {
        if (!within(stack[j], vr)) {
          covered = true
          break
        }
      }
      if (!covered) return el
    }
    // Videos with pointer-events:none never show up in hit tests; use known ones under the point.
    const top = stack[0]
    let best = null
    let bestArea = Infinity
    for (const v of registry) {
      if (!v.isConnected) {
        registry.delete(v)
        continue
      }
      const r = v.getBoundingClientRect()
      if (x < r.left || x > r.right || y < r.top || y > r.bottom || !eligible(v)) continue
      if (top && !containsComposed(top, v) && !within(top, r)) continue
      const area = r.width * r.height
      if (area < bestArea) {
        best = v
        bestArea = area
      }
    }
    return best
  }

  /* ------------------------------ context for the app ------------------------------ */

  function numberOr(v) {
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined
  }

  function buildCtx(video) {
    const r = Sites.resolve(video)
    const ctx = {
      url: r.url,
      how: r.how,
      frameUrl: location.href,
      isTop: Sites.isTop,
      titleHint: Sites.pageTitle()
    }
    const src = video && U.httpOnly(video.currentSrc || video.src)
    if (src) ctx.mediaSrc = src
    const poster = video && U.httpOnly(video.poster)
    if (poster) ctx.poster = poster
    if (video) {
      const w = numberOr(video.videoWidth)
      const h = numberOr(video.videoHeight)
      if (w && h) {
        ctx.width = w
        ctx.height = h
      }
      const d = numberOr(video.duration)
      if (d && d !== Infinity) ctx.duration = d
      if (video.hasAttribute('data-yakala-eme')) ctx.drm = true
    }
    return ctx
  }

  function siteLabel() {
    return topHost()
  }

  /* ------------------------------ pointer tracking ------------------------------ */

  let px = -1
  let py = -1
  let lastMove = 0
  let evalQueued = false
  let lastEval = 0
  let evalTimer = 0
  let idleTimer = 0

  function queueEval() {
    if (evalQueued || disposed) return
    evalQueued = true
    const wait = Math.max(0, EVAL_MS - (performance.now() - lastEval))
    evalTimer = setTimeout(() => requestAnimationFrame(evaluate), wait)
  }

  function armIdle() {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      if (performance.now() - lastMove >= IDLE_MS - 50 && !ui.panelOpen && !ui.isOverUI(px, py)) ui.dim(true)
    }, IDLE_MS)
  }

  function evaluate() {
    evalQueued = false
    lastEval = performance.now()
    if (disposed || !enabled || px < 0 || document.visibilityState === 'hidden' || ui.panelOpen) return
    if (ui.isOverUI(px, py)) {
      ui.keep()
      return
    }
    const v = findVideoAt(px, py)
    if (v) {
      ui.showFor(v)
      armIdle()
    } else {
      ui.scheduleHide(HIDE_MS)
    }
  }

  function onPointerMove(e) {
    if (e.pointerType === 'touch') return
    px = e.clientX
    py = e.clientY
    lastMove = performance.now()
    // Arriving straight onto the faded pill means the user is heading for whatever is under it
    // (a player button): stay invisible and click-through. Moving over the video brings it back.
    if (!(uiInst && uiInst.dimmed && uiInst.isOverUI(px, py))) ui.dim(false)
    queueEval()
  }

  function onPointerOut() {
    px = -1
    py = -1
    ui.scheduleHide(HIDE_MS)
  }

  function onVisibility() {
    if (document.visibilityState === 'hidden') ui.hide()
  }

  /* ------------------------------ menu flow ------------------------------ */

  function mapCode(code) {
    if (!code) return 'unknown'
    if (code === 'app-offline' || code === 'unreachable') return 'app-offline'
    const known = I18N.STRINGS.tr[`err.${code}.title`] !== undefined
    return known ? code : 'unknown'
  }

  function startSession(video) {
    if (!video) return
    clearTimeout(closeTimer)
    const ctx = buildCtx(video)
    session = { video, ctx, result: null, retry: null }
    ui.setTheme(pageTheme())
    if (ctx.drm) {
      ui.open({ view: 'error', code: 'drm', hint: true })
      return
    }
    void probe(session)
  }

  function failure(s, error, retry) {
    if (session !== s) return
    const code = mapCode(error && error.code)
    if (code === 'app-offline') {
      s.retry = retry
      ui.render({ view: 'offline' })
    } else if (code === 'pair-required') {
      // Yakala runs, but this add-on has to pair first (Firefox): the panel does it, then carries on.
      s.retry = retry
      void refreshPair(s)
    } else {
      ui.render({ view: 'error', code })
    }
  }

  /* ------------------------------ pairing (Firefox) ------------------------------ */

  let pairTimer = 0

  /** Shows the pairing state; while a code waits for Yakala's answer it looks again every second. */
  function showPair(s, pair) {
    clearTimeout(pairTimer)
    if (session !== s || disposed) return
    const p = pair && typeof pair === 'object' ? pair : { status: 'error' }
    ui.render({ view: 'pair', pair: p })
    if (p.status === 'paired') {
      // Connected: on with what the user wanted in the first place.
      pairTimer = setTimeout(() => {
        if (session === s && ui.panelOpen) void (s.retry ? s.retry() : probe(s))
      }, 900)
    } else if ((p.status === 'pending' || p.status === 'requesting') && ui.panelOpen) {
      pairTimer = setTimeout(() => void refreshPair(s), 1000)
    }
  }

  async function refreshPair(s) {
    const res = await send({ type: 'yk:pair-state' })
    showPair(s, res.ok ? res.pair : null)
  }

  async function probe(s) {
    const loading = { view: 'loading', title: s.ctx.titleHint, thumbnail: s.ctx.poster, site: siteLabel() }
    if (ui.panelOpen) ui.render(loading)
    else ui.open(loading)
    const res = await send({ type: 'yk:probe', ctx: s.ctx })
    if (session !== s) return
    if (!res.ok) {
      failure(s, res.error, () => probe(s))
      return
    }
    const result = res.result
    if (!result || result.type === 'error') {
      ui.render({ view: 'error', code: mapCode(result && result.error && result.error.code) })
      return
    }
    s.result = result
    ui.render({ view: 'result', result, titleHint: s.ctx.titleHint, thumbnail: s.ctx.poster, height: V.knownHeight(result, s.ctx) })
  }

  function autoClose(ms) {
    clearTimeout(closeTimer)
    const tick = () => {
      if (!ui.panelOpen) return
      if (ui.isOverUI(px, py)) {
        closeTimer = setTimeout(tick, 900)
        return
      }
      ui.close()
    }
    closeTimer = setTimeout(tick, ms)
  }

  async function openInApp(s, ctx, noPlaylist) {
    const res = await send({ type: 'yk:open', ctx, noPlaylist })
    if (session !== s) return
    if (res.ok) {
      ui.render({ view: 'success', kind: 'opened' })
      autoClose(1800)
    } else failure(s, res.error, () => openInApp(s, ctx, noPlaylist))
  }

  async function download(s, option) {
    const request = V.requestFor(s.result, option, s.ctx)
    const res = await send({ type: 'yk:download', ctx: s.ctx, request })
    if (session !== s) return
    if (!res.ok) {
      failure(s, res.error, () => download(s, option))
      return
    }
    const first = res.items && res.items[0]
    const kind = res.action === 'opened' ? 'opened' : first && first.duplicate ? 'duplicate' : 'queued'
    ui.render({ view: 'success', kind, title: request.title })
    autoClose(kind === 'opened' ? 1800 : 2600)
  }

  async function onAction(a) {
    const s = session
    if (!s || !a) return
    switch (a.type) {
      case 'download':
        if (s.result) await download(s, a.option)
        break
      case 'open':
        await openInApp(s, s.ctx, false)
        break
      case 'open-playlist': {
        const p = s.result && s.result.type === 'playlist' ? s.result.playlist : null
        await openInApp(s, p && U.isHttpUrl(p.url) ? { ...s.ctx, url: p.url } : s.ctx, false)
        break
      }
      case 'retry':
        if (a.force) s.ctx.drm = false
        await probe(s)
        break
      case 'launch': {
        ui.render({ view: 'launching' })
        const res = await send({ type: 'yk:launch' })
        if (session !== s) return
        if (res.ok) await (s.retry ? s.retry() : probe(s))
        else ui.render({ view: 'launch-failed' })
        break
      }
      case 'follow':
        void send({ type: 'yk:open', view: 'downloads' })
        ui.close()
        break
      case 'close':
        ui.close()
        break
      case 'pair-start': {
        const res = await send({ type: 'yk:pair-start' })
        showPair(s, res.ok ? res.pair : null)
        break
      }
      default:
        break
    }
  }

  /* ------------------------------ for the service worker ------------------------------ */

  let lastContext = { target: null, x: -1, y: -1 }
  function onContextMenu(e) {
    const path = e.composedPath ? e.composedPath() : []
    lastContext = { target: path[0] || e.target, x: e.clientX, y: e.clientY }
  }

  function contextTarget(msg) {
    const el = lastContext.target
    const isMedia = msg.mediaType === 'video' || msg.mediaType === 'audio'
    if (!isMedia && U.isHttpUrl(msg.linkUrl)) {
      const a = el && el.closest ? el.closest('a[href]') : null
      const text = a ? U.cleanText(a.textContent || '', 200) : ''
      return { url: msg.linkUrl, frameUrl: location.href, isTop: Sites.isTop, titleHint: text || Sites.pageTitle(), how: 'link' }
    }
    let video = el && el.localName === 'video' ? el : null
    if (!video && lastContext.x >= 0) video = findVideoAt(lastContext.x, lastContext.y)
    if (video) return buildCtx(video)
    if (el && el.localName === 'audio') {
      const src = Sites.directSrc(el)
      if (src) return { url: src, frameUrl: location.href, isTop: Sites.isTop, titleHint: Sites.pageTitle(), how: 'direct' }
    }
    return { url: location.href.split('#')[0], frameUrl: location.href, isTop: Sites.isTop, titleHint: Sites.pageTitle(), how: Sites.isTop ? 'page' : 'frame' }
  }

  function deepVideos(limit = 20000) {
    const out = new Set(registry)
    const list = document.getElementsByTagName('video')
    for (let i = 0; i < list.length; i++) out.add(list[i])
    if (out.size) return out
    // nothing in the light DOM: walk shadow roots (on demand only — popup / shortcut)
    let seen = 0
    const walk = (root, depth) => {
      const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
      for (let n = tw.nextNode(); n && seen < limit; n = tw.nextNode()) {
        seen++
        if (n.localName === 'video') out.add(n)
        const sr = depth < 6 ? shadowOf(n) : null
        if (sr) walk(sr, depth + 1)
      }
    }
    walk(document.documentElement, 0)
    return out
  }

  /** Main video of this frame for the popup button / Alt+Shift+Y: biggest visible, playing wins. */
  function describeMainVideo() {
    let best = null
    for (const v of deepVideos()) {
      if (!v.isConnected) continue
      const r = v.getBoundingClientRect()
      const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0))
      const hgt = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0))
      const area = w * hgt
      if (area < 120 * 68) continue
      const cs = getComputedStyle(v)
      if (cs.visibility === 'hidden' || cs.display === 'none') continue
      let score = area
      if (!v.paused && !v.ended) score *= 2
      if (v.muted && !v.controls) score *= 0.85
      if (v.readyState >= 2) score *= 1.1
      if (!best || score > best.score) best = { score, v }
    }
    return best ? { score: best.score, ctx: buildCtx(best.v) } : null
  }

  function onMessage(msg, _sender, sendResponse) {
    if (!msg || typeof msg.type !== 'string' || disposed) return false
    if (msg.type === 'yk:toast') {
      if (Sites.isTop && typeof msg.text === 'string') {
        ui.setTheme(pageTheme())
        ui.toast(U.cleanText(msg.text, 160), msg.tone === 'error' || msg.tone === 'info' ? msg.tone : 'success')
      }
      sendResponse({ ok: true })
      return false
    }
    if (msg.type === 'yk:context-target') {
      let ctx = null
      try {
        ctx = contextTarget(msg)
      } catch {
        ctx = null
      }
      sendResponse({ ok: true, ctx })
      return false
    }
    return false
  }

  /* ------------------------------ lifecycle ------------------------------ */

  function dispose() {
    if (disposed) return
    disposed = true
    observer.disconnect()
    clearTimeout(countTimer)
    clearTimeout(evalTimer)
    clearTimeout(idleTimer)
    clearTimeout(closeTimer)
    clearTimeout(pairTimer)
    removeEventListener('pointermove', onPointerMove, true)
    removeEventListener('scroll', queueEval, true)
    document.removeEventListener('loadedmetadata', onMediaMeta, true)
    document.documentElement.removeEventListener('mouseleave', onPointerOut)
    document.removeEventListener('visibilitychange', onVisibility)
    document.removeEventListener('contextmenu', onContextMenu, true)
    document.removeEventListener('yakala:dispose', dispose)
    try {
      chrome.storage.onChanged.removeListener(onStorage)
      chrome.runtime.onMessage.removeListener(onMessage)
    } catch {
      /* context already gone */
    }
    ui.destroy()
    if (globalThis.__yakalaContent === api) globalThis.__yakalaContent = null
  }

  function onMediaMeta(e) {
    if (e.target && e.target.localName === 'video') {
      register(e.target)
      scheduleCount()
    }
  }

  addEventListener('pointermove', onPointerMove, { capture: true, passive: true })
  addEventListener('scroll', queueEval, { capture: true, passive: true })
  document.addEventListener('loadedmetadata', onMediaMeta, true)
  document.documentElement.addEventListener('mouseleave', onPointerOut)
  document.addEventListener('visibilitychange', onVisibility)
  document.addEventListener('contextmenu', onContextMenu, true)
  document.addEventListener('yakala:dispose', dispose)
  try {
    chrome.storage.onChanged.addListener(onStorage)
    chrome.runtime.onMessage.addListener(onMessage)
  } catch {
    /* injected into a dying context */
  }
  observer.observe(document.documentElement, { childList: true, subtree: true })
  scanInitial()
  scheduleCount()
  void loadSettings()

  const api = { version: VERSION, describeMainVideo, dispose }
  globalThis.__yakalaContent = api
})()
