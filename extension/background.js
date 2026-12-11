/*
 * Yakala — extension background (Manifest V3, ES module): Chrome's service worker, Firefox's event
 * page (the same file; scripts/build-firefox.mjs only changes the manifest).
 *
 * Owns everything that needs privileges: talking to the desktop app (lib/api.js), pairing with it
 * where the add-on's origin is not fixed (lib/pairing.js, Firefox), network sniffing
 * (lib/sniff.js), cookies (lib/context.js — read only when the user clicks), context menus, the
 * Alt+Shift+Y command and the optional download hand-off. Content scripts and the popup reach it
 * through chrome.runtime messages ("yk:*").
 *
 * Every listener is registered synchronously during start-up (MV3 rule: a woken service worker
 * only receives events whose listeners were added in the first turn). Each part starts on its own:
 * an API one browser lacks must not silence the others.
 */
import './lib/i18n.js'
import './lib/util.js'
import * as api from './lib/api.js'
import * as pairing from './lib/pairing.js'
import { initSniffer, listMedia, findMedia, setVideoCount, candidatesFor } from './lib/sniff.js'
import { sanitizeCtx, buildProbeRequest, buildDownloadRequest } from './lib/context.js'
import { initMenus, refreshMenuTitles } from './lib/menus.js'
import { initHandoff } from './lib/handoff.js'
import { initSelfUpdate, noteUse } from './lib/self-update.js'

const I18N = globalThis.YakalaI18n
const U = globalThis.YakalaUtil
const EXTENSION_ORIGIN = chrome.runtime.getURL('')

/* ------------------------------------------------------------------------------------ */
/* Language: follow the app, fall back to the browser UI language                         */
/* ------------------------------------------------------------------------------------ */

async function loadLanguage() {
  try {
    const { appLang } = await chrome.storage.local.get('appLang')
    I18N.setLang(appLang === 'tr' || appLang === 'en' ? appLang : I18N.browserDefault())
  } catch {
    /* keep the default */
  }
}
const langReady = loadLanguage()

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !('appLang' in changes)) return
  const next = changes.appLang.newValue
  I18N.setLang(next === 'tr' || next === 'en' ? next : I18N.browserDefault())
  refreshMenuTitles()
})

/* ------------------------------------------------------------------------------------ */
/* Helpers                                                                                */
/* ------------------------------------------------------------------------------------ */

function failure(e) {
  const code = e && typeof e.code === 'string' ? e.code : 'unknown'
  const message = e && e.message ? String(e.message).slice(0, 300) : ''
  return { ok: false, error: { code, message } }
}

function errorKey(e) {
  const code = e && e.code
  // A menu or shortcut action of an add-on that has to pair first: the popup does the pairing.
  if (code === 'pair-required') return 'toastPairRequired'
  return code && I18N.STRINGS.tr[`err.${code}.title`] ? `err.${code}.title` : 'toastFailed'
}

/** Starts one part of the background; if this browser lacks something it needs, the rest still starts. */
function startPart(name, fn) {
  try {
    fn()
  } catch (e) {
    console.warn(`[yakala] ${name} could not start:`, e && e.message ? e.message : e)
  }
}

/** Small confirmation inside the page (top frame); silently skipped where no content script runs. */
async function toast(tabId, key, tone = 'success') {
  if (tabId == null || tabId < 0) return
  await langReady
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'yk:toast', text: I18N.t(key), tone }, { frameId: 0 })
  } catch {
    /* chrome:// page, web store, PDF viewer … */
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  return tab || null
}

/** Runs `fn`; if the app is not running, starts it (yakala://open) and runs `fn` once more. */
async function withApp(tabId, fn) {
  try {
    return await fn()
  } catch (e) {
    if (!e || e.code !== 'app-offline') throw e
    void toast(tabId, 'toastLaunching', 'info')
    await api.launch(tabId)
    return await fn()
  }
}

/** Extension pages (popup, also when opened as a tab) name their target tab explicitly. */
function isExtensionPage(sender) {
  return typeof sender.url === 'string' && sender.url.startsWith(EXTENSION_ORIGIN)
}

