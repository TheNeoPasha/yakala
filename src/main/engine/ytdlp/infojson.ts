/**
 * The probe's info JSON, kept so the download starts from it (`yt-dlp --load-info-json`) instead of
 * extracting the page a second time: on YouTube that second extraction (webpage, player API, the JS
 * challenge) took about 5 s of a 14 s download.
 *
 * The file holds the video's details and its signed format URLs, never cookies: yt-dlp copies the
 * cookies that apply to a format URL into the JSON, and they are taken out before it is written
 * (withoutCookies); the download gets the browser's cookies from its own cookie file. It is written
 * like the cookie file (the engine temp folder, an unguessable name, mode 0600), never logged, swept
 * at start, and deleted when its entry is an hour old (`maxAgeMs`, far below YouTube's ~6 h URL
 * lifetime) or its URLs near expiry, is evicted, at quit, at a Windows session end (disposeSync),
 * when a download from it failed, and — when the probe had the browser's cookies — as soon as the
 * download that used it has read it.
 *
 * A download may use an entry only when it asks the same way the probe did: same cookies (values
 * too), same headers (but the Referer: the queue adds the original link as one when the probe
 * rewrote it, e.g. youtu.be → youtube.com/watch, and format URLs never depend on it), same proxy and
 * the same extractor arguments (the formats depend on them). And only when every format id its
 * selector names is in the JSON. yt-dlp does not go back to the page when the stored URLs fail:
 * the download does that itself (download.ts).
 */
import { createHash, randomBytes } from 'node:crypto'
import { readdirSync, rmSync } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ENGINE_DEFAULTS } from '../../../shared/constants'
import type { CookieRecord } from '../../../shared/types'
import { cookieLine } from './cookies'
import { linkKey } from './playlist'
import type { YtInfo } from './types'

/** Every file with this name in the temp folder is swept at start and at quit. */
export const FILE_PREFIX = 'yk-info-'
/** Kept entries at most (a YouTube JSON is about 1 MB). */
const MAX_ENTRIES = 12

/** What a probe hands over for its video. */
export interface ProbedInfo {
  /** yt-dlp's -J output, exactly as printed (the store takes the cookies out). */
  text: string
  /** requestFingerprint() of the request the probe made. */
  fingerprint: string
  /** Format ids in the JSON (a selector naming others cannot use it). */
  formatIds: string[]
  /** When the first signed format URL expires (epoch ms), if the URLs say. */
  expiresAt?: number
  /** The browser's cookies went into the probe (its URLs may be the user's own): one download only. */
  withCookies: boolean
}

export interface InfoJsonLease {
  readonly path: string
  /** yt-dlp has read it, or the run is over (an entry made with cookies is deleted now). */
  release(): Promise<void>
  /** A run from it failed (stale or refused URLs): the entry is forgotten and its file deleted. */
  discard(): Promise<void>
}

export interface InfoJsonStore {
  /** Keeps the JSON for these URLs (the probed link, the video's own URL, its page). */
  put(urls: ReadonlyArray<string | undefined>, info: ProbedInfo): Promise<void>
  /** An entry for one of `urls` that fits this request and names every id in `formatIds`, held until release(). */
  acquire(urls: ReadonlyArray<string | undefined>, fingerprint: string, formatIds: readonly string[]): InfoJsonLease | undefined
  /** One more info JSON (a part's: clip/plan.ts), without cookies too, written like an entry's and deleted at release(). */
  write(text: string): Promise<InfoJsonLease | undefined>
  /** Deletes the entries that are too old or whose URLs expire soon. */
  sweep(): Promise<void>
  /** Deletes yk-info files this store did not write (a crash or a killed session left them). */
  sweepFiles(): Promise<number>
  /** Deletes everything (app quit). */
  dispose(): Promise<void>
  /**
   * dispose() at once, for a Windows session end (the process may end before any await resolves):
   * every yk-info file in the folder goes, synchronously, and nothing is kept or written after it.
   * Never throws; a file yt-dlp still has open stays for the next start's sweep.
   */
  disposeSync(): void
  readonly size: number
}

interface Entry {
  path: string
  at: number
  fingerprint: string
  formatIds: ReadonlySet<string>
  expiresAt?: number
  withCookies: boolean
  keys: Set<string>
  leases: number
  dropped: boolean
}

/**
 * Who asked, as far as it decides which formats and URLs a site hands out: cookies (values too),
 * headers except Referer, proxy, extractor arguments. A hash: no value is kept.
 */
