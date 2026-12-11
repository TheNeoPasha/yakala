/**
 * Settings store: JSON file in userData, validated + clamped, atomic debounced writes.
 * A file that cannot be used is never silently replaced (helpers shared with store.ts): a corrupt
 * one is moved aside as `settings.json.corrupt-<time>` (the newest 5 stay); one that cannot be read
 * (another program has it open, no permission) is left alone, and once the first new settings are
 * safely on disk it is moved aside as `settings.json.unreadable-<time>` (never deleted).
 */
import { isAbsolute } from 'node:path'
import { LANGS } from '../../shared/languages'
import type { DefaultQuality, Settings, SubtitleOptions } from '../../shared/types'
import type { CreateSettingsStore, SettingsStore } from '../contracts'
import {
  isNoFile,
  isPlainObject,
  moveAside,
  moveAsideSync,
  problemDetail,
  readFileWithRetrySync,
  reportProblem,
  saveFailureHint,
  writeFileAtomic,
  type KeptKind,
  type SavedFileProblem,
  type SavedFileProblemKind
} from './store'

const SAVE_DEBOUNCE_MS = 300

const LANGUAGES: readonly Settings['language'][] = LANGS
const THEMES: readonly Settings['theme'][] = ['system', 'dark', 'light']
const QUALITIES: readonly DefaultQuality[] = ['ask', 'best', 'compat-best', 'h2160', 'h1440', 'h1080', 'h720', 'h480', 'audio', 'audio-mp3']
const CONTAINERS: readonly Settings['container'][] = ['auto', 'mp4', 'mkv']
const CHANNELS: readonly Settings['engineChannel'][] = ['stable', 'nightly']

const RANGES = {
  maxConcurrent: [1, 10],
  connections: [1, 32],
  speedLimitKBps: [0, 10_000_000],
  apiPort: [1024, 65535]
} as const satisfies Partial<Record<keyof Settings, readonly [number, number]>>

const BOOLEAN_KEYS = [
  'clipboardWatch',
  'embedThumbnail',
  'embedMetadata',
  'embedChapters',
  'playlistSubfolder',
  'notifyOnComplete',
  'closeToTray',
  'launchAtStartup',
  'autoUpdateEngine',
  'checkAppUpdates',
  'onboarded'
] as const satisfies readonly (keyof Settings)[]

const PROXY_DEFAULT_PORTS: Record<string, number> = { 'http:': 80, 'https:': 443, 'socks4:': 1080, 'socks5:': 1080 }

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

function clampInt(value: unknown, [min, max]: readonly [number, number], fallback: number): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

/**
 * '' (no proxy) or `scheme://[user[:pass]@]host[:port]` with scheme http/https/socks4/socks5 and a
 * host of letters, digits, '.', '-' and '_' (or an IPv6 address in brackets): Chromium's proxy
 * rules, which the engine's own downloads go through, read '=', ';' and ',' as separators
 * (engine/binaries/chromium-net.ts). The Settings field checks the same (SettingsView.tsx PROXY_RE).
 * Returns the normalized value (explicit port, no trailing slash) or null when invalid.
 */