async function targetOf(msg, sender) {
  if (sender.tab && !isExtensionPage(sender)) {
    return { tab: sender.tab, frameId: sender.frameId || 0, fromPage: true }
  }
  const tabId = Number(msg.tabId)
  if (!Number.isInteger(tabId) || tabId < 0) throw Object.assign(new Error('tabId required'), { code: 'invalid-url' })
  const tab = await chrome.tabs.get(tabId)
  return { tab, frameId: Number.isInteger(msg.frameId) ? msg.frameId : undefined, fromPage: false }
}

/** The main video of a tab across all frames (largest visible, playing wins); the page itself otherwise. */
async function mainContext(tab) {
  let best = null
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => {
        const c = globalThis.__yakalaContent
        return c && typeof c.describeMainVideo === 'function' ? c.describeMainVideo() : null
      }
    })
    for (const r of results || []) {
      const v = r && r.result
      if (v && v.ctx && typeof v.score === 'number' && (!best || v.score > best.score)) best = { ...v, frameId: r.frameId }
    }
  } catch {
    /* no access to this tab */
  }
  const ctx = best && sanitizeCtx(best.ctx)
  if (ctx) return { ctx, frameId: best.frameId }
  return {
    ctx: { url: tab.url, frameUrl: tab.url, isTop: true, titleHint: U.cleanText(tab.title || '', 300), how: 'page' },
    frameId: 0
  }
}

/** What was right-clicked: the content script resolves permalinks; Chrome's info is the fallback. */
async function contextFromClick(info, tab) {
  try {
    const res = await chrome.tabs.sendMessage(
      tab.id,
      { type: 'yk:context-target', linkUrl: info.linkUrl, srcUrl: info.srcUrl, mediaType: info.mediaType },
      { frameId: info.frameId || 0 }
    )
    const ctx = sanitizeCtx(res && res.ctx)
    if (ctx) return ctx
  } catch {
    /* no content script in that frame */
  }
  const media = info.mediaType === 'video' || info.mediaType === 'audio'
  const url = media
    ? U.httpOnly(info.srcUrl) || U.httpOnly(info.frameUrl) || U.httpOnly(info.pageUrl)
    : U.httpOnly(info.linkUrl) || U.httpOnly(info.srcUrl) || U.httpOnly(info.frameUrl) || U.httpOnly(info.pageUrl)
  if (!url) return null
  return { url, frameUrl: U.httpOnly(info.frameUrl) || U.httpOnly(info.pageUrl), isTop: !info.frameId, titleHint: U.cleanText(tab.title || '', 300) }
}

/* ------------------------------------------------------------------------------------ */
/* Start-up registrations                                                                 */
/* ------------------------------------------------------------------------------------ */

startPart('sniffer', () => initSniffer())

startPart('context menus', () =>
  initMenus((action, info, tab) => {
    noteUse()
    void (async () => {
      if (!tab || tab.id == null || tab.id < 0) return
      await langReady
      const ctx = await contextFromClick(info, tab)
      if (!ctx) {
        void toast(tab.id, 'err.invalid-url.title', 'error')
        return
      }
      const frameId = info.frameId || 0
      try {
        await withApp(tab.id, async () => {
          if (action === 'open') {
            const request = await buildProbeRequest(ctx, tab, frameId, { sameFrameOnly: true })
            await api.call('open', { request })
            void toast(tab.id, 'toastOpened')
            return
          }
          const candidates = await candidatesFor(tab.id, frameId, { sameFrameOnly: true })
          const request = await buildDownloadRequest({ url: ctx.url, title: ctx.titleHint || tab.title, noPlaylist: true }, tab, ctx)
          const res = await api.call('download', { request, mode: 'quick', candidates })
          const first = res.items && res.items[0]
          void toast(tab.id, res.action === 'opened' ? 'toastOpened' : first && first.duplicate ? 'toastDuplicate' : 'toastQueued')
        })
      } catch (e) {
        void toast(tab.id, errorKey(e), 'error')
      }
    })()
  })
)

startPart('download hand-off', () =>
  initHandoff({
    notify: (key, tone) => {
      void activeTab().then((tab) => tab && toast(tab.id, key, tone))
    }
  })
)

