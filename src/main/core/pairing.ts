/**
 * Pairing of browser add-ons whose Origin cannot be pinned. Chrome, Edge, Opera … load the
 * extension with the `key` of its manifest, so its origin chrome-extension://<id> is the same
 * everywhere and EXTENSION_ORIGINS trusts it. Firefox gives every add-on install a random
 * moz-extension://<uuid> instead, and any other Firefox add-on (even one without permissions) could
 * call 127.0.0.1 with an origin of that form. So such an origin is trusted only after the person
 * confirmed it once in Yakala's window:
 *
 *   1. The add-on shows a short random code (popup, in-page panel) and sends it with POST /v1/pair.
 *   2. Yakala comes to the front: "Firefox'taki Yakala eklentisi bağlanmak istiyor. Tarayıcıdaki kod:
 *      K7Q-2M9" — Bağla / Reddet. The person only approves the code their own browser shows.
 *   3. On Bağla a 32-byte secret is made, kept here only as its SHA-256 (paired-browsers.json in the
 *      userData folder, mode 0600) and handed to the waiting add-on exactly once. The add-on keeps it
 *      in storage.local and shows it in X-Yakala-Pair on every request; it is compared in constant time.
 *      With it the add-on keeps the id of this Yakala (api-server.ts pairingStoreId), so that another
 *      Windows user's Yakala that does not know the secret never makes it forget it.
 *
 * Abuse limits: one request waits at a time (another add-on gets "busy"), it is void after two
 * minutes, and for a few seconds after Bağla or Reddet no new request is taken ("hold"), so a second
 * click meant for one dialog never answers the next add-on's. Reddet blocks that origin for a minute.
 * One add-on may ask 3 times per ten minutes and all of them together 10 times: no add-on can keep
 * popping the window up, nor use up the requests of the others. Codes and secrets are never logged.
 *
 * paired-browsers.json is read and written like the other saved files (core/store.ts): a busy file
 * is read again a few times, writes are atomic and retried. A file that is there but cannot be read
 * is not taken for "no pairings" at once, and never written over: an add-on that shows a secret
 * hears "try again" (verify → 'unknown'), not "pair again", and the file is read again when one asks.
 * While another program holds it (a lock) that lasts until it lets go. For any other reason (no
 * permission …) it lasts PAIR_UNREADABLE_MS: then the store does what settings.ts and store.ts do,
 * reports the problem, moves the file aside (kept, never deleted) and carries on without it, so the
 * add-ons are told to pair again. A file without JSON, or a folder of that name, is damaged: moved
 * aside, and the add-ons pair again.
 *
 * Pure Node (no electron): src/main/index.ts wires it to the window and the API server.
 */
import { createHash, randomBytes as nodeRandomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, statSync } from 'node:fs'
import { PAIRABLE_ORIGIN } from '../../shared/constants'
import type { PairRequest } from '../../shared/types'
import type { Logger, PairAsk, PairPoll, PairingPort, SavedFileProblem, SavedFileProblemKind, SavedFileProblemListener } from '../contracts'
import {
  errorCode,
  isNoFile,
  type KeptKind,
  moveAsideSync,
  problemDetail,
  READ_RETRY_MS,
  readFileWithRetrySync,
  writeFileAtomicSync
} from './store'

/** A request waits this long for the person's answer. */
export const PAIR_REQUEST_MS = 2 * 60_000
/** After Reddet, the same origin may not ask again for this long. */
export const PAIR_DENY_COOLDOWN_MS = 60_000
/** After Bağla or Reddet, no new request is taken for this long (any origin gets "hold"). */
export const PAIR_HOLD_MS = 3_000
/**
 * Requests accepted per PAIR_RATE_WINDOW_MS: PAIR_ORIGIN_RATE_MAX from one origin, PAIR_RATE_MAX from
 * all together (a local program can send any Origin). Refused requests cost nothing.
 */
