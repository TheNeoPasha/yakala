/*
 * Yakala — browser action popup.
 * Home: connection pill, "Bu sayfadaki videoyu indir", sniffed media, recent downloads, settings.
 * In Firefox also: pairing with Yakala (the code to confirm in Yakala's window) and, when the user
 * took site access away, a button to give it back.
 * Detail: the same quality menu as the in-page panel (lib/menu-view.js), inline.
 *
 * `popup.html?tab=<id>` targets a specific tab (used when the popup is opened as a page, e.g. by
 * tests); otherwise the active tab of the current window.
 */
const I18N = globalThis.YakalaI18n
const U = globalThis.YakalaUtil
const V = globalThis.YakalaView
const { h, icon, logo } = V
const t = (k, v) => I18N.t(k, v)

const params = new URLSearchParams(location.search)
const asPage = params.has('tab')
const app = document.getElementById('app')

const state = {
  tab: null,
  supported: false,
  connection: 'checking', // checking | connected | offline | launching | pair (Yakala runs, pair first) | refused (an older Yakala)
  pair: null, // lib/pairing.js state while connection is 'pair'
  access: true, // Firefox: the add-on may read every site
  updateHint: null, // { version, why }: the app ships a newer extension, and reloading by itself did not help
  media: [],
  recent: [],
  settings: { showButton: true, handoff: false, disabledSites: [], movedButton: false },
  spotReset: false, // "Düğme konumu sıfırlandı" is showing
  detail: null // { ctx, frameId, mediaId, result, view, retry }
}

/* ------------------------------ plumbing ------------------------------ */

async function send(msg) {
  try {
    const res = await chrome.runtime.sendMessage(msg)
    return res || { ok: false, error: { code: 'unknown' } }
  } catch (e) {
    return { ok: false, error: { code: 'unknown', message: String(e) } }
  }
}

const sheet = new CSSStyleSheet()
sheet.replaceSync(V.CSS)
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]

const darkQuery = matchMedia('(prefers-color-scheme: dark)')
const theme = () => (darkQuery.matches ? 'dark' : 'light')
function applyTheme() {
  document.documentElement.dataset.theme = theme()
  for (const el of document.querySelectorAll('.ykm')) el.dataset.theme = theme()
}
darkQuery.addEventListener('change', applyTheme)

const pageHost = () => (state.tab ? U.hostOf(state.tab.url) : '')

function mapCode(code) {
  if (!code) return 'unknown'
  if (code === 'app-offline' || code === 'unreachable') return 'app-offline'
  return I18N.STRINGS.tr[`err.${code}.title`] !== undefined ? code : 'unknown'
}

/* ------------------------------ home ------------------------------ */

function header() {
  const pill = h('span', { class: 'pill', 'data-state': state.connection, role: 'status' }, h('span', { class: 'dot' }))
  if (state.connection === 'connected') pill.append(t('popupConnected'))
  else if (state.connection === 'checking') pill.append(t('popupChecking'), '…')
  else if (state.connection === 'launching') pill.append(t('launching'))
  else if (state.connection === 'pair') pill.append(t('popupPairPill'))
  else if (state.connection === 'refused') pill.append(t('popupDisconnected'))
  else {
    pill.append(t('popupDisconnected'), h('button', { class: 'pill-btn', type: 'button', onclick: launchFromPill }, t('popupStart')))
  }
  return h('header', { class: 'top' }, h('span', { class: 'brand' }, logo(26), 'Yakala'), pill)
}

/** Firefox: pairing with Yakala, shown above everything while it is needed (lib/menu-view.js "pair" view). */
function pairSection() {
  if (state.connection === 'refused') {
    return h(
      'div',
      { class: 'card' },
      h('div', { class: 'notice' }, h('span', { class: 'empty-icon' }, icon('alert', 16)), h('div', null, h('strong', null, t('err.forbidden.title')), t('err.forbidden.body')))
    )
  }
  if (state.connection !== 'pair') return null
  const box = h('div', { class: 'ykm', 'data-theme': theme() })
  V.render(box, { view: 'pair', pair: state.pair || { status: 'idle' } }, { onAction: (a) => void onPairAction(a), lang: I18N.getLang() })
  return h('section', { class: 'pairbox' }, box)
}