export function requestFingerprint(r: {
  proxy?: string
  headers: ReadonlyArray<readonly [string, string]>
  cookies?: readonly CookieRecord[]
  extractorArgs?: readonly string[]
}): string {
  const headers = r.headers
    .filter(([n]) => n.toLowerCase() !== 'referer')
    .map(([n, v]) => `${n.toLowerCase()}:${v}`)
    .sort()
  const cookies = (r.cookies ?? [])
    .map(cookieLine)
    .filter((l): l is string => !!l)
    .sort()
  return createHash('sha256')
    .update(JSON.stringify([r.proxy?.trim() ?? '', headers, cookies, [...(r.extractorArgs ?? [])].sort()]))
    .digest('hex')
}

/** When the first signed URL of `json`'s formats expires (YouTube's `expire=`, CDNs' `expires=`), epoch ms. */
export function urlExpiry(json: YtInfo): number | undefined {
  let min: number | undefined
  for (const f of Array.isArray(json.formats) ? json.formats : []) {
    const url = typeof f?.url === 'string' ? f.url : ''
    const m = /[?&/]expires?[=/](\d{10})(?=[&/]|$)/i.exec(url)
    if (!m) continue
    const at = Number(m[1]) * 1000
    if (min === undefined || at < min) min = at
  }
  return min
}

export function formatIdsOf(json: YtInfo): string[] {
  const ids = new Set<string>()
  for (const f of Array.isArray(json.formats) ? json.formats : []) if (typeof f?.format_id === 'string' && f.format_id) ids.add(f.format_id)
  return [...ids]
}

const COOKIE_FIELD = /^cookies?$/i
const COOKIE_HEADER = /^(?:cookie2?|set-cookie)$/i

/** Deletes every cookie field and cookie header in `v`, at any depth; true when there was one. */
function stripCookies(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false
  if (Array.isArray(v)) return v.reduce<boolean>((found, x) => stripCookies(x) || found, false)
  const o = v as Record<string, unknown>
  let found = false
  for (const k of Object.keys(o)) {
    const x = o[k]
    if (COOKIE_FIELD.test(k)) {
      delete o[k]
      found = true
      continue
    }
    if (k === 'http_headers' && x && typeof x === 'object' && !Array.isArray(x)) {
      for (const h of Object.keys(x)) {
        if (!COOKIE_HEADER.test(h)) continue
        delete (x as Record<string, unknown>)[h]
        found = true
      }
    }
    if (stripCookies(x)) found = true
  }
  return found
}

/**
 * yt-dlp's -J output without cookies: it writes the cookies that apply to a format URL into that
 * format's `cookies` field (and the top level's, for the chosen formats), and an extractor may leave
 * a Cookie header in `http_headers`. The text unchanged when there are none; undefined for no JSON.
 */
export function withoutCookies(text: string): string | undefined {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!json || typeof json !== 'object') return undefined
  return stripCookies(json) ? JSON.stringify(json) : text
}

