/**
 * In-memory YakalaAPI for the browser preview and for tests. It behaves like a small download
 * manager: a queue with concurrency, two-part (video + audio) media downloads, merging and
 * post-processing, multi-connection files, pause/resume/cancel/retry, a global speed limit,
 * engine updates, extension connection, the AI connection and clipboard hits. No DOM APIs
 * (runs under Node).
 */
import { AI_APP_IDS, type BridgeTarget } from '../../../shared/ai-setup'
import { browserFamily, DEFAULT_SETTINGS, defaultSettingsFor, EXTENSION_ID, EXTENSIONS_PAGE } from '../../../shared/constants'
import type {
  AiAppId,
  AiAppLink,
  AiLinks,
  AiLinkState,
  AppError,
  AppInfo,
  BrowserInfo,
  ClipboardHit,
  DownloadItem,
  DownloadRequest,
  EngineStatus,
  ExtensionBrowser,
  ExtensionStatus,
  ExternalIntent,
  ManagerStats,
  MediaInfo,
  PairRequest,
  ProbeResult,
  Settings,
  Unsubscribe,
  YakalaAPI
} from '../../../shared/types'
import type { AppRelease } from '../../../shared/app-update'
import { clipKey, clipLength } from '../../../shared/clip'
import { siteNameFromUrl } from '../lib/urls'
import { probeFixture } from './fixtures'
import { sceneThumb } from './thumbs'
import { mockUpdateApi, type MockUpdate } from './update'

const MB = 1024 * 1024
const GB = 1024 * MB

export type MockScenario = 'demo' | 'empty'

/**
 * The AI connection (Settings › Bağlantılar › Yapay zekâ bağlantısı). The demo computer has Claude
 * Code, Claude Desktop, ChatGPT & Codex, Cursor and VS Code. 'none' (default: all found, none
 * connected), 'connected' (all connected), 'other' (all connected to another install), 'nocli'
 * (Claude Code's program not found), 'unavailable' (a development run), 'fail' (not connected, and
 * every change fails with what the app's program printed), 'failconnected' (the same, but
 * connected: removing fails), 'empty' (no AI app found), 'unreadable' (Cursor's settings file
 * cannot be read), 'restart' (Cursor connected while it ran) or 'running' (Claude Desktop is open:
 * connecting it is refused until it is quit).
 */
export type MockAi = 'none' | 'connected' | 'other' | 'nocli' | 'unavailable' | 'fail' | 'failconnected' | 'empty' | 'unreadable' | 'restart' | 'running'

export const MOCK_AI_MODES: readonly MockAi[] = ['none', 'connected', 'other', 'nocli', 'unavailable', 'fail', 'failconnected', 'empty', 'unreadable', 'restart', 'running']

export interface MockOptions {
  scenario?: MockScenario
  /** The rows to start with instead of the demo list (showcase.ts: the site's demo and the pictures). */
  seeds?: (settings: Settings, now: number) => MockSeed[]
  /** What a link turns out to be (default: probeFixture). */
  probe?: (url: string) => ProbeResult
  /** The Yakala that runs, with what is new in it (default: version 1.0.0, with the made-up notes of update.ts). */
  release?: AppRelease
  /** Probe latency (default 1200 ms). */
  latencyMs?: number
  /** Simulation step (default 250 ms). */
  tickMs?: number
  /** Show a clipboard hit after this many ms (default 4000, null = never). */
  clipboardDemoMs?: number | null
  /** Connect the extension a few seconds after the Extension view starts polling (default true). */
  autoConnectExtension?: boolean
  extensionConnected?: boolean
  /** The Windows default browser in AppInfo (default 'chrome'). */
  defaultBrowser?: BrowserInfo['id']
  /**
   * Firefox is installed too: 'shipped' with the signed add-on file in the build, 'coming' without
   * it (not signed yet). Default: no Firefox.
   */
  firefox?: 'shipped' | 'coming'
  /**
   * What "open the extensions page" manages: 'ok' (default: window opened, address copied),
   * 'fail' (the browser does not start) or 'nocopy' (it starts, the clipboard refuses the address).
   */
  extensionsPage?: 'ok' | 'fail' | 'nocopy'
  /** The AI connection (default 'none'). */
  ai?: MockAi
  /** How long connecting / disconnecting an AI app takes (default 700 ms: long enough to see it). */
  aiLatencyMs?: number
  /** Yakala's own updates (default 'none': up to date). */
  update?: MockUpdate
  onboarded?: boolean
  engineState?: EngineStatus['state']
  settings?: Partial<Settings>
  /** Start the simulation clock immediately (default true). */
  autoStart?: boolean
}

export interface MockControl {
  emitIntent(intent: ExternalIntent): void
  emitClipboard(url?: string): void
  setTheme(theme: Settings['theme']): void
  setLanguage(lang: Settings['language']): void
  /** Connect (as `browser`, default 'Chrome': each browser name is an install of its own) or disconnect the extension. */
  setExtension(connected: boolean, browser?: string): void
  /** A Firefox add-on asks to pair (default 'Firefox 161', code 'K7Q-2M9'); Bağla pairs it as a connected install. */
  requestPairing(browser?: string, code?: string): void
  setAutoConnect(on: boolean): void
  /** Changes the AI connection from outside the app (the copied command ran in a terminal, an app was installed). */
  setAi(mode: MockAi): void
  setEngine(state: EngineStatus['state']): void
  scenario(name: MockScenario): void
  /** Stop / restart the simulation clock (stable screenshots). */
  freeze(on?: boolean): void
  showOnboarding(): void
  /** Advance the simulation by `ms` immediately (tests). */
  step(ms: number): void
  items(): DownloadItem[]
  dispose(): void
}

interface Part {
  stage: 'video' | 'audio' | 'file'
  bytes: number
}

interface Plan {
  parts: Part[]
  part: number
  partDone: number
  /** Base speed in bytes/s. */
  speed: number
  /** Smoothed speed shown to the UI. */
  shown: number
  phase: number
  mergeMs: number
  postMs: number
  /** Timestamp when the current timed phase (probing/merging/processing) ends. */
  until?: number
  /** Fail with this error shortly after starting (DRM / login samples). */
  failWith?: AppError
  failAfterMs?: number
  startedAt?: number
}

/** A row the list starts with, as seedDemo writes them. */
export interface MockSeed {
  id: string
  item: Omit<Partial<DownloadItem>, 'request'> & { title: string; request: Partial<DownloadRequest> }
  plan?: Partial<Plan> & { parts?: Part[] }
}

type Events = {
  items: DownloadItem[]
  removed: string[]
  stats: ManagerStats
  settings: Settings
  engine: EngineStatus
  extension: ExtensionStatus
  pair: PairRequest | null
  clipboard: ClipboardHit
  intent: ExternalIntent
}

