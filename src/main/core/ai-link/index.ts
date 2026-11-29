/**
 * The AI connection (Settings › Bağlantılar › Yapay zekâ bağlantısı): which AI apps on this
 * computer know this install's MCP bridge (mcp/yakala-mcp.mjs), and connecting or disconnecting
 * one of them on the user's click. Each app goes through its own official way first (its program:
 * claude, codex, code, gemini, copilot), else Yakala changes only its own entry in the app's
 * settings file, with the rules of settings-file.ts. Apps that are not found are not listed, and
 * nothing is ever written for them; every other MCP client gets the manual setup in Settings.
 *
 * Nothing here runs at start-up: the status only looks at folders, files and programs on PATH,
 * and only a click changes anything. Pure Node (no electron): the environment, the home folder and
 * this install's paths are passed in; from the renderer comes nothing but an app id from a fixed
 * list (and a yes to removing another install's entry).
 */
import { spawn as nodeSpawn } from 'node:child_process'
import { join } from 'node:path'
import { AI_APP_IDS, BRIDGE_ENV_NAME, BRIDGE_ENV_VALUE, MCP_SERVER_NAME, type BridgeTarget } from '../../../shared/ai-setup'
import type { AiAppId, AiAppLink, AiLinkFailure, AiLinks } from '../../../shared/types'
import type { Logger } from '../../contracts'
import { claudeConfigFile, createClaudeLink, type ClaudeCodeStatus } from '../claude-link'
import { APP_ADAPTERS, type AppAdapter, type AppContext, type FoundApp } from './apps'
import { canRun, CLI_TIMEOUT_MS, firstLine, runCli, type CliRun, type RunDeps } from './cli'
import { createProcessLister, isAlive, type ProcessLister } from './processes'
import { readJsonEntry, writeJsonEntry, type EditResult, type SettingsRead } from './settings-file'
import { envVar, isDirectory, isFile, samePath } from './system'
import { readTomlEntry, writeTomlEntry } from './toml-file'

export type { BridgeTarget }

/**
 * This install's bridge, from the main process's own facts (never from the renderer): the
 * installer puts the script in resources\mcp next to Yakala.exe. A development run is not
 * packaged and ships no bridge, so there is nothing to point an app at.
 */
export function installTarget(isPackaged: boolean, execPath: string, resourcesPath: string): BridgeTarget | null {
  return isPackaged ? { exe: execPath, script: join(resourcesPath, 'mcp', 'yakala-mcp.mjs') } : null
}

export interface AiLinkDeps {
  /** null in a development run: nothing is shipped there that an app could be pointed at. */
  target: BridgeTarget | null
  /** The app's environment: where the apps and their programs are looked for, and what those programs inherit. */
  env: NodeJS.ProcessEnv
  /** The user's home folder (%USERPROFILE%), where most apps keep their settings. */
  homeDir: string
  log?: Logger
  spawn?: typeof nodeSpawn
  /** For tests: how long one run of an app's program may take (default 20 s). */
  timeoutMs?: number
  /** For tests: which programs run (default: PowerShell's Get-Process, else tasklist). */
  processes?: ProcessLister
}

export interface AiLink {
  /** Never starts an app and writes nothing: looks at folders, files and programs. */
  status(): Promise<AiLinks>
  connect(app: AiAppId): Promise<AiAppLink>
  disconnect(app: AiAppId, opts?: { confirmed?: boolean }): Promise<AiAppLink>
}

/** English, for the log and as a fallback: the UI has its own text for each (AiLinkFailure). */
const REASONS: Record<AiLinkFailure, string> = {
  unavailable: 'Only an installed Yakala can be connected to an AI app',
  'not-found': 'The app was not found on this computer',
  'no-cli': 'Claude Code was not found on this computer',
  'unsafe-path': 'A path has a character that cmd.exe would interpret; use the manual setup instead',
  'start-failed': "The app's program could not be started",
  timeout: "The app's program did not finish in time",
  'cli-failed': "The app's program ended with an error",
  'not-applied': "The app's program reported success, but its settings did not change",
  unreadable: 'Its settings file cannot be read or safely changed; nothing was written',
  'write-failed': 'Its settings file could not be saved',
  'app-running': 'Claude Desktop is open and rewrites its settings itself: quit it first',
  'foreign-entry': 'The entry starts another Yakala install: it is removed only when that is confirmed'
}