/** Firefox only: without access to all sites, the add-on cannot see a page's videos (activeTab does not cover that there). */
function accessSection() {
  if (state.access !== false) return null
  return h(
    'div',
    { class: 'card' },
    h(
      'div',
      { class: 'notice' },
      h('span', { class: 'empty-icon' }, icon('lock', 16)),
      h(
        'div',
        null,
        h('strong', null, t('popupAccessTitle')),
        t('popupAccessBody'),
        h('div', { class: 'notice-actions' }, h('button', { class: 'small-btn', type: 'button', id: 'grant-access', onclick: grantAccess }, t('popupAccessGrant')))
      )
    )
  )
}

/** A newer extension is out and lib/self-update.js could not load it: say how to do it by hand. */
function updateHintSection() {
  const hint = state.updateHint
  if (!hint || state.connection !== 'connected') return null
  return h(
    'div',
    { class: 'card' },
    h(
      'div',
      { class: 'notice' },
      h('span', { class: 'empty-icon' }, icon('reload', 16)),
      h(
        'div',
        null,
        h('strong', null, t('popupUpdateTitle', { v: hint.version })),
        t(hint.why === 'other-folder' ? 'popupUpdateFolder' : 'popupUpdateReload'),
        h('div', { class: 'notice-actions' }, h('button', { class: 'small-btn', type: 'button', id: 'update-how', onclick: () => void send({ type: 'yk:open', view: 'extension' }) }, t('popupUpdateHow')))
      )
    )
  )
}

async function refreshUpdateHint() {
  let next = null
  try {
    const { updateHint } = await chrome.storage.session.get('updateHint')
    if (updateHint && typeof updateHint.version === 'string') next = updateHint
  } catch {
    next = null
  }
  if (JSON.stringify(next) === JSON.stringify(state.updateHint)) return
  state.updateHint = next
  updateSection('update')
}
// The background decides a moment after it has asked the app.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && 'updateHint' in changes) void refreshUpdateHint()
})

const ALL_SITES = { origins: ['<all_urls>'] }

async function checkAccess() {
  if (!U.isFirefox) return
  let ok = true
  try {
    ok = await chrome.permissions.contains(ALL_SITES)
  } catch {
    ok = true
  }
  if (ok === state.access) return
  state.access = ok
  updateSection('access')
}

function grantAccess() {
  // Firefox allows the request only inside the click: nothing may be awaited before it.
  chrome.permissions
    .request(ALL_SITES)
    .then((granted) => {
      state.access = !!granted
      updateSection('access')
      if (granted) void refreshMedia()
    })
    .catch(() => {})
}

let pairTimer = 0

/** The pairing state from the background; while a code waits, every second. */
async function refreshPair() {
  clearTimeout(pairTimer)
  const res = await send({ type: 'yk:pair-state' })
  const pair = res.ok && res.pair ? res.pair : { status: 'error' }
  const was = state.pair
  state.pair = pair
  if (JSON.stringify(pair) !== JSON.stringify(was)) updateSection('pair')
  // Approved in Yakala: once, the popup becomes the connected one.
  if (pair.status === 'paired' && (!was || was.status !== 'paired')) {
    await refreshStatus()
    return
  }
  if (state.connection === 'pair' && (pair.status === 'pending' || pair.status === 'requesting')) pairTimer = setTimeout(() => void refreshPair(), 1000)
}

async function onPairAction(a) {
  if (!a) return
  if (a.type === 'launch') {
    await launchFromPill()
    return
  }
  if (a.type !== 'pair-start') return
  const res = await send({ type: 'yk:pair-start' })
  state.pair = res.ok && res.pair ? res.pair : { status: 'error' }
  updateSection('pair')
  if (state.pair.status === 'pending' || state.pair.status === 'requesting') pairTimer = setTimeout(() => void refreshPair(), 1000)
  else if (state.pair.status === 'paired') await refreshStatus()
}

function hero() {
  if (!state.supported) {
    return h(
      'div',
      { class: 'card' },
      h('div', { class: 'notice' }, h('span', { class: 'empty-icon' }, icon('alert', 16)), h('div', null, h('strong', null, t('popupUnsupported')), t('popupUnsupportedHint')))
    )
  }
  return h(
    'button',
    { class: 'hero', type: 'button', id: 'main-download', onclick: () => void downloadMain() },
    h('span', { class: 'hero-icon' }, icon('download', 20, 2.4)),
    h('span', { class: 'hero-text' }, h('span', { class: 'hero-title' }, t('popupMain')), h('span', { class: 'hero-sub' }, `${pageHost()} · ${t('popupMainHint')}`))
  )
}