class Emitter {
  private map = new Map<keyof Events, Set<(p: never) => void>>()
  on<K extends keyof Events>(ev: K, cb: (p: Events[K]) => void): Unsubscribe {
    let set = this.map.get(ev)
    if (!set) {
      set = new Set()
      this.map.set(ev, set)
    }
    set.add(cb as (p: never) => void)
    return () => {
      set?.delete(cb as (p: never) => void)
    }
  }
  has(ev: keyof Events): boolean {
    return (this.map.get(ev)?.size ?? 0) > 0
  }
  emit<K extends keyof Events>(ev: K, payload: Events[K]): void {
    for (const cb of this.map.get(ev) ?? []) {
      try {
        ;(cb as (p: Events[K]) => void)(payload)
      } catch (e) {
        console.error('[mock] listener failed', e)
      }
    }
  }
}

const DIRS = ['D:\\Videolar\\Yakala', 'C:\\Users\\Kullanici\\Desktop\\Videolar', 'E:\\Arşiv\\Tatil Videoları']

/** The demo user's install (a neutral user name), as the main process would see it. */
const INSTALL_DIR = 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala'
export const MOCK_AI_TARGET: BridgeTarget = { exe: `${INSTALL_DIR}\\Yakala.exe`, script: `${INSTALL_DIR}\\resources\\mcp\\yakala-mcp.mjs` }
/** What the real Claude Code command line looks like for it (src/main/core/claude-link.ts). */
const CLAUDE_COMMAND = `claude mcp add --scope user yakala -e ELECTRON_RUN_AS_NODE=1 "--" "${MOCK_AI_TARGET.exe}" "${MOCK_AI_TARGET.script}"`
/** While another install has the name, its entry goes first, on a line of its own (claudeReplaceCommand). */
const CLAUDE_REPLACE_COMMAND = `claude mcp remove yakala -s user\r\n${CLAUDE_COMMAND}`
/** 'fail': the first line the app's program printed, the only part of its output the app passes on. */
export const MOCK_AI_FAILURE = 'Failed to save the MCP configuration: EPERM: operation not permitted'
/** The apps of the demo computer, in the order the list shows them. */
const MOCK_AI_APPS: readonly AiAppId[] = AI_APP_IDS.filter((id) => ['claude-code', 'claude-desktop', 'codex', 'cursor', 'vscode'].includes(id))
/** Where each demo app keeps its settings (the hints show it). */
const MOCK_AI_FILES: Partial<Record<AiAppId, string>> = {
  'claude-code': 'C:\\Users\\Kullanici\\.claude.json',
  'claude-desktop': 'C:\\Users\\Kullanici\\AppData\\Local\\Claude-Data\\claude_pzs8sxrjxfjjc\\claude_desktop_config.json',
  codex: 'C:\\Users\\Kullanici\\.codex\\config.toml',
  cursor: 'C:\\Users\\Kullanici\\.cursor\\mcp.json',
  vscode: 'C:\\Users\\Kullanici\\AppData\\Roaming\\Code\\User\\mcp.json'
}

/** Each demo app's state in a mode, before anything was clicked. */
function mockAiStates(mode: MockAi): Map<AiAppId, AiLinkState> {
  const states = new Map<AiAppId, AiLinkState>()
  if (mode === 'empty' || mode === 'unavailable') return states
  for (const id of MOCK_AI_APPS) {
    let state: AiLinkState = 'not-connected'
    if (mode === 'connected' || mode === 'failconnected') state = 'connected'
    else if (mode === 'other') state = 'other-install'
    else if (mode === 'nocli' && id === 'claude-code') state = 'no-cli'
    else if (mode === 'unreadable' && id === 'cursor') state = 'unreadable'
    else if (mode === 'restart' && id === 'cursor') state = 'restart'
    states.set(id, state)
  }
  return states
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback
  return Math.min(max, Math.max(min, n))
}

function sanitizeName(s: string): string {
  return s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 150) || 'video'
}