export const PAIR_RATE_WINDOW_MS = 10 * 60_000
export const PAIR_ORIGIN_RATE_MAX = 3
export const PAIR_RATE_MAX = 10
/** Pairings not used for this long are forgotten: a reinstalled add-on has a new origin anyway. */
export const PAIR_FORGET_MS = 90 * 24 * 3600_000
export const MAX_PAIRED = 20
/** An answer waits this long for the add-on to fetch it. */
const COLLECT_MS = 2 * 60_000
/** lastSeen is written to disk at most this often per pairing (it is kept in memory meanwhile). */
const SEEN_WRITE_MS = 60 * 60_000
/** A file that could not be read is tried again at most this often (one try, no waiting). */
const REREAD_MS = 1_000
/**
 * A file that cannot be read for a reason other than a lock (no permission, say) is waited for this
 * long, from the first failed read of this run; then the store carries on without it.
 */
export const PAIR_UNREADABLE_MS = 90_000
/** Read errors of a file that another program holds open: they end when it lets go. */
const LOCKED = new Set(['EBUSY', 'EAGAIN', 'EMFILE', 'ENFILE'])
/** After a failed save, a lastSeen update does not try again for this long (each try may block ~0.4 s). */
const SAVE_BACKOFF_MS = 60_000
const MAX_SECRET = 256
/** Polls that may wait for one request at once; more are answered at once (no add-on holds many sockets open). */
const MAX_WAITERS = 4

/** "K7Q-2M9": letters and digits that cannot be confused (no I, O, 0, 1). */
export const PAIR_CODE = /^[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}$/
const INSTANCE = /^[A-Za-z0-9_-]{16,64}$/
const HASH = /^[0-9a-f]{64}$/

export interface PairedBrowser {
  origin: string
  /** "Firefox 161" when it paired. */
  browser?: string
  instance?: string
  pairedAt: number
  lastSeen: number
}

interface StoredPairing extends PairedBrowser {
  /** SHA-256 of the secret, hex. The secret itself is never stored. */
  secretHash: string
}

interface Ask {
  id: string
  origin: string
  ask: PairAsk
  expiresAt: number
  state: 'pending' | 'approved' | 'denied'
  secret?: string
  timer?: ReturnType<typeof setTimeout>
  /** Polls waiting for the answer. */
  waiters: Set<() => void>
  /** Another add-on was told "busy" while this one waited (logged once). */
  busyLogged?: boolean
}

export interface PairingOptions {
  /** <userData>/paired-browsers.json */
  filePath: string
  log?: Logger
  now?: () => number
  randomBytes?: (n: number) => Buffer
  /** The request the person is asked about changed (null: none waits any more). */
  onRequest?: (request: PairRequest | null) => void
  /** A pairing was made or removed. */
  onChange?: () => void
  /**
   * What the store recovered from (a damaged file, one that stayed unreadable, its move aside), for a
   * visible notice as for settings.json and downloads.json. Problems found at start arrive on a microtask.
   */
  onProblem?: SavedFileProblemListener
}

/** What an approved request was: the shell records it as a connected browser install. */
export interface PairDecision {
  origin: string
  allowed: boolean
  browser?: string
  version?: string
  instance?: string
}

export interface Pairing extends PairingPort {
  /** The request waiting for the person, or null. */
  pending(): PairRequest | null
  /** Bağla / Reddet for the waiting request; null when it is not waiting (any more). */
  decide(id: string, allow: boolean): PairDecision | null
  /** The paired add-ons, most recently used first (no secrets). */
  list(): PairedBrowser[]
  /**
   * Bağlantıyı kaldır: the add-on has to pair again. False when it was not paired. Throws when the
   * change could not be saved: the pairing then stays, in memory and on disk (onChange is called).
   */
  unpair(origin: string): boolean
  /** Clears the timers (app quit, tests). */
  dispose(): void
}

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex')

const optText = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined)