function mediaRow(item) {
  const facts = []
  if (item.height) facts.push(U.heightLabel(item.height))
  if (item.duration) facts.push(U.formatDuration(item.duration))
  if (item.size) facts.push(U.formatBytes(item.size, I18N.getLang()))
  if (item.variants > 1) facts.push(t('popupQualities', { n: item.variants }))
  const name = U.fileNameOf(item.url) || U.hostOf(item.url)
  const title = h('span', { class: 'media-title' }, facts.length ? facts.join(' · ') : U.truncate(name, 34))
  if (item.drm) title.append(h('span', { class: 'tag tag-drm' }, t('popupDrm')))
  if (item.live) title.append(h('span', { class: 'tag tag-live' }, t('popupLive')))
  return h(
    'div',
    { class: `media-row${item.older ? ' older' : ''}`, 'data-media': item.id },
    h('span', { class: 'kind', 'data-kind': item.kind }, item.label || U.mediaBadge(item)),
    h('span', { class: 'media-text' }, title, h('span', { class: 'media-sub', title: item.url }, `${U.truncate(name, 40)} · ${U.hostOf(item.url)}`)),
    h('button', { class: 'small-btn', type: 'button', onclick: () => void downloadMedia(item) }, icon('download', 13, 2.4), t('download'))
  )
}

function mediaSection() {
  if (!state.supported) return null
  const current = state.media.filter((m) => !m.older)
  const older = state.media.filter((m) => m.older)
  const card = h('div', { class: 'card', id: 'media-list' })
  if (!state.media.length) {
    card.append(h('div', { class: 'empty' }, h('span', { class: 'empty-icon' }, icon('search', 15)), t('popupMediaEmpty')))
  } else {
    for (const m of current) card.append(mediaRow(m))
    if (older.length) {
      card.append(h('div', { class: 'divider' }, t('popupOlder')))
      for (const m of older) card.append(mediaRow(m))
    }
  }
  return h('section', null, h('div', { class: 'section-title' }, t('popupMediaTitle'), h('span', { class: 'count' }, String(current.length))), card)
}

/** A finished video whose site did not have all of it (Yakala 1.0.6 and newer say so): what to say about it, and what it means. */
function missingOf(item) {
  const n = item.status === 'completed' && Number.isInteger(item.missingPieces) ? item.missingPieces : 0
  if (n < 1) return null
  return n === 1 ? { text: t('popupMissingOne'), tip: t('popupMissingTipOne') } : { text: t('popupMissing', { n }), tip: t('popupMissingTip') }
}

function recentRow(item) {
  const lang = I18N.getLang()
  const missing = missingOf(item)
  const statusText = missing ? missing.text : t(`status.${item.status}`)
  const right = []
  if (item.status === 'downloading') {
    if (item.percent !== undefined) right.push(U.formatPercent(item.percent, lang))
    if (item.speed) right.push(U.formatSpeed(item.speed, lang, t('perSecond')))
  } else if (item.status === 'completed' && item.totalBytes) right.push(U.formatBytes(item.totalBytes, lang))
  const thumb = h('span', { class: 'dl-thumb' }, icon('play', 11))
  if (U.isHttpUrl(item.thumbnail)) {
    const img = h('img', { alt: '', referrerpolicy: 'no-referrer' })
    img.addEventListener('error', () => img.remove())
    img.src = item.thumbnail
    thumb.append(img)
  }
  const pct = item.status === 'completed' ? 100 : Math.max(0, Math.min(100, item.percent || 0))
  const bar = h('div', { class: 'bar' }, h('i', { style: { width: `${pct}%` } }))
  if (['probing', 'merging', 'processing'].includes(item.status) || (item.status === 'downloading' && item.percent === undefined)) bar.setAttribute('data-indeterminate', '')
  return h(
    'div',
    { class: 'dl-row', 'data-status': item.status, 'data-missing': missing ? '' : undefined },
    thumb,
    h(
      'div',
      { class: 'dl-text' },
      h('div', { class: 'dl-title', title: item.title }, item.title),
      h(
        'div',
        { class: 'dl-meta' },
        h('span', { class: 'dl-state', title: missing?.tip }, [statusText, item.qualityLabel].filter(Boolean).join(' · ')),
        missing ? h('span', { class: 'sr-only' }, missing.tip) : null,
        h('span', null, right.join(' · '))
      ),
      bar
    )
  )
}

