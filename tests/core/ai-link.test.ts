/**
 * The AI connection's adapters in the main process (src/main/core/ai-link): finding the AI apps on
 * a computer, telling each one's state from its settings file, and connecting / disconnecting each
 * through its own program first, else by changing only our entry in its settings file.
 *
 * Every computer here is a temp folder: home, AppData, PATH, Program Files. The apps' programs are
 * stand-ins: a copy of node.exe named codex.exe and copilot.exe (it loads the stand-in script through
 * NODE_OPTIONS=--require), and npm-style gemini.cmd and code.cmd shims. The stand-in records the
 * arguments it got and edits the temp settings the way the real program does; it refuses any file
 * outside this test's temp folder. Nothing here reads or writes a real AI app's settings, and which
 * programs run is a fake list: nothing is asked of the real computer.
 */
import { spawn as nodeSpawn, type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { parse as parseToml } from 'smol-toml'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Logger } from '../../src/main/contracts'
import { createAiLink, installTarget, type AiLinkDeps } from '../../src/main/core/ai-link'
import { claudeDesktopFolder } from '../../src/main/core/ai-link/apps'
import { cmdArgsWithQuotes, quoteForProgram } from '../../src/main/core/ai-link/cli'
import { createProcessLister, type RunningProgram } from '../../src/main/core/ai-link/processes'
import { BACKUP_SUFFIX } from '../../src/main/core/ai-link/settings-file'
import type { IpcContext } from '../../src/main/core/ipc'
import { codexToml, serverEntry, stdioEntry, type BridgeTarget } from '../../src/shared/ai-setup'
import { IPC } from '../../src/shared/ipc'
import type { AiAppLink } from '../../src/shared/types'
import { powerShell7Modules } from '../helpers/powershell7'

/**
 * The stand-in for the apps' programs. YK_STANDIN_MODE: ok (does what the real one does) | fail
 * (prints an error, exit 1) | lie (exit 0, changes nothing) | hang (never ends). Which program it
 * is: its own file name (codex.exe), or the first argument a .cmd shim gives it.
 */
const STANDIN_SOURCE = String.raw`'use strict'
const fs = require('node:fs')
const path = require('node:path')
const done = (code, stdout, stderr) => {
  if (stdout) fs.writeSync(1, stdout)
  if (stderr) fs.writeSync(2, stderr)
  process.exit(code)
}
const self = path.resolve(__filename).toLowerCase()
const first = process.argv[1] ? path.resolve(process.argv[1]) : ''
let program, args
if (first.toLowerCase() === self) {
  program = process.argv[2]
  args = process.argv.slice(3)
} else {
  // Started as codex.exe: node took the first argument for its script and made it a full path.
  program = path.basename(process.execPath, '.exe').toLowerCase()
  args = [path.basename(first), ...process.argv.slice(2)]
}
const env = process.env
const rootEnv = env.YK_TEST_ROOT
if (!rootEnv) done(97, '', 'stand-in: no test folder\n')
const root = path.resolve(rootEnv).toLowerCase() + path.sep
const inRoot = (p) => path.resolve(p).toLowerCase().startsWith(root)
const files = {
  codex: path.join(env.CODEX_HOME || path.join(env.USERPROFILE || '', '.codex'), 'config.toml'),
  code: path.join(env.APPDATA || '', 'Code', 'User', 'mcp.json'),
  gemini: path.join(env.GEMINI_CLI_HOME || env.USERPROFILE || '', '.gemini', 'settings.json'),
  copilot: path.join(env.COPILOT_HOME || path.join(env.USERPROFILE || '', '.copilot'), 'mcp-config.json')
}
const file = files[program]
const log = env.YK_STANDIN_LOG || ''
// Never a file outside the test's own temp folder: above all not a real app's settings.
if (!file || !inRoot(file) || !inRoot(log)) done(97, '', 'stand-in: not a test folder\n')
fs.appendFileSync(log, JSON.stringify({ program, args, pid: process.pid }) + '\n')

const mode = env.YK_STANDIN_MODE || 'ok'
if (mode === 'hang') {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120000)
  done(0)
}
if (mode === 'fail') done(1, 'some words\n', '\u001b[31mError: the program broke\u001b[39m\n    at C:\\secret\\details.js:1\n')
if (mode === 'lie') done(0, 'Added MCP server yakala\n')

const toml = require(env.YK_SMOL_TOML)
const jsonc = require(env.YK_JSONC)
const readText = () => {
  try { return fs.readFileSync(file, 'utf8') } catch (e) { if (e.code === 'ENOENT') return ''; throw e }
}
const write = (text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
/** Sets (or, with undefined, removes) container.name the way JSON-with-comments editors do. */
const editJson = (container, name, value) => {
  const text = readText() || '{}'
  write(jsonc.applyEdits(text, jsonc.modify(text, [container, name], value, {})))
}
const jsonEntry = (container, name) => ((jsonc.parse(readText() || '{}') || {})[container] || {})[name]
const splitEnv = (kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]

if (program === 'code') {
  if (args[0] !== '--add-mcp' || args.length !== 2) done(1, '', 'error: unknown arguments\n')
  const { name, ...server } = JSON.parse(args[1])
  editJson('servers', name, server)
  done(0, 'Added MCP servers: ' + name + '\n')
}
const [cmd, sub, ...rest] = args
if (cmd !== 'mcp') done(2, '', 'error: unknown command ' + cmd + '\n')

if (program === 'codex') {
  const doc = toml.parse(readText())
  if (sub === 'add') {
    const dd = rest.indexOf('--')
    const options = rest.slice(0, dd)
    const name = options[0]
    const vars = {}
    for (let i = 1; i < options.length; i++) {
      if (options[i] !== '--env') done(1, '', 'error: unexpected ' + options[i] + '\n')
      const [k, v] = splitEnv(options[++i])
      vars[k] = v
    }
    doc.mcp_servers = doc.mcp_servers || {}
    doc.mcp_servers[name] = { command: rest[dd + 1], args: rest.slice(dd + 2), env: vars }
    write(toml.stringify(doc))
    done(0, "Added global MCP server '" + name + "'.\n")
  }
  if (sub === 'remove') {
    if (!doc.mcp_servers || !doc.mcp_servers[rest[0]]) done(1, '', "No MCP server named '" + rest[0] + "' found.\n")
    delete doc.mcp_servers[rest[0]]
    write(toml.stringify(doc))
    done(0, "Removed global MCP server '" + rest[0] + "'.\n")
  }
}

if (program === 'gemini') {
  let scope = 'project'
  const vars = {}
  const positional = []
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (a === '-s' || a === '--scope') scope = rest[++i]
    else if (a === '-e' || a === '--env') {
      const [k, v] = splitEnv(rest[++i])
      vars[k] = v
    } else positional.push(a)
  }
  // The project's own settings are never the place: a call without "-s user" fails here.
  if (scope !== 'user') done(1, '', 'error: this stand-in only knows the user scope\n')
  if (sub === 'add') {
    const [name, command, ...cmdArgs] = positional
    editJson('mcpServers', name, { command, args: cmdArgs, env: vars })
    done(0, 'MCP server "' + name + '" added to user settings.\n')
  }
  if (sub === 'remove') {
    if (!jsonEntry('mcpServers', positional[0])) done(1, '', 'Server "' + positional[0] + '" not found in user settings.\n')
    editJson('mcpServers', positional[0], undefined)
    done(0, 'Server "' + positional[0] + '" removed from user settings.\n')
  }
}

if (program === 'copilot') {
  if (sub === 'add') {
    const dd = rest.indexOf('--')
    const name = rest[0]
    const vars = {}
    let timeout
    for (let i = 1; i < dd; i++) {
      if (rest[i] === '--env') {
        const [k, v] = splitEnv(rest[++i])
        vars[k] = v
      } else if (rest[i] === '--timeout') timeout = Number(rest[++i])
      else done(1, '', 'error: unexpected ' + rest[i] + '\n')
    }
    if (jsonEntry('mcpServers', name)) done(1, '', 'Error: MCP server "' + name + '" already exists\n')
    editJson('mcpServers', name, { type: 'local', command: rest[dd + 1], args: rest.slice(dd + 2), env: vars, tools: ['*'], timeout })
    done(0, 'Added MCP server "' + name + '"\n')
  }
  if (sub === 'remove') {
    if (!jsonEntry('mcpServers', rest[0])) done(1, '', 'Error: MCP server "' + rest[0] + '" not found\n')
    editJson('mcpServers', rest[0], undefined)
    done(0, 'Removed MCP server "' + rest[0] + '"\n')
  }
}
done(2, '', 'error: unknown subcommand\n')
`

