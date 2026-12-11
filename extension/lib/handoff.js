/*
 * Yakala — optional hand-off of browser downloads (setting "Tarayıcı indirmelerini devral",
 * off by default). A large file of a common type is offered to the app (multi-connection, resumable)
 * while the browser goes on loading it. Only when the app has the first bytes of the same file is the
 * browser's own download cancelled and removed from its list. Whatever goes wrong before that (the app
 * is closed, the link works once, the site wants to see a browser, no answer in time) changes nothing:
 * the browser's download is never paused and never touched.
 */
import * as api from './api.js'
import { collectCookies } from './context.js'

const U = globalThis.YakalaUtil
export const HANDOFF_MIN_BYTES = 2 * 1024 * 1024

const EXTENSIONS = new Set([
  'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'iso', 'img',
  'exe', 'msi', 'msix', 'msixbundle', 'appx', 'appxbundle', 'dmg', 'pkg', 'deb', 'rpm', 'apk',
  'mp4', 'mkv', 'webm', 'mov', 'avi', 'wmv', 'flv', 'm4v', 'mpg', 'mpeg',
  'mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus', 'aac'
])

const MIME_EXT = {
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/vnd.rar': 'rar',
  'application/x-rar-compressed': 'rar',
  'application/x-7z-compressed': '7z',
  'application/gzip': 'gz',
  'application/x-tar': 'tar',
  'application/x-msdownload': 'exe',
  'application/x-msdos-program': 'exe',
  'application/x-msi': 'msi',
  'application/x-iso9660-image': 'iso',
  'application/vnd.android.package-archive': 'apk',
  'video/mp4': 'mp4',
  'video/x-matroska': 'mkv',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/flac': 'flac',
  'audio/wav': 'wav'
}

function nameExt(path) {
  const base = String(path || '').split(/[\\/]/).pop() || ''
  const m = /\.([a-z0-9]{1,10})$/i.exec(base)
  return m ? m[1].toLowerCase() : ''
}

const sizeOf = (item) => Math.max(item.totalBytes || 0, item.fileSize || 0)

