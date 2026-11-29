/*
 * Yakala — optional hand-off of browser downloads (setting "Tarayıcı indirmelerini devral",
 * off by default). Large files of common types are paused, sent to the app (multi-connection,
 * resumable) and then removed from the browser's list. If the app is not running, or refuses,
 * the browser download simply resumes — the user never loses a download.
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

/** Pure eligibility rule (exported for tests). */
export function isHandoffCandidate(item) {
  if (!item || item.state !== 'in_progress') return false
  if (item.byExtensionId) return false // started by an extension (incl. us) → leave alone
  if (item.incognito) return false // the app keeps a history; private windows stay private
  const url = item.finalUrl || item.url || ''
  if (!/^https?:\/\//i.test(url)) return false // blob:, data:, filesystem:
  const size = Math.max(item.totalBytes || 0, item.fileSize || 0)
  if (size < HANDOFF_MIN_BYTES) return false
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

/** Whether a permissions.onAdded / onRemoved change touches something the hand-off needs. */
const concernsHandoff = (p) =>
  !!p && Object.entries(HANDOFF_PERMISSIONS).some(([key, names]) => Array.isArray(p[key]) && p[key].some((n) => names.includes(n)))

let listening = false

function listen(notify) {
  if (listening || !chrome.downloads || !chrome.downloads.onCreated) return
  listening = true
  chrome.downloads.onCreated.addListener((item) => {
    void takeOver(item, notify)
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

async function takeOver(item, notify) {
  let enabled = false
  try {
    enabled = (await chrome.storage.local.get('handoff')).handoff === true
  } catch {
    return
  }
  if (!enabled || !chrome.downloads || !isHandoffCandidate(item)) return
  // The stored switch is not enough: everything it asked for must still be granted.
  if (!(await handoffGranted())) return
  try {
    await chrome.downloads.pause(item.id)
  } catch {
    return // already finished or not pausable
  }
  const giveBack = () => chrome.downloads.resume(item.id).catch(() => {})
  try {
    await api.discover({ fresh: true })
  } catch {
    await giveBack()
    return
  }
  try {
    const url = item.finalUrl || item.url
    const referrer = U.httpOnly(item.referrer)
    const name = String(item.filename || '').split(/[\\/]/).pop() || U.fileNameOf(url)
    const request = { url, kind: 'file', qualityId: 'file', source: 'extension' }
    if (name) request.title = name
    const size = Math.max(item.totalBytes || 0, item.fileSize || 0)
    if (size > 0) request.expectedSize = size
    if (referrer) {
      request.pageUrl = referrer
      request.headers = { Referer: referrer }
    }
    // the page the link was clicked on decides, as for the browser's own request (no Strict cross-site);
    // Firefox says which cookie store (container) the download belongs to
    const store = typeof item.cookieStoreId === 'string' && item.cookieStoreId ? { cookieStoreId: item.cookieStoreId } : null
    const cookies = await collectCookies([url, item.url, referrer], store, { topUrl: referrer })
    if (cookies.length) request.cookies = cookies
    await api.call('download', { request, mode: 'quick' })
    await chrome.downloads.cancel(item.id).catch(() => {})
    await chrome.downloads.erase({ id: item.id }).catch(() => {})
    notify('toastHandoff', 'success')
  } catch {
    await giveBack()
  }
}