startPart('pairing', () => pairing.initPairing())

startPart('self-update', () => initSelfUpdate())

startPart('keyboard shortcut', () =>
  chrome.commands.onCommand.addListener((command, tabArg) => {
    if (command !== 'download-main-video') return
    noteUse()
    void (async () => {
      const tab = tabArg && tabArg.id != null ? tabArg : await activeTab()
      if (!tab || !U.isHttpUrl(tab.url)) return
      await langReady
      const { ctx, frameId } = await mainContext(tab)
      try {
        await withApp(tab.id, async () => {
          const request = await buildProbeRequest(ctx, tab, frameId)
          await api.call('open', { request })
          void toast(tab.id, 'toastOpened')
        })
      } catch (e) {
        void toast(tab.id, errorKey(e), 'error')
      }
    })()
  })
)

/**
 * Tells the app the extension is there. Without this the app only learns about the extension
 * when the user first uses it, so its setup guide would keep waiting after "Load unpacked".
 * Silent when Yakala is not running.
 */
function announce() {
  return api.discover({ fresh: true }).catch(() => {})
}

startPart('start-up announce', () =>
  chrome.runtime.onStartup.addListener(() => {
    void announce()
  })
)

startPart('install', () =>
  chrome.runtime.onInstalled.addListener((details) => {
    void announce()
    void (async () => {
      try {
        const cur = await chrome.storage.local.get(['showButton', 'handoff', 'disabledSites'])
        const patch = {}
        if (cur.showButton === undefined) patch.showButton = true
        if (cur.handoff === undefined) patch.handoff = false
        if (!Array.isArray(cur.disabledSites)) patch.disabledSites = []
        if (Object.keys(patch).length) await chrome.storage.local.set(patch)
      } catch {
        /* ignore */
      }
      // Firefox injects the manifest's content scripts into open tabs by itself: a second copy would only replace the first.
      if ((details.reason === 'install' || details.reason === 'update') && !api.IS_FIREFOX) await injectIntoOpenTabs()
    })()
  })
)

/** Manifest content scripts only reach pages loaded after install (in Chrome); bring already-open tabs along. */
async function injectIntoOpenTabs() {
  const scripts = chrome.runtime.getManifest().content_scripts || []
  const main = scripts.find((s) => s.world === 'MAIN')
  const isolated = scripts.find((s) => s.world !== 'MAIN')
  let tabs = []
  try {
    tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] })
  } catch {
    return
  }
  await Promise.all(
    tabs
      .filter((t) => t.id != null && !t.discarded)
      .map(async (t) => {
        const target = { tabId: t.id, allFrames: true }
        if (main) await chrome.scripting.executeScript({ target, files: main.js, world: 'MAIN' }).catch(() => {})
        if (isolated) await chrome.scripting.executeScript({ target, files: isolated.js }).catch(() => {})
      })
  )
}

/* ------------------------------------------------------------------------------------ */
/* Messages from content scripts and the popup                                            */
/* ------------------------------------------------------------------------------------ */

function mediaRow(i) {
  const row = { id: i.id, url: i.url, kind: i.kind }
  for (const k of ['ext', 'mime', 'size', 'height', 'duration', 'variants', 'label']) if (i[k] !== undefined) row[k] = i[k]
  if (i.drm) row.drm = true
  if (i.live) row.live = true
  if (i.older) row.older = true
  return row
}