export function normalizeProxy(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const v = value.trim()
  if (v === '') return ''
  if (v.length > 2048 || !/^(https?|socks[45]):\/\//i.test(v)) return null
  let u: URL
  try {
    u = new URL(v)
  } catch {
    return null
  }
  const defaultPort = PROXY_DEFAULT_PORTS[u.protocol]
  if (!defaultPort || !/^(?:[a-z\d._-]+|\[[\da-f:.]+\])$/i.test(u.hostname)) return null
  if ((u.pathname && u.pathname !== '/') || u.search || u.hash) return null
  const auth = u.username ? `${u.username}${u.password ? `:${u.password}` : ''}@` : ''
  return `${u.protocol}//${auth}${u.host}${u.port ? '' : `:${defaultPort}`}`
}

function sanitizeSubtitles(value: unknown, base: SubtitleOptions): SubtitleOptions {
  const out: SubtitleOptions = { ...base, langs: [...base.langs] }
  if (!isPlainObject(value)) return out
  if (typeof value.enabled === 'boolean') out.enabled = value.enabled
  if (typeof value.embed === 'boolean') out.embed = value.embed
  if (typeof value.auto === 'boolean') out.auto = value.auto
  if (Array.isArray(value.langs)) {
    const langs: string[] = []
    for (const l of value.langs) {
      if (typeof l !== 'string') continue
      const t = l.trim()
      if (/^[\w.*+-]{1,35}$/.test(t) && !langs.includes(t)) langs.push(t)
      if (langs.length >= 20) break
    }
    out.langs = langs
  }
  return out
}

/** Validates every known field of `input`; invalid or missing fields keep the value from `base`. */
export function sanitizeSettings(input: unknown, base: Settings): Settings {
  const src = isPlainObject(input) ? input : {}
  const out: Settings = { ...base, subtitles: sanitizeSubtitles(src.subtitles, base.subtitles) }
  out.language = pick(src.language, LANGUAGES, base.language)
  out.theme = pick(src.theme, THEMES, base.theme)
  out.defaultQuality = pick(src.defaultQuality, QUALITIES, base.defaultQuality)
  out.container = pick(src.container, CONTAINERS, base.container)
  out.engineChannel = pick(src.engineChannel, CHANNELS, base.engineChannel)
  for (const key of Object.keys(RANGES) as (keyof typeof RANGES)[]) out[key] = clampInt(src[key], RANGES[key], base[key])
  for (const key of BOOLEAN_KEYS) if (typeof src[key] === 'boolean') out[key] = src[key] as boolean
  if (typeof src.downloadDir === 'string') {
    const dir = src.downloadDir.trim()
    if (dir && dir.length <= 1024 && isAbsolute(dir) && !dir.includes('\0')) out.downloadDir = dir
  }
  const proxy = normalizeProxy(src.proxy)
  if (proxy !== null) out.proxy = proxy
  return out
}

function cloneSettings(s: Settings): Settings {
  return { ...s, subtitles: { ...s.subtitles, langs: [...s.subtitles.langs] } }
}

function sameSettings(a: Settings, b: Settings): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** The options of CreateSettingsStore (contracts.ts), under the name the tests use. */
export type SettingsStoreOptions = Parameters<CreateSettingsStore>[0]

export const createSettingsStore: CreateSettingsStore = (opts) => {
  const { filePath, defaults, log, onProblem } = opts
  const base = cloneSettings(defaults)
  let current = base
  let timer: ReturnType<typeof setTimeout> | null = null
  let dirty = false
  let chain: Promise<void> = Promise.resolve()
  /**
   * The file still holds settings this session could not load: it is moved aside by the first save,
   * once the new settings are on disk, right before they are renamed into place.
   */
  let keep: KeptKind | null = null
  /** A failed save was reported; the next successful one arms the report again. */
  let failing = false
  const listeners = new Set<(next: Settings, prev: Settings) => void>()

  const report = (kind: SavedFileProblemKind, detail: SavedFileProblem): void => reportProblem(onProblem, log, kind, detail)

  const failed = (what: string, e: unknown): void => {
    log.error(`${what}${saveFailureHint(e)}`, e)
    if (failing) return
    failing = true
    report('save-failed', problemDetail(filePath, e))
  }

  /**
   * A save's makeRoom (see writeFileAtomic in store.ts): moves the file this session could not load
   * out of the way once the new settings are in their temp file, so a save that fails before that
   * (disk full …) leaves it where it is. False while it has to stay. It may wait for the move: the
   * saves run one after the other, and nothing else writes this file.
   */
  const keepOldFile = async (): Promise<boolean> => {
    if (!keep) return true
    try {
      const backup = await moveAside(filePath, keep)
      keep = null
      log.warn(`the settings file this session could not load was kept as ${backup}`)
      report('moved-aside', { file: filePath, backup })
      return true
    } catch (e) {
      if (isNoFile(e)) {
        keep = null // removed or moved by someone else meanwhile: nothing left to protect
        return true
      }
      failed('could not move the settings file this session could not load out of the way, so nothing is saved over it', e)
      return false
    }
  }

  const save = (): Promise<void> => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (!dirty) return chain
    dirty = false
    chain = chain.then(async () => {
      try {
        if (await writeFileAtomic(filePath, JSON.stringify(current, null, 2), undefined, keepOldFile)) failing = false
        else dirty = true // the old file stays as it is; the next change or the flush at quit tries again
      } catch (e) {
        failed('failed to save settings', e)
        dirty = true // the next change or the flush at quit tries again
      }
    })
    return chain
  }

  const scheduleSave = (): void => {
    dirty = true
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void save(), SAVE_DEBOUNCE_MS)
  }

  // Load synchronously: the shell needs settings before anything else starts.
  const found: [SavedFileProblemKind, SavedFileProblem][] = []
  let text: string | undefined
  try {
    text = readFileWithRetrySync(filePath)
  } catch (e) {
    if (!isNoFile(e)) {
      // Not "no settings": another program holds the file, or it may not be read. The app runs on
      // the defaults, but the file stays as it is and is moved aside before the first save.
      keep = 'unreadable'
      log.warn('could not read settings; using defaults, the file is kept as it is', e)
      found.push(['unreadable', problemDetail(filePath, e)])
    }
  }
  if (text !== undefined) {
    try {
      const parsed: unknown = JSON.parse(text.replace(/^﻿/, ''))
      if (!isPlainObject(parsed)) throw new Error('settings file is not a JSON object')
      current = sanitizeSettings(parsed, base)
    } catch (e) {
      // A damaged file can never be loaded: it is moved aside at once, under a name no later start
      // reuses, and the defaults are written in its place.
      try {
        const backup = moveAsideSync(filePath, 'corrupt')
        log.warn(`settings file is corrupt; using defaults (kept as ${backup})`, e)
        found.push(['corrupt', { file: filePath, backup }])
      } catch (moveErr) {
        keep = 'corrupt'
        log.warn('settings file is corrupt; using defaults (it is moved aside before the first save)', e, moveErr)
        found.push(['corrupt', problemDetail(filePath, moveErr)])
      }
      scheduleSave()
    }
  }
  // Reported once the store is returned, so the callback may already use it.
  if (found.length > 0) {
    queueMicrotask(() => {
      for (const [kind, detail] of found) report(kind, detail)
    })
  }

  const store: SettingsStore = {
    get: () => cloneSettings(current),
    update(patch) {
      if (!isPlainObject(patch)) return cloneSettings(current)
      const prev = current
      const merged: Record<string, unknown> = { ...prev, ...patch }
      if (isPlainObject(patch.subtitles)) merged.subtitles = { ...prev.subtitles, ...patch.subtitles }
      else merged.subtitles = prev.subtitles
      const next = sanitizeSettings(merged, prev)
      if (sameSettings(next, prev)) return cloneSettings(prev)
      current = next
      scheduleSave()
      for (const cb of [...listeners]) {
        try {
          cb(cloneSettings(next), cloneSettings(prev))
        } catch (e) {
          log.error('settings listener failed', e)
        }
      }
      return cloneSettings(next)
    },
    onChange(cb) {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    flush: () => save()
  }
  return store
}
