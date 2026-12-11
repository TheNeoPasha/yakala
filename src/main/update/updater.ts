/**
 * Yakala's own updates: when to look, what to offer, and the way from "Güncelle" to the installer.
 * No Electron here: the shell (core/app-update.ts) hands in the network, the window, the installer's
 * start and the end of the app. docs/specs/app-update.md is the contract.
 */
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isNewerVersion } from '../../shared/version'
import type { EngineFetch } from '../engine/binaries/fetcher'
import type { AppRelease, AppUpdateOff, AppUpdatePhase, AppUpdateProblem, AppUpdateStatus } from '../../shared/app-update'
import { ManifestError, MAX_MANIFEST_BYTES, readManifest, type TrustedKey, type UpdateManifest } from './manifest'
import { downloadInstaller, getSmall, NetError, partOf, sha256File, writeError, type InstallerDownload } from './net'
import { since, type UpdateState, type UpdateStore } from './state'

/* ------------------------------ times ------------------------------ */

export const FIRST_CHECK_MS = 45_000
export const TICK_MS = 5 * 60_000
export const CHECK_EVERY_MS = 24 * 3600_000
/** A start this soon after a check does not ask again: the answer is on disk. */
export const START_GAP_MS = 3600_000
/** After 1, 2, 3, 4 and more failures in a row. */
export const RETRY_MS = [15, 60, 180, 360].map((m) => m * 60_000)
export const LATER_MS = 3 * 24 * 3600_000
/** Between "no download runs" and the end of the app. */
export const COUNTDOWN_MS = 10_000
/** How long a start believes the note that the installer is at work. After that Yakala opens, whatever keeps the installer. */
export const AT_WORK_MS = 10 * 60_000
/** Still here this long after Windows began to sign out: it was called off. */
export const SESSION_END_MS = 30_000

/** Is it time to look? `first`: not yet in this run of the app. `jitter` (0 … 1, one per run) keeps computers apart. */
export function checkDue(t: { lastCheck?: number; lastTry?: number; failures?: number }, now: number, o: { first: boolean; jitter: number }): boolean {
  if (o.first) return since(t.lastCheck, now) >= START_GAP_MS
  if (t.failures) return since(t.lastTry, now) >= RETRY_MS[Math.min(t.failures, RETRY_MS.length) - 1] * (0.8 + 0.4 * o.jitter)
  return since(t.lastCheck, now) >= CHECK_EVERY_MS + o.jitter * 3600_000
}

/* ------------------------------ the updater ------------------------------ */

/** The installer's file in <userData>\updates. */
export const installerName = (version: string): string => `Yakala-Setup-${version}.exe`

export interface UpdaterDeps {
  off?: AppUpdateOff
  installed: AppRelease
  /** settings.onboarded at start: without any record of an earlier version this is an update from 1.0.5 or older, not a first start. */
  onboarded: boolean
  appId: string
  manifestUrl: string
  releasePage(version: string): string
  keys: readonly TrustedKey[]
  /** <userData>\updates */
  dir: string
  store: UpdateStore
  fetch: EngineFetch
  proxy(): string | undefined
  allowLoopback?: boolean
  automatic(): boolean
  online(): boolean
  /** os.release(), "10.0.26300". */
  windows: string
  /** Set when Yakala runs inside another app's package (outside.ts). */
  insidePackage?: string
  /** The installer has opened this Yakala, not a person. */
  byInstaller: boolean
  /** Downloads that run or wait in the queue: asked often, so only a number. */
  running(): number
  /** The ones that run now, which an update pauses. */
  runningIds(): string[]
  resume(ids: string[]): Promise<void>
  /** `minimized`: not to be seen either, but in the taskbar and not in the tray. */
  window(): { visible: boolean; focused: boolean; minimized?: boolean }
  /** Bytes missing on the fullest drive for an installer of this size (0: enough; undefined: cannot be told). */
  missingSpace(need: { size: number; have: number; unpacked: number }): Promise<{ missing: number; needs: number } | undefined>
  installer: {
    /** Writes the shortcut that starts the installer as an update; answers what to open. */
    prepare(exe: string): string
    open(link: string): void
    running(exe: string): Promise<boolean>
  }
  /** Everything a quit does, except closing the window. */
  shutDown(): Promise<void>
  exit(): void
  /** Ends this process and starts Yakala again. */
  relaunch(): void
  /** A Windows notification. */
  tell(what: 'offer' | 'installing' | 'installed', version: string): void
  onStatus(s: AppUpdateStatus): void
  log: { info(...a: unknown[]): void; warn(...a: unknown[]): void }
  now?(): number
  jitter?: number
  setTimer?(fn: () => void, ms: number): { cancel(): void }
  /** The pause between two tries of a download. */
  wait?: InstallerDownload['wait']
}