function downloadsSection() {
  if (state.connection !== 'connected' || !state.recent.length) return null
  return h('section', null, h('div', { class: 'section-title' }, t('popupDownloadsTitle')), h('div', { class: 'card' }, ...state.recent.map(recentRow)))
}

function toggle(id, title, hint, checked, onChange, disabled) {
  return h(
    'button',
    {
      class: 'setting',
      type: 'button',
      role: 'switch',
      id,
      'aria-checked': String(!!checked),
      'aria-disabled': disabled ? 'true' : undefined,
      onclick: () => {
        if (!disabled) void onChange(!checked)
      }
    },
    h('span', { class: 'setting-text' }, h('div', { class: 'setting-title' }, title), hint ? h('div', { class: 'setting-hint' }, hint) : null),
    h('span', { class: 'switch', 'aria-hidden': 'true' })
  )
}

function settingsSection() {
  const s = state.settings
  const host = pageHost()
  const card = h(
    'div',
    { class: 'card' },
    toggle('set-button', t('setShowButton'), t('setShowButtonHint'), s.showButton, (v) => saveSetting({ showButton: v }))
  )
  if (state.supported && host) {
    const on = !s.disabledSites.includes(host)
    card.append(
      toggle('set-site', t('setSite'), host, on && s.showButton, (v) => {
        const next = new Set(s.disabledSites)
        if (v) next.delete(host)
        else next.add(host)
        return saveSetting({ disabledSites: [...next] })
      }, !s.showButton)
    )
  }
  const reset = resetSpotRow()
  if (reset) card.append(reset)
  card.append(toggle('set-handoff', t('setHandoff'), t('setHandoffHint'), s.handoff, (v) => setHandoff(v)))
  return h('section', null, h('div', { class: 'section-title' }, t('popupSettingsTitle')), card)
}

/** Only there once the user has dragged the pill somewhere (there is nothing to reset before). */
function resetSpotRow() {
  if (state.spotReset) {
    // same id: keyboard focus stays on the row that just did its job
    return h(
      'button',
      { class: 'setting', type: 'button', id: 'set-reset-spot', 'data-done': '', 'aria-disabled': 'true' },
      h('span', { class: 'setting-text', role: 'status' }, h('div', { class: 'setting-title' }, t('setResetSpotDone')), h('div', { class: 'setting-hint' }, t('setResetSpotHint'))),
      h('span', { class: 'setting-icon', 'aria-hidden': 'true' }, icon('check', 14, 2.6))
    )
  }
  if (!state.settings.movedButton) return null
  return h(
    'button',
    { class: 'setting', type: 'button', id: 'set-reset-spot', onclick: () => void resetSpot() },
    h('span', { class: 'setting-text' }, h('div', { class: 'setting-title' }, t('setResetSpot')), h('div', { class: 'setting-hint' }, t('setResetSpotHint'))),
    h('span', { class: 'setting-icon', 'aria-hidden': 'true' }, icon('reload', 14))
  )
}

/** Forgets every place the pill was dragged to: open tabs put it back next to the video at once. */
async function resetSpot() {
  // the confirmation first: the storage event that follows must find the row already in its place
  state.settings.movedButton = false
  state.spotReset = true
  updateSection('settings')
  try {
    await chrome.storage.local.remove('buttonSpots')
  } catch {
    state.settings.movedButton = true
    state.spotReset = false
    updateSection('settings')
  }
}

const hasMovedButton = (raw) => Object.keys(U.cleanSpots(raw)).length > 0

// What the hand-off needs (lib/handoff.js HANDOFF_PERMISSIONS): Firefox also asks for the declared
// data collection (the browser's downloads), and the switch is on only while both are granted.
const DOWNLOADS_REQUEST = U.isFirefox ? { permissions: ['downloads'], data_collection: ['websiteActivity'] } : { permissions: ['downloads'] }

async function downloadsGranted() {
  try {
    return await chrome.permissions.contains(DOWNLOADS_REQUEST)
  } catch {
    return false
  }
}

/**
 * The hand-off needs the optional "downloads" permission (Firefox: and the data collection), asked
 * for here, inside the click. If the popup closes while the browser shows its prompt, the
 * background turns the setting on once everything is granted (permissions.onAdded).
 */
