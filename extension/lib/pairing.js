/*
 * Yakala — pairing with the desktop app, for browsers whose add-on origin the app cannot know in
 * advance (Firefox: moz-extension://<random uuid>). The app's side: src/main/core/pairing.ts.
 *
 *   1. start(): a short random code ("K7Q-2M9") goes to the app (POST /v1/pair {code, ext}).
 *      Only once the app took the request is the code shown, in the popup and the in-page panel,
 *      so another add-on that reads the page cannot slip its own request in with the same code.
 *   2. Yakala's window shows the same code: Bağla / Reddet. The background keeps asking for the
 *      answer ({request}); the app waits a few seconds per question.
 *   3. Approved: the secret is kept in storage.local (lib/api.js) with the id of the Yakala that gave
 *      it, and shown on every request.
 *
 * The background owns the state; the popup and the panel read it ("yk:pair-state") and start it
 * ("yk:pair-start"). It survives a restart of the event page in storage.session.
 */
import * as api from './api.js'

/** 32 letters and digits that cannot be confused: no I, O, 0, 1. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const STORE_KEY = 'pairState'
/** "Bağlandı" shows this long; after that the add-on is simply connected. */
const DONE_MS = 15_000
const DEFAULT_WAIT_MS = 2 * 60_000
/** After Bağla or Reddet Yakala takes no new request for this long (core/pairing.ts PAIR_HOLD_MS). */
const HOLD_MS = 3_000

const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n))

/** "K7Q-2M9": six symbols, each from one random byte (256 is a multiple of 32: no bias). */
export function newCode(random = randomBytes) {
  const bytes = random(6)
  let s = ''
  for (let i = 0; i < 6; i++) s += ALPHABET[bytes[i] % ALPHABET.length]
  return `${s.slice(0, 3)}-${s.slice(3)}`
}

/**
 * The answer (or failure) as a state the views know: idle | requesting | pending | paired | denied |
 * expired | busy (another browser's request waits) | hold (Yakala answered one a moment ago) | wait |
 * offline | error.
 */
export function statusOfError(e) {
  const code = e && e.code
  if (code === 'pair-busy') return 'busy'
  if (code === 'pair-hold') return 'hold'
  if (code === 'pair-denied') return 'denied'
  if (code === 'rate-limited') return 'wait'
  if (code === 'app-offline' || code === 'unreachable') return 'offline'
  return 'error'
}

let state = { status: 'idle' }
let polling = false
let restored = null

function save(next) {
  state = next
  try {
    chrome.storage.session.set({ [STORE_KEY]: next }).catch(() => {})
  } catch {
    /* storage unavailable: memory only */
  }
}

/** After a restart of the event page: a request still waiting is asked about again. */
function restore() {
  if (!restored) {
    restored = (async () => {
      try {
        const saved = (await chrome.storage.session.get(STORE_KEY))[STORE_KEY]
        if (saved && saved.status === 'pending' && typeof saved.request === 'string' && saved.expiresAt > Date.now()) {
          state = saved
          void poll()
        }
      } catch {
        /* nothing to resume */
      }
    })()
  }
  return restored
}

/** What the popup and the panel show; while pending with the code. `lost`: a pairing was refused since. */
export async function getState() {
  await restore()
  if (state.status === 'pending' && state.expiresAt <= Date.now()) save({ status: 'expired' })
  if (state.status === 'paired' && Date.now() - state.at > DONE_MS) save({ status: 'idle' })
  const out = { ...state }
  delete out.request
  if (state.status === 'idle') out.lost = await api.pairingLost()
  return out
}

/** POST pair {code}, and the state its answer means. A hold is only thrown: the caller decides. */
async function ask(code) {
  let res
  try {
    res = await api.pair({ code })
  } catch (e) {
    if (!e || e.code !== 'pair-hold') save({ status: statusOfError(e) })
    throw e
  }
  if (res.status === 'paired') {
    save({ status: 'paired', at: Date.now() })
  } else if (res.status === 'pending' && typeof res.request === 'string') {
    const wait = Number(res.expiresIn) > 0 ? Number(res.expiresIn) : DEFAULT_WAIT_MS
    save({ status: 'pending', code, request: res.request, expiresAt: Date.now() + wait })
    void poll()
  } else {
    save({ status: 'error' })
  }
}

/**
 * Asks the app to pair (again); a request that is still waiting is kept, with its code. Right after
 * Yakala answered a request (Bağla, Reddet) it takes none for a few seconds, so that a second click
 * there cannot land on this one: then it is asked once more after them, while the views show
 * "requesting" (they look again every second).
 */
export async function start() {
  await restore()
  if ((state.status === 'pending' && state.expiresAt > Date.now()) || state.status === 'requesting') return getState()
  const code = newCode()
  save({ status: 'requesting' })
  try {
    await ask(code)
  } catch (e) {
    if (e && e.code === 'pair-hold') {
      const wait = Math.min(Math.max(Number(e.retryAfterMs) || HOLD_MS, 500), 5_000)
      setTimeout(() => {
        if (state.status !== 'requesting') return
        ask(code).catch((again) => {
          if (again && again.code === 'pair-hold') save({ status: 'hold' })
        })
      }, wait + 250)
    }
  }
  return getState()
}

async function poll() {
  if (polling) return
  polling = true
  try {
    while (state.status === 'pending') {
      const asked = state
      if (asked.expiresAt <= Date.now()) {
        save({ status: 'expired' })
        break
      }
      let res
      try {
        res = await api.pair({ request: asked.request })
      } catch (e) {
        if (e && e.code === 'timeout') continue
        if (state === asked) save({ status: statusOfError(e) })
        break
      }
      // A new request replaced this one meanwhile: its own poll goes on.
      if (state !== asked) continue
      if (res.status === 'approved' && typeof res.secret === 'string') {
        try {
          await api.setPairSecret(res.secret, res.store)
          save({ status: 'paired', at: Date.now() })
          // From now on the app answers this add-on as the extension.
          await api.discover({ fresh: true }).catch(() => {})
        } catch {
          save({ status: 'error' })
        }
        break
      }
      if (res.status === 'denied') save({ status: 'denied' })
      else if (res.status === 'expired') save({ status: 'expired' })
      else if (res.status !== 'pending') save({ status: 'error' })
    }
  } finally {
    polling = false
  }
}

/** Call during start-up: resumes a request that was waiting when the event page went to sleep. */
export function initPairing() {
  void restore()
}