/** Pure eligibility rule (exported for tests). */
export function isHandoffCandidate(item) {
  if (!item || item.state !== 'in_progress') return false
  if (item.byExtensionId) return false // started by an extension (incl. us) → leave alone
  if (item.incognito) return false // the app keeps a history; private windows stay private
  const url = item.finalUrl || item.url || ''
  if (!/^https?:\/\//i.test(url)) return false // blob:, data:, filesystem:
  if (sizeOf(item) < HANDOFF_MIN_BYTES) return false
  const ext = nameExt(item.filename) || U.extOf(url) || MIME_EXT[(item.mime || '').toLowerCase()] || ''
  return EXTENSIONS.has(ext)
}

/**
 * What the hand-off needs: the optional "downloads" permission and, in Firefox, also the optional
 * "website activity" data collection that the Firefox manifest declares for it
 * (scripts/build-firefox.mjs). Firefox lets the user grant or withdraw each one in about:addons.
 * The popup asks for the same (popup.js DOWNLOADS_REQUEST).
 */
export const HANDOFF_PERMISSIONS = api.IS_FIREFOX
  ? { permissions: ['downloads'], data_collection: ['websiteActivity'] }
  : { permissions: ['downloads'] }

/** Whether everything the hand-off needs is granted right now. */
async function handoffGranted() {
  try {
    return (await chrome.permissions.contains(HANDOFF_PERMISSIONS)) === true
  } catch {
    return false
  }
}

/** The stored switch is not enough: everything it asked for must still be granted. */
async function switchedOn() {
  try {
    return (await chrome.storage.local.get('handoff')).handoff === true && !!chrome.downloads && (await handoffGranted())
  } catch {
    return false
  }
}

/** Whether a permissions.onAdded / onRemoved change touches something the hand-off needs. */
const concernsHandoff = (p) =>
  !!p && Object.entries(HANDOFF_PERMISSIONS).some(([key, names]) => Array.isArray(p[key]) && p[key].some((n) => names.includes(n)))

let listening = false

function listen(notify) {
  if (listening || !chrome.downloads || !chrome.downloads.onCreated) return
  listening = true
  const naming = chrome.downloads.onDeterminingFilename
  if (naming && !api.IS_FIREFOX) {
    // Chromium asks before it names the file. Until suggest() the bytes keep coming, but the download
    // neither finishes nor opens a "Save as" window: the offer is settled before the user sees anything.
    // The browser stops waiting by itself after 15 s.
    naming.addListener((item, suggest) => {
      void (async () => {
        const offered = isHandoffCandidate(item) && (await switchedOn())
        if (offered) await takeOver(item, notify)
        // Only what goes on needs a name: for a download that is over the browser would list an error of the extension.
        if (!offered || (await lookUp(item.id))?.state === 'in_progress') suggest()
      })()
      return true
    })
    return
  }
  // Firefox has the event in name only: it never fires. (And its pause() closes the connection, which a
  // link that works once does not survive: nothing is paused there either.)
  chrome.downloads.onCreated.addListener(async (item) => {
    if (!(await switchedOn())) return
    const now = await withSize(item)
    if (isHandoffCandidate(now)) await takeOver(now, notify)
  })
}

/**
 * `downloads` is an optional permission ("Manage your downloads" is only asked for when the user
 * turns the hand-off on in the popup), so chrome.downloads exists only once it is granted: listen
 * right away when it is, or as soon as it gets granted. Call during start-up. (Firefox may only
 * fill in browser.downloads at the next start of its event page: listen() runs then, too.)
 */
export function initHandoff({ notify }) {
  listen(notify)
  chrome.permissions.onAdded.addListener((p) => {
    if (!concernsHandoff(p)) return
    listen(notify)
    // The popup's switch asks for all of it, and the popup may have closed during the browser's
    // prompt. Firefox can also grant each part in about:addons: on only once all of it is granted.
    void handoffGranted().then((ok) => {
      if (ok) chrome.storage.local.set({ handoff: true }).catch(() => {})
    })
  })
  chrome.permissions.onRemoved.addListener((p) => {
    if (concernsHandoff(p)) chrome.storage.local.set({ handoff: false }).catch(() => {})
  })
}

/** The browser's download as it is now; undefined: it is not in its list any more. */
async function lookUp(id) {
  try {
    return (await chrome.downloads.search({ id }))[0]
  } catch {
    return undefined
  }
}

/** Firefox tells of a download before it knows how large it is; moments later it does. */
async function withSize(item) {
  let now = item
  for (let i = 0; i < 20 && now && now.state === 'in_progress' && sizeOf(now) <= 0; i++) {
    await new Promise((r) => setTimeout(r, 150))
    now = await lookUp(item.id)
  }
  return now
}

/**
 * Nothing here may lose the file. Until Yakala says that it has it, the browser's download is only looked at. It
 * may end in any way meanwhile: what counts is what it is once it was canceled, and one that finished stays.
 */
async function takeOver(item, notify) {
  try {
    await api.discover({ fresh: true })
    const landed = item.finalUrl || item.url
    const referrer = U.httpOnly(item.referrer)
    const name = String(item.filename || '').split(/[\\/]/).pop() || U.fileNameOf(landed)
    // The address that was clicked is what Yakala keeps (it can be asked again later, when the signed one it
    // led to has expired); the one the browser ended on is asked first.
    const request = { url: U.httpOnly(item.url) || landed, finalUrl: landed, kind: 'file', qualityId: 'file', source: 'extension' }
    if (name) request.title = name
    request.expectedSize = sizeOf(item)
    // As the browser asks: sites tie a session or a "you are human" pass to the user agent.
    request.headers = { 'User-Agent': navigator.userAgent }
    if (referrer) {
      request.pageUrl = referrer
      request.headers.Referer = referrer
    }
    // the page the link was clicked on decides, as for the browser's own request (no Strict cross-site, and
    // none when it does not say which page that was); Firefox says which cookie store (container) the
    // download belongs to
    const store = typeof item.cookieStoreId === 'string' && item.cookieStoreId ? { cookieStoreId: item.cookieStoreId } : null
    const cookies = await collectCookies([landed, item.url, referrer], store, { topUrl: referrer, strict: !!referrer })
    if (cookies.length) request.cookies = cookies
    // Finished, canceled or failed meanwhile: there is nothing to take over.
    const now = await lookUp(item.id)
    if (!now || now.state !== 'in_progress') return
    const answer = await api.call('download', { request, mode: 'take' })
    if (answer.action !== 'taken') return
    // (Canceling a finished download does nothing.)
    await chrome.downloads.cancel(item.id).catch(() => {})
    const end = await lookUp(item.id)
    if (end && end.state === 'complete') return // it was faster (Firefox, or Chromium after its 15 s)
    await chrome.downloads.erase({ id: item.id }).catch(() => {})
    notify('toastHandoff', 'success')
  } catch {
    /* the browser keeps its download */
  }
}