export function createMockApi(opts: MockOptions = {}): { api: YakalaAPI; control: MockControl } {
  const latency = opts.latencyMs ?? 1200
  const tickMs = opts.tickMs ?? 250
  const probeLink = opts.probe ?? probeFixture
  const ev = new Emitter()
  /** Intents sent while nothing listened yet: delivered to the first listener. */
  const pendingIntents: ExternalIntent[] = []
  const items = new Map<string, DownloadItem>()
  const plans = new Map<string, Plan>()
  const probeCache = new Map<string, MediaInfo>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let seq = 0
  let dirPick = 0
  let interval: ReturnType<typeof setInterval> | null = null
  let lastTick = Date.now()
  let extPolls = 0
  let autoConnect = opts.autoConnectExtension ?? true
  let connectScheduled = false
  let engineBusy: Promise<EngineStatus> | null = null

  let settings: Settings = {
    // As a first start in the window's language (subtitles in it and in English).
    ...defaultSettingsFor(opts.settings?.language ?? DEFAULT_SETTINGS.language),
    downloadDir: 'C:\\Users\\Kullanici\\Downloads\\Yakala',
    onboarded: opts.onboarded ?? true,
    ...opts.settings
  }

  const now0 = Date.now()
  let engine: EngineStatus = {
    state: opts.engineState ?? 'ready',
    components: [
      { name: 'yt-dlp', ok: true, version: '2026.10.26', source: 'downloaded', path: 'C:\\Users\\Kullanici\\AppData\\Roaming\\Yakala\\bin\\yt-dlp.exe' },
      { name: 'ffmpeg', ok: true, version: '9.0', source: 'system', path: 'C:\\Program Files\\FFmpeg\\bin\\ffmpeg.exe' },
      { name: 'ffprobe', ok: true, version: '9.0', source: 'system', path: 'C:\\Program Files\\FFmpeg\\bin\\ffprobe.exe' },
      { name: 'deno', ok: true, version: '2.5.4', source: 'bundled', path: 'C:\\Program Files\\Yakala\\resources\\bin\\deno.exe' }
    ],
    lastUpdateCheck: now0 - 2 * 3600_000
  }
  if (engine.state === 'updating' || engine.state === 'installing') engine.progress = { component: 'yt-dlp', percent: 42, message: 'yt-dlp 2026.11.04' }
  if (engine.state === 'error') engine.error = { code: 'engine-missing', message: 'ffmpeg bulunamadı (C:\\Program Files\\FFmpeg\\bin)' }

  /** The browser installs the extension was seen in (the real app keys them by the extension's instance id). */
  let installs: ExtensionBrowser[] = opts.extensionConnected
    ? [{ key: 'mock:Chrome', browser: 'Chrome', family: 'chromium', version: '1.0.0', lastSeen: now0 - 40_000, connected: true }]
    : []
  const extensionOf = (): ExtensionStatus => {
    const latest = installs[0]
    if (!latest) return { connected: false, browsers: [] }
    return { connected: true, lastSeen: latest.lastSeen, version: latest.version, browser: latest.browser, browsers: installs.map((b) => ({ ...b })) }
  }
  let extension: ExtensionStatus = extensionOf()
  let pairRequest: PairRequest | null = null

  const appInfo: AppInfo = {
    name: 'Yakala',
    version: opts.release?.version ?? '1.0.0',
    platform: 'win32',
    isPackaged: false,
    apiPort: 47821,
    extensionId: EXTENSION_ID,
    extensionPath: 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\Yakala\\resources\\extension',
    userDataPath: 'C:\\Users\\Kullanici\\AppData\\Roaming\\Yakala',
    browsers: [
      { id: 'chrome', name: 'Google Chrome', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
      { id: 'edge', name: 'Microsoft Edge', path: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' },
      { id: 'brave', name: 'Brave', path: 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe' }
    ],
    defaultBrowser: opts.defaultBrowser ?? 'chrome'
  }
  if (opts.firefox) appInfo.browsers.push({ id: 'firefox', name: 'Firefox', path: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe' })
  if (opts.firefox === 'shipped') appInfo.firefoxAddonPath = 'C:\\Program Files\\Yakala\\resources\\extension-firefox\\yakala-firefox.xpi'

  const later = (ms: number, fn: () => void): void => {
    const t = setTimeout(() => {
      timers.delete(t)
      fn()
    }, ms)
    timers.add(t)
  }
  const delay = (ms: number): Promise<void> => new Promise((r) => later(ms, r))

  /* ------------------------------------------------------------------ helpers */

  const total = (p: Plan): number => p.parts.reduce((s, x) => s + x.bytes, 0)
  const done = (p: Plan): number => p.parts.slice(0, p.part).reduce((s, x) => s + x.bytes, 0) + p.partDone

  function put(item: DownloadItem, changed: DownloadItem[]): DownloadItem {
    const next = { ...item, updatedAt: Math.max(Date.now(), item.updatedAt + 1) }
    items.set(next.id, next)
    changed.push(next)
    return next
  }

  function progressOf(item: DownloadItem, plan: Plan, extra: Partial<DownloadItem['progress']> = {}): DownloadItem['progress'] {
    const t = total(plan)
    const d = Math.min(t, done(plan))
    const part = plan.parts[Math.min(plan.part, plan.parts.length - 1)]
    return {
      downloadedBytes: Math.round(d),
      totalBytes: Math.round(t),
      totalApprox: item.kind === 'media',
      percent: t ? (d / t) * 100 : undefined,
      stage: part?.stage,
      partIndex: plan.parts.length > 1 ? Math.min(plan.part, plan.parts.length - 1) + 1 : undefined,
      partCount: plan.parts.length > 1 ? plan.parts.length : undefined,
      ...extra
    }
  }

  function extFor(req: DownloadRequest, info?: MediaInfo): string {
    if (req.kind === 'file') {
      const m = /\.([a-z0-9]{1,8})$/i.exec(req.title ?? req.url)
      return m ? m[1].toLowerCase() : 'bin'
    }
    const q = req.qualityId ?? 'best'
    const opt = info?.qualities.find((o) => o.id === q)
    if (opt) return opt.ext
    if (q === 'audio-mp3') return 'mp3'
    if (q === 'audio-m4a') return 'm4a'
    if (q === 'audio') return 'm4a'
    if (q.startsWith('compat')) return 'mp4'
    return /youtu/.test(req.url) ? 'mkv' : 'mp4'
  }

  function makePlan(item: DownloadItem): Plan {
    const q = item.request.qualityId ?? 'best'
    const expected = item.request.expectedSize ?? (item.kind === 'file' ? 180 * MB : q.startsWith('audio') ? 24 * MB : 420 * MB)
    const phase = Math.random() * Math.PI * 2
    if (item.kind === 'file') return { parts: [{ stage: 'file', bytes: expected }], part: 0, partDone: 0, speed: 34 * MB, shown: 0, phase, mergeMs: 0, postMs: 0 }
    if (q === 'audio' || q.startsWith('audio-'))
      return { parts: [{ stage: 'audio', bytes: expected }], part: 0, partDone: 0, speed: 6 * MB, shown: 0, phase, mergeMs: 0, postMs: q === 'audio-mp3' ? 2600 : 1200 }
    const audio = Math.max(3 * MB, Math.round(expected * 0.06))
    return {
      parts: [
        { stage: 'video', bytes: expected - audio },
        { stage: 'audio', bytes: audio }
      ],
      part: 0,
      partDone: 0,
      speed: 13 * MB,
      shown: 0,
      phase,
      mergeMs: 2400,
      postMs: 1300
    }
  }

  function stats(): ManagerStats {
    let active = 0
    let queued = 0
    let paused = 0
    let completed = 0
    let failed = 0
    let speed = 0
    let sumDone = 0
    let sumTotal = 0
    for (const it of items.values()) {
      switch (it.status) {
        case 'downloading':
        case 'merging':
        case 'processing':
        case 'probing':
          active++
          speed += it.progress.speed ?? 0
          if (it.progress.totalBytes) {
            sumDone += it.progress.downloadedBytes
            sumTotal += it.progress.totalBytes
          }
          break
        case 'queued':
          queued++
          break
        case 'paused':
          paused++
          break
        case 'completed':
          completed++
          break
        default:
          failed++
      }
    }
    return { active, queued, paused, completed, failed, speed, percent: sumTotal ? (sumDone / sumTotal) * 100 : undefined }
  }

  function flush(changed: DownloadItem[]): void {
    if (changed.length) ev.emit('items', changed)
    ev.emit('stats', stats())
  }

  /* ------------------------------------------------------------------ simulation */

  function runningCount(): number {
    let n = 0
    for (const it of items.values()) if (it.status === 'downloading' || it.status === 'merging' || it.status === 'processing') n++
    return n
  }

  function complete(item: DownloadItem, plan: Plan, changed: DownloadItem[]): void {
    const t = total(plan)
    const file = `${item.outputDir}\\${sanitizeName(item.request.filename ?? item.title)}.${item.ext ?? 'mp4'}`
    put(
      {
        ...item,
        status: 'completed',
        completedAt: Date.now(),
        filePath: file,
        progress: { downloadedBytes: Math.round(t), totalBytes: Math.round(t), percent: 100 }
      },
      changed
    )
    plans.delete(item.id)
  }

  function advance(dtMs: number): void {
    const now = Date.now()
    const changed: DownloadItem[] = []

    // 1) probing → resolved
    for (const it of [...items.values()]) {
      const plan = plans.get(it.id)
      if (it.status !== 'probing' || !plan?.until || plan.until > now) continue
      resolveProbing(it, changed)
    }

    // 2) start queued items (oldest first) while slots are free
    const queued = [...items.values()].filter((i) => i.status === 'queued').sort((a, b) => a.createdAt - b.createdAt)
    let free = settings.maxConcurrent - runningCount()
    for (const it of queued) {
      if (free <= 0) break
      let plan = plans.get(it.id)
      if (!plan) {
        plan = makePlan(it)
        plans.set(it.id, plan)
      }
      plan.startedAt = now
      put({ ...it, status: 'downloading', startedAt: it.startedAt ?? now, progress: progressOf(it, plan, { speed: 0 }) }, changed)
      free--
    }

    // 3) move bytes
    const downloading = [...items.values()].filter((i) => i.status === 'downloading')
    const limit = settings.speedLimitKBps > 0 ? (settings.speedLimitKBps * 1024) / Math.max(1, downloading.length) : Infinity
    const tSec = now / 1000
    for (const it of downloading) {
      const plan = plans.get(it.id)
      if (!plan) continue
      if (plan.failWith && plan.startedAt && now - plan.startedAt >= (plan.failAfterMs ?? 1200)) {
        put({ ...it, status: 'failed', error: plan.failWith, progress: { downloadedBytes: 0 } }, changed)
        continue
      }
      if (plan.failWith) {
        put({ ...it, progress: progressOf(it, plan, { speed: 0 }) }, changed)
        continue
      }
      const wobble = 0.8 + 0.16 * Math.sin(tSec / 1.9 + plan.phase) + 0.07 * Math.sin(tSec / 0.43 + plan.phase * 2)
      const target = Math.min(limit, plan.speed * wobble)
      plan.shown = plan.shown ? plan.shown * 0.7 + target * 0.3 : target
      plan.partDone += (target * dtMs) / 1000
      const part = plan.parts[plan.part]
      if (plan.partDone >= part.bytes) {
        plan.partDone = 0
        plan.part++
      }
      if (plan.part >= plan.parts.length) {
        plan.part = plan.parts.length - 1
        plan.partDone = plan.parts[plan.part].bytes
        if (it.kind === 'file') complete(it, plan, changed)
        else if (plan.parts.length > 1) {
          plan.until = now + plan.mergeMs
          put({ ...it, status: 'merging', progress: progressOf(it, plan, { stage: 'merge', speed: undefined, eta: undefined }) }, changed)
        } else {
          plan.until = now + plan.postMs
          put({ ...it, status: 'processing', progress: progressOf(it, plan, { stage: 'post', speed: undefined, eta: undefined }) }, changed)
        }
        continue
      }
      const remaining = total(plan) - done(plan)
      const extra: Partial<DownloadItem['progress']> = { speed: Math.round(plan.shown), eta: remaining / Math.max(1, plan.shown) }
      if (it.kind === 'file') extra.connections = settings.connections
      else extra.fragments = { done: Math.floor(done(plan) / (2 * MB)), total: Math.ceil(total(plan) / (2 * MB)) }
      put({ ...it, progress: progressOf(it, plan, extra) }, changed)
    }

    // 4) timed phases
    for (const it of [...items.values()]) {
      const plan = plans.get(it.id)
      if (!plan?.until || plan.until > now) continue
      if (it.status === 'merging') {
        plan.until = now + plan.postMs
        put({ ...it, status: 'processing', progress: { ...it.progress, stage: 'post' } }, changed)
      } else if (it.status === 'processing') {
        plan.until = undefined
        complete(it, plan, changed)
      }
    }

    if (changed.length || downloading.length) flush(changed)
  }

  function resolveProbing(it: DownloadItem, changed: DownloadItem[]): void {
    const result = probeLink(it.request.url)
    plans.delete(it.id)
    if (result.type === 'error') {
      put({ ...it, status: 'failed', error: result.error }, changed)
      return
    }
    if (result.type === 'playlist') {
      items.delete(it.id)
      ev.emit('removed', [it.id])
      const reqs: DownloadRequest[] = result.playlist.entries
        .filter((e) => !e.unavailable)
        .map((e) => ({
          url: e.url,
          kind: 'media',
          qualityId: it.request.qualityId ?? 'best',
          title: e.title,
          thumbnail: e.thumbnail,
          duration: e.duration,
          site: result.playlist.site,
          playlist: { id: result.playlist.id, title: result.playlist.title, index: e.index, count: result.playlist.count },
          source: it.request.source
        }))
      for (const r of reqs) changed.push(createItem(r))
      return
    }
    if (result.type === 'file') {
      const f = result.file
      put({ ...it, kind: 'file', status: 'queued', title: f.filename, ext: extFor({ ...it.request, kind: 'file', title: f.filename }), progress: { downloadedBytes: 0, totalBytes: f.size } }, changed)
      plans.set(it.id, { ...makePlan({ ...it, kind: 'file', request: { ...it.request, expectedSize: f.size } }) })
      return
    }
    const info = result.info
    probeCache.set(info.url, info)
    const q = it.request.qualityId ?? (settings.defaultQuality === 'ask' ? 'best' : settings.defaultQuality)
    const opt = info.qualities.find((o) => o.id === q) ?? info.qualities.find((o) => o.recommended) ?? info.qualities[0]
    const next: DownloadItem = {
      ...it,
      kind: 'media',
      status: it.request.startPaused ? 'paused' : 'queued',
      title: info.title,
      thumbnail: info.thumbnail,
      site: info.site,
      duration: info.duration,
      qualityLabel: opt?.label,
      ext: opt?.ext ?? 'mp4',
      request: { ...it.request, kind: 'media', qualityId: q, expectedSize: opt?.filesize }
    }
    put(next, changed)
    plans.set(it.id, makePlan(next))
  }

  function createItem(req: DownloadRequest): DownloadItem {
    const id = `m${Date.now().toString(36)}${(++seq).toString(36)}`
    const now = Date.now()
    const info = probeCache.get(req.url)
    const { cookies: _cookies, ...safeReq } = req
    void _cookies
    const base = req.outputDir || settings.downloadDir
    const outputDir = req.playlist && settings.playlistSubfolder ? `${base}\\${sanitizeName(req.playlist.title)}` : base
    const item: DownloadItem = {
      id,
      kind: req.kind ?? 'media',
      status: req.kind ? (req.startPaused ? 'paused' : 'queued') : 'probing',
      request: { ...safeReq, source: req.source ?? 'app' },
      title: req.title || siteNameFromUrl(req.url) || req.url,
      thumbnail: req.thumbnail,
      site: req.site || siteNameFromUrl(req.url),
      duration: req.clip ? clipLength(req.clip, req.duration) : req.duration,
      qualityLabel: req.qualityLabel,
      ext: req.kind ? extFor(req, info) : undefined,
      outputDir,
      progress: { downloadedBytes: 0, totalBytes: req.expectedSize, totalApprox: true },
      createdAt: now + seq * 0.001,
      updatedAt: now
    }
    items.set(id, item)
    if (!req.kind) plans.set(id, { ...makePlan(item), until: now + 1500 })
    return item
  }

  /* ------------------------------------------------------------------ demo data */

  function seedDemo(): void {
    const now = Date.now()
    const min = 60_000
    const mk = (
      id: string,
      p: Omit<Partial<DownloadItem>, 'request'> & { title: string; request: Partial<DownloadRequest> },
      plan?: Partial<Plan> & { parts?: Part[] }
    ): void => {
      const item: DownloadItem = {
        id,
        kind: p.kind ?? 'media',
        status: p.status ?? 'queued',
        title: p.title,
        thumbnail: p.thumbnail,
        site: p.site,
        duration: p.duration,
        qualityLabel: p.qualityLabel,
        qualityDetail: p.qualityDetail,
        ext: p.ext,
        outputDir: settings.downloadDir,
        filePath: p.filePath,
        progress: p.progress ?? { downloadedBytes: 0 },
        error: p.error,
        createdAt: p.createdAt ?? now,
        updatedAt: now,
        completedAt: p.completedAt,
        fileMissing: p.fileMissing,
        missingPieces: p.missingPieces,
        request: { source: 'app', kind: p.kind ?? 'media', ...p.request, url: p.request.url ?? 'https://www.youtube.com/watch?v=demo' }
      }
      items.set(id, item)
      if (plan?.parts) {
        const full: Plan = { part: 0, partDone: 0, speed: 12 * MB, shown: 0, phase: Math.random() * 6, mergeMs: 2400, postMs: 1300, ...plan, parts: plan.parts }
        plans.set(id, full)
        if (item.status === 'downloading' || item.status === 'paused') item.progress = progressOf(item, full, item.status === 'downloading' ? { speed: full.speed } : {})
        items.set(id, { ...item })
      }
    }

    if (opts.seeds) return opts.seeds(settings, now).forEach((s) => mk(s.id, s.item, s.plan))

    mk(
      'demo-4k',
      {
        status: 'downloading',
        title: 'Kapadokya Üzerinde Sıcak Hava Balonları — 4K HDR Drone Çekimi',
        thumbnail: sceneThumb('cappadocia', 7),
        site: 'YouTube',
        duration: 754,
        qualityLabel: '4K60',
        ext: 'mkv',
        createdAt: now - 3 * min,
        startedAt: now - 2 * min,
        request: { url: 'https://www.youtube.com/watch?v=kpd4k60hdr', qualityId: 'best', expectedSize: 1.39 * GB }
      },
      { parts: [{ stage: 'video', bytes: 1.37 * GB }, { stage: 'audio', bytes: 15 * MB }], partDone: 0.41 * 1.37 * GB, speed: 14 * MB }
    )
    mk(
      'demo-react',
      {
        status: 'downloading',
        title: 'Sıfırdan React 19 — Tam Kurs (2026)',
        thumbnail: sceneThumb('code', 3),
        site: 'YouTube',
        duration: 11_520,
        qualityLabel: '1080p',
        ext: 'mkv',
        createdAt: now - 6 * min,
        request: { url: 'https://www.youtube.com/watch?v=react19kurs', qualityId: 'h1080', expectedSize: 662 * MB }
      },
      { parts: [{ stage: 'video', bytes: 610 * MB }, { stage: 'audio', bytes: 52 * MB }], part: 1, partDone: 0.35 * 52 * MB, speed: 7 * MB }
    )
    mk(
      'demo-zip',
      {
        kind: 'file',
        status: 'downloading',
        title: 'Tatil_Fotograflari_2026.zip',
        site: 'dosyalar.example.com',
        ext: 'zip',
        createdAt: now - 8 * min,
        request: { url: 'https://dosyalar.example.com/paylasim/Tatil_Fotograflari_2026.zip', kind: 'file', qualityId: 'file', expectedSize: 2.38 * GB }
      },
      { parts: [{ stage: 'file', bytes: 2.38 * GB }], partDone: 0.23 * 2.38 * GB, speed: 38 * MB }
    )
    mk(
      'demo-merge',
      {
        status: 'merging',
        title: 'İstanbul Boğazı — Gece Timelapse',
        thumbnail: sceneThumb('bosphorus', 11),
        site: 'Vimeo',
        duration: 212,
        qualityLabel: '1440p',
        ext: 'mp4',
        createdAt: now - 12 * min,
        progress: { downloadedBytes: 318 * MB, totalBytes: 318 * MB, percent: 100, stage: 'merge' },
        request: { url: 'https://vimeo.com/987654321', qualityId: 'h1440', expectedSize: 318 * MB }
      },
      { parts: [{ stage: 'video', bytes: 300 * MB }, { stage: 'audio', bytes: 18 * MB }], part: 1, partDone: 18 * MB, until: now + 6500, mergeMs: 6500, postMs: 1800 }
    )
    mk('demo-queued', {
      status: 'queued',
      title: 'Ege Kıyılarında Yelken — Belgesel',
      thumbnail: sceneThumb('sailing', 5),
      site: 'YouTube',
      duration: 2_840,
      qualityLabel: '1080p',
      ext: 'mkv',
      createdAt: now - 14 * min,
      progress: { downloadedBytes: 0, totalBytes: 1.1 * GB, totalApprox: true },
      request: { url: 'https://www.youtube.com/watch?v=egeyelken', qualityId: 'h1080', expectedSize: 1.1 * GB }
    })
    mk(
      'demo-paused',
      {
        status: 'paused',
        title: 'Lo-fi Çalışma Müziği · 3 Saat Kesintisiz',
        thumbnail: sceneThumb('lofi', 2),
        site: 'YouTube',
        duration: 10_800,
        qualityLabel: '1080p',
        ext: 'mkv',
        createdAt: now - 31 * min,
        request: { url: 'https://www.youtube.com/watch?v=lofi3saat', qualityId: 'h1080', expectedSize: 780 * MB }
      },
      { parts: [{ stage: 'video', bytes: 700 * MB }, { stage: 'audio', bytes: 80 * MB }], partDone: 0.5 * 700 * MB }
    )
    mk('demo-drm', {
      status: 'failed',
      title: 'Netflix — Dizi Fragmanı',
      thumbnail: sceneThumb('trailer', 1),
      site: 'netflix.com',
      createdAt: now - 44 * min,
      error: { code: 'drm', message: 'This video is DRM protected', detail: 'ERROR: [Netflix] This video is DRM protected and cannot be downloaded (Widevine).' },
      request: { url: 'https://www.netflix.com/watch/81234567', qualityId: 'best' }
    })
    mk('demo-login', {
      status: 'failed',
      title: 'Ege’de gün batımı 🌅 #reels',
      thumbnail: sceneThumb('reel', 4),
      site: 'Instagram',
      createdAt: now - 52 * min,
      error: {
        code: 'login-required',
        message: 'Login required',
        detail: 'ERROR: [Instagram] C9xY2aBcD: Requested content is not available, rate-limit reached or login required. Use --cookies-from-browser or --cookies for the authentication.'
      },
      request: { url: 'https://www.instagram.com/reel/C9xY2aBcD/', qualityId: 'best' }
    })
    mk('demo-done', {
      status: 'completed',
      title: 'Akustik Konser Kaydı — Kadıköy Sahnesi',
      thumbnail: sceneThumb('concert', 9),
      site: 'YouTube',
      duration: 3_720,
      qualityLabel: '1080p',
      ext: 'mp4',
      createdAt: now - 60 * min,
      completedAt: now - 2 * min,
      filePath: `${settings.downloadDir}\\Akustik Konser Kaydı — Kadıköy Sahnesi.mp4`,
      progress: { downloadedBytes: 512 * MB, totalBytes: 512 * MB, percent: 100 },
      request: { url: 'https://www.youtube.com/watch?v=kadikoykonser', qualityId: 'compat-best' }
    })
    mk('demo-gaps', {
      status: 'completed',
      title: 'Karadeniz Yaylalarında Bir Gün',
      thumbnail: sceneThumb('mountains', 10),
      site: 'Vimeo',
      duration: 1_965,
      qualityLabel: '1080p',
      ext: 'mp4',
      missingPieces: 2,
      createdAt: now - 95 * min,
      completedAt: now - 84 * min,
      filePath: `${settings.downloadDir}\\Karadeniz Yaylalarında Bir Gün.mp4`,
      progress: { downloadedBytes: 386 * MB, totalBytes: 386 * MB, percent: 100 },
      request: { url: 'https://vimeo.com/1098765432', qualityId: 'h1080' }
    })
    mk('demo-podcast', {
      status: 'completed',
      title: 'Podcast · Bölüm 42: Yapay Zekâ ve Sinema',
      thumbnail: sceneThumb('podcast', 6),
      site: 'SoundCloud',
      duration: 4_260,
      qualityLabel: 'Ses',
      ext: 'm4a',
      createdAt: now - 3 * 60 * min,
      completedAt: now - 2.7 * 60 * min,
      filePath: `${settings.downloadDir}\\Podcast · Bölüm 42.m4a`,
      progress: { downloadedBytes: 61 * MB, totalBytes: 61 * MB, percent: 100 },
      request: { url: 'https://soundcloud.com/sinema-podcast/bolum-42', qualityId: 'audio-m4a' }
    })
    mk('demo-missing', {
      status: 'completed',
      title: 'Eski Röportaj Arşivi (1998)',
      thumbnail: sceneThumb('archive', 8),
      site: 'Dailymotion',
      duration: 1_480,
      qualityLabel: '720p',
      ext: 'mp4',
      fileMissing: true,
      createdAt: now - 27 * 60 * min,
      completedAt: now - 26 * 60 * min,
      filePath: `${settings.downloadDir}\\Eski Röportaj Arşivi (1998).mp4`,
      progress: { downloadedBytes: 240 * MB, totalBytes: 240 * MB, percent: 100 },
      request: { url: 'https://www.dailymotion.com/video/x8arsiv98', qualityId: 'h720' }
    })
    mk('demo-mp3', {
      status: 'completed',
      title: 'Sunset Drive — Synthwave Mix',
      thumbnail: sceneThumb('desert', 12),
      site: 'YouTube',
      duration: 3_610,
      qualityLabel: 'MP3',
      ext: 'mp3',
      createdAt: now - 3 * 24 * 60 * min,
      completedAt: now - 3 * 24 * 60 * min + 5 * min,
      filePath: `${settings.downloadDir}\\Sunset Drive — Synthwave Mix.mp3`,
      progress: { downloadedBytes: 142 * MB, totalBytes: 142 * MB, percent: 100 },
      request: { url: 'https://www.youtube.com/watch?v=sunsetdrive', qualityId: 'audio-mp3' }
    })
    // Retrying the samples fails again, like the real thing would.
    plans.set('demo-drm', { ...makePlan(items.get('demo-drm') as DownloadItem), failWith: items.get('demo-drm')?.error, failAfterMs: 1400 })
    plans.set('demo-login', { ...makePlan(items.get('demo-login') as DownloadItem), failWith: items.get('demo-login')?.error, failAfterMs: 1400 })
  }

  if ((opts.scenario ?? 'demo') === 'demo') seedDemo()

  /* ------------------------------------------------------------------ clock */

  function start(): void {
    if (interval) return
    lastTick = Date.now()
    interval = setInterval(() => {
      const now = Date.now()
      const dt = Math.min(1000, now - lastTick)
      lastTick = now
      advance(dt)
    }, tickMs)
  }
  function stop(): void {
    if (interval) clearInterval(interval)
    interval = null
  }
  if (opts.autoStart ?? true) start()

  if (opts.clipboardDemoMs !== null) {
    later(opts.clipboardDemoMs ?? 4000, () => {
      if (settings.clipboardWatch) ev.emit('clipboard', { url: 'https://www.youtube.com/watch?v=Kapadokya4K', site: 'YouTube', at: Date.now() })
    })
  }

  /** The extension is seen in `browser`; each browser name stands for an install of its own. */
  const connectExtension = (browser = 'Chrome', paired?: boolean): void => {
    const key = `mock:${browser}`
    const install: ExtensionBrowser = { key, browser, family: /firefox/i.test(browser) ? 'gecko' : 'chromium', version: '1.0.0', lastSeen: Date.now(), connected: true }
    if (paired) install.paired = true
    installs = [install, ...installs.filter((b) => b.key !== key)]
    extension = extensionOf()
    ev.emit('extension', extension)
  }
  const setPairRequest = (request: PairRequest | null): void => {
    pairRequest = request
    ev.emit('pair', request)
  }

  /* ------------------------------------------------------------------ AI connection */

  let aiMode: MockAi = opts.ai ?? 'none'
  let aiStates = mockAiStates(aiMode)
  const aiLatency = opts.aiLatencyMs ?? 700

  /**
   * Like the real one: Claude Code's command (removing another install's entry first while that has
   * the name) and its program's path only when one was found; every row says where its file is.
   */
  const aiApp = (id: AiAppId): AiAppLink => {
    const state = aiStates.get(id) ?? 'not-connected'
    const app: AiAppLink = { id, state, file: MOCK_AI_FILES[id] }
    if (id === 'claude-code') {
      app.command = state === 'other-install' ? CLAUDE_REPLACE_COMMAND : CLAUDE_COMMAND
      if (state === 'other-install') app.replaces = true
      if (state !== 'no-cli') app.cliPath = 'C:\\Users\\Kullanici\\.local\\bin\\claude.exe'
    }
    return app
  }
  const aiLinks = (): AiLinks =>
    aiMode === 'unavailable' ? { available: false, target: null, apps: [] } : { available: true, target: { ...MOCK_AI_TARGET }, apps: [...aiStates.keys()].map(aiApp) }

  /** Why a change cannot be made in this mode (the same answers the main process gives); undefined when it can. */
  const aiRefusal = (id: AiAppId, action: 'connect' | 'disconnect', confirmed: boolean): AiAppLink | undefined => {
    if (aiMode === 'unavailable') return { id, state: 'not-connected', error: 'Only an installed Yakala can be connected to an AI app', errorCode: 'unavailable' }
    if (!aiStates.has(id)) return { id, state: 'not-connected', error: 'The app was not found on this computer', errorCode: 'not-found' }
    const state = aiStates.get(id)
    if (aiMode === 'fail' || aiMode === 'failconnected') return { ...aiApp(id), error: MOCK_AI_FAILURE }
    if (state === 'unreadable') return { ...aiApp(id), error: 'Its settings file cannot be read or safely changed; nothing was written', errorCode: 'unreadable' }
    if (id === 'claude-code' && state === 'no-cli' && action === 'connect') return { ...aiApp(id), error: 'Claude Code was not found on this computer', errorCode: 'no-cli' }
    if (aiMode === 'running' && id === 'claude-desktop') return { ...aiApp(id), error: 'Claude Desktop is open and rewrites its settings itself: quit it first', errorCode: 'app-running' }
    if (action === 'disconnect' && state === 'other-install' && !confirmed)
      return { ...aiApp(id), error: 'The entry starts another Yakala install: it is removed only when that is confirmed', errorCode: 'foreign-entry' }
    return undefined
  }

  /* ------------------------------------------------------------------ API */

  const byIds = (ids: string[]): DownloadItem[] => ids.map((id) => items.get(id)).filter((x): x is DownloadItem => !!x)

  function pauseItems(ids: string[]): void {
    const changed: DownloadItem[] = []
    for (const it of byIds(ids)) {
      if (it.status === 'downloading' || it.status === 'queued' || it.status === 'probing') {
        const plan = plans.get(it.id)
        put({ ...it, status: 'paused', progress: { ...it.progress, speed: undefined, eta: undefined } }, changed)
        if (plan) plan.shown = 0
      }
    }
    flush(changed)
  }

  function resumeItems(ids: string[]): void {
    const changed: DownloadItem[] = []
    for (const it of byIds(ids)) if (it.status === 'paused') put({ ...it, status: 'queued' }, changed)
    flush(changed)
  }

  const api: YakalaAPI = {
    async probe(req) {
      await delay(latency)
      const r: ProbeResult = probeLink(req.url)
      if (r.type === 'video') probeCache.set(r.info.url, r.info)
      if (r.type === 'playlist' && r.video) probeCache.set(r.video.url, r.video)
      return r
    },
    async add(reqs) {
      const created: DownloadItem[] = []
      const changed: DownloadItem[] = []
      for (const req of reqs) {
        const dup = [...items.values()].find(
          (i) =>
            i.request.url === req.url &&
            i.request.qualityId === req.qualityId &&
            i.request.formatSelector === req.formatSelector &&
            clipKey(i.request.clip) === clipKey(req.clip) &&
            ['queued', 'probing', 'downloading', 'merging', 'processing', 'paused'].includes(i.status)
        )
        if (dup) {
          created.push(dup)
          continue
        }
        const item = createItem(req)
        created.push(item)
        changed.push(item)
      }
      flush(changed)
      return created
    },
    async pause(ids) {
      pauseItems(ids)
    },
    async resume(ids) {
      resumeItems(ids)
    },
    async cancel(ids) {
      const changed: DownloadItem[] = []
      for (const it of byIds(ids)) {
        if (['queued', 'probing', 'downloading', 'merging', 'processing', 'paused'].includes(it.status)) {
          plans.delete(it.id)
          put({ ...it, status: 'canceled', progress: { downloadedBytes: 0, totalBytes: it.progress.totalBytes } }, changed)
        }
      }
      flush(changed)
    },
    async retry(ids) {
      const changed: DownloadItem[] = []
      for (const it of byIds(ids)) {
        if (it.status !== 'failed' && it.status !== 'canceled') continue
        const old = plans.get(it.id)
        const plan = makePlan(it)
        if (old?.failWith) {
          plan.failWith = old.failWith
          plan.failAfterMs = old.failAfterMs
        }
        plans.set(it.id, plan)
        put({ ...it, status: 'queued', error: undefined, progress: { downloadedBytes: 0, totalBytes: it.progress.totalBytes } }, changed)
      }
      flush(changed)
    },
    async remove(ids) {
      const gone = byIds(ids).map((i) => i.id)
      for (const id of gone) {
        items.delete(id)
        plans.delete(id)
      }
      if (gone.length) ev.emit('removed', gone)
      flush([])
    },
    async pauseAll() {
      pauseItems([...items.keys()])
    },
    async resumeAll() {
      resumeItems([...items.keys()])
    },
    async clearFinished() {
      const gone = [...items.values()].filter((i) => i.status === 'completed' || i.status === 'failed' || i.status === 'canceled').map((i) => i.id)
      for (const id of gone) {
        items.delete(id)
        plans.delete(id)
      }
      if (gone.length) ev.emit('removed', gone)
      flush([])
    },
    async list() {
      return [...items.values()]
    },
    async stats() {
      return stats()
    },
    async openFile(id) {
      const it = items.get(id)
      if (!it || it.status !== 'completed') return false
      if (it.fileMissing) return false
      console.info('[mock] open file', it.filePath)
      return true
    },
    async showInFolder(id) {
      console.info('[mock] show in folder', items.get(id)?.filePath ?? items.get(id)?.outputDir)
    },
    async openPath(path) {
      console.info('[mock] open path', path)
    },
    async chooseDirectory() {
      await delay(250)
      return DIRS[dirPick++ % DIRS.length]
    },
    async openExternal(url) {
      console.info('[mock] open external', url)
    },
    async openLicenses(what) {
      console.info('[mock] open licences', what)
      return true
    },
    async getSettings() {
      return settings
    },
    async updateSettings(patch) {
      const next: Settings = {
        ...settings,
        ...patch,
        subtitles: { ...settings.subtitles, ...(patch.subtitles ?? {}) }
      }
      next.maxConcurrent = clampInt(next.maxConcurrent, 1, 10, settings.maxConcurrent)
      next.connections = clampInt(next.connections, 1, 32, settings.connections)
      next.speedLimitKBps = clampInt(next.speedLimitKBps, 0, 10_000_000, settings.speedLimitKBps)
      if (typeof next.downloadDir !== 'string' || !next.downloadDir) next.downloadDir = settings.downloadDir
      next.subtitles.langs = next.subtitles.langs.filter((l) => typeof l === 'string').slice(0, 20)
      settings = next
      ev.emit('settings', settings)
      return settings
    },
    async getEngineStatus() {
      return engine
    },
    updateEngine() {
      if (engineBusy) return engineBusy
      engineBusy = (async () => {
        for (let p = 0; p <= 100; p += 10) {
          engine = { ...engine, state: 'updating', error: undefined, progress: { component: 'yt-dlp', percent: p, message: 'yt-dlp 2026.11.04' } }
          ev.emit('engine', engine)
          await delay(220)
        }
        engine = {
          state: 'ready',
          lastUpdateCheck: Date.now(),
          components: engine.components.map((c) => (c.name === 'yt-dlp' ? { ...c, ok: true, version: '2026.11.04' } : { ...c, ok: true }))
        }
        ev.emit('engine', engine)
        engineBusy = null
        return engine
      })()
      return engineBusy
    },
    ...mockUpdateApi(opts.update, opts.release),
    async getAppInfo() {
      return appInfo
    },
    async getExtensionStatus() {
      extPolls++
      if (!extension.connected && autoConnect && extPolls >= 2 && !connectScheduled) {
        connectScheduled = true
        later(2600, () => {
          if (autoConnect && !extension.connected) connectExtension()
        })
      }
      return extension
    },
    async openExtensionsPage(browserId) {
      await delay(150)
      const known = appInfo.browsers.some((b) => b.id === browserId)
      if (!known || opts.extensionsPage === 'fail') return { opened: false, copied: false, url: '' }
      // Firefox: started with the signed add-on file (only when the build ships one).
      if (browserFamily(browserId) === 'gecko') return appInfo.firefoxAddonPath ? { opened: true, copied: false, url: '', installPrompt: true } : { opened: false, copied: false, url: '' }
      return { opened: true, copied: opts.extensionsPage !== 'nocopy', url: EXTENSIONS_PAGE[browserId] }
    },
    async showExtensionFolder() {
      console.info('[mock] show extension folder', appInfo.extensionPath)
    },
    async showFirefoxAddon() {
      console.info('[mock] show Firefox add-on', appInfo.firefoxAddonPath)
    },
    async getPairRequest() {
      return pairRequest
    },
    async decidePairing(id, allow) {
      if (!pairRequest || pairRequest.id !== id) return false
      const browser = pairRequest.browser ?? 'Firefox'
      setPairRequest(null)
      if (allow) connectExtension(browser, true)
      return true
    },
    async unpairBrowser(key) {
      installs = installs.filter((b) => !(b.key === key && b.paired))
      extension = extensionOf()
      ev.emit('extension', extension)
      return extension
    },
    async readClipboardUrl() {
      return 'https://www.youtube.com/watch?v=Kapadokya4K'
    },
    async getAiLinks() {
      return aiLinks()
    },
    async connectAi(app) {
      await delay(aiLatency)
      const refused = aiRefusal(app, 'connect', false)
      if (refused) return refused
      aiStates.set(app, 'connected')
      return aiApp(app)
    },
    async disconnectAi(app, o) {
      await delay(aiLatency)
      const refused = aiRefusal(app, 'disconnect', o?.confirmed === true)
      if (refused) return refused
      // Without Claude Code's program nothing is registered that could be removed.
      if (aiStates.get(app) !== 'no-cli') aiStates.set(app, 'not-connected')
      return aiApp(app)
    },
    onItems: (cb) => ev.on('items', cb),
    onItemsRemoved: (cb) => ev.on('removed', cb),
    onStats: (cb) => ev.on('stats', cb),
    onSettings: (cb) => ev.on('settings', cb),
    onEngineStatus: (cb) => ev.on('engine', cb),
    onExtensionStatus: (cb) => ev.on('extension', cb),
    onPairRequest: (cb) => ev.on('pair', cb),
    onClipboard: (cb) => ev.on('clipboard', cb),
    onIntent: (cb) => {
      const off = ev.on('intent', cb)
      // What was sent before the UI listened (?view=… on a busy machine) arrives now instead of being lost.
      const waiting = pendingIntents.splice(0)
      if (waiting.length) queueMicrotask(() => waiting.forEach((intent) => ev.emit('intent', intent)))
      return off
    }
  }

  const control: MockControl = {
    emitIntent: (intent) => (ev.has('intent') ? ev.emit('intent', intent) : void pendingIntents.push(intent)),
    emitClipboard: (url = 'https://www.youtube.com/watch?v=Kapadokya4K') => ev.emit('clipboard', { url, site: siteNameFromUrl(url), at: Date.now() }),
    setTheme: (theme) => void api.updateSettings({ theme }),
    setLanguage: (language) => void api.updateSettings({ language }),
    setExtension: (connected, browser) => {
      if (connected) connectExtension(browser)
      else {
        installs = []
        extension = extensionOf()
        connectScheduled = false
        extPolls = 0
        ev.emit('extension', extension)
      }
    },
    requestPairing: (browser = 'Firefox 161', code = 'K7Q-2M9') =>
      setPairRequest({ id: `pair-${++seq}`, browser, code, expiresAt: Date.now() + 2 * 60_000 }),
    setAutoConnect: (on) => {
      autoConnect = on
    },
    setAi: (mode) => {
      // No event, like the real app: the UI reads the connection when Settings opens or the window gets the focus.
      aiMode = mode
      aiStates = mockAiStates(mode)
    },
    setEngine: (state) => {
      engine = {
        ...engine,
        state,
        progress: state === 'updating' || state === 'installing' ? { component: 'yt-dlp', percent: 42, message: 'yt-dlp 2026.11.04' } : undefined,
        error: state === 'error' ? { code: 'engine-missing', message: 'ffmpeg bulunamadı (C:\\Program Files\\FFmpeg\\bin)' } : undefined
      }
      ev.emit('engine', engine)
    },
    scenario: (name) => {
      const gone = [...items.keys()]
      items.clear()
      plans.clear()
      if (gone.length) ev.emit('removed', gone)
      if (name === 'demo') seedDemo()
      flush([...items.values()])
    },
    freeze: (on = true) => (on ? stop() : start()),
    showOnboarding: () => void api.updateSettings({ onboarded: false }),
    step: (ms) => advance(ms),
    items: () => [...items.values()],
    dispose: () => {
      stop()
      for (const t of timers) clearTimeout(t)
      timers.clear()
    }
  }

  return { api, control }
}