async function setHandoff(on) {
  if (!on) {
    await saveSetting({ handoff: false })
    chrome.permissions.remove(DOWNLOADS_REQUEST).catch(() => {})
    return
  }
  let granted = false
  try {
    granted = await chrome.permissions.request(DOWNLOADS_REQUEST)
  } catch {
    granted = false
  }
  if (granted) await saveSetting({ handoff: true })
}

/** " · GPL-3.0-or-later · Kaynak kodu" after the version (lib/project.js); nothing while the address is a placeholder. */
function sourceLink() {
  const P = globalThis.YakalaProject
  if (!P || !P.sourcePublished) return null
  const open = () => void chrome.tabs.create({ url: P.SOURCE_URL }).catch(() => {})
  return [' · ', h('button', { class: 'source-link', type: 'button', id: 'source-link', onclick: open }, `${P.LICENSE} · ${t('popupSource')}`)]
}

function footer() {
  return h(
    'footer',
    { class: 'foot' },
    h('span', null, `v${chrome.runtime.getManifest().version}`, sourceLink()),
    h('button', { class: 'link', type: 'button', onclick: () => void openApp() }, t('popupOpenApp'), icon('external', 12))
  )
}

const SECTIONS = { pair: pairSection, access: accessSection, update: updateHintSection, media: mediaSection, downloads: downloadsSection, settings: settingsSection }

/** A home section with a stable id; an empty, hidden placeholder when there is nothing to show. */
function section(name) {
  const el = SECTIONS[name]() || h('section', { hidden: true })
  el.id = `sec-${name}`
  return el
}

function keepFocus(fn) {
  const focusedId = document.activeElement && document.activeElement.id
  fn()
  if (focusedId) {
    const el = document.getElementById(focusedId)
    if (el && el !== document.activeElement) el.focus({ preventScroll: true })
  }
}

function render() {
  document.documentElement.lang = I18N.getLang()
  keepFocus(() => {
    const parts = [header()]
    if (state.detail) parts.push(detailView())
    else parts.push(h('main', { class: 'main' }, section('pair'), section('access'), section('update'), hero(), section('media'), section('downloads'), section('settings')))
    parts.push(footer())
    app.replaceChildren(...parts.filter(Boolean))
  })
  app.removeAttribute('aria-busy')
  applyTheme()
}

/** Re-renders one home section in place (progress ticks must not rebuild the whole popup). */
function updateSection(name) {
  if (state.detail) return
  const old = document.getElementById(`sec-${name}`)
  if (!old) {
    render()
    return
  }
  keepFocus(() => old.replaceWith(section(name)))
}

/* ------------------------------ detail (quality menu) ------------------------------ */

let detailBox = null

function detailView() {
  const back = h('button', { class: 'back', type: 'button', id: 'back', onclick: closeDetail }, icon('chevronLeft', 16), t('popupBack'))
  detailBox = h('div', { class: 'ykm', 'data-theme': theme() })
  V.attachKeyboard(detailBox)
  V.render(detailBox, state.detail.view, { onAction: (a) => void onAction(a), lang: I18N.getLang() })
  return h('div', { class: 'detail' }, back, detailBox)
}

function showDetailState(view) {
  if (!state.detail) return
  state.detail.view = view
  if (!detailBox || !detailBox.isConnected) {
    render()
  } else {
    V.render(detailBox, view, { onAction: (a) => void onAction(a), lang: I18N.getLang() })
    detailBox.dataset.theme = theme()
  }
  const f = V.initialFocus(detailBox)
  if (f) f.focus({ preventScroll: true })
}

function closeDetail() {
  state.detail = null
  render()
  void refreshMedia()
}

function failure(d, error, retry) {
  if (state.detail !== d) return
  const code = mapCode(error && error.code)
  if (code === 'app-offline') {
    d.retry = retry
    setConnection('offline')
    showDetailState({ view: 'offline' })
  } else if (code === 'pair-required') {
    // Yakala runs, this add-on has to pair first: back home, where the pairing card is.
    state.detail = null
    setConnection('pair')
    render()
    void refreshPair()
  } else showDetailState({ view: 'error', code })
}