/** paired-browsers.json as it is on disk: anything malformed is left out, stale pairings too. */
export function loadPairings(raw: unknown, now: number): StoredPairing[] {
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { browsers?: unknown }).browsers) ? (raw as { browsers: unknown[] }).browsers : []
  const out = new Map<string, StoredPairing>()
  for (const r of list) {
    if (!r || typeof r !== 'object') continue
    const e = r as Record<string, unknown>
    const origin = e['origin']
    const secretHash = e['secretHash']
    const pairedAt = e['pairedAt']
    const lastSeen = e['lastSeen']
    if (typeof origin !== 'string' || !PAIRABLE_ORIGIN.test(origin)) continue
    if (typeof secretHash !== 'string' || !HASH.test(secretHash)) continue
    if (typeof pairedAt !== 'number' || !Number.isFinite(pairedAt) || typeof lastSeen !== 'number' || !Number.isFinite(lastSeen)) continue
    if (now - lastSeen > PAIR_FORGET_MS) continue
    const p: StoredPairing = { origin, secretHash, pairedAt, lastSeen }
    const browser = optText(e['browser'], 100)
    const instance = typeof e['instance'] === 'string' && INSTANCE.test(e['instance']) ? e['instance'] : undefined
    if (browser) p.browser = browser
    if (instance) p.instance = instance
    const known = out.get(origin)
    if (!known || known.lastSeen < p.lastSeen) out.set(origin, p)
  }
  return [...out.values()].sort((a, b) => b.lastSeen - a.lastSeen).slice(0, MAX_PAIRED)
}

