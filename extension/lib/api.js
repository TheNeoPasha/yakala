/*
 * Yakala — client for the desktop app's local API (background only: Chrome's service worker,
 * Firefox's event page). Protocol: docs/extension-protocol.md. Every request is a JSON POST to
 * http://127.0.0.1:<port>/v1/<endpoint> with the X-Yakala-Client header.
 *
 * Chromium browsers load the extension with its pinned id, which the app trusts. Firefox gives the
 * add-on a random origin, so the app trusts it only once the user approved it (lib/pairing.js):
 * the secret it got then is kept in storage.local and shown in X-Yakala-Pair, together with the id
 * of the Yakala that gave it (`store`; another Windows user's Yakala has another one). An add-on
 * that is not paired still finds the app (ping answers paired:false); everything else answers
 * 'pair-required'.
 */

export const DEFAULT_PORTS = Array.from({ length: 10 }, (_, i) => 47821 + i)
export const VERSION = chrome.runtime.getManifest().version
const PAIR_HEADER = 'X-Yakala-Pair'
const PING_TIMEOUT_MS = 800
// A pairing poll waits up to 8 s in the app for the user's answer.
const TIMEOUTS = { ping: PING_TIMEOUT_MS, probe: 180_000, download: 30_000, open: 10_000, status: 3_000, pair: 15_000 }
// A first start includes reading Chrome's "Open Yakala?" prompt and a cold start of the app; the
// wait ends as soon as the app answers, so being generous only delays the "not installed" message.
const LAUNCH_WAIT_MS = 30_000
const INSTANCE = /^[A-Za-z0-9_-]{16,64}$/
const SECRET = /^[A-Za-z0-9_-]{20,256}$/
const STORE = /^[A-Za-z0-9_-]{16,64}$/

/** Firefox and its forks: the only browsers with runtime.getBrowserInfo (in the background). */
export const IS_FIREFOX = (() => {
  try {
    // eslint-disable-next-line no-undef
    return typeof browser !== 'undefined' && !!browser && !!browser.runtime && typeof browser.runtime.getBrowserInfo === 'function'
  } catch {
    return false
  }
})()

export class AppError extends Error {
  constructor(code, message, status) {
    super(message || code)
    this.name = 'AppError'
    this.code = code
    this.status = status
  }
}

let port = null
let info = null
let discovering = null
let inflight = 0
let keepAliveTimer = null
const listeners = new Set()
/** undefined: not read yet; null: none. */
let secretCache
/** The id of the Yakala the secret came from (pairStore). undefined: not read yet; null: none known. */
let storeCache
let instancePromise = null
let namePromise = null