type StandinMode = 'ok' | 'fail' | 'lie' | 'hang'

const ROOT = mkdtempSync(join(tmpdir(), 'yk-ai-link-'))
const SYSTEM_ROOT = process.env.SystemRoot ?? 'C:\\Windows'
const STANDIN = join(ROOT, 'standin.cjs')
/** Copies of node.exe named like the apps' programs: started directly, they run the stand-in. */
const BIN = join(ROOT, 'bin')
const CODEX_EXE = join(BIN, 'codex', 'codex.exe')
const COPILOT_EXE = join(BIN, 'copilot', 'copilot.exe')

beforeAll(() => {
  writeFileSync(STANDIN, STANDIN_SOURCE)
  for (const exe of [CODEX_EXE, COPILOT_EXE]) mkdirSync(dirname(exe), { recursive: true })
  copyFileSync(process.execPath, CODEX_EXE)
  // One copy of node.exe is enough: the other name is a hard link to it.
  linkSync(CODEX_EXE, COPILOT_EXE)
})

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

interface World {
  dir: string
  home: string
  local: string
  roaming: string
  target: BridgeTarget
  env: NodeJS.ProcessEnv
}

let worlds = 0

/** A computer of its own: home, AppData, an empty Program Files, PATH, an install of Yakala, and the stand-in's settings. */
function makeWorld(o: { path?: string[]; install?: string; mode?: StandinMode } = {}): World {
  const dir = join(ROOT, `w${++worlds}`)
  const home = join(dir, 'home')
  const local = join(home, 'AppData', 'Local')
  const roaming = join(home, 'AppData', 'Roaming')
  for (const d of [local, roaming, join(dir, 'Program Files')]) mkdirSync(d, { recursive: true })
  const install = join(dir, o.install ?? 'Programs\\yakala')
  const env: NodeJS.ProcessEnv = {
    PATH: (o.path ?? []).join(';'),
    USERPROFILE: home,
    LOCALAPPDATA: local,
    APPDATA: roaming,
    ProgramFiles: join(dir, 'Program Files'),
    SystemRoot: SYSTEM_ROOT,
    TEMP: dir,
    TMP: dir,
    // For the stand-in. Forward slashes: NODE_OPTIONS reads a backslash in quotes as an escape.
    NODE_OPTIONS: `--require "${STANDIN.replace(/\\/g, '/')}"`,
    YK_TEST_ROOT: ROOT,
    YK_STANDIN_LOG: join(dir, 'calls.jsonl'),
    YK_STANDIN_MODE: o.mode ?? 'ok',
    YK_SMOL_TOML: require.resolve('smol-toml'),
    YK_JSONC: require.resolve('jsonc-parser')
  }
  return { dir, home, local, roaming, target: { exe: join(install, 'Yakala.exe'), script: join(install, 'resources', 'mcp', 'yakala-mcp.mjs') }, env }
}

/** An npm-style .cmd shim that runs the stand-in as `name`, written the way npm's cmd-shim writes them. */
function cmdShim(folder: string, name: string): string {
  const shim = join(folder, `${name}.cmd`)
  mkdirSync(folder, { recursive: true })
  writeFileSync(shim, ['@ECHO off', 'SETLOCAL', `"${process.execPath}" "${STANDIN}" ${name} %*`, ''].join('\r\n'))
  return shim
}

interface StandinRun {
  program: string
  args: string[]
  pid: number
}

function runs(w: World): StandinRun[] {
  try {
    return readFileSync(w.env.YK_STANDIN_LOG as string, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as StandinRun)
  } catch {
    return []
  }
}

const OLD: BridgeTarget = { exe: 'D:\\Eski\\Yakala\\Yakala.exe', script: 'D:\\Eski\\Yakala\\resources\\mcp\\yakala-mcp.mjs' }

/** Fails the test if anything is started. */
const noSpawn = (() => {
  throw new Error('nothing may be started here')
}) as unknown as typeof nodeSpawn

/** The real spawn, with a record of every program started and how. */
function recordingSpawn(): { spawn: typeof nodeSpawn; spawned: Array<{ file: string; args: string[]; options: SpawnOptions }> } {
  const spawned: Array<{ file: string; args: string[]; options: SpawnOptions }> = []
  const spawn = ((file: string, args: readonly string[], options: SpawnOptions) => {
    spawned.push({ file, args: [...args], options })
    return nodeSpawn(file, args, options)
  }) as unknown as typeof nodeSpawn
  return { spawn, spawned }
}

function recordingLog(lines: string[]): Logger {
  const add = (...a: unknown[]): void => void lines.push(a.map(String).join(' '))
  const log: Logger = { debug: add, info: add, warn: add, error: add, child: () => log }
  return log
}

