/*
 * Yakala — the extension moves to the version the installed app ships.
 *
 * Chromium reads an unpacked extension from its folder only when it loads it. After Yakala updated
 * itself the folder (<install>\resources\extension) holds newer files than the ones that run, until
 * the browser restarts. This part reloads the extension by itself, at most once per version and only
 * when all of this holds:
 *   - the app that answers says it ships a newer version than the one that runs (ping's `extension`);
 *   - the manifest in OUR folder says exactly that version. A folder that is not the app's never does,
 *     and nothing is reloaded there (the popup says how to do it by hand);
 *   - it was not tried for this version before (storage.local), so it can never become a loop;
 *   - the browser can load what lies there now. What it cannot load it switches off for good;
 *   - nobody is using the extension right now.
 */
import * as api from './api.js'

/** Between two looks for the app that only serve this: a ping to this computer. (Other uses ask it anyway.) */
const LOOK_EVERY_MS = 15 * 60_000
/** Time without a click on anything of ours. */
export const QUIET_MS = 120_000

/** 1.10.0 > 1.9.3; anything that is no dotted number is never newer. */
export function isNewer(a, b) {
  const parse = (v) => (typeof v === 'string' && /^\d{1,5}(\.\d{1,5}){0,3}$/.test(v) ? v.split('.').map(Number) : null)
  const x = parse(a)
  const y = parse(b)
  if (!x || !y) return false
  for (let i = 0; i < 4; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  return false
}

/** A file of our folder as it is now (chrome.runtime.getManifest() is the one that was loaded). */
async function fromDisk(file) {
  const res = await fetch(chrome.runtime.getURL(file), { cache: 'no-store' })
  if (!res.ok) throw new Error(`${file}: ${res.status}`)
  return res.text()
}

/** The folders of _locales: one for each language of the app, in the browser's spelling (pt_BR). */
const LOCALE_FOLDERS = ['tr', 'en', 'de', 'es', 'id', 'it', 'pt_BR', 'ru']

/** What a module imports: our files say it at the start of a line. */
const IMPORT = /^(?:import|export)\b(?:[^'"`;()=]*\bfrom)?\s*['"]([^'"]+)['"]/gm

/**
 * Every file without which the browser would switch the extension off (what the manifest names, and the
 * texts of each language) or could not start its background (what that imports). Throws when one is
 * missing or a JSON file is broken. `read` gives the text of a file.
 */
export async function neededFiles(m, read) {
  const files = new Set(['manifest.json'])
  const add = (v) => typeof v === 'string' && v && files.add(v.replace(/^\//, ''))
  add(m.background && m.background.service_worker)
  for (const s of m.content_scripts || []) [...(s.js || []), ...(s.css || [])].forEach(add)
  Object.values(m.icons || {}).forEach(add)
  if (m.action) {
    add(m.action.default_popup)
    const icon = m.action.default_icon
    if (typeof icon === 'string') add(icon)
    else Object.values(icon || {}).forEach(add)
  }
  if (m.default_locale) for (const lang of [m.default_locale, ...LOCALE_FOLDERS]) add(`_locales/${lang}/messages.json`)
  // The list grows while it is walked through.
  for (const file of files) {
    const text = await read(file)
    if (file.endsWith('.json')) JSON.parse(text)
    if (file.endsWith('.js')) for (const [, to] of text.matchAll(IMPORT)) add(new URL(to, `https://extension/${file}`).pathname)
  }
  return [...files]
}

/** The browser is new enough for this manifest, and everything is there. */
async function canLoad(m) {
  const browser = /Chrome\/(\d+)/.exec(navigator.userAgent)
  if (browser && parseInt(m.minimum_chrome_version, 10) > Number(browser[1])) return false
  return neededFiles(m, fromDisk).then(
    () => true,
    () => false
  )
}

/** The person clicked something of ours (popup, in-page button, menu, shortcut). */
export function noteUse() {
  chrome.storage.session.set({ lastUse: Date.now() }).catch(() => {})
}

async function isQuiet() {
  if (api.isBusy()) return false
  const { lastUse } = await chrome.storage.session.get('lastUse')
  if (typeof lastUse === 'number' && Date.now() - lastUse < QUIET_MS) return false
  // The popup, or one of our pages in a tab, is open.
  return (await chrome.runtime.getContexts({ contextTypes: ['POPUP', 'TAB'] })).length === 0
}

/** What to do about the version the app ships: the conditions above, one after the other. */
async function decide(shipped) {
  if (!isNewer(shipped, chrome.runtime.getManifest().version)) return 'nothing'
  const manifest = await fromDisk('manifest.json').then(JSON.parse).catch(() => null)
  if (!manifest || manifest.version !== shipped) return 'other-folder'
  const tried = async () => (await chrome.storage.local.get('reloadedFor')).reloadedFor === shipped
  if (await tried()) return 'tried'
  if (!(await canLoad(manifest)) || !(await isQuiet())) return 'wait'
  // Noted before the reload: whatever happens to it, there is no second one for this version.
  await chrome.storage.local.set({ reloadedFor: shipped }).catch(() => {})
  return (await tried()) ? 'reload' : 'tried'
}

async function renew(shipped) {
  const what = await decide(shipped)
  // Only when it cannot help itself the popup says what to do, not while it merely waits.
  if (what === 'other-folder' || what === 'tried') await chrome.storage.session.set({ updateHint: { version: shipped, why: what } })
  else await chrome.storage.session.remove('updateHint')
  if (what === 'reload') chrome.runtime.reload()
}

export function initSelfUpdate() {
  // Firefox installs new versions of the signed add-on itself (update_url).
  if (api.IS_FIREFOX) return
  let deciding = false
  api.onConnectionChange((connected, info) => {
    if (!connected || !info || typeof info.extension !== 'string' || deciding) return
    deciding = true
    void renew(info.extension)
      .catch(() => {})
      .finally(() => (deciding = false))
  })
  // Now and then the app is asked for nothing else. The background starts whenever the browser does something; one that
  // never sleeps, because a film plays or a page keeps loading, has a timer (which goes with the background that sleeps).
  const look = () => void lookNowAndThen(look).catch(() => {})
  look()
}

async function lookNowAndThen(again) {
  const { lastLook } = await chrome.storage.session.get('lastLook')
  const since = typeof lastLook === 'number' ? Date.now() - lastLook : LOOK_EVERY_MS
  // Less than nothing: the computer's clock was set back.
  if (since >= 0 && since < LOOK_EVERY_MS) {
    setTimeout(again, LOOK_EVERY_MS - since)
    return
  }
  await chrome.storage.session.set({ lastLook: Date.now() })
  setTimeout(again, LOOK_EVERY_MS)
  await api.discover({ fresh: true })
}