export function createPairing(opts: PairingOptions): Pairing {
  const now = opts.now ?? Date.now
  const random = opts.randomBytes ?? nodeRandomBytes
  const log = opts.log
  const entries = new Map<string, StoredPairing>()
  const written = new Map<string, number>()
  const cooldowns = new Map<string, number>()
  const answered = new Map<string, Ask>()
  /** Accepted requests within the rate window, oldest first. */
  let starts: Array<{ origin: string; at: number }> = []
  let waiting: Ask | null = null
  /** No new request before this time (right after Bağla or Reddet). */
  let holdUntil = 0
  /**
   * The file is there but could not be read (the error code): its pairings are unknown (not absent),
   * and it is never written over. Null once it was read, or given up on.
   */
  let unreadable: string | null = null
  /** When this run first failed to read it. */
  let unreadableSince = 0
  let lastRead = 0
  /** The file holds what this run could not use: it is moved aside right before the next save puts a new one there. */
  let keep: KeptKind | null = null
  /** Something in memory is not on disk yet (a save failed, or was held back while the file could not be read). */
  let dirty = false
  let lastSaveFailed = -Infinity

  const describe = (browser: string | undefined): string => browser ?? 'unknown browser'

  const report = (kind: SavedFileProblemKind, detail: SavedFileProblem): void => {
    try {
      opts.onProblem?.(kind, detail)
    } catch (e) {
      log?.warn('onProblem failed:', e instanceof Error ? e.message : String(e))
    }
  }

  /** Moves the file this run could not use out of the way; false while it has to stay (nothing is written over it). */
  const keepOldFile = (): boolean => {
    if (!keep) return true
    try {
      const backup = moveAsideSync(opts.filePath, keep, new Date(now()))
      keep = null
      log?.warn(`the paired browsers file this run could not use was kept as ${backup}`)
      report('moved-aside', { file: opts.filePath, backup })
      return true
    } catch (e) {
      if (isNoFile(e)) {
        keep = null // removed or moved by someone else meanwhile: nothing left to keep
        return true
      }
      log?.warn(`could not move the paired browsers file aside (${errorCode(e) || 'error'}), so nothing is saved over it`)
      return false
    }
  }

  /** Writes the pairings: true when they are on disk. Never over a file whose content is unknown. */
  const save = (): boolean => {
    if (unreadable) {
      dirty = true
      lastSaveFailed = now()
      log?.warn('paired browsers not saved: the file could not be read, so it is left as it is')
      return false
    }
    const data = JSON.stringify({ version: 1, browsers: [...entries.values()] }, null, 2)
    try {
      if (!writeFileAtomicSync(opts.filePath, data, keepOldFile)) {
        dirty = true
        lastSaveFailed = now()
        return false
      }
      // Owner-only where that means something (on Windows the profile folder is private already).
      try {
        chmodSync(opts.filePath, 0o600)
      } catch {
        /* best effort */
      }
      for (const [origin, e] of entries) written.set(origin, e.lastSeen)
      dirty = false
      return true
    } catch (e) {
      dirty = true
      lastSaveFailed = now()
      // The code only: the file holds secret hashes, its contents never go into the log.
      log?.warn(`could not save the paired browsers (${errorCode(e) || 'error'})`)
      return false
    }
  }

  /** The newest MAX_PAIRED stay. */
  const trim = (): void => {
    const sorted = [...entries.values()].sort((x, y) => y.lastSeen - x.lastSeen)
    for (const old of sorted.slice(MAX_PAIRED)) {
      entries.delete(old.origin)
      written.delete(old.origin)
    }
  }

  /** Something that is not a file has the file's name (a folder, say): it can never hold pairings. */
  const notAFile = (): boolean => {
    try {
      return !statSync(opts.filePath).isFile()
    } catch {
      return false
    }
  }

  /**
   * paired-browsers.json now: 'none' (no file), its parsed content, 'damaged' (no JSON, or not a file:
   * nothing in it can be used), or the error code when it is there but cannot be read.
   */
  const readDisk = (waits: readonly number[]): { raw: unknown } | 'none' | 'damaged' | { busy: string } => {
    let text: string
    try {
      text = readFileWithRetrySync(opts.filePath, waits)
    } catch (e) {
      if (isNoFile(e)) return 'none'
      const code = errorCode(e) || 'error'
      return code === 'EISDIR' || notAFile() ? 'damaged' : { busy: code }
    }
    try {
      return { raw: JSON.parse(text) as unknown }
    } catch {
      return 'damaged'
    }
  }

  /** Takes in what the file holds; a pairing made or renewed in this run is newer and stays. */
  const adopt = (raw: unknown): void => {
    for (const e of loadPairings(raw, now())) {
      if (entries.has(e.origin)) continue
      entries.set(e.origin, e)
      written.set(e.origin, e.lastSeen)
    }
    trim()
  }

  /** Problems found while the store is made are told once it is returned (the listener may use it). */
  let starting = true
  const startProblems: Array<[SavedFileProblemKind, SavedFileProblem]> = []
  const tell = (kind: SavedFileProblemKind, detail: SavedFileProblem): void => {
    if (starting) startProblems.push([kind, detail])
    else report(kind, detail)
  }

  /** A damaged file: nothing in it counts (the add-ons pair again); it is moved aside, at once or before the next save. */
  const damaged = (): void => {
    try {
      const backup = moveAsideSync(opts.filePath, 'corrupt', new Date(now()))
      log?.warn(`the paired browsers file is damaged: the add-ons pair again (kept as ${backup})`)
      tell('corrupt', { file: opts.filePath, backup })
    } catch (e) {
      keep = 'corrupt'
      log?.warn(`the paired browsers file is damaged: the add-ons pair again (moved aside before the next save: ${errorCode(e) || 'error'})`)
      tell('corrupt', problemDetail(opts.filePath, e))
    }
  }

  /**
   * The file stayed unreadable for PAIR_UNREADABLE_MS, and not because another program holds it: the
   * store carries on without it, as settings.ts and store.ts do. It is moved aside (kept) by a save
   * now, so the next start finds it gone; the pairings made in this run go on disk with that save.
   */
  const giveUp = (code: string): void => {
    unreadable = null
    keep = 'unreadable'
    log?.warn(`could not read the paired browsers for ${Math.round(PAIR_UNREADABLE_MS / 1000)} s (${code}): Yakala carries on without them, the add-ons pair again`)
    // Moved aside: keepOldFile reports it. Still there: told that it could not be opened.
    if (!save() && keep) tell('unreadable', { file: opts.filePath, code })
  }

  // Load at once: the API server asks isPaired() for the first request.
  const atStart = readDisk(READ_RETRY_MS)
  if (typeof atStart === 'object' && 'busy' in atStart) {
    unreadable = atStart.busy
    unreadableSince = lastRead = now()
    log?.warn(`could not read the paired browsers (${atStart.busy}): they are kept, and read again when an add-on asks`)
  } else if (atStart === 'damaged') {
    damaged()
  } else if (atStart !== 'none') {
    adopt(atStart.raw)
    // Stale or malformed entries were left out: take their hashes off the disk too.
    const stored = (atStart.raw as { browsers?: unknown[] } | null)?.browsers
    if (entries.size !== (Array.isArray(stored) ? stored.length : -1)) save()
  }
  starting = false
  if (startProblems.length) {
    queueMicrotask(() => {
      for (const [kind, detail] of startProblems) report(kind, detail)
    })
  }

  /** While the file could not be read: one more try (at most every REREAD_MS). Called before every use. */
  const refresh = (): void => {
    if (!unreadable) return
    const t = now()
    if (t - lastRead < REREAD_MS) return
    lastRead = t
    const disk = readDisk([])
    if (typeof disk === 'object' && 'busy' in disk) {
      unreadable = disk.busy
      if (!LOCKED.has(disk.busy) && t - unreadableSince >= PAIR_UNREADABLE_MS) giveUp(disk.busy)
      return
    }
    unreadable = null
    if (disk === 'damaged') damaged()
    else if (typeof disk === 'object') adopt(disk.raw)
    log?.info('paired browsers read')
    // What was approved meanwhile goes on disk now, next to what the file held.
    if (dirty || keep) save()
  }

  const publicOf = (a: Ask): PairRequest => {
    const r: PairRequest = { id: a.id, code: a.ask.code, expiresAt: a.expiresAt }
    if (a.ask.browser) r.browser = a.ask.browser
    return r
  }

  const emitRequest = (): void => {
    try {
      opts.onRequest?.(waiting ? publicOf(waiting) : null)
    } catch (e) {
      log?.warn('onRequest failed:', e instanceof Error ? e.message : String(e))
    }
  }

  const changed = (): void => {
    try {
      opts.onChange?.()
    } catch (e) {
      log?.warn('onChange failed:', e instanceof Error ? e.message : String(e))
    }
  }

  const wake = (a: Ask): void => {
    for (const w of [...a.waiters]) w()
  }

  /** The waiting request is void once its time is up: polls answer "expired", the dialog closes. */
  const expire = (a: Ask): void => {
    if (waiting !== a) return
    clearTimeout(a.timer)
    waiting = null
    log?.info(`pair request expired (${describe(a.ask.browser)})`)
    wake(a)
    emitRequest()
  }

  const expireIfDue = (): void => {
    if (waiting && now() >= waiting.expiresAt) expire(waiting)
  }

  const prune = (): void => {
    const t = now()
    let gone = false
    for (const [origin, e] of entries) {
      if (t - e.lastSeen > PAIR_FORGET_MS) {
        entries.delete(origin)
        written.delete(origin)
        gone = true
      }
    }
    if (gone) save()
  }

  const find = (origin: string, id: string): Ask | undefined => {
    const a = waiting && waiting.id === id ? waiting : answered.get(id)
    return a && a.origin === origin ? a : undefined
  }

  const answer = (a: Ask | undefined): PairPoll => {
    if (!a || (a.state === 'pending' && a !== waiting)) return { status: 'expired' }
    if (a.state === 'pending') return { status: 'pending' }
    // Handed out once: a second poll (anyone's) finds nothing.
    answered.delete(a.id)
    clearTimeout(a.timer)
    if (a.state === 'approved' && a.secret) return { status: 'approved', secret: a.secret }
    return { status: 'denied' }
  }

  return {
    isPairable: (origin) => PAIRABLE_ORIGIN.test(origin),

    isPaired(origin) {
      refresh()
      prune()
      return entries.has(origin)
    },

    verify(origin, secret) {
      refresh()
      const e = entries.get(origin)
      if (typeof secret !== 'string' || !secret || secret.length > MAX_SECRET) return false
      // Not known, but the file that may pair it could not be read: neither yes nor no.
      if (!e) return unreadable !== null ? 'unknown' : false
      // Both sides are 32-byte digests: equal lengths, and the comparison takes the same time.
      const presented = Buffer.from(sha256(secret), 'hex')
      const stored = Buffer.from(e.secretHash, 'hex')
      if (presented.length !== stored.length || !timingSafeEqual(presented, stored)) return false
      const t = now()
      if (t - e.lastSeen > PAIR_FORGET_MS) return false
      e.lastSeen = t
      if (t - (written.get(origin) ?? 0) > SEEN_WRITE_MS && t - lastSaveFailed > SAVE_BACKOFF_MS) save()
      return true
    },

    request(origin, ask) {
      const t = now()
      refresh()
      expireIfDue()
      if (!PAIRABLE_ORIGIN.test(origin) || !PAIR_CODE.test(ask.code)) return { ok: false, reason: 'busy' }
      // Nothing that is refused here reaches onRequest: no window comes up, no notification.
      const cool = cooldowns.get(origin)
      if (cool !== undefined && cool > t) return { ok: false, reason: 'cooldown', retryAfterMs: cool - t }
      if (cool !== undefined) cooldowns.delete(origin)
      if (waiting && waiting.origin !== origin) {
        if (!waiting.busyLogged) {
          waiting.busyLogged = true
          log?.info(`pair busy: another add-on asked while one waits (${describe(optText(ask.browser, 100))})`)
        }
        return { ok: false, reason: 'busy', retryAfterMs: Math.max(0, waiting.expiresAt - t) }
      }
      // The same add-on sending the same code again (its background restarted): the same request.
      if (waiting && waiting.ask.code === ask.code) return { ok: true, id: waiting.id, expiresAt: waiting.expiresAt }
      // Right after Bağla or Reddet: a click meant for that dialog must not land on the next one.
      if (t < holdUntil) return { ok: false, reason: 'hold', retryAfterMs: holdUntil - t }
      starts = starts.filter((s) => t - s.at < PAIR_RATE_WINDOW_MS)
      const own = starts.filter((s) => s.origin === origin)
      if (own.length >= PAIR_ORIGIN_RATE_MAX) return { ok: false, reason: 'rate-limited', retryAfterMs: own[0].at + PAIR_RATE_WINDOW_MS - t }
      if (starts.length >= PAIR_RATE_MAX) return { ok: false, reason: 'rate-limited', retryAfterMs: starts[0].at + PAIR_RATE_WINDOW_MS - t }
      starts.push({ origin, at: t })
      if (waiting) {
        // A new code from the same add-on replaces its old request.
        const old = waiting
        clearTimeout(old.timer)
        waiting = null
        wake(old)
      }
      const clean: PairAsk = { code: ask.code }
      const browser = optText(ask.browser, 100)
      const version = optText(ask.version, 64)
      if (browser) clean.browser = browser
      if (version) clean.version = version
      if (ask.instance && INSTANCE.test(ask.instance)) clean.instance = ask.instance
      const a: Ask = { id: random(12).toString('base64url'), origin, ask: clean, expiresAt: t + PAIR_REQUEST_MS, state: 'pending', waiters: new Set() }
      a.timer = setTimeout(() => expire(a), PAIR_REQUEST_MS)
      a.timer.unref?.()
      waiting = a
      log?.info(`pair requested (${describe(clean.browser)})`)
      emitRequest()
      return { ok: true, id: a.id, expiresAt: a.expiresAt }
    },

    async poll(origin, id, waitMs) {
      expireIfDue()
      let a = find(origin, id)
      if (a && a.state === 'pending' && a === waiting && waitMs > 0 && a.waiters.size < MAX_WAITERS) {
        const open = a
        await new Promise<void>((resolve) => {
          const done = (): void => {
            clearTimeout(timer)
            open.waiters.delete(done)
            resolve()
          }
          const timer = setTimeout(done, Math.min(waitMs, Math.max(0, open.expiresAt - now()) + 50))
          open.waiters.add(done)
        })
        expireIfDue()
        a = find(origin, id)
      }
      return answer(a)
    },

    pending() {
      expireIfDue()
      return waiting ? publicOf(waiting) : null
    },

    decide(id, allow) {
      refresh()
      expireIfDue()
      const a = waiting
      if (!a || a.id !== id) return null
      clearTimeout(a.timer)
      waiting = null
      const t = now()
      holdUntil = t + PAIR_HOLD_MS
      if (allow) {
        const secret = random(32).toString('base64url')
        a.state = 'approved'
        a.secret = secret
        const entry: StoredPairing = { origin: a.origin, secretHash: sha256(secret), pairedAt: t, lastSeen: t }
        if (a.ask.browser) entry.browser = a.ask.browser
        if (a.ask.instance) entry.instance = a.ask.instance
        entries.delete(a.origin)
        entries.set(a.origin, entry)
        // The oldest go first when there are too many.
        trim()
        // Kept in memory when the save fails: it works in this run, and the next save takes it along.
        save()
        log?.info(`pair approved (${describe(a.ask.browser)})`)
      } else {
        a.state = 'denied'
        cooldowns.set(a.origin, t + PAIR_DENY_COOLDOWN_MS)
        log?.info(`pair denied (${describe(a.ask.browser)})`)
      }
      answered.set(a.id, a)
      a.timer = setTimeout(() => {
        if (answered.get(a.id) === a) answered.delete(a.id)
      }, COLLECT_MS)
      a.timer.unref?.()
      wake(a)
      emitRequest()
      if (allow) changed()
      const d: PairDecision = { origin: a.origin, allowed: allow }
      if (a.ask.browser) d.browser = a.ask.browser
      if (a.ask.version) d.version = a.ask.version
      if (a.ask.instance) d.instance = a.ask.instance
      return d
    },

    list() {
      refresh()
      prune()
      return [...entries.values()]
        .sort((a, b) => b.lastSeen - a.lastSeen)
        .map((e) => {
          const p: PairedBrowser = { origin: e.origin, pairedAt: e.pairedAt, lastSeen: e.lastSeen }
          if (e.browser) p.browser = e.browser
          if (e.instance) p.instance = e.instance
          return p
        })
    },

    unpair(origin) {
      refresh()
      const e = entries.get(origin)
      if (!e) return false
      const wrote = written.get(origin)
      entries.delete(origin)
      written.delete(origin)
      if (!save()) {
        // Still on disk, so it would be back after a restart: it stays, and the window is told it did.
        entries.set(origin, e)
        if (wrote !== undefined) written.set(origin, wrote)
        changed()
        throw new Error('the paired browser could not be removed: its file could not be saved')
      }
      log?.info(`pair removed (${describe(e.browser)})`)
      changed()
      return true
    },

    dispose() {
      if (waiting) clearTimeout(waiting.timer)
      for (const a of answered.values()) clearTimeout(a.timer)
      if (waiting) wake(waiting)
      waiting = null
      answered.clear()
    }
  }
}