type Failure = Required<Pick<AiAppLink, 'error'>> & Pick<AiAppLink, 'errorCode'>

/**
 * A row as this module hands it over. `incomplete`, with 'other-install': the entry starts this
 * install's Yakala.exe and script but without ELECTRON_RUN_AS_NODE=1 (added by hand, the variable
 * missed), so the app would open Yakala's window instead of the bridge. It is no other install's
 * entry: the row says it is incomplete, and "Yeniden bağla" writes it anew.
 */
type AppRow = AiAppLink & { incomplete?: true }

const own = (code: AiLinkFailure): Failure => ({ error: REASONS[code], errorCode: code })

/** Why a run did not do what it was started for. Of the program's own words, the first line only. */
function failureOf(run: CliRun | undefined): Failure {
  if (run?.failure) return own(run.failure)
  if (!run || run.code === 0) return own('not-applied')
  const said = firstLine(run.output)
  return said ? { error: said } : own('cli-failed')
}

/** Why an edit of the settings file did not do what it was meant to. */
const editFailure = (edit: EditResult): Failure => (edit.ok ? own('not-applied') : own(edit.reason))

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The entry starts this install (still waiting for the app's restart counts too). */
const connected = (link: AiAppLink): boolean => link.state === 'connected' || link.state === 'restart'

/** What an entry starts; null when there is none. Something under the name that is no program to start is still an entry (of "another install"). */
function registrationOf(entry: unknown): { command?: string; script?: string; asNode?: boolean } | null {
  if (entry === undefined || entry === null) return null
  if (!isRecord(entry)) return {}
  const args = entry['args']
  const first: unknown = Array.isArray(args) ? args[0] : undefined
  const env = entry['env']
  return {
    command: typeof entry['command'] === 'string' ? entry['command'] : undefined,
    script: typeof first === 'string' ? first : undefined,
    // Without ELECTRON_RUN_AS_NODE=1, Yakala.exe opens its window instead of running the bridge.
    asNode: isRecord(env) && env[BRIDGE_ENV_NAME] === BRIDGE_ENV_VALUE
  }
}

/** Claude Code's status as one row of the list. */
function fromClaudeCode(s: ClaudeCodeStatus, file: string): AppRow {
  const link: AppRow = { id: 'claude-code', state: s.state === 'unavailable' ? 'not-connected' : s.state, file, command: s.command }
  if (s.replaces) link.replaces = true
  if (s.incomplete) link.incomplete = true
  if (s.cliPath) link.cliPath = s.cliPath
  if (s.error !== undefined) link.error = s.error
  if (s.errorCode) link.errorCode = s.errorCode
  return link
}

export function createAiLink(deps: AiLinkDeps): AiLink {
  const { target, env, homeDir, log } = deps
  const spawn = deps.spawn ?? nodeSpawn
  const run: RunDeps = { env, spawn, timeoutMs: deps.timeoutMs ?? CLI_TIMEOUT_MS }
  const processes = deps.processes ?? createProcessLister(env, spawn)
  const ctx: AppContext = { env, homeDir }
  const claudeCode = createClaudeLink({ target, env, homeDir, log: log?.child('claude-code'), spawn, timeoutMs: deps.timeoutMs })
  const claudeFile = claudeConfigFile(env, homeDir)
  const adapters = new Map<AiAppId, AppAdapter>(APP_ADAPTERS.map((a) => [a.id, a]))
  /** The programs of an app that ran when it was connected and reads its servers only when it starts. */
  const restartPids = new Map<AiAppId, number[]>()

  /** Claude Code is listed when its program is found, or when its settings show it is used. */
  const claudeCodeUsed = async (): Promise<boolean> =>
    (await isFile(claudeFile)) || (await isDirectory(join(envVar(env, 'CLAUDE_CONFIG_DIR') || homeDir, '.claude')))

  const claudeCodeRow = async (s: ClaudeCodeStatus): Promise<AiAppLink | undefined> =>
    s.state === 'no-cli' && !(await claudeCodeUsed()) ? undefined : fromClaudeCode(s, claudeFile)

  interface Look {
    status: AppRow
    /** There is an entry under our name, whatever it starts. */
    registered: boolean
    /** It starts this install's Yakala.exe (whether or not as the bridge). */
    pointsHere: boolean
  }

  /** Where one found app stands, from its settings file. */
  const look = async (id: AiAppId, found: FoundApp, t: BridgeTarget): Promise<Look> => {
    const read: SettingsRead =
      found.format === 'toml' ? await readTomlEntry(found.file) : await readJsonEntry({ file: found.file, container: found.container ?? 'mcpServers', name: MCP_SERVER_NAME })
    const status: AppRow = { id, state: 'not-connected', file: found.file }
    if (found.cli) status.cliPath = found.cli.path
    if (read.kind === 'unreadable') return { status: { ...status, state: 'unreadable' }, registered: false, pointsHere: false }
    const reg = read.kind === 'ok' ? registrationOf(read.entry) : null
    if (!reg) return { status, registered: false, pointsHere: false }
    const pointsHere = reg.command !== undefined && samePath(reg.command, t.exe)
    const here = pointsHere && reg.script !== undefined && samePath(reg.script, t.script)
    // Connected only when it starts the bridge: this exe, this script, and the variable. Any other
    // entry is offered "Yeniden bağla", which writes it anew.
    const mine = here && reg.asNode === true
    status.state = mine ? 'connected' : 'other-install'
    // This exe and script without the variable: no other install's entry, but an incomplete one.
    if (here && !mine) status.incomplete = true
    if (mine) {
      // Connected while the app ran: until those programs have ended, it has not read it yet.
      const alive = (restartPids.get(id) ?? []).filter(isAlive)
      if (alive.length) {
        status.state = 'restart'
        restartPids.set(id, alive)
      } else restartPids.delete(id)
    }
    return { status, registered: true, pointsHere }
  }

  /** Whether the app that must be quit first is running; when that cannot be told, it is taken as running. */
  const mustQuit = async (found: FoundApp): Promise<boolean> => {
    if (!found.quitFirst) return false
    const programs = await processes(found.quitFirst.names)
    return programs === null || programs.some(found.quitFirst.isApp)
  }

  /** Remembers the app's running programs after connecting, when it reads its servers only when it starts. */
  const noteRunning = async (id: AiAppId, found: FoundApp): Promise<void> => {
    if (!found.restartIfRunning) return
    const programs = await processes(found.restartIfRunning)
    if (programs?.length) restartPids.set(id, programs.map((p) => p.pid))
  }

  const writeEntry = (found: FoundApp, t: BridgeTarget | undefined): Promise<EditResult> =>
    found.format === 'toml'
      ? writeTomlEntry(found.file, t, { create: true })
      : writeJsonEntry({ file: found.file, container: found.container ?? 'mcpServers', name: MCP_SERVER_NAME }, t ? found.entry?.(t) : undefined, { create: true })

  // One change at a time, for all apps: a second click (or a second window) must not start
  // "remove" while the first one's "add" is still running.
  let last: Promise<unknown> = Promise.resolve()
  const oneAtATime = <T>(job: () => Promise<T>): Promise<T> => {
    const next = last.then(job, job)
    last = next.catch(() => undefined)
    return next
  }

  const report = (what: string, link: AiAppLink): AiAppLink => {
    if (link.error) log?.warn(`${what} ${link.id} did not work (${link.errorCode ?? 'its program said'}: ${link.error}); now ${link.state}`)
    else log?.info(`${what} ${link.id}: ${link.state}`)
    return link
  }

  const unavailable = (id: AiAppId): AiAppLink => ({ id, state: 'not-connected', ...own('unavailable') })

  const connectApp = async (adapter: AppAdapter, t: BridgeTarget): Promise<AiAppLink> => {
    const { id } = adapter
    const found = await adapter.find(ctx)
    if (!found) return report('connect', { id, state: 'not-connected', ...own('not-found') })
    const before = await look(id, found, t)
    // A file that cannot be read is never written: the manual setup is the way.
    if (before.status.state === 'unreadable') return report('connect', { ...before.status, ...own('unreadable') })
    if (await mustQuit(found)) return report('connect', { ...before.status, ...own('app-running') })
    const addArgs = found.addArgs?.(t)
    let result: AiAppLink
    if (found.cli && addArgs && canRun(found.cli, addArgs, found.cliQuotes)) {
      log?.info(`connect ${id}: using ${found.cli.path}`)
      // An entry of another install (or a damaged one) goes first: the app's program may refuse a name that is taken.
      let ran: CliRun | undefined
      if (before.registered) {
        if (found.removeArgs) ran = await runCli(found.cli, found.removeArgs, run)
        else {
          const removed = await writeEntry(found, undefined)
          if (!removed.ok) return report('connect', { ...(await look(id, found, t)).status, ...editFailure(removed) })
        }
      }
      // A "remove" that the program itself turned down is no reason to stop; a program that cannot be run at all is.
      if (!ran?.failure) ran = await runCli(found.cli, addArgs, run, found.cliQuotes)
      const after = await look(id, found, t)
      // What counts is what the settings say now, not what the program said about itself.
      result = connected(after.status) ? after.status : { ...after.status, ...failureOf(ran) }
    } else {
      const written = await writeEntry(found, t)
      const after = await look(id, found, t)
      result = connected(after.status) ? after.status : { ...after.status, ...editFailure(written) }
    }
    if (connected(result) && !result.error) {
      await noteRunning(id, found)
      result = (await look(id, found, t)).status
    }
    return report('connect', result)
  }

  const disconnectApp = async (adapter: AppAdapter, t: BridgeTarget, confirmed: boolean): Promise<AiAppLink> => {
    const { id } = adapter
    const found = await adapter.find(ctx)
    if (!found) return report('disconnect', { id, state: 'not-connected', ...own('not-found') })
    const before = await look(id, found, t)
    if (before.status.state === 'unreadable') return report('disconnect', { ...before.status, ...own('unreadable') })
    // Nothing to remove: nothing went wrong either.
    if (!before.registered) return report('disconnect', before.status)
    // Another install's entry is not ours to remove, unless the user said so.
    if (!before.pointsHere && !confirmed) return report('disconnect', { ...before.status, ...own('foreign-entry') })
    if (await mustQuit(found)) return report('disconnect', { ...before.status, ...own('app-running') })
    let result: AiAppLink
    if (found.cli && found.removeArgs && canRun(found.cli, found.removeArgs)) {
      log?.info(`disconnect ${id}: using ${found.cli.path}`)
      const ran = await runCli(found.cli, found.removeArgs, run)
      const after = await look(id, found, t)
      result = after.registered ? { ...after.status, ...failureOf(ran) } : after.status
    } else {
      const written = await writeEntry(found, undefined)
      const after = await look(id, found, t)
      result = after.registered ? { ...after.status, ...editFailure(written) } : after.status
    }
    if (result.state === 'not-connected') restartPids.delete(id)
    return report('disconnect', result)
  }

  const status = async (): Promise<AiLinks> => {
    if (!target) return { available: false, target: null, apps: [] }
    const rows = await Promise.all(
      AI_APP_IDS.map(async (id): Promise<AiAppLink | undefined> => {
        try {
          if (id === 'claude-code') return await claudeCodeRow(await claudeCode.status())
          const adapter = adapters.get(id)
          const found = adapter && (await adapter.find(ctx))
          return found ? (await look(id, found, target)).status : undefined
        } catch (e) {
          // One app's folder that cannot be looked at must not hide the others.
          log?.warn(`status ${id}:`, e)
          return undefined
        }
      })
    )
    return { available: true, target: { exe: target.exe, script: target.script }, apps: rows.filter((r): r is AiAppLink => r !== undefined) }
  }

  const connect = (app: AiAppId): Promise<AiAppLink> =>
    oneAtATime(async () => {
      if (!target) return report('connect', unavailable(app))
      if (app === 'claude-code') return fromClaudeCode(await claudeCode.connect(), claudeFile)
      const adapter = adapters.get(app)
      if (!adapter) return report('connect', { id: app, state: 'not-connected', ...own('not-found') })
      return connectApp(adapter, target)
    })

  const disconnect = (app: AiAppId, opts: { confirmed?: boolean } = {}): Promise<AiAppLink> =>
    oneAtATime(async () => {
      if (!target) return report('disconnect', unavailable(app))
      if (app === 'claude-code') return fromClaudeCode(await claudeCode.disconnect(), claudeFile)
      const adapter = adapters.get(app)
      if (!adapter) return report('disconnect', { id: app, state: 'not-connected', ...own('not-found') })
      return disconnectApp(adapter, target, opts.confirmed === true)
    })

  return { status, connect, disconnect }
}