/** Which programs run on the fake computer; nothing is asked of the real one. */
function fakeRunning(list: RunningProgram[] | null = []): { processes: AiLinkDeps['processes']; asked: string[][] } {
  const asked: string[][] = []
  return {
    asked,
    processes: async (names) => {
      asked.push([...names])
      return list === null ? null : list.filter((p) => names.some((n) => n.toLowerCase() === p.name.toLowerCase()))
    }
  }
}

const link = (w: World, extra: Partial<AiLinkDeps> = {}) =>
  createAiLink({ target: w.target, env: w.env, homeDir: w.home, processes: fakeRunning().processes, ...extra })

const app = async (w: World, id: AiAppLink['id'], extra: Partial<AiLinkDeps> = {}): Promise<AiAppLink | undefined> =>
  (await link(w, { spawn: noSpawn, ...extra }).status()).apps.find((a) => a.id === id)

const writeJson = (file: string, value: unknown): void => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2))
}
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))

describe('which apps are listed (folders and programs only: nothing is started)', () => {
  it('a development run: not available, nothing listed, whatever is installed', async () => {
    const w = makeWorld()
    mkdirSync(join(w.home, '.cursor'))
    expect(await link(w, { target: null, spawn: noSpawn }).status()).toEqual({ available: false, target: null, apps: [] })
    expect(installTarget(false, 'C:\\x\\electron.exe', 'C:\\x\\resources')).toBeNull()
  })

  it('a computer without AI apps: nothing listed, the manual setup has this install’s paths', async () => {
    const w = makeWorld()
    expect(await link(w, { spawn: noSpawn }).status()).toEqual({ available: true, target: w.target, apps: [] })
  })

  it('each app by its own sign, in a fixed order; Claude Code only when its program or its settings are there', async () => {
    const w = makeWorld({ path: [dirname(CODEX_EXE)] })
    mkdirSync(join(w.home, '.cursor'))
    mkdirSync(join(w.home, '.lmstudio'))
    mkdirSync(join(w.roaming, 'Code', 'User'), { recursive: true })
    mkdirSync(join(w.roaming, 'Claude'))
    mkdirSync(join(w.roaming, 'devin'))
    // Gemini CLI by its settings file: the .gemini folder alone may be Antigravity's.
    mkdirSync(join(w.home, '.gemini', 'config'), { recursive: true })
    expect((await link(w, { spawn: noSpawn }).status()).apps.map((a) => a.id)).toEqual(['claude-desktop', 'codex', 'cursor', 'vscode', 'lmstudio', 'windsurf'])
    writeJson(join(w.home, '.gemini', 'settings.json'), {})
    writeJson(join(w.home, '.claude.json'), { numStartups: 1 })
    const all = (await link(w, { spawn: noSpawn }).status()).apps
    expect(all.map((a) => a.id)).toEqual(['claude-code', 'claude-desktop', 'codex', 'cursor', 'vscode', 'gemini', 'lmstudio', 'windsurf'])
    // Claude Code's settings are there but not its program: the command can be copied.
    expect(all[0]).toMatchObject({ state: 'no-cli', command: expect.stringMatching(/^claude mcp add --scope user yakala/) })
    for (const a of all.slice(1)) expect(a.state, a.id).toBe('not-connected')
    expect(all.find((a) => a.id === 'codex')).toMatchObject({ file: join(w.home, '.codex', 'config.toml'), cliPath: CODEX_EXE })
    // Looking created nothing.
    expect(existsSync(join(w.home, '.cursor', 'mcp.json'))).toBe(false)
    expect(existsSync(join(w.home, '.codex'))).toBe(false)
  })

  it('GitHub Copilot CLI only by its program; Gemini CLI also by its program', async () => {
    const w = makeWorld()
    mkdirSync(join(w.home, '.copilot'))
    expect(await app(w, 'copilot-cli')).toBeUndefined()
    w.env.PATH = [dirname(COPILOT_EXE), dirname(cmdShim(join(w.dir, 'npm'), 'gemini'))].join(';')
    expect(await app(w, 'copilot-cli')).toMatchObject({ state: 'not-connected', cliPath: COPILOT_EXE, file: join(w.home, '.copilot', 'mcp-config.json') })
    expect(await app(w, 'gemini')).toMatchObject({ state: 'not-connected', cliPath: join(w.dir, 'npm', 'gemini.cmd') })
  })

  it('PATH: only full local folders; a code.exe there is not VS Code’s command-line program', async () => {
    const w = makeWorld()
    const tools = join(w.dir, 'tools')
    mkdirSync(tools)
    writeFileSync(join(tools, 'code.exe'), '')
    w.env.PATH = `relative\\bin;\\\\host\\share;${tools}`
    expect(await app(w, 'vscode')).toBeUndefined()
    const bin = join(w.local, 'Programs', 'Microsoft VS Code', 'bin')
    cmdShim(bin, 'code')
    expect(await app(w, 'vscode')).toMatchObject({ cliPath: join(bin, 'code.cmd') })
  })

  it('one app whose folder cannot be looked at does not hide the others', async () => {
    const w = makeWorld()
    mkdirSync(join(w.home, '.cursor'))
    // A settings file that is a folder: unreadable, still listed.
    mkdirSync(join(w.home, '.cursor', 'mcp.json'))
    mkdirSync(join(w.home, '.lmstudio'))
    const apps = (await link(w, { spawn: noSpawn }).status()).apps
    expect(apps.map((a) => [a.id, a.state])).toEqual([
      ['cursor', 'unreadable'],
      ['lmstudio', 'not-connected']
    ])
  })
})

