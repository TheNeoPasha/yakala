/**
 * What the updater remembers between starts: <userData>\update.json. Written at once (a note that is
 * still in memory when Yakala closes for the installer would be lost) and atomically. Every field may be
 * missing or damaged; each is checked on its own, and what is not as expected is left out.
 */
import type { AppUpdateProblem } from '../../shared/app-update'
import type { Logger } from '../contracts'
import { isPlainObject, readFileWithRetrySync, writeFileAtomicSync } from '../core/store'
import { MAX_MANIFEST_BYTES } from './manifest'

export interface UpdateState {
  /** The version that ran last. */
  lastVersion?: string
  lastCheck?: number
  lastTry?: number
  failures?: number
  /** The newest signed file this installation has accepted, as it came; its signature is checked again at every start. */
  envelope?: string
  /** "Sonra" for this version until then. */
  later?: { version: string; until: number }
  /** The version a Windows notification was shown for. */
  told?: string
  /** Written right before Yakala closes for the installer; `at`: when that was. */
  pending?: { from: string; to: string; hidden: boolean; at?: number }
  /** The downloads that were paused for it: they go on at the next start, whatever became of the update. */
  resume?: string[]
  /** The notice after an update, until it was seen. */
  news?: { from?: string }
  /** A problem that ended the last run (the installer did not start). */
  problem?: { code: AppUpdateProblem; version: string }
}

/** A person can paste 2,000 links at once, and while they are being read all of them count as running. */
const MAX_IDS = 5000

export interface UpdateStore {
  get(): UpdateState
  /** Merges and saves at once; a field set to undefined goes. False when it could not be saved. */
  set(patch: UpdateState): boolean
}

/** Milliseconds since then. A time in the future is a clock that was set back: like a missing one it says nothing, and is for ever ago. */
export const since = (at: number | undefined, now: number): number => (at === undefined || at > now + 5 * 60_000 ? Infinity : now - at)

const version = (v: unknown): string | undefined => (typeof v === 'string' && /^\d{1,6}(\.\d{1,6}){1,3}$/.test(v) ? v : undefined)
const number = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)
const ENDED_RUN: readonly AppUpdateProblem[] = ['start-failed', 'mismatch', 'gone']

export function sanitizeState(raw: unknown): UpdateState {
  const r = isPlainObject(raw) ? raw : {}
  const s: UpdateState = {}
  const put = <K extends keyof UpdateState>(key: K, value: UpdateState[K] | undefined): void => {
    if (value !== undefined) s[key] = value
  }
  put('lastVersion', version(r.lastVersion))
  put('lastCheck', number(r.lastCheck))
  put('lastTry', number(r.lastTry))
  put('failures', Number.isSafeInteger(r.failures) ? number(r.failures) : undefined)
  put('envelope', typeof r.envelope === 'string' && r.envelope.length <= MAX_MANIFEST_BYTES ? r.envelope : undefined)
  put('told', version(r.told))
  if (isPlainObject(r.later)) {
    const v = version(r.later.version)
    const until = number(r.later.until)
    if (v && until !== undefined) s.later = { version: v, until }
  }
  if (isPlainObject(r.pending)) {
    const from = version(r.pending.from)
    const to = version(r.pending.to)
    const at = number(r.pending.at)
    if (from && to) s.pending = { from, to, hidden: r.pending.hidden === true, ...(at === undefined ? {} : { at }) }
  }
  if (Array.isArray(r.resume)) s.resume = r.resume.filter((id): id is string => typeof id === 'string' && id.length <= 64).slice(0, MAX_IDS)
  if (isPlainObject(r.news)) {
    const from = version(r.news.from)
    s.news = from ? { from } : {}
  }
  if (isPlainObject(r.problem)) {
    const v = version(r.problem.version)
    const code = ENDED_RUN.find((c) => c === (r.problem as Record<string, unknown>).code)
    if (v && code) s.problem = { code, version: v }
  }
  return s
}

/** What the file says. One that is missing or damaged says nothing, and nothing in it is lost for good. */
export function readState(file: string, waits?: readonly number[]): UpdateState {
  try {
    return sanitizeState(JSON.parse(readFileWithRetrySync(file, waits)))
  } catch {
    return {}
  }
}

export function createUpdateStore(file: string, log: Pick<Logger, 'warn'>): UpdateStore {
  let state = readState(file)
  /** Is `state` what the file says? Not after a write that failed: then the next one writes, whatever it changes. */
  let saved = true
  return {
    get: () => structuredClone(state),
    set(patch) {
      const next = sanitizeState({ ...state, ...patch })
      if (saved && JSON.stringify(next) === JSON.stringify(state)) return true
      state = next
      try {
        saved = writeFileAtomicSync(file, JSON.stringify(next, null, 2))
      } catch (e) {
        saved = false
        log.warn('update.json could not be saved', e)
      }
      return saved
    }
  }
}