export interface AppUpdater {
  status(): AppUpdateStatus
  /** Yakala was hidden when it closed for the update, and the installer has opened it again: it stays in the tray. */
  readonly startHidden: boolean
  /** Yakala closes for the installer, and the updater ends the process: nothing else may, and nothing is asked any more. */
  readonly closing: boolean
  /** Starts looking by itself. */
  begin(): void
  /** The saved list is loaded: what was paused for the update goes on. */
  listLoaded(): Promise<void>
  /** The computer woke up, or a setting changed: maybe it is time to look. */
  tick(): void
  downloadsChanged(): void
  /** The window has come up, or can be spoken to: what waits for that is said. */
  windowShown(): void
  check(): Promise<AppUpdateStatus>
  start(when: 'idle' | 'now'): Promise<AppUpdateStatus>
  stop(): AppUpdateStatus
  hide(what: 'offer' | 'news' | 'problem'): AppUpdateStatus
  /** Windows signs out or shuts down: this process may be gone as soon as this returns. */
  sessionEnds(): void
  dispose(): void
}

const problemOf = (e: unknown): AppUpdateProblem => {
  if (e instanceof ManifestError) return e.problem === 'untrusted' ? 'untrusted' : 'unreadable'
  if (e instanceof NetError) {
    if (e.problem === 'bad-redirect' || e.problem === 'too-large') return 'unreadable'
    if (e.problem !== 'canceled') return e.problem
  }
  return 'unreachable'
}