const HANDLERS = {
  async 'yk:probe'(msg, sender) {
    await langReady
    const { tab, frameId, fromPage } = await targetOf(msg, sender)
    let ctx = sanitizeCtx(msg.ctx)
    let media = null
    if (!fromPage && typeof msg.mediaId === 'string') {
      media = await findMedia(tab.id, msg.mediaId)
      if (!media) throw Object.assign(new Error('media gone'), { code: 'not-found' })
      ctx = { url: media.url, frameUrl: U.httpOnly(tab.url), isTop: true, titleHint: U.cleanText(tab.title || '', 300) }
    }
    if (!ctx) throw Object.assign(new Error('no url'), { code: 'invalid-url' })
    const request = await buildProbeRequest(ctx, tab, media ? media.frameId : frameId, { sameFrameOnly: fromPage, media })
    const res = await api.call('probe', { request })
    return { ok: true, result: res.result }
  },

  async 'yk:download'(msg, sender) {
    const { tab } = await targetOf(msg, sender)
    const ctx = sanitizeCtx(msg.ctx) || {}
    const media = !isExtensionPage(sender) || typeof msg.mediaId !== 'string' ? null : await findMedia(tab.id, msg.mediaId)
    const request = await buildDownloadRequest(msg.request, tab, ctx, { media })
    const res = await api.call('download', { request, mode: msg.mode === 'ask' ? 'ask' : 'quick' })
    return { ok: true, action: res.action, items: Array.isArray(res.items) ? res.items : [] }
  },

  async 'yk:open'(msg, sender) {
    if (typeof msg.view === 'string' || !msg.ctx) {
      const view = ['downloads', 'settings', 'extension'].includes(msg.view) ? msg.view : undefined
      await api.call('open', view ? { view } : {})
      return { ok: true, action: 'opened' }
    }
    const { tab, frameId, fromPage } = await targetOf(msg, sender)
    const ctx = sanitizeCtx(msg.ctx)
    if (!ctx) throw Object.assign(new Error('no url'), { code: 'invalid-url' })
    const media = fromPage || typeof msg.mediaId !== 'string' ? null : await findMedia(tab.id, msg.mediaId)
    const request = await buildProbeRequest(ctx, tab, frameId, { sameFrameOnly: fromPage, media, noPlaylist: msg.noPlaylist === true })
    await api.call('open', { request })
    return { ok: true, action: 'opened' }
  },

  async 'yk:launch'(msg, sender) {
    const tabId = sender.tab && !isExtensionPage(sender) ? sender.tab.id : Number.isInteger(msg.tabId) ? msg.tabId : undefined
    await api.launch(tabId)
    return { ok: true }
  },

  async 'yk:videos'(msg, sender) {
    if (sender.tab && !isExtensionPage(sender)) await setVideoCount(sender.tab.id, sender.frameId || 0, msg.count, msg.sources)
    return { ok: true }
  },

  async 'yk:app-status'() {
    const s = await api.status()
    const info = s.info ? { version: s.info.version, language: s.info.language, defaultQuality: s.info.defaultQuality } : null
    // paired:false: Yakala runs, this add-on has to pair first (Firefox). refused: an older Yakala that knows no such add-on.
    return { ok: true, connected: s.connected, paired: s.connected ? s.paired !== false : undefined, refused: s.code === 'forbidden', info }
  },

  async 'yk:pair-start'() {
    return { ok: true, pair: await pairing.start() }
  },

  async 'yk:pair-state'() {
    return { ok: true, pair: await pairing.getState() }
  },

  async 'yk:tab-media'(msg) {
    const tabId = Number(msg.tabId)
    if (!Number.isInteger(tabId)) return { ok: true, items: [] }
    return { ok: true, items: (await listMedia(tabId)).map(mediaRow) }
  },

  async 'yk:main-context'(msg, sender) {
    const { tab } = await targetOf(msg, sender)
    if (!U.isHttpUrl(tab.url)) return { ok: false, error: { code: 'unsupported-page', message: '' } }
    return { ok: true, ...(await mainContext(tab)) }
  },

  async 'yk:recent'() {
    const res = await api.call('status', {})
    return { ok: true, stats: res.stats, recent: Array.isArray(res.recent) ? res.recent : [] }
  }
}

/** What a person does with the popup or the in-page button: the extension does not reload itself under their hands. */
const BY_HAND = new Set(['yk:probe', 'yk:download', 'yk:open', 'yk:launch', 'yk:pair-start'])

startPart('messages', () =>
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!sender || sender.id !== chrome.runtime.id || !msg || typeof msg.type !== 'string') return false
    const handler = HANDLERS[msg.type]
    if (!handler) return false
    if (BY_HAND.has(msg.type)) noteUse()
    Promise.resolve()
      .then(() => handler(msg, sender))
      .then(
        (res) => sendResponse(res),
        (e) => sendResponse(failure(e))
      )
    return true // async response
  })
)