/** Called with (connected: boolean, info) whenever the connection state changes. */
export function onConnectionChange(cb) {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

function setState(nextPort, nextInfo) {
  const was = !!port
  port = nextPort
  info = nextInfo
  if (nextPort) chrome.storage.session.set({ apiPort: nextPort }).catch(() => {})
  else chrome.storage.session.remove('apiPort').catch(() => {})
  if (was !== !!nextPort || nextInfo) for (const cb of listeners) cb(!!nextPort, nextInfo)
}

async function candidatePorts() {
  try {
    // Developer override (not in the UI): chrome.storage.local.set({ apiPortsOverride: [12345] })
    const { apiPortsOverride } = await chrome.storage.local.get('apiPortsOverride')
    if (Array.isArray(apiPortsOverride)) {
      const ports = apiPortsOverride.filter((p) => Number.isInteger(p) && p > 0 && p < 65536)
      if (ports.length) return ports
    }
  } catch {
    /* storage unavailable → defaults */
  }
  return DEFAULT_PORTS
}

/* ------------------------------ which browser, which install ------------------------------ */

const BRAND_NAMES = { 'Microsoft Edge': 'Edge', 'Google Chrome': 'Chrome', YaBrowser: 'Yandex', 'Naver Whale': 'Whale', CocCoc: 'Cốc Cốc', 'Coc Coc': 'Cốc Cốc' }

/**
 * The browser's own name from its UA client hints: the brand that is neither Chromium's nor a
 * GREASE one ("Not A(Brand"), else Chrome, else Chromium. "Opera GX 115", "Yandex 25", "Edge 142" …
 */
export function brandName(brands) {
  const real = (Array.isArray(brands) ? brands : []).filter((b) => b && typeof b.brand === 'string' && !/not.?a.?brand/i.test(b.brand))
  const own = real.find((b) => !/^(Chromium|Google Chrome)$/i.test(b.brand))
  const pick = own || real.find((b) => /^Google Chrome$/i.test(b.brand)) || real.find((b) => /^Chromium$/i.test(b.brand))
  if (!pick) return null
  const name = BRAND_NAMES[pick.brand] || pick.brand.replace(/^(Microsoft|Google)\s+/i, '')
  return pick.version ? `${name} ${pick.version}` : name
}

/** The same from the user agent string, when there are no client hints: the vendor's token before Chrome's. */
export function uaName(ua) {
  const tokens = [
    [/Edg\/(\d+)/, 'Edge'],
    [/OPR\/(\d+)/, 'Opera'],
    [/YaBrowser\/(\d+)/, 'Yandex'],
    [/Whale\/(\d+)/, 'Whale'],
    [/coc_coc_browser\/(\d+)/, 'Cốc Cốc'],
    [/Vivaldi\/(\d+(?:\.\d+)?)/, 'Vivaldi'],
    [/Firefox\/(\d+)/, 'Firefox'],
    [/Chrome\/(\d+)/, 'Chrome']
  ]
  for (const [re, name] of tokens) {
    const m = re.exec(ua || '')
    if (m) return `${name} ${m[1]}`
  }
  return 'Chromium'
}

/** Vivaldi calls itself Chrome by default (brand masking); its tabs carry Vivaldi's own data. */
async function isVivaldi() {
  try {
    const tabs = await chrome.tabs.query({})
    return tabs.some((t) => t && (t.vivExtData !== undefined || t.extData !== undefined))
  } catch {
    return false
  }
}

async function detectBrowser() {
  if (IS_FIREFOX) {
    try {
      // eslint-disable-next-line no-undef
      const i = await browser.runtime.getBrowserInfo()
      if (i && typeof i.name === 'string' && i.name) return `${i.name} ${String(i.version || '').split('.')[0]}`.trim()
    } catch {
      /* fall through to the UA string */
    }
    return uaName(navigator.userAgent)
  }
  let name = null
  try {
    name = brandName(navigator.userAgentData && navigator.userAgentData.brands)
  } catch {
    name = null
  }
  if (!name) name = uaName(navigator.userAgent)
  if (/^Chrome\b/.test(name) && (await isVivaldi())) return 'Vivaldi'
  return name
}

/** "Chrome 142", "Firefox 161", "Opera GX 115" …: what the app shows for this browser. */
export function browserName() {
  if (!namePromise) namePromise = detectBrowser().catch(() => 'Chromium')
  return namePromise
}

function randomId(bytes) {
  const raw = crypto.getRandomValues(new Uint8Array(bytes))
  let s = ''
  for (const b of raw) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/**
 * A random id for this browser install, made once and kept in storage.local: the app tells two
 * browsers apart by it (Vivaldi and Chrome both say "Chrome"), never by their names.
 */
export function instanceId() {
  if (!instancePromise) {
    instancePromise = (async () => {
      try {
        const { instanceId: known } = await chrome.storage.local.get('instanceId')
        if (typeof known === 'string' && INSTANCE.test(known)) return known
      } catch {
        /* storage unavailable: a new id for this run */
      }
      const id = randomId(16)
      try {
        await chrome.storage.local.set({ instanceId: id })
      } catch {
        /* ignore */
      }
      return id
    })()
  }
  return instancePromise
}

async function clientHeader() {
  return `extension/${VERSION} (${await instanceId()})`
}

/* ------------------------------ the pairing secret (Firefox) ------------------------------ */

async function pairSecret() {
  if (secretCache !== undefined) return secretCache
  try {
    const { pairSecret: s } = await chrome.storage.local.get('pairSecret')
    secretCache = typeof s === 'string' && SECRET.test(s) ? s : null
  } catch {
    secretCache = null
  }
  return secretCache
}

const storeOf = (x) => (x && typeof x.store === 'string' && STORE.test(x.store) ? x.store : null)

/**
 * The id of the Yakala that gave the secret, or null: an add-on paired before Yakala named itself
 * learns it as soon as a Yakala accepts its secret. It stays after the secret was dropped, so that
 * pairing again goes to the same Yakala.
 */
async function pairStore() {
  if (storeCache !== undefined) return storeCache
  try {
    storeCache = storeOf({ store: (await chrome.storage.local.get('pairStore')).pairStore })
  } catch {
    storeCache = null
  }
  return storeCache
}

async function setPairStore(store) {
  const next = typeof store === 'string' && STORE.test(store) ? store : null
  if (next === (await pairStore())) return
  storeCache = next
  try {
    if (next) await chrome.storage.local.set({ pairStore: next })
    else await chrome.storage.local.remove('pairStore')
  } catch {
    /* kept for this run at least */
  }
}

/** Keeps the secret the app handed out when the user approved this add-on (lib/pairing.js), and the id of that Yakala. */
export async function setPairSecret(secret, store) {
  if (typeof secret !== 'string' || !SECRET.test(secret)) throw new AppError('bad-request', 'not a pairing secret')
  secretCache = secret
  storeCache = typeof store === 'string' && STORE.test(store) ? store : null
  try {
    await chrome.storage.local.set(storeCache ? { pairSecret: secret, pairStore: storeCache, pairLost: false } : { pairSecret: secret, pairLost: false })
    if (!storeCache) await chrome.storage.local.remove('pairStore')
  } catch {
    /* kept for this run at least */
  }
}

/**
 * The Yakala that gave the secret does not know it any more: it was removed there (Bağlantıyı kaldır),
 * or that Yakala lost its pairings. Only discover() decides this.
 */
async function dropPairSecret() {
  secretCache = null
  try {
    await chrome.storage.local.remove('pairSecret')
    await chrome.storage.local.set({ pairLost: true })
  } catch {
    /* ignore */
  }
}

/** Whether a pairing this add-on had was refused since (the popup then says "Yeniden bağlan"). */
export async function pairingLost() {
  try {
    return (await chrome.storage.local.get('pairLost')).pairLost === true
  } catch {
    return false
  }
}

/* ------------------------------ requests ------------------------------ */

async function post(targetPort, endpoint, body, timeoutMs, { withSecret = true } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Yakala-Client': await clientHeader() }
  const secret = withSecret ? await pairSecret() : null
  if (secret) headers[PAIR_HEADER] = secret
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  let res
  try {
    res = await fetch(`http://127.0.0.1:${targetPort}/v1/${endpoint}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body || {}),
      signal: ctrl.signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer'
    })
  } catch (e) {
    clearTimeout(timer)
    if (ctrl.signal.aborted) throw new AppError('timeout', `${endpoint} timed out`)
    throw new AppError('unreachable', String((e && e.message) || e))
  }
  try {
    let json = null
    try {
      json = await res.json()
    } catch {
      /* not our server */
    }
    if (!json || typeof json !== 'object') throw new AppError('unreachable', `HTTP ${res.status} without a Yakala body`)
    if (!json.ok) {
      const err = json.error || {}
      const code = typeof err.code === 'string' ? err.code : 'unknown'
      // 'not-paired' is not "Yakala is not running": it runs, but this add-on has to pair (again). A
      // secret it was shown is not dropped here: this may be another Windows user's Yakala. discover
      // decides by the id the refusal names (`store`).
      const failed = new AppError(code === 'not-paired' ? 'pair-required' : code, err.message, res.status)
      if (code === 'not-paired' && secret) failed.secretRefused = true
      if (storeOf(err)) failed.store = err.store
      const wait = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('Retry-After') : NaN)
      if (wait > 0) failed.retryAfterMs = wait * 1000
      throw failed
    }
    return json
  } catch (e) {
    if (e instanceof AppError) throw e
    if (ctrl.signal.aborted) throw new AppError('timeout', `${endpoint} timed out`)
    throw new AppError('unreachable', String((e && e.message) || e))
  } finally {
    clearTimeout(timer)
  }
}

async function extInfo() {
  return { version: VERSION, browser: await browserName(), instance: await instanceId() }
}

/**
 * A secret goes only to a port known to be Yakala's, never to every port of the scan. `store: true`
 * asks which Yakala it is (answered to add-ons that may pair: Firefox).
 */
async function pingPort(p, withSecret) {
  const res = await post(p, 'ping', { ext: await extInfo(), store: true }, PING_TIMEOUT_MS, { withSecret })
  if (res.app !== 'yakala') throw new AppError('unreachable', 'not Yakala')
  return res
}

/** The app's language, as it says it ("tr", "pt-BR"); whether this extension speaks it, lib/i18n.js decides when it is used. */
async function rememberLanguage(next) {
  if (typeof next !== 'string' || !/^[a-z]{2,3}(-[A-Z]{2})?$/.test(next)) return
  try {
    const { appLang } = await chrome.storage.local.get('appLang')
    if (appLang !== next) await chrome.storage.local.set({ appLang: next })
  } catch {
    /* ignore */
  }
}

/** Yakala answered, but refused this add-on (an older Yakala that knows no Firefox): not "offline". */
function refusalOf(error) {
  const all = error && Array.isArray(error.errors) ? error.errors : [error]
  return all.find((e) => e instanceof AppError && (e.code === 'forbidden' || e.code === 'pair-required')) || null
}

/** The same, or its own Yakala cannot read its pairings right now ('pair-unknown'): either way Yakala runs. */
function answerOf(error) {
  return refusalOf(error) || (error instanceof AppError && error.code === 'pair-unknown' ? error : null)
}

/** Other Yakalas answered, but not the one this add-on was paired with (closed, starting, slow, or its data was reset). */
const notOwn = () => Object.assign(new AppError('unreachable', 'The Yakala this add-on was paired with did not answer'), { others: true })

/**
 * One look for the app: the last known port first, then every candidate port in parallel (a closed
 * localhost port can take ~2 s to refuse on Windows, so a sequential scan would be slow), pinged
 * without the pairing secret.
 *
 * A paired add-on (Firefox) knows the Yakala that gave its secret by that Yakala's id (`store`). On a
 * computer where two Windows users run Yakala the other user's may answer first, or alone while this
 * user's is closed or starting, and its "not paired" must not make the add-on forget a secret its own
 * Yakala still knows:
 *  - the secret is shown to its own Yakala; when that one did not answer, to the others that did, the
 *    first answer first (its id changes with its local key: whoever accepts the secret is its own);
 *  - it is dropped only when its own Yakala says "not paired" (Bağlantıyı kaldır, or it lost its
 *    pairings). Otherwise it is kept, and Yakala counts as not running (or as 'pair-unknown');
 *  - without a secret, its own Yakala is the one to pair with; another one never is;
 *  - an add-on paired before Yakala named itself (no id) keeps the old rule: the secret is dropped
 *    only when every Yakala that answered refused it and none was unsure (busy, gone meanwhile, or
 *    late to answer the scan). It learns the id from the first Yakala that accepts its secret.
 * A port that refused the secret is never kept as the connection while the secret is: the next look
 * scans again.
 */
async function look() {
  let secret = await pairSecret()
  const own = await pairStore()
  const mine = (x) => !!own && storeOf(x) === own
  const another = (x) => !!own && !!storeOf(x) && storeOf(x) !== own
  const use = (p, res) => {
    setState(p, res)
    void rememberLanguage(res.language)
    return { port: p, info: res }
  }
  /** It accepted the secret, so it is the add-on's own Yakala (one whose id changed with its key is taken over). */
  const accepted = async (p, res) => {
    if (secret && storeOf(res) && storeOf(res) !== own) await setPairStore(storeOf(res))
    return use(p, res)
  }
  const forget = async () => {
    await dropPairSecret()
    secret = null
  }
  // Ports that answered "not paired" to the secret in this look.
  const refused = new Set()

  let known = port
  if (!known) {
    try {
      known = (await chrome.storage.session.get('apiPort')).apiPort || null
    } catch {
      known = null
    }
  }
  if (known) {
    try {
      const res = await pingPort(known, true)
      if (res.paired !== false) return await accepted(known, res)
      // not paired: this Yakala, unless it is another one than the add-on's own (that one is looked for)
      if (!another(res)) return use(known, res)
    } catch (e) {
      // moved or gone → scan; a "not paired" may be another Windows user's Yakala on this port now
      if (e instanceof AppError && e.secretRefused) {
        refused.add(known)
        if (mine(e)) await forget()
      } else if (e instanceof AppError && e.code === 'pair-unknown' && mine(e)) throw e
    }
  }

  const ports = await candidatePorts()
  const scans = ports.map((p) => pingPort(p, false).then((res) => ({ port: p, info: res })))
  let first
  try {
    first = await Promise.any(scans)
  } catch (e) {
    throw refusalOf(e) || e
  }
  // The pinned extension; an add-on without a secret whose own Yakala (if it knows one) may be this one.
  if (first.info.paired !== false || (!secret && !another(first.info))) return use(first.port, first.info)
  const settled = await Promise.allSettled(scans)
  const answers = settled.filter((r) => r.status === 'fulfilled').map((r) => r.value)
  const ownAnswer = own ? answers.find((a) => mine(a.info)) : undefined
  if (!secret) {
    // Not paired (any more): its own Yakala, or one that does not say which it is; never another one.
    const pick = ownAnswer || answers.find((a) => !another(a.info))
    if (pick) return use(pick.port, pick.info)
    throw notOwn()
  }
  let unsure = settled.some((r) => r.status === 'rejected' && r.reason instanceof AppError && r.reason.code === 'timeout')
  for (const a of ownAnswer ? [ownAnswer] : [first, ...answers.filter((x) => x.port !== first.port)]) {
    if (refused.has(a.port)) continue
    try {
      const res = await pingPort(a.port, true)
      if (res.paired !== false) return await accepted(a.port, res)
      unsure = true
    } catch (e) {
      if (e instanceof AppError && e.secretRefused) {
        refused.add(a.port)
        // Its own Yakala does not know it any more: dropped, and pairing again goes there.
        if (mine(e)) {
          await forget()
          return use(a.port, a.info)
        }
      } else if (e instanceof AppError && e.code === 'pair-unknown' && mine(e)) {
        throw e
      } else {
        unsure = true
      }
    }
  }
  // Its own Yakala did not say "not paired": the secret is kept.
  if (own) throw ownAnswer ? new AppError('unreachable', 'Yakala could not check the pairing') : notOwn()
  if (unsure) throw new AppError('unreachable', 'Yakala could not check the pairing')
  await forget()
  return use(first.port, first.info)
}

/**
 * Finds the app (see look). With `fresh` the cached port is re-pinged instead of trusted.
 * `info.paired === false`: Yakala runs, and this add-on has to pair first.
 */
export function discover({ fresh = false } = {}) {
  if (port && !fresh) return Promise.resolve({ port, info })
  if (discovering) return discovering
  discovering = (async () => {
    try {
      return await look()
    } catch (e) {
      setState(null, null)
      const answer = answerOf(e)
      if (answer) throw answer
      const offline = new AppError('app-offline', 'Yakala is not running')
      if (e && e.others) offline.others = true
      throw offline
    } finally {
      discovering = null
    }
  })()
  return discovering
}

/** A pending fetch alone does not keep an MV3 service worker alive; extension API calls do. */
function holdAwake() {
  if (inflight++ === 0) {
    keepAliveTimer = setInterval(() => {
      chrome.runtime.getPlatformInfo().catch(() => {})
    }, 20_000)
  }
}

function releaseAwake() {
  if (--inflight <= 0) {
    inflight = 0
    clearInterval(keepAliveTimer)
    keepAliveTimer = null
  }
}

const needsPairing = (found) => !!found && !!found.info && found.info.paired === false

/** Calls an endpoint; on a dead connection it re-discovers the app once and retries. */
export async function call(endpoint, body) {
  holdAwake()
  try {
    const first = await discover()
    // Known not to be paired: the app would answer 'not-paired'.
    if (needsPairing(first)) throw new AppError('pair-required', 'Pair with Yakala first')
    try {
      return await post(first.port, endpoint, body, TIMEOUTS[endpoint] || 30_000)
    } catch (e) {
      if (!(e instanceof AppError)) throw e
      if (e.code === 'unreachable') setState(null, null)
      else if (!e.secretRefused) {
        if (e.code === 'pair-required' && info) info = { ...info, paired: false }
        throw e
      }
      // Gone, or it does not know the secret (any more): look again. Another Windows user's Yakala may
      // hold this port now; the secret is dropped only when the Yakala that gave it says so.
      const again = await discover({ fresh: true })
      if (needsPairing(again)) throw new AppError('pair-required', 'Pair with Yakala first')
      return await post(again.port, endpoint, body, TIMEOUTS[endpoint] || 30_000)
    }
  } finally {
    releaseAwake()
  }
}

/**
 * The pair endpoint (lib/pairing.js): `{code}` asks the user, `{request}` asks for the answer. Never
 * with a secret: pairing is for an add-on that has none the app knows. It goes where discover leads:
 * the Yakala this add-on was paired with when it knows one, never another one; else the first that answers.
 */
export async function pair(body) {
  holdAwake()
  try {
    const found = await discover()
    const payload = body && typeof body.code === 'string' ? { ...body, ext: await extInfo() } : body
    return await post(found.port, 'pair', payload, TIMEOUTS.pair, { withSecret: false })
  } finally {
    releaseAwake()
  }
}

/** Fresh connection check for the popup. `paired: false`: Yakala runs, this add-on has to pair. */
export async function status() {
  try {
    const found = await discover({ fresh: true })
    return { connected: true, port: found.port, info: found.info, paired: found.info.paired !== false }
  } catch (e) {
    return { connected: false, code: e && e.code }
  }
}

export const isConnected = () => !!port
/** A request to the app is running (lib/self-update.js waits for it). */
export const isBusy = () => inflight > 0
export const appInfo = () => info

/**
 * Starts the desktop app through its yakala:// protocol (the OS asks once whether to allow it)
 * and waits until it answers (`waitMs`, 30 s unless a test says otherwise).
 */
export async function launch(tabId, { waitMs = LAUNCH_WAIT_MS } = {}) {
  const url = 'yakala://open'
  try {
    let target = tabId
    let tab = null
    if (target == null) {
      ;[tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
      target = tab && tab.id
    } else if (IS_FIREFOX) {
      tab = await chrome.tabs.get(target).catch(() => null)
    }
    // Firefox asks itself whether to open the link with Yakala; from one of its own pages (a new tab,
    // about:addons) the tab may end on an error page instead, so there only from a web page. The user
    // can always start Yakala by hand while this waits.
    const usable = !IS_FIREFOX || (!!tab && /^https?:/i.test(tab.url || ''))
    // Navigating a tab to an external protocol hands it to the OS; the page itself stays.
    if (target != null && usable) await chrome.tabs.update(target, { url })
    else if (!IS_FIREFOX) await chrome.tabs.create({ url })
  } catch {
    /* even if this fails the user may start the app by hand while we wait */
  }
  holdAwake()
  try {
    const deadline = Date.now() + waitMs
    let last = null
    while (Date.now() < deadline) {
      try {
        return await discover({ fresh: true })
      } catch (e) {
        // It runs, but refuses this add-on, wants it paired or cannot check it now: waiting longer changes nothing.
        if (answerOf(e)) throw e
        last = e
        await new Promise((r) => setTimeout(r, 700))
      }
    }
    // Started, waited, and only Yakalas that do not know this add-on answered: the one it was paired
    // with is gone (its data was reset) or does not start here. Its id no longer counts, and the old
    // rule decides: the secret goes only when every Yakala that answers refuses it, then the add-on pairs again.
    if (last && last.others) {
      await setPairStore(null)
      try {
        return await discover({ fresh: true })
      } catch (e) {
        if (answerOf(e)) throw e
      }
    }
    throw new AppError('launch-failed', 'Yakala did not start')
  } finally {
    releaseAwake()
  }
}