describe('Claude Desktop: the settings file it really reads, and never while it runs', () => {
  it('the live folder: Claude-Data’s package folder, else the virtualized one that did not move, else %APPDATA%\\Claude', async () => {
    const w = makeWorld()
    const ctx = { env: w.env, homeDir: w.home }
    expect(await claudeDesktopFolder(ctx)).toBeUndefined()
    const classic = join(w.roaming, 'Claude')
    mkdirSync(classic)
    expect(await claudeDesktopFolder(ctx)).toBe(classic)
    const virtualized = join(w.local, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude')
    mkdirSync(virtualized, { recursive: true })
    expect(await claudeDesktopFolder(ctx)).toBe(virtualized)
    // The data moved: the old folders say so with a mark.
    writeFileSync(join(virtualized, '.user-data-left.Claude_pzs8sxrjxfjjc'), '')
    expect(await claudeDesktopFolder(ctx)).toBe(classic)
    writeFileSync(join(classic, '.user-data-left.Claude_pzs8sxrjxfjjc'), '')
    expect(await claudeDesktopFolder(ctx)).toBeUndefined()
    const data = join(w.local, 'Claude-Data', 'claude_pzs8sxrjxfjjc')
    mkdirSync(data, { recursive: true })
    // Not a package folder: not Claude Desktop's data.
    mkdirSync(join(w.local, 'Claude-Data', 'logs'))
    expect(await claudeDesktopFolder(ctx)).toBe(data)
  })

  it('connect: mcpServers.yakala in the live file, which is created there; its other settings stay', async () => {
    const w = makeWorld()
    const data = join(w.local, 'Claude-Data', 'claude_pzs8sxrjxfjjc')
    mkdirSync(data, { recursive: true })
    // An old copy that Claude Desktop left behind (it marks the folder) is never the one written.
    writeJson(join(w.roaming, 'Claude', 'claude_desktop_config.json'), { preferences: { x: 1 } })
    writeFileSync(join(w.roaming, 'Claude', '.user-data-left.claude_pzs8sxrjxfjjc'), '')
    const running = fakeRunning([])
    const l = link(w, { spawn: noSpawn, processes: running.processes })
    expect(await l.connect('claude-desktop')).toEqual({ id: 'claude-desktop', state: 'connected', file: join(data, 'claude_desktop_config.json') })
    expect(readJson(join(data, 'claude_desktop_config.json'))).toEqual({ mcpServers: { yakala: serverEntry(w.target) } })
    expect(readJson(join(w.roaming, 'Claude', 'claude_desktop_config.json'))).toEqual({ preferences: { x: 1 } })
    // It asked which programs run (Claude Desktop must not), on the click only.
    expect(running.asked).toEqual([['claude']])
    writeJson(join(data, 'claude_desktop_config.json'), { preferences: { menuBar: true }, mcpServers: { other: { command: 'x' } } })
    expect((await l.connect('claude-desktop')).state).toBe('connected')
    expect(readJson(join(data, 'claude_desktop_config.json'))).toEqual({ preferences: { menuBar: true }, mcpServers: { other: { command: 'x' }, yakala: serverEntry(w.target) } })
    expect(await l.disconnect('claude-desktop')).toMatchObject({ state: 'not-connected' })
    expect(readJson(join(data, 'claude_desktop_config.json'))).toEqual({ preferences: { menuBar: true }, mcpServers: { other: { command: 'x' } } })
  })

  it('while Claude Desktop runs nothing is written; a Claude Code session does not count, one that cannot be told does', async () => {
    const w = makeWorld()
    const dir = join(w.roaming, 'Claude')
    mkdirSync(dir)
    const file = join(dir, 'claude_desktop_config.json')
    writeJson(file, { preferences: {} })
    const before = readFileSync(file)
    const desktop = { pid: 4242, name: 'claude', path: 'C:\\Program Files\\WindowsApps\\Claude_7.4.0.0_x64__pzs8sxrjxfjjc\\app\\claude.exe' }
    const code = { pid: 4343, name: 'claude', path: join(w.home, '.local', 'bin', 'claude.exe') }
    for (const list of [[desktop], [code, desktop], [{ pid: 1, name: 'claude' }], null]) {
      const l = link(w, { spawn: noSpawn, processes: fakeRunning(list).processes })
      expect(await l.connect('claude-desktop'), JSON.stringify(list)).toMatchObject({ state: 'not-connected', errorCode: 'app-running' })
      expect(readFileSync(file)).toEqual(before)
    }
    const l = link(w, { spawn: noSpawn, processes: fakeRunning([code]).processes })
    expect((await l.connect('claude-desktop')).state).toBe('connected')
    // Removing waits for it the same way.
    const busy = link(w, { spawn: noSpawn, processes: fakeRunning([desktop]).processes })
    expect(await busy.disconnect('claude-desktop')).toMatchObject({ state: 'connected', errorCode: 'app-running' })
  })
})

describe('apps whose settings file is edited (Cursor, LM Studio, Windsurf / Devin)', () => {
  it('Cursor: "type": "stdio" in ~/.cursor/mcp.json, comments kept; connect, then remove', async () => {
    const w = makeWorld()
    const file = join(w.home, '.cursor', 'mcp.json')
    mkdirSync(dirname(file))
    const original = '{\n  // mine\n  "mcpServers": {\n    "github": { "command": "npx" },\n  }\n}\n'
    writeFileSync(file, original)
    const lines: string[] = []
    const l = link(w, { spawn: noSpawn, log: recordingLog(lines) })
    expect(await l.connect('cursor')).toEqual({ id: 'cursor', state: 'connected', file })
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('// mine')
    expect(text).toContain('"github": { "command": "npx" },')
    expect(readFileSync(file + BACKUP_SUFFIX, 'utf8')).toBe(original)
    expect(await l.disconnect('cursor')).toEqual({ id: 'cursor', state: 'not-connected', file })
    expect(readFileSync(file, 'utf8')).toBe(original)
    // The log says what happened, never what the file holds.
    expect(lines.join('\n')).not.toContain('github')
  })

  it('Cursor running while it is connected: restart needed until those programs have ended', async () => {
    const w = makeWorld()
    mkdirSync(join(w.home, '.cursor'))
    // A program that stands in for Cursor: it runs until the test ends it.
    const cursor = nodeSpawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', windowsHide: true })
    try {
      const running = fakeRunning([{ pid: cursor.pid as number, name: 'Cursor' }])
      const l = link(w, { spawn: noSpawn, processes: running.processes })
      expect(await l.connect('cursor')).toMatchObject({ state: 'restart' })
      expect((await l.status()).apps[0].state).toBe('restart')
      // Its entry removed outside Yakala, then connected again while it still runs: that worked, it is no failure.
      writeFileSync(join(w.home, '.cursor', 'mcp.json'), '{ "mcpServers": {} }')
      expect((await l.status()).apps[0].state).toBe('not-connected')
      const again = await l.connect('cursor')
      expect(again).toMatchObject({ state: 'restart' })
      expect(again.error).toBeUndefined()
      cursor.kill()
      await expect.poll(async () => (await l.status()).apps[0].state).toBe('connected')
      // Asked once per connect, never by the status.
      expect(running.asked).toEqual([['Cursor'], ['Cursor']])
    } finally {
      cursor.kill()
    }
  })

  it('another install’s entry: shown as such; connecting replaces it; removing it needs a yes', async () => {
    const w = makeWorld()
    const file = join(w.home, '.lmstudio', 'mcp.json')
    writeJson(file, { mcpServers: { yakala: { ...serverEntry(OLD), timeout: 5000 }, other: { url: 'http://x' } } })
    const l = link(w, { spawn: noSpawn })
    expect((await l.status()).apps).toEqual([{ id: 'lmstudio', state: 'other-install', file }])
    const before = readFileSync(file)
    expect(await l.disconnect('lmstudio')).toMatchObject({ state: 'other-install', errorCode: 'foreign-entry' })
    expect(readFileSync(file)).toEqual(before)
    expect(await l.disconnect('lmstudio', { confirmed: true })).toEqual({ id: 'lmstudio', state: 'not-connected', file })
    expect(readJson(file)).toEqual({ mcpServers: { other: { url: 'http://x' } } })
    writeJson(file, { mcpServers: { yakala: serverEntry(OLD) } })
    expect(await l.connect('lmstudio')).toMatchObject({ state: 'connected' })
    expect(readJson(file)).toEqual({ mcpServers: { yakala: serverEntry(w.target) } })
    // This install's exe with another script: it points here, so removing it needs no yes.
    writeJson(file, { mcpServers: { yakala: { command: w.target.exe.toUpperCase(), args: ['C:\\elsewhere.mjs'] } } })
    expect((await l.status()).apps[0].state).toBe('other-install')
    expect(await l.disconnect('lmstudio')).toMatchObject({ state: 'not-connected' })
  })

  it('connected is this exe with this script, spelled any way Windows accepts', async () => {
    const w = makeWorld()
    const file = join(w.home, '.lmstudio', 'mcp.json')
    writeJson(file, { mcpServers: { yakala: { command: w.target.exe.toUpperCase().replace(/\\/g, '/'), args: [w.target.script.toLowerCase()], env: { ELECTRON_RUN_AS_NODE: '1' } } } })
    expect((await app(w, 'lmstudio'))?.state).toBe('connected')
  })

  it('a settings file that cannot be read: unreadable, and nothing is ever written to it', async () => {
    const w = makeWorld()
    const file = join(w.home, '.cursor', 'mcp.json')
    mkdirSync(dirname(file))
    writeFileSync(file, '{ "mcpServers": { "yakala": ')
    const l = link(w, { spawn: noSpawn })
    expect((await l.status()).apps).toEqual([{ id: 'cursor', state: 'unreadable', file }])
    expect(await l.connect('cursor')).toMatchObject({ state: 'unreadable', errorCode: 'unreadable' })
    expect(await l.disconnect('cursor', { confirmed: true })).toMatchObject({ state: 'unreadable', errorCode: 'unreadable' })
    expect(readFileSync(file, 'utf8')).toBe('{ "mcpServers": { "yakala": ')
    expect(readdirSync(dirname(file))).toEqual(['mcp.json'])
  })

  it('Windsurf / Devin: %APPDATA%\\devin, or the old Windsurf file only when that is all there is', async () => {
    const w = makeWorld()
    const legacy = join(w.home, '.codeium', 'windsurf')
    mkdirSync(legacy, { recursive: true })
    expect(await app(w, 'windsurf')).toMatchObject({ file: join(legacy, 'mcp_config.json') })
    mkdirSync(join(w.roaming, 'devin'))
    const l = link(w, { spawn: noSpawn })
    expect(await l.connect('windsurf')).toMatchObject({ state: 'connected', file: join(w.roaming, 'devin', 'mcp_config.json') })
    expect(readJson(join(w.roaming, 'devin', 'mcp_config.json'))).toEqual({ mcpServers: { yakala: serverEntry(w.target) } })
    expect(existsSync(join(legacy, 'mcp_config.json'))).toBe(false)
  })

  it('an app that is not (any more) on the computer: nothing is created for it', async () => {
    const w = makeWorld()
    const l = link(w, { spawn: noSpawn })
    expect(await l.connect('cursor')).toMatchObject({ state: 'not-connected', errorCode: 'not-found' })
    expect(existsSync(join(w.home, '.cursor'))).toBe(false)
    expect(await l.disconnect('lmstudio')).toMatchObject({ errorCode: 'not-found' })
  })
})

describe('ChatGPT desktop and Codex: codex mcp add, else config.toml', () => {
  const CONFIG = '# mine\nmodel = "gpt-5.5"\n\n[mcp_servers.docs]\ncommand = "npx"\nargs = ["docs"]\n'

  it('with the codex program: "mcp add yakala --env … -- exe script", then "mcp remove yakala"', async () => {
    const w = makeWorld({ path: [dirname(CODEX_EXE)] })
    mkdirSync(join(w.home, '.codex'))
    writeFileSync(join(w.home, '.codex', 'config.toml'), CONFIG)
    const { spawn, spawned } = recordingSpawn()
    const l = link(w, { spawn })
    expect(await l.connect('codex')).toEqual({ id: 'codex', state: 'connected', file: join(w.home, '.codex', 'config.toml'), cliPath: CODEX_EXE })
    expect(spawned.map((s) => [s.file, s.args])).toEqual([[CODEX_EXE, ['mcp', 'add', 'yakala', '--env', 'ELECTRON_RUN_AS_NODE=1', '--', w.target.exe, w.target.script]]])
    expect(spawned[0].options).toMatchObject({ shell: false, windowsHide: true, env: w.env })
    expect(parseToml(readFileSync(join(w.home, '.codex', 'config.toml'), 'utf8'))).toMatchObject({ model: 'gpt-5.5', mcp_servers: { docs: { command: 'npx' }, yakala: serverEntry(w.target) } })
    expect((await l.disconnect('codex')).state).toBe('not-connected')
    expect(runs(w).map((r) => r.args.slice(0, 3))).toEqual([
      ['mcp', 'add', 'yakala'],
      ['mcp', 'remove', 'yakala']
    ])
  })

  it('another install’s entry with the program: it is removed first, then this one added', async () => {
    const w = makeWorld({ path: [dirname(CODEX_EXE)] })
    mkdirSync(join(w.home, '.codex'))
    writeFileSync(join(w.home, '.codex', 'config.toml'), codexToml(OLD))
    const l = link(w)
    expect((await l.status()).apps[0].state).toBe('other-install')
    expect((await l.connect('codex')).state).toBe('connected')
    expect(runs(w).map((r) => r.args[1])).toEqual(['remove', 'add'])
  })

  it('CODEX_HOME is where Codex keeps it when it is set', async () => {
    const w = makeWorld({ path: [dirname(CODEX_EXE)] })
    const home = join(w.dir, 'codex home')
    mkdirSync(home)
    w.env.CODEX_HOME = home
    expect((await link(w).connect('codex')).state).toBe('connected')
    expect(parseToml(readFileSync(join(home, 'config.toml'), 'utf8'))).toEqual({ mcp_servers: { yakala: serverEntry(w.target) } })
    expect(existsSync(join(w.home, '.codex'))).toBe(false)
  })

  it('without the program: only [mcp_servers.yakala] is written into config.toml, and removed again byte for byte', async () => {
    const w = makeWorld()
    const file = join(w.home, '.codex', 'config.toml')
    mkdirSync(dirname(file))
    writeFileSync(file, CONFIG)
    const l = link(w, { spawn: noSpawn })
    expect(await l.connect('codex')).toEqual({ id: 'codex', state: 'connected', file })
    expect(readFileSync(file, 'utf8')).toBe(`${CONFIG}\n${codexToml(w.target)}`)
    expect(await l.disconnect('codex')).toEqual({ id: 'codex', state: 'not-connected', file })
    expect(readFileSync(file, 'utf8')).toBe(CONFIG)
    // A config.toml that is not valid TOML is never written.
    writeFileSync(file, 'model = \n')
    expect(await l.connect('codex')).toMatchObject({ state: 'unreadable', errorCode: 'unreadable' })
    expect(readFileSync(file, 'utf8')).toBe('model = \n')
  })

  it('the program’s own failure: its first line is the reason, and the state is what the file says', async () => {
    const w = makeWorld({ path: [dirname(CODEX_EXE)], mode: 'fail' })
    mkdirSync(join(w.home, '.codex'))
    const lines: string[] = []
    const status = await link(w, { log: recordingLog(lines) }).connect('codex')
    expect(status).toMatchObject({ state: 'not-connected', error: 'Error: the program broke' })
    expect(status.errorCode).toBeUndefined()
    expect(lines.join('\n')).not.toContain('secret')
    const lie = makeWorld({ path: [dirname(CODEX_EXE)], mode: 'lie' })
    mkdirSync(join(lie.home, '.codex'))
    expect(await link(lie).connect('codex')).toMatchObject({ state: 'not-connected', errorCode: 'not-applied' })
  })

  it('a program that does not finish in time is ended: a timeout', async () => {
    const w = makeWorld({ path: [dirname(CODEX_EXE)], mode: 'hang' })
    mkdirSync(join(w.home, '.codex'))
    const started = Date.now()
    expect(await link(w, { timeoutMs: 1500 }).connect('codex')).toMatchObject({ state: 'not-connected', errorCode: 'timeout' })
    expect(Date.now() - started).toBeLessThan(15_000)
  })
})

describe('VS Code with GitHub Copilot: code --add-mcp <json>, removal from mcp.json', () => {
  it('the JSON reaches the program whole through code.cmd: spaces, brackets, Turkish letters and an apostrophe in the paths', async () => {
    const w = makeWorld({ install: "Programs (x86)\\Yakala Beta ğüşiöçİı O'Neil" })
    const bin = join(w.local, 'Programs', 'Microsoft VS Code', 'bin')
    const shim = cmdShim(bin, 'code')
    const user = join(w.roaming, 'Code', 'User')
    mkdirSync(user, { recursive: true })
    const file = join(user, 'mcp.json')
    const original = '{\n\t// my servers\n\t"servers": {\n\t\t"other": { "type": "stdio", "command": "x" }\n\t},\n\t"inputs": []\n}'
    writeFileSync(file, original)
    const { spawn, spawned } = recordingSpawn()
    const l = link(w, { spawn })
    expect(await l.connect('vscode')).toEqual({ id: 'vscode', state: 'connected', file, cliPath: shim })
    const [run] = runs(w)
    expect(run.program).toBe('code')
    expect(run.args[0]).toBe('--add-mcp')
    expect(JSON.parse(run.args[1])).toEqual({ name: 'yakala', ...stdioEntry(w.target) })
    // Through cmd.exe from System32, quoted strictly, the line handed over as written.
    expect(spawned[0].file).toBe(join(SYSTEM_ROOT, 'System32', 'cmd.exe'))
    expect(spawned[0].options).toMatchObject({ shell: false, windowsHide: true, windowsVerbatimArguments: true })
    // Removing is done in the file (VS Code has no command for it): the program is not run again.
    expect(await l.disconnect('vscode')).toEqual({ id: 'vscode', state: 'not-connected', file, cliPath: shim })
    expect(runs(w)).toHaveLength(1)
    const after = readFileSync(file, 'utf8')
    expect(after).toContain('// my servers')
    expect(after).toContain('"other": { "type": "stdio", "command": "x" }')
  })

  it('another install’s entry: removed from the file first, then this one added by the program', async () => {
    const w = makeWorld()
    cmdShim(join(w.local, 'Programs', 'Microsoft VS Code', 'bin'), 'code')
    const file = join(w.roaming, 'Code', 'User', 'mcp.json')
    writeJson(file, { servers: { yakala: stdioEntry(OLD) } })
    const l = link(w)
    expect((await l.status()).apps).toMatchObject([{ id: 'vscode', state: 'other-install' }])
    expect((await l.connect('vscode')).state).toBe('connected')
    expect(readJson(file)).toEqual({ servers: { yakala: stdioEntry(w.target) } })
  })

  it('a path cmd.exe would read (&, %): the program is not run, the file is changed instead', async () => {
    for (const install of ['Yakala & Co', 'Yakala 100%']) {
      const w = makeWorld({ install })
      cmdShim(join(w.local, 'Programs', 'Microsoft VS Code', 'bin'), 'code')
      mkdirSync(join(w.roaming, 'Code', 'User'), { recursive: true })
      expect(await link(w, { spawn: noSpawn }).connect('vscode'), install).toMatchObject({ state: 'connected' })
      expect(readJson(join(w.roaming, 'Code', 'User', 'mcp.json'))).toEqual({ servers: { yakala: stdioEntry(w.target) } })
    }
  })

  it('without the program: found by its user folder, the entry written into mcp.json', async () => {
    const w = makeWorld()
    mkdirSync(join(w.roaming, 'Code', 'User'), { recursive: true })
    expect(await link(w, { spawn: noSpawn }).connect('vscode')).toMatchObject({ state: 'connected' })
    expect(readJson(join(w.roaming, 'Code', 'User', 'mcp.json'))).toEqual({ servers: { yakala: stdioEntry(w.target) } })
  })

  it('cmd.exe quoting for an argument with quotes: what the program reads back, and what is refused', () => {
    expect(quoteForProgram('{"a":"C:\\\\x"}')).toBe('"{\\"a\\":\\"C:\\\\x\\"}"')
    expect(quoteForProgram('C:\\dir\\')).toBe('"C:\\dir\\\\"')
    expect(quoteForProgram('a\\"b')).toBe('"a\\\\\\"b"')
    expect(cmdArgsWithQuotes('C:\\bin\\code.cmd', ['--add-mcp', '{"x":1}'])).toEqual(['/d', '/s', '/c', '""C:\\bin\\code.cmd" "--add-mcp" "{\\"x\\":1}""'])
    for (const bad of ['{"x":"%PATH%"}', '{"x":"a&b"}', '{"x":"a|b"}', '{"x":"a^b"}', '{"x":"<"}', '{"x":"!a!"}', 'a\nb']) {
      expect(cmdArgsWithQuotes('C:\\bin\\code.cmd', ['--add-mcp', bad]), bad).toBeNull()
    }
    expect(cmdArgsWithQuotes('C:\\a "b"\\code.cmd', ['x'])).toBeNull()
  })
})

describe('Gemini CLI and GitHub Copilot CLI: their own mcp add / remove', () => {
  it('Gemini CLI: "mcp add -e … -s user yakala exe script" (user scope), "mcp remove -s user yakala"', async () => {
    const w = makeWorld()
    const shim = cmdShim(join(w.roaming, 'npm'), 'gemini')
    const file = join(w.home, '.gemini', 'settings.json')
    mkdirSync(dirname(file))
    writeFileSync(file, '{\n  // theme\n  "ui": { "theme": "GitHub" }\n}\n')
    const l = link(w)
    expect(await l.connect('gemini')).toEqual({ id: 'gemini', state: 'connected', file, cliPath: shim })
    expect(runs(w)[0].args).toEqual(['mcp', 'add', '-e', 'ELECTRON_RUN_AS_NODE=1', '-s', 'user', 'yakala', w.target.exe, w.target.script])
    expect(readFileSync(file, 'utf8')).toContain('// theme')
    expect((await l.disconnect('gemini')).state).toBe('not-connected')
    expect(runs(w)[1].args).toEqual(['mcp', 'remove', '-s', 'user', 'yakala'])
  })

  it('Gemini CLI without its program: its settings.json is changed, comments and all', async () => {
    const w = makeWorld()
    const file = join(w.home, '.gemini', 'settings.json')
    mkdirSync(dirname(file))
    writeFileSync(file, '{\n  // theme\n  "ui": { "theme": "GitHub" },\n}\n')
    const l = link(w, { spawn: noSpawn })
    expect((await l.connect('gemini')).state).toBe('connected')
    expect(readFileSync(file, 'utf8')).toContain('// theme')
    expect((await l.disconnect('gemini')).state).toBe('not-connected')
  })

  it('Copilot CLI: "mcp add yakala --env … --timeout … -- exe script"; COPILOT_HOME is where it keeps it', async () => {
    const w = makeWorld({ path: [dirname(COPILOT_EXE)] })
    const home = join(w.dir, 'copilot home')
    w.env.COPILOT_HOME = home
    const l = link(w)
    expect(await l.connect('copilot-cli')).toEqual({ id: 'copilot-cli', state: 'connected', file: join(home, 'mcp-config.json'), cliPath: COPILOT_EXE })
    expect(runs(w)[0].args).toEqual(['mcp', 'add', 'yakala', '--env', 'ELECTRON_RUN_AS_NODE=1', '--timeout', '600000', '--', w.target.exe, w.target.script])
    expect((readJson(join(home, 'mcp-config.json')) as { mcpServers: Record<string, unknown> }).mcpServers.yakala).toMatchObject({ command: w.target.exe, args: [w.target.script] })
    expect((await l.disconnect('copilot-cli')).state).toBe('not-connected')
    expect(runs(w).map((r) => r.args[1])).toEqual(['add', 'remove'])
  })
})

describe('the connection as a whole', () => {
  it('status starts nothing and asks no program list, whatever is installed', async () => {
    const w = makeWorld({ path: [dirname(CODEX_EXE), dirname(COPILOT_EXE)] })
    for (const d of ['.cursor', '.codex', '.lmstudio']) mkdirSync(join(w.home, d))
    mkdirSync(join(w.roaming, 'Claude'))
    const running = fakeRunning([{ pid: 1, name: 'Cursor' }])
    const status = await link(w, { spawn: noSpawn, processes: running.processes }).status()
    expect(status.apps.length).toBe(5)
    expect(running.asked).toEqual([])
  })

  it('one change at a time, for all apps: a second click waits for the first', async () => {
    const w = makeWorld({ path: [dirname(CODEX_EXE)] })
    mkdirSync(join(w.home, '.codex'))
    mkdirSync(join(w.home, '.cursor'))
    const l = link(w)
    const [a, b, c] = await Promise.all([l.connect('codex'), l.connect('cursor'), l.disconnect('codex')])
    expect([a.state, b.state, c.state]).toEqual(['connected', 'connected', 'not-connected'])
    expect(runs(w).map((r) => r.args[1])).toEqual(['add', 'remove'])
  })

  it('Claude Code goes through its own adapter (claude mcp add): here without its program, refused with the command to copy', async () => {
    const w = makeWorld()
    writeJson(join(w.home, '.claude.json'), { numStartups: 1 })
    const l = link(w, { spawn: noSpawn })
    expect(await l.connect('claude-code')).toMatchObject({ id: 'claude-code', state: 'no-cli', errorCode: 'no-cli', command: expect.stringMatching(/^claude mcp add/) })
  })

  it('a development run refuses every change without looking', async () => {
    const w = makeWorld()
    mkdirSync(join(w.home, '.cursor'))
    const l = link(w, { target: null, spawn: noSpawn })
    expect(await l.connect('cursor')).toMatchObject({ errorCode: 'unavailable' })
    expect(await l.disconnect('claude-code')).toMatchObject({ errorCode: 'unavailable' })
    expect(existsSync(join(w.home, '.cursor', 'mcp.json'))).toBe(false)
  })
})

describe('which programs run (asked only on a click)', () => {
  /** A spawn that answers like PowerShell or tasklist would, and records what was started. */
  function scriptedSpawn(answers: Array<{ match: RegExp; code: number; stdout: string }>): { spawn: typeof nodeSpawn; started: string[][] } {
    const started: string[][] = []
    const spawn = ((file: string, args: readonly string[]) => {
      started.push([file, ...args])
      const answer = answers.find((a) => a.match.test([file, ...args].join(' '))) ?? { code: 1, stdout: '' }
      const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough; pid: number; exitCode: number | null; signalCode: null; kill: () => boolean }
      child.stdout = new PassThrough()
      child.stderr = new PassThrough()
      child.pid = 4000 + started.length
      child.exitCode = null
      child.signalCode = null
      child.kill = () => true
      setTimeout(() => {
        child.stdout.end(answer.stdout)
        child.stderr.end()
        child.exitCode = answer.code
        child.emit('exit', answer.code)
        child.emit('close', answer.code)
      }, 5)
      return child
    }) as unknown as typeof nodeSpawn
    return { spawn, started }
  }

  it('PowerShell tells the id, name and path of each program of this session; only when it ran to its end', async () => {
    const env = { SystemRoot: 'C:\\Windows' }
    const ok = scriptedSpawn([{ match: /powershell\.exe/, code: 0, stdout: '4242|Claude|C:\\Program Files\\WindowsApps\\Claude_1_x64__pzs8sxrjxfjjc\\app\\claude.exe\r\n77|claude|\r\nyakala-programs-listed\r\n' }])
    expect(await createProcessLister(env, ok.spawn)(['claude'])).toEqual([
      { pid: 4242, name: 'Claude', path: 'C:\\Program Files\\WindowsApps\\Claude_1_x64__pzs8sxrjxfjjc\\app\\claude.exe' },
      { pid: 77, name: 'claude', path: undefined }
    ])
    expect(ok.started[0][0]).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(ok.started[0].slice(1, 4)).toEqual(['-NoProfile', '-NonInteractive', '-Command'])
    expect(ok.started[0][4]).toContain("Get-Process -Name 'claude' -ErrorAction SilentlyContinue")
    // PowerShell that did not get to its end: tasklist, names only, this session only.
    const fallback = scriptedSpawn([
      { match: /powershell\.exe/, code: 1, stdout: '' },
      { match: new RegExp(`PID eq ${process.pid}`), code: 0, stdout: `"node.exe","${process.pid}","Console","3","50.000 K"\r\n` },
      { match: /IMAGENAME eq Cursor\.exe \/FI SESSION eq 3/, code: 0, stdout: '"Cursor.exe","9001","Console","3","1 K"\r\n"Cursor.exe","9002","Console","3","1 K"\r\n' }
    ])
    expect(await createProcessLister(env, fallback.spawn)(['Cursor'])).toEqual([
      { pid: 9001, name: 'Cursor' },
      { pid: 9002, name: 'Cursor' }
    ])
    // Neither could tell: null (Claude Desktop then counts as running).
    expect(await createProcessLister(env, scriptedSpawn([]).spawn)(['Cursor'])).toBeNull()
    // A name that could be read as something else is never handed over.
    const none = scriptedSpawn([])
    expect(await createProcessLister(env, none.spawn)(["claude'; Stop-Computer; '"])).toBeNull()
    expect(none.started).toEqual([])
  })

  it.skipIf(process.platform !== 'win32')('the real PowerShell and tasklist of this computer answer (for harmless names)', async () => {
    const programs = await createProcessLister(process.env, nodeSpawn)(['explorer', 'no-such-program-here'])
    expect(programs).not.toBeNull()
    expect(programs?.every((p) => p.name.toLowerCase() === 'explorer' && p.pid > 0)).toBe(true)
  })

  it.skipIf(process.platform !== 'win32')('a Yakala that was started from PowerShell 7 sees the running programs as well', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'yakala-ps7-'))
    try {
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^psmodulepath$/i.test(name)))
      env['PSModulePath'] = powerShell7Modules(dir)
      const name = basename(process.execPath, '.exe')
      expect((await createProcessLister(env, nodeSpawn)([name]))?.find((p) => p.pid === process.pid)?.path?.toLowerCase()).toBe(process.execPath.toLowerCase())
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('IPC: the renderer has no say in what is started', () => {
  it('only an app id from the fixed list reaches the connection, and only a plain yes to remove another install’s entry', async () => {
    const handlers = new Map<string, (...args: unknown[]) => unknown>()
    vi.doMock('electron', () => ({
      ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => void handlers.set(channel, fn) },
      BrowserWindow: class {},
      clipboard: {},
      dialog: {},
      shell: {}
    }))
    try {
      vi.resetModules()
      const { registerIpc } = await import('../../src/main/core/ipc')
      const seen: unknown[][] = []
      const answer: AiAppLink = { id: 'cursor', state: 'connected' }
      const record =
        (name: string) =>
        async (...args: unknown[]): Promise<unknown> => {
          seen.push([name, ...args])
          return answer
        }
      const sender = { mainFrame: {} }
      const win = { isDestroyed: () => false, webContents: sender }
      const lines: string[] = []
      registerIpc({
        getWindow: () => win,
        log: recordingLog(lines),
        aiLink: { status: record('status'), connect: record('connect'), disconnect: record('disconnect') }
      } as unknown as IpcContext)
      const event = { sender, senderFrame: sender.mainFrame }
      const junk = ['C:\\Windows\\System32\\calc.exe', { exe: 'calc.exe', script: '& calc' }, '"; del *']
      expect(await handlers.get(IPC.invoke.getAiLinks)!(event, ...junk)).toEqual(answer)
      expect(await handlers.get(IPC.invoke.connectAi)!(event, 'cursor', ...junk)).toEqual(answer)
      expect(await handlers.get(IPC.invoke.disconnectAi)!(event, 'codex', { confirmed: 'yes' }, ...junk)).toEqual(answer)
      expect(await handlers.get(IPC.invoke.disconnectAi)!(event, 'codex', { confirmed: true })).toEqual(answer)
      for (const bad of ['calc', '../cursor', { id: 'cursor' }, undefined, 'Cursor']) {
        await expect(handlers.get(IPC.invoke.connectAi)!(event, bad), JSON.stringify(bad)).rejects.toThrow()
        await expect(handlers.get(IPC.invoke.disconnectAi)!(event, bad, { confirmed: true }), JSON.stringify(bad)).rejects.toThrow()
      }
      expect(seen).toEqual([['status'], ['connect', 'cursor'], ['disconnect', 'codex', { confirmed: false }], ['disconnect', 'codex', { confirmed: true }]])
    } finally {
      vi.doUnmock('electron')
      vi.resetModules()
    }
  })

  it('the main process hands it its own facts, exactly these (never anything from the renderer)', () => {
    const main = readFileSync(join(__dirname, '../../src/main/index.ts'), 'utf8')
    expect(main).toContain('aiLink: createAiLink({')
    expect(main).toContain('target: installTarget(app.isPackaged, process.execPath, process.resourcesPath)')
  })

  it('the adapters are plain Node: no electron, and the settings files are only written through settings-file.ts', () => {
    const dir = join(__dirname, '../../src/main/core/ai-link')
    for (const name of readdirSync(dir)) {
      const src = readFileSync(join(dir, name), 'utf8')
      expect(src, name).not.toMatch(/from 'electron'/)
      if (name !== 'settings-file.ts') expect(src, name).not.toMatch(/\b(?:writeFile|rename|copyFile|unlink|appendFile|mkdir)\b/)
    }
    expect(statSync(join(dir, 'settings-file.ts')).isFile()).toBe(true)
  })
})