async function runProbe(d) {
  showDetailState({ view: 'loading', title: d.title, site: pageHost() })
  const msg = { type: 'yk:probe', tabId: state.tab.id }
  if (d.mediaId) msg.mediaId = d.mediaId
  else {
    msg.ctx = d.ctx
    msg.frameId = d.frameId
  }
  const res = await send(msg)
  if (state.detail !== d) return
  if (!res.ok) {
    failure(d, res.error, () => runProbe(d))
    return
  }
  setConnection('connected')
  const result = res.result
  if (!result || result.type === 'error') {
    showDetailState({ view: 'error', code: mapCode(result && result.error && result.error.code) })
    return
  }
  d.result = result
  showDetailState({ view: 'result', result, titleHint: d.ctx.titleHint, thumbnail: d.ctx.poster, height: V.knownHeight(result, d.ctx) })
}

async function downloadMain() {
  const d = { title: state.tab.title, ctx: null, frameId: 0 }
  state.detail = d
  d.view = { view: 'loading', title: d.title, site: pageHost() }
  render()
  const mc = await send({ type: 'yk:main-context', tabId: state.tab.id })
  if (state.detail !== d) return
  if (!mc.ok || !mc.ctx) {
    showDetailState({ view: 'error', code: 'unsupported' })
    return
  }
  d.ctx = mc.ctx
  d.frameId = mc.frameId
  if (d.ctx.drm) {
    showDetailState({ view: 'error', code: 'drm', hint: true })
    return
  }
  await runProbe(d)
}

async function downloadMedia(item) {
  const d = {
    title: state.tab.title,
    mediaId: item.id,
    ctx: { url: item.url, frameUrl: state.tab.url, isTop: true, titleHint: U.cleanText(state.tab.title || '', 300) }
  }
  state.detail = d
  d.view = { view: 'loading', title: d.title, site: pageHost() }
  render()
  await runProbe(d)
}

function finish(ms) {
  // As a real popup, get out of the way once the download is in the app.
  if (!asPage) setTimeout(() => window.close(), ms)
}

async function openIn(d, ctx) {
  const res = await send({ type: 'yk:open', tabId: state.tab.id, ctx, mediaId: d.mediaId })
  if (state.detail !== d) return
  if (res.ok) {
    showDetailState({ view: 'success', kind: 'opened' })
    finish(1400)
  } else failure(d, res.error, () => openIn(d, ctx))
}

async function onAction(a) {
  const d = state.detail
  if (!d || !a) return
  switch (a.type) {
    case 'download': {
      if (!d.result) return
      const request = V.requestFor(d.result, a.option, d.ctx)
      const res = await send({ type: 'yk:download', tabId: state.tab.id, ctx: d.ctx, request, mediaId: d.mediaId })
      if (state.detail !== d) return
      if (!res.ok) {
        failure(d, res.error, () => onAction(a))
        return
      }
      const first = res.items && res.items[0]
      const kind = res.action === 'opened' ? 'opened' : first && first.duplicate ? 'duplicate' : 'queued'
      showDetailState({ view: 'success', kind, title: request.title })
      void refreshRecent()
      finish(1600)
      break
    }
    case 'open':
      await openIn(d, d.ctx)
      break
    case 'open-playlist': {
      const p = d.result && d.result.type === 'playlist' ? d.result.playlist : null
      await openIn(d, p && U.isHttpUrl(p.url) ? { ...d.ctx, url: p.url } : d.ctx)
      break
    }
    case 'retry':
      if (a.force && d.ctx) d.ctx.drm = false
      await runProbe(d)
      break
    case 'launch': {
      showDetailState({ view: 'launching' })
      setConnection('launching')
      const res = await send({ type: 'yk:launch', tabId: state.tab.id })
      if (state.detail !== d) return
      if (res.ok) {
        setConnection('connected')
        await (d.retry ? d.retry() : runProbe(d))
      } else {
        setConnection('offline')
        showDetailState({ view: 'launch-failed' })
      }
      break
    }
    case 'follow':
      await openApp()
      break
    case 'close':
      closeDetail()
      break
    default:
      break
  }
}

/* ------------------------------ data ------------------------------ */

function setConnection(next) {
  if (state.connection === next) return
  const was = state.connection
  state.connection = next
  const old = app.querySelector('.top')
  if (old) keepFocus(() => old.replaceWith(header()))
  if (next === 'connected') startRecentPolling()
  else updateSection('downloads')
  if (next === 'pair' || next === 'refused' || was === 'pair' || was === 'refused') updateSection('pair')
}

/** connected | offline | pair (Yakala runs, this add-on has to pair first) | refused (an older Yakala refuses this add-on). */
function connectionOf(res) {
  if (!res.ok || !res.connected) return res.ok && res.refused ? 'refused' : 'offline'
  return res.paired === false ? 'pair' : 'connected'
}