export function createInfoJsonStore(
  dir: string,
  o: { maxAgeMs?: number; minUrlLifeMs?: number; maxEntries?: number; now?: () => number } = {}
): InfoJsonStore {
  const maxAge = o.maxAgeMs ?? ENGINE_DEFAULTS.infoJsonMaxAgeMs
  const minUrlLife = o.minUrlLifeMs ?? ENGINE_DEFAULTS.infoJsonMinUrlLifeMs
  const maxEntries = o.maxEntries ?? MAX_ENTRIES
  const now = o.now ?? Date.now
  const byKey = new Map<string, Entry>()
  /** Oldest first. */
  const entries = new Set<Entry>()
  /** Files this store wrote and has not deleted yet (lower case). */
  const live = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  /** After disposeSync (the session ends): nothing is written any more. */
  let closed = false

  const deleteFile = async (path: string): Promise<void> => {
    await rm(path, { force: true }).catch(() => {}) // still open (yt-dlp reads it at start): swept at quit
    live.delete(path.toLowerCase())
  }

  /** For a session end, when no await may resolve any more. */
  const removeSync = (path: string): void => {
    try {
      rmSync(path, { force: true })
    } catch {
      /* still open: the next start's sweep */
    }
    live.delete(path.toLowerCase())
  }

  /** Forgets an entry; its file goes once no run holds it (a run holds it until yt-dlp has read it). */
  const drop = async (e: Entry): Promise<void> => {
    e.dropped = true
    for (const k of e.keys) if (byKey.get(k) === e) byKey.delete(k)
    e.keys.clear()
    entries.delete(e)
    if (e.leases === 0) await deleteFile(e.path)
  }

  /** When an entry stops being handed out: an hour after its probe, or when its URLs near expiry. */
  const dueAt = (e: Entry): number => Math.min(e.at + maxAge, e.expiresAt === undefined ? Infinity : e.expiresAt - minUrlLife)
  const stale = (e: Entry, t: number): boolean => t >= dueAt(e)

  /** The next sweep runs when the next entry falls due, so no file outlives its hour. */
  const schedule = (): void => {
    if (timer) clearTimeout(timer)
    timer = undefined
    let due = Infinity
    for (const e of entries) due = Math.min(due, dueAt(e))
    if (due === Infinity) return
    timer = setTimeout(() => void store.sweep(), Math.min(2 ** 31 - 1, Math.max(0, due - now())))
    timer.unref?.()
  }

  const store: InfoJsonStore = {
    get size() {
      return entries.size
    },

    async put(urls, info) {
      if (closed) return
      await store.sweep()
      const keys = [...new Set(urls.map(linkKey).filter((k): k is string => !!k))]
      if (!keys.length) return
      // Never a cookie on disk: the download passes the browser's cookies in its own cookie file.
      const text = withoutCookies(info.text)
      if (text === undefined) return
      await mkdir(dir, { recursive: true })
      if (closed) return
      const path = join(dir, `${FILE_PREFIX}${randomBytes(12).toString('hex')}.json`)
      live.add(path.toLowerCase())
      try {
        await writeFile(path, text, { encoding: 'utf8', mode: 0o600 })
      } catch {
        await deleteFile(path) // no reuse then; the download extracts again
        return
      }
      // The session ended while it was written: it goes the same way, at once.
      if (closed) {
        removeSync(path)
        return
      }
      const e: Entry = {
        path,
        at: now(),
        fingerprint: info.fingerprint,
        formatIds: new Set(info.formatIds),
        expiresAt: info.expiresAt,
        withCookies: info.withCookies,
        keys: new Set(keys),
        leases: 0,
        dropped: false
      }
      for (const k of keys) {
        const old = byKey.get(k)
        if (old) {
          old.keys.delete(k)
          if (!old.keys.size) await drop(old)
        }
        byKey.set(k, e)
      }
      entries.add(e)
      while (entries.size > maxEntries) await drop(entries.values().next().value as Entry)
      schedule()
    },

    acquire(urls, fingerprint, formatIds) {
      const t = now()
      for (const url of urls) {
        const k = linkKey(url)
        const e = k ? byKey.get(k) : undefined
        if (!e || e.dropped) continue
        if (stale(e, t)) {
          void drop(e)
          continue
        }
        if (e.fingerprint !== fingerprint || !formatIds.every((id) => e.formatIds.has(id))) continue
        e.leases++
        let released = false
        const giveBack = (): void => {
          if (released) return
          released = true
          e.leases--
        }
        return {
          path: e.path,
          async release() {
            if (released) return
            giveBack()
            if (e.withCookies && !e.dropped) await drop(e)
            else if (e.dropped && e.leases === 0) await deleteFile(e.path)
          },
          async discard() {
            giveBack()
            if (!e.dropped) await drop(e)
            else if (e.leases === 0) await deleteFile(e.path)
          }
        }
      }
      return undefined
    },

    async write(info) {
      const text = withoutCookies(info)
      if (closed || text === undefined) return undefined
      await mkdir(dir, { recursive: true })
      if (closed) return undefined
      const path = join(dir, `${FILE_PREFIX}${randomBytes(12).toString('hex')}.json`)
      live.add(path.toLowerCase())
      try {
        await writeFile(path, text, { encoding: 'utf8', mode: 0o600 })
      } catch {
        await deleteFile(path)
        return undefined
      }
      if (closed) {
        removeSync(path)
        return undefined
      }
      const drop = (): Promise<void> => deleteFile(path)
      return { path, release: drop, discard: drop }
    },

    async sweep() {
      const t = now()
      for (const e of [...entries]) if (stale(e, t)) await drop(e)
      schedule()
    },

    async sweepFiles() {
      let names: string[]
      try {
        names = await readdir(dir)
      } catch {
        return 0
      }
      let removed = 0
      for (const n of names) {
        if (!n.startsWith(FILE_PREFIX)) continue
        const p = join(dir, n)
        if (live.has(p.toLowerCase())) continue
        await rm(p, { force: true }).then(
          () => removed++,
          () => {}
        )
      }
      return removed
    },

    async dispose() {
      if (timer) clearTimeout(timer)
      timer = undefined
      for (const e of [...entries]) {
        e.leases = 0
        await drop(e)
      }
      await store.sweepFiles()
    },

    disposeSync() {
      closed = true
      if (timer) clearTimeout(timer)
      timer = undefined
      // Forgotten first: a run that gives its entry back later deletes nothing more than a missing file.
      for (const e of entries) {
        e.dropped = true
        e.keys.clear()
      }
      entries.clear()
      byKey.clear()
      let names: string[]
      try {
        names = readdirSync(dir)
      } catch {
        live.clear()
        return
      }
      for (const n of names) if (n.startsWith(FILE_PREFIX)) removeSync(join(dir, n))
      live.clear()
    }
  }
  return store
}