export function createUpdater(d: UpdaterDeps): AppUpdater {
  const now = d.now ?? Date.now
  const jitter = d.jitter ?? Math.random()
  const timer = d.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref(); return { cancel: () => clearTimeout(t) } })
  const { store, log } = d
  let phase: AppUpdatePhase = d.off ? 'off' : 'idle'
  let newest: UpdateManifest | undefined
  /** What "Güncelle" was pressed for, until that is over: a look that was still under way must not put another in its place. */
  let chosen: UpdateManifest | undefined
  let checking: Promise<void> | undefined
  let firstCheck = true
  let cleaned = false
  /** The person asked in this run: what was found is shown even when the checks are switched off. */
  let asked = false
  let problem: AppUpdateStatus['problem']
  let progress: AppUpdateStatus['progress']
  let installAt: number | undefined
  let job: AbortController | undefined
  let countdown: { cancel(): void } | undefined
  let ticker: { cancel(): void } | undefined
  let startHidden = false
  let disposed = false
  /** While Yakala closes: Explorer was asked to open the installer; Windows has begun to sign out before that. */
  let handedOver = false
  let signingOut = false

  const offer = (): UpdateManifest | undefined => chosen ?? (newest && isNewerVersion(newest.version, d.installed.version) ? newest : undefined)
  const blockedBy = (m: UpdateManifest): 'windows' | 'by-hand' | undefined =>
    isNewerVersion(m.requires.windows, d.windows) ? 'windows' : m.requires.yakala && isNewerVersion(m.requires.yakala, d.installed.version) ? 'by-hand' : undefined
  const exeOf = (m: UpdateManifest): string => join(d.dir, installerName(m.version))

  const status = (): AppUpdateStatus => {
    const out: AppUpdateStatus = { phase, installed: d.installed }
    if (d.off) return { ...out, off: d.off }
    const s = store.get()
    const m = offer()
    if (m) {
      const blocked = blockedBy(m)
      out.offer = { version: m.version, date: m.date, notes: m.notes, size: m.installer.size, page: d.releasePage(m.version), ...(blocked ? { blocked } : {}), ...(blocked === 'windows' ? { windows: m.requires.windows } : {}) }
      // "Sonra" never lasts longer than it was meant to, also when the clock was set back meanwhile.
      const putAway = s.later?.version === m.version && s.later.until > now() && s.later.until <= now() + LATER_MS
      if (phase === 'idle' && (putAway || (!d.automatic() && !asked))) out.quiet = true
    }
    if (checking) out.checking = true
    if (s.lastCheck !== undefined) out.lastCheck = s.lastCheck
    if (progress) out.progress = progress
    if (installAt !== undefined) out.installAt = installAt
    if (problem) out.problem = problem
    // Said once, and for seconds only: not before somebody can see it.
    if (s.news && d.window().visible) out.news = s.news
    return out
  }
  const push = (): AppUpdateStatus => {
    const s = status()
    if (!disposed) d.onStatus(s)
    return s
  }
  const to = (next: AppUpdatePhase): AppUpdateStatus => {
    phase = next
    if (next === 'idle') chosen = undefined
    if (next !== 'downloading') progress = undefined
    if (next !== 'waiting') {
      countdown?.cancel()
      countdown = undefined
      installAt = undefined
    }
    return push()
  }
  /** (Only asked after something has failed: Windows can be wrong about being offline, and then nothing would ever be tried.) */
  const whyNot = (e: unknown): AppUpdateProblem => {
    const code = problemOf(e)
    return code === 'unreachable' && !d.online() ? 'offline' : code
  }
  const fail = (during: 'check' | 'update', code: AppUpdateProblem, needs?: number): void => {
    problem = { code, during, ...(needs === undefined ? {} : { needs }) }
  }

  /* ------------------------------ what the last run left ------------------------------ */

  if (!d.off) {
    const s = store.get()
    const here = d.installed.version
    const patch: UpdateState = { lastVersion: here, pending: undefined }
    if (s.pending) {
      if (here === s.pending.from) {
        patch.news = undefined
        fail('update', 'install-failed')
        log.warn(`the update to ${s.pending.to} did not finish: this is still ${here}`)
      } else {
        patch.news = { from: s.pending.from }
        startHidden = s.pending.hidden && d.byInstaller
        log.info(`updated from ${s.pending.from} to ${here}`)
      }
    } else if (s.lastVersion !== undefined && s.lastVersion !== here) patch.news = { from: s.lastVersion }
    else if (s.lastVersion === undefined && d.onboarded) patch.news = {}
    if (s.problem) {
      patch.problem = undefined
      // Windows may have started the installer late after all: then this is the new version already.
      if (isNewerVersion(s.problem.version, here)) {
        patch.news = undefined
        fail('update', s.problem.code)
      }
    }
    if (s.envelope !== undefined) {
      try {
        newest = readManifest(Buffer.from(s.envelope, 'utf8'), d.keys, d)
      } catch (e) {
        patch.envelope = undefined
        log.warn('the stored update file is not used any more:', e instanceof Error ? e.message : e)
      }
    }
    store.set(patch)
  }

  /** Only what belongs to the version on offer stays in <userData>\updates (an installer is about 230 MB). */
  const clean = async (): Promise<void> => {
    const m = offer()
    const keep = m ? [exeOf(m), partOf(exeOf(m), m.installer.sha256)] : []
    for (const name of await readdir(d.dir).catch(() => [] as string[])) {
      if (phase !== 'idle') return
      const file = join(d.dir, name)
      // The installer that has just started us may still run: the next start gets it.
      if (!keep.includes(file)) await rm(file, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /* ------------------------------ looking ------------------------------ */

  const look = async (): Promise<void> => {
    const first = firstCheck
    firstCheck = false
    try {
      const raw = await getSmall(d.manifestUrl, MAX_MANIFEST_BYTES, { fetch: d.fetch, proxy: d.proxy(), allowLoopback: d.allowLoopback })
      const m = readManifest(raw, d.keys, d)
      const patch: UpdateState = { lastCheck: now(), failures: undefined, lastTry: undefined }
      // Signed, but older than one this installation has seen: somebody shows an old file again.
      if (newest && isNewerVersion(newest.version, m.version)) log.warn(`the server names ${m.version}, older than ${newest.version} seen before: ignored`)
      else {
        if (newest?.version !== m.version) log.info(`update check: ${m.version}${isNewerVersion(m.version, d.installed.version) ? ' is out' : ', nothing newer'}`)
        newest = m
        patch.envelope = raw.toString('utf8')
      }
      store.set(patch)
      if (problem?.during === 'check') problem = undefined
    } catch (e) {
      const code = whyNot(e)
      // What went wrong with an update stays until it was read.
      if (problem?.during !== 'update') fail('check', code)
      if (code === 'offline') {
        // Not a failure: the next tick looks again.
        firstCheck = first
        return
      }
      store.set({ lastTry: now(), failures: (store.get().failures ?? 0) + 1 })
      log.warn(`update check failed (${code}):`, e instanceof Error ? e.message : e)
    }
  }

  const check = async (byUser: boolean): Promise<AppUpdateStatus> => {
    if (phase !== 'idle') return status()
    if (byUser) asked = true
    checking ??= look().finally(() => {
      checking = undefined
    })
    push()
    await checking
    const m = offer()
    const s = push()
    const w = d.window()
    if (m && !byUser && phase === 'idle' && !s.quiet && store.get().told !== m.version) {
      store.set({ told: m.version })
      // In front of the person the banner says it.
      if (!(w.visible && w.focused)) d.tell('offer', m.version)
    }
    return s
  }

  const tick = (): void => {
    if (disposed || d.off || !d.automatic() || phase !== 'idle' || checking) return
    if (checkDue(store.get(), now(), { first: firstCheck, jitter })) void check(false)
  }

  /* ------------------------------ from "Güncelle" to the installer ------------------------------ */

  /** No room for it? Then that is said, and the way to the installer is over. `have`: bytes of the installer that are there. */
  const full = async (m: UpdateManifest, have: number): Promise<boolean> => {
    const space = await d.missingSpace({ size: m.installer.size, have, unpacked: m.installer.unpacked })
    if (!space?.missing) return false
    fail('update', 'disk-full', space.needs)
    return true
  }

  /** Nobody else can end Yakala while this runs (`closing`): so it comes to an end itself, whatever goes wrong in it. */
  const install = (m: UpdateManifest): Promise<AppUpdateStatus> =>
    closeAndInstall(m).catch((e) => {
      log.warn('the installer cannot be started:', e instanceof Error ? e.message : e)
      store.set({ pending: undefined })
      fail('update', 'start-failed')
      return to('idle')
    })

  const closeAndInstall = async (m: UpdateManifest): Promise<AppUpdateStatus> => {
    const exe = exeOf(m)
    handedOver = signingOut = false
    to('installing')
    /** Still the file that was signed? Asked when it counts: right before Yakala closes, and right before the start. */
    const intact = async (): Promise<'mismatch' | 'gone' | undefined> => {
      try {
        if ((await stat(exe)).size === m.installer.size && (await sha256File(exe)) === m.installer.sha256) return undefined
      } catch {
        return 'gone' // it is not there, or not to be read: a virus scanner has it
      }
      await rm(exe, { force: true }).catch(() => undefined)
      return 'mismatch'
    }
    const giveUp = (code: AppUpdateProblem): AppUpdateStatus => {
      fail('update', code)
      return to('idle')
    }
    const broken = await intact()
    if (broken) return giveUp(broken)
    // The drive may have filled up since the installer was fetched. It takes the old version away before it finds out.
    if (await full(m, m.installer.size)) return to('idle')
    if (signingOut) return to('idle')
    const link = d.installer.prepare(exe)
    const { visible, minimized } = d.window()
    const hidden = !visible && !minimized
    // Paused for an earlier try, and not gone on yet because the list is still being read: they stay in the note.
    const { resume } = store.get()
    // Without this note the next start would neither say what happened nor go on with the downloads.
    if (!store.set({ pending: { from: d.installed.version, to: m.version, hidden, at: now() }, resume: [...new Set([...(resume ?? []), ...d.runningIds()])] })) {
      store.set({ pending: undefined, resume })
      return giveUp('cannot-write')
    }
    if (!visible) d.tell('installing', m.version)
    log.info(`closing for the installer of ${m.version}`)
    // From here on Yakala stops: whatever happens, this process ends.
    let why: 'start-failed' | 'mismatch' | 'gone' = 'start-failed'
    try {
      await d.shutDown()
      const late = await intact()
      if (late) why = late
      else if (!signingOut) {
        handedOver = true
        d.installer.open(link)
        if (await d.installer.running(exe)) {
          log.info('the installer runs; leaving')
          d.exit()
          return status()
        }
      }
    } catch (e) {
      log.warn('closing for the installer went wrong:', e instanceof Error ? e.message : e)
    }
    if (signingOut) {
      log.info('Windows signs out: the installer is not started')
      await new Promise<void>((over) => void timer(over, SESSION_END_MS))
    } else {
      log.warn(`the installer did not start (${why}): starting again`)
      store.set({ pending: undefined, problem: { code: why, version: m.version } })
    }
    d.relaunch()
    return status()
  }

  /** In 'waiting': a countdown while no download runs, none while one does. */
  const downloadsChanged = (): void => {
    if (phase !== 'waiting') return
    const idle = d.running() === 0
    if (idle === (countdown !== undefined)) return
    countdown?.cancel()
    countdown = undefined
    installAt = undefined
    if (idle) {
      installAt = now() + COUNTDOWN_MS
      countdown = timer(() => {
        if (chosen && d.running() === 0) void install(chosen)
        else downloadsChanged()
      }, COUNTDOWN_MS)
    }
    push()
  }

  const start = async (when: 'idle' | 'now'): Promise<AppUpdateStatus> => {
    const m = offer()
    if (!m || blockedBy(m) || d.off || disposed) return status()
    if (phase === 'waiting' && when === 'now') return install(m)
    if (phase !== 'idle') return status()
    problem = undefined
    if (d.insidePackage) {
      log.warn(`no update from here: Yakala runs inside the package ${d.insidePackage}, and Windows does not see what is installed from there`)
      fail('update', 'inside-package')
      return push()
    }
    const exe = exeOf(m)
    chosen = m
    job = new AbortController()
    const { signal } = job
    to('downloading')
    try {
      await mkdir(d.dir, { recursive: true })
      const have = async (f: string): Promise<number> => (await stat(f).catch(() => undefined))?.size ?? 0
      // Fetched before (the wait was called off, or Yakala was closed meanwhile): looking at it is all it needs.
      let ready = (await have(exe)) === m.installer.size
      if (ready) {
        to('verifying')
        ready = (await sha256File(exe).catch(() => '')) === m.installer.sha256
      }
      if (await full(m, ready ? m.installer.size : await have(partOf(exe, m.installer.sha256)))) return to('idle')
      if (!ready) {
        to('downloading')
        let shown = 0
        await downloadInstaller(m.installer, exe, {
          fetch: d.fetch,
          proxy: d.proxy(),
          allowLoopback: d.allowLoopback,
          signal,
          wait: d.wait,
          onProgress: (received) => {
            // What was there of it did not fit: all of it comes once more.
            if (phase === 'verifying') to('downloading')
            progress = { received, total: m.installer.size }
            if (now() - shown < 250 && received < m.installer.size) return
            shown = now()
            push()
          },
          onVerifying: () => void to('verifying')
        })
      }
    } catch (e) {
      const err = e instanceof NetError ? e : writeError(e)
      if (!signal.aborted && err.problem !== 'canceled') {
        const code = whyNot(err)
        fail('update', code)
        log.warn(`the installer was not fetched (${code}):`, err.message)
      }
      return to('idle')
    } finally {
      job = undefined
    }
    if (signal.aborted) return to('idle')
    if (when === 'now') return install(m)
    to('waiting')
    downloadsChanged()
    return status()
  }

  const stop = (): AppUpdateStatus => {
    job?.abort()
    return phase === 'waiting' ? to('idle') : status()
  }

  return {
    status,
    get startHidden() {
      return startHidden
    },
    get closing() {
      return phase === 'installing'
    },
    begin() {
      if (d.off) return
      ticker = timer(function again() {
        // Not at once: after an update the installer that started us still runs for a moment.
        if (!cleaned && phase === 'idle') {
          cleaned = true
          void clean()
        }
        tick()
        if (!disposed) ticker = timer(again, TICK_MS)
      }, FIRST_CHECK_MS)
    },
    async listLoaded() {
      if (d.off) return
      const { resume } = store.get()
      // Forgotten right before and not after: a download that ends Yakala must not do so at every start.
      if (resume) store.set({ resume: undefined })
      if (resume?.length) await d.resume(resume)
      if (startHidden) d.tell('installed', d.installed.version)
    },
    tick,
    downloadsChanged,
    windowShown: () => void push(),
    check: () => check(true),
    start,
    stop,
    hide(what) {
      const m = offer()
      if (what === 'offer' && m) store.set({ later: { version: m.version, until: now() + LATER_MS } })
      if (what === 'news') store.set({ news: undefined })
      if (what === 'problem') problem = undefined
      return push()
    },
    sessionEnds() {
      // An installer that Windows ends in the middle can leave no Yakala at all: none is started any more.
      if (phase !== 'installing') return void stop()
      if (handedOver) return // it is at work, and tells Windows so itself
      signingOut = true
      store.set({ pending: undefined })
    },
    dispose() {
      disposed = true
      void stop()
      ticker?.cancel()
    }
  }
}