async function refreshStatus() {
  const res = await send({ type: 'yk:app-status' })
  const next = connectionOf(res)
  if (res.ok && res.info && (res.info.language === 'tr' || res.info.language === 'en') && res.info.language !== I18N.getLang()) {
    I18N.setLang(res.info.language)
    setConnection(next)
    render()
  } else {
    setConnection(next)
  }
  void refreshUpdateHint()
  if (next === 'pair') await refreshPair()
}

async function refreshMedia() {
  if (!state.supported || !state.tab) return
  const res = await send({ type: 'yk:tab-media', tabId: state.tab.id })
  const items = res.ok && Array.isArray(res.items) ? res.items : []
  const same = JSON.stringify(items) === JSON.stringify(state.media)
  state.media = items
  if (!same) updateSection('media')
}

async function refreshRecent() {
  if (state.connection !== 'connected') return
  const res = await send({ type: 'yk:recent' })
  if (!res.ok) return
  const items = Array.isArray(res.recent) ? res.recent : []
  const same = JSON.stringify(items) === JSON.stringify(state.recent)
  state.recent = items
  if (!same) updateSection('downloads')
}

let recentTimer = 0
function startRecentPolling() {
  if (recentTimer) return
  void refreshRecent()
  recentTimer = setInterval(() => void refreshRecent(), 1000)
}

async function saveSetting(patch) {
  Object.assign(state.settings, patch)
  updateSection('settings')
  try {
    await chrome.storage.local.set(patch)
  } catch {
    /* ignore */
  }
}

async function launchFromPill() {
  setConnection('launching')
  const res = await send({ type: 'yk:launch', tabId: state.tab ? state.tab.id : undefined })
  // Started: connected, or (Firefox) running but waiting to be paired.
  if (res.ok) await refreshStatus()
  else setConnection(mapCode(res.error && res.error.code) === 'pair-required' ? 'pair' : 'offline')
}

async function openApp() {
  const res = await send({ type: 'yk:open', view: 'downloads' })
  if (res.ok) finish(150)
  else if (mapCode(res.error && res.error.code) === 'app-offline') await launchFromPill()
}

/* ------------------------------ start ------------------------------ */

async function start() {
  try {
    const s = await chrome.storage.local.get(['appLang', 'showButton', 'handoff', 'disabledSites', 'buttonSpots'])
    I18N.setLang(s.appLang === 'tr' || s.appLang === 'en' ? s.appLang : I18N.browserDefault())
    // "on" only counts with the permission (it may have been denied after the popup closed, or revoked)
    const handoff = s.handoff === true && (await downloadsGranted())
    if (s.handoff === true && !handoff) chrome.storage.local.set({ handoff: false }).catch(() => {})
    state.settings = {
      showButton: s.showButton !== false,
      handoff,
      disabledSites: Array.isArray(s.disabledSites) ? s.disabledSites : [],
      movedButton: hasMovedButton(s.buttonSpots)
    }
  } catch {
    /* defaults */
  }
  try {
    if (asPage) state.tab = await chrome.tabs.get(Number(params.get('tab')))
    else [state.tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  } catch {
    state.tab = null
  }
  state.supported = !!(state.tab && U.isHttpUrl(state.tab.url))
  render()
  await Promise.all([refreshStatus(), refreshMedia(), checkAccess()])
  setInterval(() => void refreshMedia(), 1500)
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  if (state.detail) {
    e.preventDefault()
    closeDetail()
  }
})

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  let settingsChanged = false
  for (const k of ['showButton', 'handoff', 'disabledSites']) {
    if (changes[k]) {
      const v = changes[k].newValue
      state.settings[k] = k === 'disabledSites' ? (Array.isArray(v) ? v : []) : k === 'showButton' ? v !== false : v === true
      settingsChanged = true
    }
  }
  if (changes.buttonSpots) {
    state.settings.movedButton = hasMovedButton(changes.buttonSpots.newValue)
    // dragged again (another tab) while the confirmation shows: offer the reset again
    if (state.settings.movedButton) state.spotReset = false
    settingsChanged = true
  }
  const lang = changes.appLang && changes.appLang.newValue
  if ((lang === 'tr' || lang === 'en') && lang !== I18N.getLang()) {
    I18N.setLang(lang)
    if (!state.detail) render() // every label changes
  } else if (settingsChanged) {
    updateSection('settings')
  }
})

void start()
