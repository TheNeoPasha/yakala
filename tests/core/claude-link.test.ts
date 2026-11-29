/**
 * The Claude Code adapter of the AI connection (src/main/core/claude-link.ts, with the program
 * helpers of src/main/core/ai-link): finding Claude Code's program, telling the state from
 * .claude.json, and connecting / disconnecting through that program.
 *
 * Temp folders stand in for PATH, %USERPROFILE%, %LOCALAPPDATA% and %APPDATA%. Claude Code's
 * program is a stand-in: a copy of node.exe named claude.exe (it loads the stand-in script through
 * NODE_OPTIONS=--require) and an npm-style claude.cmd. The stand-in records the arguments it got
 * and edits the temp .claude.json the way "claude mcp add / remove --scope user" does. Nothing
 * here reads or writes the real Claude configuration: every environment is built from scratch,
 * and the stand-in refuses any file outside this test's temp folder.
 */
import { constants as bufferLimits } from 'node:buffer'
import { spawn as nodeSpawn, spawnSync, type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Logger } from '../../src/main/contracts'
import { installTarget } from '../../src/main/core/ai-link'
import { cmdArgs, firstLine, runCli, unsafeForCmd } from '../../src/main/core/ai-link/cli'
import { pathFolders, samePath } from '../../src/main/core/ai-link/system'
import {
  addArgs,
  claudeCommandLine,
  claudeConfigFile,
  claudeReplaceCommand,
  compareVersions,
  createClaudeLink,
  findClaudeCli,
  registrationScanner,
  REMOVE_ARGS,
  type ClaudeCodeStatus,
  type ClaudeLinkDeps,
  type Registration
} from '../../src/main/core/claude-link'
import type { BridgeTarget as ClaudeTarget } from '../../src/shared/ai-setup'

/**
 * The stand-in for Claude Code's program. YK_STANDIN_MODE: ok (does what the real one does) |
 * fail (prints an error, exit 1) | lie (exit 0, changes nothing) | hang (never ends) | flood
 * (prints megabytes, exit 1). It writes with fs.writeSync and leaves with process.exit: started
 * as claude.exe it runs before node's own main script ("mcp"), which must never be loaded.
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
// Started as claude.exe, node took the first argument ("mcp") for its script and made it a full path.
const args = first.toLowerCase() === self ? process.argv.slice(2) : [path.basename(first), ...process.argv.slice(2)]
const rootEnv = process.env.YK_TEST_ROOT
if (!rootEnv) done(97, '', 'stand-in: no test folder\n')
const root = path.resolve(rootEnv).toLowerCase() + path.sep
const inRoot = (p) => path.resolve(p).toLowerCase().startsWith(root)
const file = path.join(process.env.CLAUDE_CONFIG_DIR || process.env.USERPROFILE || '', '.claude.json')
const log = process.env.YK_STANDIN_LOG || ''
// Never a file outside the test's own temp folder: above all not the real Claude configuration.
if (!inRoot(file) || !inRoot(log)) done(97, '', 'stand-in: not a test folder\n')
fs.appendFileSync(log, JSON.stringify({ args, exe: process.execPath, pid: process.pid }) + '\n')

const mode = process.env.YK_STANDIN_MODE || 'ok'
if (mode === 'hang') {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120000)
  done(0)
}
if (mode === 'fail') done(1, 'some words on stdout\n', '\u001b[31mError: something broke\u001b[39m\n    at C:\\Users\\someone\\secret-details.js:1\n')
if (mode === 'lie') done(0, 'Added stdio MCP server yakala to user config\n')
if (mode === 'flood') done(1, 'y'.repeat(1 << 20), 'Error: ' + 'x'.repeat(600) + '\n' + 'z'.repeat(1 << 20))

const read = () => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code === 'ENOENT') return {}
    throw e
  }
}
const write = (config) => fs.writeFileSync(file, JSON.stringify(config, null, 2))
const [command, sub, ...rest] = args
if (command !== 'mcp') done(2, '', 'error: unknown command ' + command + '\n')

if (sub === 'add') {
  const dd = rest.indexOf('--')
  const options = dd < 0 ? rest : rest.slice(0, dd)
  const program = dd < 0 ? [] : rest.slice(dd + 1)
  let scope = 'local'
  let name = ''
  const env = {}
  for (let i = 0; i < options.length; i++) {
    const a = options[i]
    if (a === '--scope' || a === '-s') scope = options[++i]
    else if (a === '-e' || a === '--env') {
      // Like the real one: -e takes every value up to the next option.
      while (i + 1 < options.length && !options[i + 1].startsWith('-')) {
        const kv = options[++i]
        env[kv.slice(0, kv.indexOf('='))] = kv.slice(kv.indexOf('=') + 1)
      }
    } else if (!name) name = a
    else done(1, '', 'error: too many arguments\n')
  }
  if (scope !== 'user' || !name || !program.length) done(1, '', 'error: missing arguments\n')
  const config = read()
  config.mcpServers = config.mcpServers || {}
  if (config.mcpServers[name]) done(1, '', 'MCP server ' + name + ' already exists in user config\n')
  config.mcpServers[name] = { type: 'stdio', command: program[0], args: program.slice(1), env }
  write(config)
  done(0, 'Added stdio MCP server ' + name + ' to user config\n')
}
if (sub === 'remove') {
  const name = rest[0]
  const s = rest.indexOf('-s')
  if (!name || s < 0 || rest[s + 1] !== 'user') done(1, '', 'error: missing arguments\n')
  const config = read()
  if (!config.mcpServers || !config.mcpServers[name]) done(1, '', 'No user-scoped MCP server found with name: ' + name + '\n')
  delete config.mcpServers[name]
  write(config)
  done(0, 'Removed MCP server ' + name + ' from user config\n')
}
done(2, '', 'error: unknown subcommand\n')
`

type StandinMode = 'ok' | 'fail' | 'lie' | 'hang' | 'flood'

const ROOT = mkdtempSync(join(tmpdir(), 'yk-claude-'))
const SYSTEM_ROOT = process.env.SystemRoot ?? 'C:\\Windows'
const CMD_EXE = join(SYSTEM_ROOT, 'System32', 'cmd.exe')
const STANDIN = join(ROOT, 'standin.cjs')
/** A copy of node.exe named claude.exe: started directly, it runs the stand-in. */
const CLI_DIR = join(ROOT, 'cli')
const CLI_EXE = join(CLI_DIR, 'claude.exe')

beforeAll(() => {
  writeFileSync(STANDIN, STANDIN_SOURCE)
  mkdirSync(CLI_DIR)
  copyFileSync(process.execPath, CLI_EXE)
})

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

interface World {
  dir: string
  home: string
  local: string
  roaming: string
  /** Where .claude.json is in this world: the home folder, or CLAUDE_CONFIG_DIR. */
  config: string
  target: ClaudeTarget
  env: NodeJS.ProcessEnv
}

let worlds = 0

/** A computer of its own: home, AppData, PATH, an install of Yakala, and the stand-in's settings. */
function makeWorld(o: { path?: string[]; configDir?: boolean; install?: string; mode?: StandinMode } = {}): World {
  const dir = join(ROOT, `w${++worlds}`)
  const home = join(dir, 'home')
  const local = join(home, 'AppData', 'Local')
  const roaming = join(home, 'AppData', 'Roaming')
  for (const d of [local, roaming]) mkdirSync(d, { recursive: true })
  const install = join(dir, o.install ?? 'Programs\\Yakala')
  const env: NodeJS.ProcessEnv = {
    PATH: (o.path ?? []).join(';'),
    USERPROFILE: home,
    LOCALAPPDATA: local,
    APPDATA: roaming,
    SystemRoot: SYSTEM_ROOT,
    TEMP: dir,
    TMP: dir,
    // For the stand-in. Forward slashes: NODE_OPTIONS reads a backslash in quotes as an escape.
    NODE_OPTIONS: `--require "${STANDIN.replace(/\\/g, '/')}"`,
    YK_TEST_ROOT: ROOT,
    YK_STANDIN_LOG: join(dir, 'calls.jsonl'),
    YK_STANDIN_MODE: o.mode ?? 'ok'
  }
  let config = home
  if (o.configDir) {
    config = join(dir, 'claude config')
    mkdirSync(config)
    env.CLAUDE_CONFIG_DIR = config
  }
  return { dir, home, local, roaming, config, target: { exe: join(install, 'Yakala.exe'), script: join(install, 'resources', 'mcp', 'yakala-mcp.mjs') }, env }
}

const configFile = (w: World): string => join(w.config, '.claude.json')
const writeConfig = (w: World, config: unknown): void => writeFileSync(configFile(w), JSON.stringify(config, null, 2))
const readConfig = (w: World): unknown => JSON.parse(readFileSync(configFile(w), 'utf8'))
/** The file's bytes and times: equal again means nobody wrote it. */
function snapshot(w: World): { text: string; mtimeMs: number; size: number } {
  const s = statSync(configFile(w))
  return { text: readFileSync(configFile(w), 'utf8'), mtimeMs: s.mtimeMs, size: s.size }
}

/** What "claude mcp add" records for this install. */
const entryFor = (t: ClaudeTarget) => ({ type: 'stdio', command: t.exe, args: [t.script], env: { ELECTRON_RUN_AS_NODE: '1' } })

interface StandinRun {
  args: string[]
  exe: string
  pid: number
}

/** How the stand-in was started, run by run. */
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
const calls = (w: World): string[][] => runs(w).map((r) => r.args)

function touch(...parts: string[]): string {
  const p = join(...parts)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, '')
  return p
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Fails the test if anything is started. */
const noSpawn = (() => {
  throw new Error('nothing may be started here')
}) as unknown as typeof nodeSpawn

interface Spawned {
  file: string
  args: string[]
  options: SpawnOptions
}

/** The real spawn, with a record of every program started and how. */
function recordingSpawn(): { spawn: typeof nodeSpawn; spawned: Spawned[] } {
  const spawned: Spawned[] = []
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

const link = (w: World, extra: Partial<ClaudeLinkDeps> = {}) => createClaudeLink({ target: w.target, env: w.env, homeDir: w.home, ...extra })

/** An npm-style claude.cmd that runs the stand-in, written the way npm's cmd-shim writes them. */
function cmdShim(folder: string): string {
  const shim = join(folder, 'claude.cmd')
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    shim,
    [
      '@ECHO off',
      'GOTO start',
      ':find_dp0',
      'SET dp0=%~dp0',
      'EXIT /b',
      ':start',
      'SETLOCAL',
      'CALL :find_dp0',
      `SET "_prog=${process.execPath}"`,
      `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "${STANDIN}" %*`,
      ''
    ].join('\r\n')
  )
  return shim
}

/**
 * A line pasted into a terminal: "claude" is Claude Code's program (here the stand-in), the rest
 * its arguments the way a shell splits them (double quotes hold a path together).
 */
function runInTerminal(w: World, line: string): void {
  const [program, ...args] = (line.match(/"[^"]*"|\S+/g) ?? []).map((word) => word.replace(/^"(.*)"$/, '$1'))
  expect(program).toBe('claude')
  const ran = spawnSync(CLI_EXE, args, { env: w.env, encoding: 'utf8', windowsHide: true })
  expect(ran.status, ran.stderr).toBe(0)
}

/** A .claude.json well over 32 MB (the history makes them that big), its mcpServers last. */
function writeHugeConfig(w: World, servers?: Record<string, unknown>): void {
  const history = JSON.stringify([{ display: 'şu videoyu indir '.padEnd(240, '·') }, { display: 'C:\\Videolar\\"alıntı"'.padEnd(240, '·') }])
  const fd = openSync(configFile(w), 'w')
  try {
    writeSync(fd, '{"numStartups":412,"projects":{')
    for (let batch = 0; batch < 34; batch++) {
      const projects = Array.from({ length: 1000 }, (_, i) => `"C:\\\\Projeler\\\\proje-${batch * 1000 + i}":{"history":${history}}`)
      writeSync(fd, (batch ? ',' : '') + projects.join(','))
    }
    writeSync(fd, `}${servers ? `,"mcpServers":${JSON.stringify(servers)}` : ''}}`)
  } finally {
    closeSync(fd)
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** What JSON.parse makes of the same bytes (how the app read the file before): the scanner has to agree. */
function parsedRegistration(bytes: Uint8Array): Registration | null {
  const text = Buffer.from(bytes).toString('utf8')
  let config: unknown
  try {
    config = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    return null
  }
  const servers = isRecord(config) ? config['mcpServers'] : undefined
  const entry = isRecord(servers) ? servers['yakala'] : undefined
  if (entry === undefined || entry === null) return null
  if (!isRecord(entry)) return {}
  const first = Array.isArray(entry['args']) ? entry['args'][0] : undefined
  const env = entry['env']
  return {
    command: typeof entry['command'] === 'string' ? entry['command'] : undefined,
    script: typeof first === 'string' ? first : undefined,
    asNode: isRecord(env) && env['ELECTRON_RUN_AS_NODE'] === '1'
  }
}

/** The scanner, fed `bytes` in chunks of the sizes `next` gives. */
function scan(bytes: Uint8Array, next: () => number = () => bytes.length || 1): Registration | null {
  const scanner = registrationScanner()
  let going = true
  for (let at = 0; at < bytes.length; ) {
    const size = next()
    going = scanner.write(bytes.subarray(at, at + size)) && going
    at += size
  }
  const found = scanner.end()
  // Once it has said the text is not JSON, nothing found counts.
  if (!going) expect(found).toBeNull()
  return found
}

/** A small seeded random number generator (mulberry32): the same cases on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const WORDS = ['mcpServers', 'yakala', 'projects', 'github', 'mcpservers', 'Yakala', 'yakala ', 'mcpServers2', 'command', 'args', 'env', 'şu videoyu indir', 'ğ', '😀', 'a"b', 'c:\\d', 'tab\there', 'line\nbreak', '', 'İnci', 'x/y']

/**
 * A random .claude.json: the document's keys, mcpServers (twice, or not an object), "yakala" in
 * it (twice, this install's in any spelling, another's, null, not an object), every kind of value,
 * white space anywhere, characters escaped at random (also in the keys: "mcp\u0053ervers" is
 * "mcpServers"), now and then a byte that is not UTF-8 or a byte order mark.
 */
function randomConfig(rnd: () => number, target: ClaudeTarget): Buffer {
  const out: number[] = []
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]
  const text = (s: string): void => void out.push(...Buffer.from(s, 'utf8'))
  const space = (): void => {
    if (rnd() < 0.4) text(pick([' ', '  ', '\n', '\r\n', '\t', '\n    ']))
  }
  const string = (s: string): void => {
    out.push(0x22)
    for (const ch of s) {
      const code = ch.codePointAt(0) ?? 0
      const r = rnd()
      const hex = (unit: number): string => {
        const h = unit.toString(16).padStart(4, '0')
        return `\\u${rnd() < 0.5 ? h : h.toUpperCase()}`
      }
      if (ch === '"' || ch === '\\') text(r < 0.5 ? `\\${ch}` : hex(code))
      else if (code < 0x20) text(r < 0.5 ? (ch === '\n' ? '\\n' : '\\t') : hex(code))
      else if (r < 0.1) for (let k = 0; k < ch.length; k++) text(hex(ch.charCodeAt(k)))
      else if (r < 0.12 && ch === '/') text('\\/')
      else text(ch)
    }
    if (rnd() < 0.03) out.push(pick([0xff, 0xc3, 0x80, 0xfe]))
    out.push(0x22)
  }
  const number = (): void => text(pick(['0', '-0', '7', '-12', '3.25', '1e5', '1E-3', '-0.5e+10', '123456789012345678901234567890', '0.000001', '2E+2']))
  const scalar = (): void => {
    const r = rnd()
    if (r < 0.4) string(pick(WORDS))
    else if (r < 0.7) number()
    else text(pick(['true', 'false', 'null']))
  }
  const list = (items: Array<() => void>): void => {
    out.push(0x5b)
    space()
    items.forEach((item, j) => {
      if (j) {
        out.push(0x2c)
        space()
      }
      item()
      space()
    })
    out.push(0x5d)
  }
  const object = (members: Array<[string, () => void]>): void => {
    out.push(0x7b)
    space()
    members.forEach(([k, v], j) => {
      if (j) {
        out.push(0x2c)
        space()
      }
      string(k)
      space()
      out.push(0x3a)
      space()
      v()
      space()
    })
    out.push(0x7d)
  }
  const value = (depth: number): void => {
    const r = rnd()
    if (depth > 4 || r < 0.5) return scalar()
    const k = Math.floor(rnd() * 4)
    if (r < 0.75) return list(Array.from({ length: k }, () => () => value(depth + 1)))
    object(Array.from({ length: k }, () => [pick(WORDS), () => value(depth + 1)]))
  }
  const spell = (p: string): string => (rnd() < 0.3 ? p.toUpperCase() : rnd() < 0.5 ? p.replace(/\\/g, '/') : p)
  const entry = (): void => {
    const r = rnd()
    if (r < 0.35)
      object([
        ['type', () => string('stdio')],
        ['command', () => string(spell(target.exe))],
        ['args', () => list([() => string(spell(target.script))])],
        ['env', () => object([['ELECTRON_RUN_AS_NODE', () => string('1')]])]
      ])
    else if (r < 0.5) object([['command', () => string('D:\\Eski\\Yakala.exe')], ['args', () => list([() => string('D:\\Eski\\yakala-mcp.mjs'), number])]])
    else if (r < 0.6) text('null')
    else if (r < 0.7) object([['command', number], ['args', () => string('x')]])
    // The same key twice: the last one counts.
    else if (r < 0.8) object([['args', () => list([number])], ['command', () => string(target.exe)], ['command', () => string('other.exe')]])
    else value(3)
  }
  const servers = (): void => {
    if (rnd() < 0.15) return value(2)
    const k = 1 + Math.floor(rnd() * 4)
    object(Array.from({ length: k }, () => (rnd() < 0.5 ? ['yakala', entry] : [pick(WORDS), () => value(3)])))
  }
  if (rnd() < 0.1) out.push(0xef, 0xbb, 0xbf)
  if (rnd() < 0.05) value(0)
  else {
    space()
    const k = Math.floor(rnd() * 5)
    object(Array.from({ length: k }, () => (rnd() < 0.45 ? ['mcpServers', servers] : [pick(WORDS), () => value(1)])))
    space()
  }
  return Buffer.from(out)
}

/** One byte taken away, put in or changed, or the text cut off: what a crash or a half-written file leaves. */
function damaged(rnd: () => number, doc: Buffer): Buffer {
  // Half the time right at a quote, bracket, colon or comma, where a mistake changes the most.
  const marks: number[] = []
  for (let k = 0; k < doc.length; k++) if ('"{}[]:,'.includes(String.fromCharCode(doc[k]))) marks.push(k)
  const at = marks.length && rnd() < 0.5 ? marks[Math.floor(rnd() * marks.length)] + Math.floor(rnd() * 2) : Math.floor(rnd() * (doc.length + 1))
  const r = rnd()
  const bytes = [0x22, 0x5c, 0x7b, 0x7d, 0x5b, 0x5d, 0x3a, 0x2c, 0x20, 0x0a, 0x00, 0x1f, 0x7f, 0x30, 0x31, 0x39, 0x2d, 0x2b, 0x2e, 0x65, 0x45, 0x74, 0x6e, 0x66, 0x75, 0x61, 0x2f, 0xff, 0xef, 0xbb, 0xbf, 0xc3]
  const any = Buffer.from([bytes[Math.floor(rnd() * bytes.length)]])
  if (r < 0.3) return Buffer.concat([doc.subarray(0, at), doc.subarray(at + 1)])
  if (r < 0.6) return Buffer.concat([doc.subarray(0, at), any, doc.subarray(at)])
  if (r < 0.85) return Buffer.concat([doc.subarray(0, at), any, doc.subarray(at + 1)])
  return doc.subarray(0, at)
}

/** A stand-in process for tests that must not start anything: it ends when the test says so. */
class FakeProcess extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  pid: number
  constructor(pid: number) {
    super()
    this.pid = pid
  }
  kill(): boolean {
    return true
  }
  unref(): void {}
}

describe('the module', () => {
  it('is plain Node (no electron) and can only read files', () => {
    const src = readFileSync(join(__dirname, '../../src/main/core/claude-link.ts'), 'utf8')
    expect(src).not.toMatch(/from 'electron'/)
    // Its only file functions: .claude.json is Claude Code's to write.
    const fsImports = [...src.matchAll(/import \{([^}]*)\} from 'node:fs(?:\/promises)?'/g)].flatMap((m) => m[1].split(',').map((s) => s.trim()))
    expect(fsImports.sort()).toEqual(['createReadStream', 'readdir', 'stat'])
    // And the stream only reads (no "flags" that would open it for writing).
    expect(src).not.toMatch(/flags\s*:/)
  })

  it('the command line to copy: the documented one, with this install’s real paths quoted', () => {
    const t = { exe: 'C:\\Program Files\\Yakala\\Yakala.exe', script: 'C:\\Program Files\\Yakala\\resources\\mcp\\yakala-mcp.mjs' }
    expect(claudeCommandLine(t)).toBe(
      'claude mcp add --scope user yakala -e ELECTRON_RUN_AS_NODE=1 "--" "C:\\Program Files\\Yakala\\Yakala.exe" "C:\\Program Files\\Yakala\\resources\\mcp\\yakala-mcp.mjs"'
    )
    // The name stands before -e (which takes every value up to the next option), "--" before the program.
    expect(addArgs(t)).toEqual(['mcp', 'add', '--scope', 'user', 'yakala', '-e', 'ELECTRON_RUN_AS_NODE=1', '--', t.exe, t.script])
    expect(REMOVE_ARGS).toEqual(['mcp', 'remove', 'yakala', '-s', 'user'])
    // While another install has the name: its entry goes first, on a line of its own.
    expect(claudeReplaceCommand(t)).toBe(`claude mcp remove yakala -s user\r\n${claudeCommandLine(t)}`)
  })

  it('this install’s bridge: Yakala.exe and resources\\mcp\\yakala-mcp.mjs of an installed build, none in a development run', () => {
    expect(installTarget(true, 'C:\\Program Files\\Yakala\\Yakala.exe', 'C:\\Program Files\\Yakala\\resources')).toEqual({
      exe: 'C:\\Program Files\\Yakala\\Yakala.exe',
      script: 'C:\\Program Files\\Yakala\\resources\\mcp\\yakala-mcp.mjs'
    })
    expect(installTarget(false, 'D:\\Projeler\\yakala\\node_modules\\electron\\dist\\electron.exe', 'D:\\Projeler\\yakala\\node_modules\\electron\\dist\\resources')).toBeNull()
    // The main process hands it its own facts, exactly these (never anything from the renderer).
    const main = readFileSync(join(__dirname, '../../src/main/index.ts'), 'utf8')
    expect(main).toContain('target: installTarget(app.isPackaged, process.execPath, process.resourcesPath)')
  })

  it('compares paths the way Windows does: any case, / and \\ alike', () => {
    expect(samePath('C:\\Program Files\\Yakala\\Yakala.exe', 'c:/program files/yakala/YAKALA.EXE')).toBe(true)
    expect(samePath('C:\\Yakala\\resources\\..\\Yakala.exe', 'C:\\Yakala\\Yakala.exe')).toBe(true)
    expect(samePath('C:\\Yakala\\', 'C:\\Yakala')).toBe(true)
    // A user folder can be Turkish: "ı" and "I" are the same to NTFS, "İ" and "i" are not.
    expect(samePath('C:\\Users\\Işık\\Yakala.exe', 'C:\\USERS\\IŞIK\\yakala.exe')).toBe(true)
    expect(samePath('C:\\Users\\İnci', 'C:\\Users\\inci')).toBe(false)
    expect(samePath('C:\\Yakala\\Yakala.exe', 'D:\\Yakala\\Yakala.exe')).toBe(false)
    expect(samePath('C:\\Yakala\\Yakala.exe', 'C:\\Yakala Beta\\Yakala.exe')).toBe(false)
  })

  it('versions are compared number by number', () => {
    expect(compareVersions('2.1.330', '2.1.34')).toBeGreaterThan(0)
    expect(compareVersions('2.2', '2.1.99')).toBeGreaterThan(0)
    expect(compareVersions('2.1.34', '2.1.34')).toBe(0)
    expect(compareVersions('latest', '0.0.1')).toBeLessThan(0)
  })

  it('the reason is the first line that says something: no colours, no Node notices, short', () => {
    expect(firstLine('\u001b[31mError: no\u001b[39m\nsecond')).toBe('Error: no')
    expect(firstLine('\n(node:4242) [DEP0040] DeprecationWarning: punycode\n(Use `node --trace-deprecation ...` to show)\nError: real\n')).toBe('Error: real')
    expect(firstLine('a'.repeat(500))).toHaveLength(200)
    expect(firstLine('a'.repeat(500)).endsWith('…')).toBe(true)
    expect(firstLine(' \r\n \n')).toBe('')
  })

  it('.claude.json is in CLAUDE_CONFIG_DIR when that is set, else in the home folder', () => {
    expect(claudeConfigFile({}, 'C:\\Users\\Kullanici')).toBe('C:\\Users\\Kullanici\\.claude.json')
    expect(claudeConfigFile({ CLAUDE_CONFIG_DIR: 'D:\\claude' }, 'C:\\Users\\Kullanici')).toBe('D:\\claude\\.claude.json')
  })
})

describe('finding Claude Code (by its files: nothing is started)', () => {
  it('nothing installed: null', async () => {
    const w = makeWorld()
    expect(await findClaudeCli(w.env, w.home)).toBeNull()
  })

  it('looks at PATH, then the native installer, then the desktop app’s copy, then npm', async () => {
    const w = makeWorld()
    const npm = touch(w.roaming, 'npm', 'claude.cmd')
    expect(await findClaudeCli(w.env, w.home)).toEqual({ path: npm, kind: 'cmd' })
    const desktop = touch(w.local, 'Claude-Data', 'claude-1a2b', 'claude-code', '2.1.30', 'f00d', 'claude.exe')
    expect(await findClaudeCli(w.env, w.home)).toEqual({ path: desktop, kind: 'exe' })
    const native = touch(w.home, '.local', 'bin', 'claude.exe')
    expect(await findClaudeCli(w.env, w.home)).toEqual({ path: native, kind: 'exe' })
    const tools = join(w.dir, 'tools')
    const onPath = touch(tools, 'claude.cmd')
    w.env.PATH = tools
    expect(await findClaudeCli(w.env, w.home)).toEqual({ path: onPath, kind: 'cmd' })
  })

  it('on PATH an .exe anywhere comes before a .cmd (it starts without cmd.exe); of two, the first folder', async () => {
    const w = makeWorld()
    const a = join(w.dir, 'a')
    const b = join(w.dir, 'b')
    const c = join(w.dir, 'c')
    touch(a, 'claude.cmd')
    const exeB = touch(b, 'claude.exe')
    touch(c, 'claude.exe')
    w.env.PATH = [a, b, c].join(';')
    expect(await findClaudeCli(w.env, w.home)).toEqual({ path: exeB, kind: 'exe' })
  })

  it('the desktop app’s copies: the highest version wins, then the newest file', async () => {
    const w = makeWorld()
    const data = join(w.local, 'Claude-Data', 'claude-9f8e')
    touch(data, 'claude-code', '2.1.9', 'aaa', 'claude.exe')
    touch(data, 'claude-code', '2.1.34', 'bbb', 'claude.exe')
    const older = touch(data, 'claude-code', '2.1.330', 'ccc', 'claude.exe')
    const newer = touch(data, 'claude-code', '2.1.330', 'ddd', 'claude.exe')
    // Not a version, and a higher version whose program is not there (yet): neither counts.
    touch(data, 'claude-code', 'latest', 'eee', 'claude.exe')
    mkdirSync(join(w.local, 'Claude-Data', 'another', 'claude-code', '9.9.9', 'fff'), { recursive: true })
    utimesSync(older, new Date('2026-11-01T10:00:00Z'), new Date('2026-11-01T10:00:00Z'))
    utimesSync(newer, new Date('2026-11-20T10:00:00Z'), new Date('2026-11-20T10:00:00Z'))
    expect(await findClaudeCli(w.env, w.home)).toEqual({ path: newer, kind: 'exe' })
    utimesSync(older, new Date('2026-11-25T10:00:00Z'), new Date('2026-11-25T10:00:00Z'))
    expect(await findClaudeCli(w.env, w.home)).toEqual({ path: older, kind: 'exe' })
  })

  it('PATH: only full local folders are searched (no relative path, no network share); the name in any case', async () => {
    expect(pathFolders({ Path: 'bin;\\\\host\\share\\bin;\\rooted;C:;C:\\Tools;"D:\\Quoted Dir";c:\\tools;;  E:\\Spaced  ' })).toEqual([
      'C:\\Tools',
      'D:\\Quoted Dir',
      'E:\\Spaced'
    ])
    const w = makeWorld()
    const exe = touch(w.dir, 'tools', 'claude.exe')
    delete w.env.PATH
    w.env.Path = join(w.dir, 'tools')
    expect(await findClaudeCli(w.env, w.home)).toEqual({ path: exe, kind: 'exe' })
  })

  it('without %LOCALAPPDATA% and %APPDATA% their usual folders under the home folder are searched', async () => {
    const w = makeWorld()
    delete w.env.LOCALAPPDATA
    delete w.env.APPDATA
    const npm = touch(w.roaming, 'npm', 'claude.cmd')
    expect(await findClaudeCli(w.env, w.home)).toEqual({ path: npm, kind: 'cmd' })
    const desktop = touch(w.local, 'Claude-Data', 'x', 'claude-code', '1.0.0', 'h', 'claude.exe')
    expect(await findClaudeCli(w.env, w.home)).toEqual({ path: desktop, kind: 'exe' })
  })
})

describe('reading .claude.json: only mcpServers.yakala, from a file of any size', () => {
  const target: ClaudeTarget = { exe: 'C:\\Program Files\\Yakala\\Yakala.exe', script: 'C:\\Program Files\\Yakala\\resources\\mcp\\yakala-mcp.mjs' }
  const ENTRY = JSON.stringify(entryFor(target))

  it('finds what JSON.parse finds, in any text cut into chunks of any size', () => {
    const seen = { none: 0, broken: 0, mine: 0, other: 0, notProgram: 0 }
    for (let seed = 1; seed <= 3000; seed++) {
      const rnd = seeded(seed)
      const doc = randomConfig(rnd, target)
      // Also damaged once, twice or three times: a crash or a half-written file.
      const docs = [doc, ...Array.from({ length: 5 }, (_, k) => Array.from({ length: (k % 3) + 1 }).reduce<Buffer>((d) => damaged(rnd, d), doc))]
      for (const d of docs) {
        const want = parsedRegistration(d)
        const label = `seed ${seed}: ${d.toString('latin1').slice(0, 300)}`
        expect(scan(d), label).toEqual(want)
        expect(scan(d, () => 1 + Math.floor(rnd() * 7)), label).toEqual(want)
        if (seed % 3 === 0) expect(scan(d, () => 1), label).toEqual(want)
        let valid = true
        try {
          JSON.parse(d.toString('utf8').replace(/^\ufeff/, ''))
        } catch {
          valid = false
        }
        if (!valid) seen.broken++
        else if (want === null) seen.none++
        else if (want.command === undefined && want.script === undefined) seen.notProgram++
        else if (want.command !== undefined && samePath(want.command, target.exe)) seen.mine++
        else seen.other++
      }
    }
    // Every kind of file came up, many times over (the seeds are fixed: the same counts on every run).
    for (const [kind, count] of Object.entries(seen)) expect(count, kind).toBeGreaterThan(300)
  })

  it('the cases that matter, one by one, the same as JSON.parse', () => {
    const cases = [
      '', ' ', '\ufeff', '\ufeff\ufeff{}', '{}', '[]', '"x"', '5', '-', '01', '1.', '.5', '+1', '1e', '1e+', '-0', 'tru', 'True', 'nul', '{"a":1,}', '[1,]',
      '{"a":1 "b":2}', '{"a" 1}', '{"a":"\u0001"}', '{"a":"\\x"}', '{"a":"\\u12G4"}', '{"a":"abc', '{} x', '{}\u0000', '[1true]', '{"a":1}{}',
      `{"mcpServers":{"yakala":${ENTRY}}}`,
      `{"mcpServers":{"yakala":${ENTRY}}} junk`,
      `{"mcpServers":{"yakala":${ENTRY}},"mcpServers":{}}`,
      `{"mcpServers":5,"mcpServers":{"yakala":${ENTRY}}}`,
      `{"mcpServers":{"yakala":${ENTRY},"yakala":null}}`,
      `{"mcp\\u0053ervers":{"yak\\u0061la":${ENTRY}}}`,
      `{"mcpServers":{"yakala":${ENTRY}},"x":[{"mcpServers":1}]}`,
      `[{"mcpServers":{"yakala":${ENTRY}}}]`,
      `{"a":{"mcpServers":{"yakala":${ENTRY}}}}`,
      `{"mcpServers":[{"yakala":${ENTRY}}]}`,
      `{"mcpServers":{"x":{"yakala":${ENTRY}}}}`,
      `{"mcpServers":{"yakala":1e999}}`,
      `{"mcpServers":{"yakala":"\\ud800"}}`,
      `{"mcpServers":{"yakala":[]}}`,
      `{"mcpServers":{"yakala":${ENTRY}}`,
      `{"mcpServers":{"yakala":${ENTRY}}}}`,
      `{"mcpServers":{"yakala":${ENTRY}]}`,
      '\t\r\n{"mcpServers"\n:\r{"yakala"\t:\n' + ENTRY + '\n}\n}\n\n'
    ]
    // Each small text also as a value next to this install's entry, before it and after it: then
    // whether it is JSON decides whether the entry counts.
    const texts = cases.flatMap((c) => [c, `{"mcpServers":{"yakala":${ENTRY}},"x":${c}}`, `{"x":${c},"mcpServers":{"yakala":${ENTRY}}}`, `{"mcpServers":{"a":${c},"yakala":${ENTRY}}}`])
    // Malformed only around the entry: a comma or colon too many or too few.
    texts.push(
      `{"mcpServers":{"yakala":${ENTRY},}}`,
      `{"mcpServers":{"yakala":${ENTRY}},}`,
      `{"mcpServers":{"yakala":${ENTRY}} "x":1}`,
      `{"mcpServers" {"yakala":${ENTRY}}}`,
      `{"mcpServers"::{"yakala":${ENTRY}}}`,
      `{,"mcpServers":{"yakala":${ENTRY}}}`,
      `{"mcpServers":{"yakala":${ENTRY.replace('[', '[,')}}}`,
      `{"mcpServers":{"yakala":${ENTRY.replace(']', ',]')}}}`
    )
    for (const c of texts) {
      for (const bytes of [Buffer.from(c, 'utf8'), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(c, 'utf8')])]) {
        const want = parsedRegistration(bytes)
        for (const size of [bytes.length || 1, 1, 2, 3]) expect(scan(bytes, () => size), `${JSON.stringify(c)} in chunks of ${size}`).toEqual(want)
      }
    }
    const mine = { command: target.exe, script: target.script, asNode: true }
    const found = (text: string): Registration | null => scan(Buffer.from(text, 'utf8'))
    expect(found(`{"mcpServers":{"yakala":${ENTRY}}}`)).toEqual(mine)
    // The key's escapes undone, as JSON.parse undoes them.
    expect(found(`{"mcp\\u0053ervers":{"yak\\u0061la":${ENTRY}}}`)).toEqual(mine)
    // Of two equal keys the last one counts.
    expect(found(`{"mcpServers":{"yakala":${ENTRY}},"mcpServers":{}}`)).toBeNull()
    expect(found(`{"mcpServers":{"yakala":${ENTRY},"yakala":null}}`)).toBeNull()
    // Cut off, or something after the end: not JSON, so nothing is registered.
    expect(found(`{"mcpServers":{"yakala":${ENTRY}}`)).toBeNull()
    expect(found(`{"mcpServers":{"yakala":${ENTRY}}} junk`)).toBeNull()
    // Deeper than any stack: two hundred thousand lists in one another.
    expect(found('['.repeat(200_000) + ']'.repeat(200_000))).toBeNull()
  })

  it('reads more than the longest text JavaScript can hold, and keeps only the entry', () => {
    const scanner = registrationScanner()
    const chunk = Buffer.alloc(1024 * 1024, 'x')
    let total = 0
    const write = (bytes: Uint8Array): void => {
      expect(scanner.write(bytes)).toBe(true)
      total += bytes.length
    }
    write(Buffer.from('{"numStartups":412,"projects":"'))
    // JSON.parse could not even be handed this file: the text would be too long to exist.
    while (total <= bufferLimits.MAX_STRING_LENGTH) write(chunk)
    write(Buffer.from(`","mcpServers":{"yakala":${ENTRY}}}`))
    expect(total).toBeGreaterThan(bufferLimits.MAX_STRING_LENGTH)
    expect(scanner.end()).toEqual({ command: target.exe, script: target.script, asNode: true })
  })

  it('an entry far too long to be a registration is not kept: it counts as an entry, of another install', () => {
    const withEnv = (bytes: number): string => JSON.stringify({ ...entryFor(target), env: { ELECTRON_RUN_AS_NODE: '1', PADDING: 'p'.repeat(bytes) } })
    expect(scan(Buffer.from(`{"mcpServers":{"yakala":${withEnv(900 * 1024)}}}`))).toEqual({ command: target.exe, script: target.script, asNode: true })
    // Over 1 MB: still an entry (Claude Code would refuse a second one), but not one of this install.
    const huge = scan(Buffer.from(`{"mcpServers":{"yakala":${withEnv(1100 * 1024)}}}`))
    expect(huge).not.toBeNull()
    expect(huge?.command).toBeUndefined()
  })
})

describe('the state, read from .claude.json (nothing is started)', () => {
  const statusOf = (w: World, extra: Partial<ClaudeLinkDeps> = {}): Promise<ClaudeCodeStatus> => link(w, { spawn: noSpawn, ...extra }).status()

  it('a development run: unavailable and no command, whatever is installed and registered', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    writeConfig(w, { mcpServers: { yakala: entryFor(w.target) } })
    expect(await statusOf(w, { target: null })).toEqual({ state: 'unavailable', command: '' })
  })

  it('Claude Code not found: no-cli, with the command to copy (also when another install is registered)', async () => {
    const w = makeWorld()
    expect(await statusOf(w)).toEqual({ state: 'no-cli', command: claudeCommandLine(w.target) })
    writeConfig(w, { mcpServers: { yakala: entryFor({ exe: 'D:\\Eski\\Yakala.exe', script: 'D:\\Eski\\resources\\mcp\\yakala-mcp.mjs' }) } })
    // The name is taken: a bare "mcp add" would be refused, so the command removes the old entry first.
    const taken = await statusOf(w)
    expect(taken).toEqual({ state: 'no-cli', command: claudeReplaceCommand(w.target), replaces: true })
    // Run in a terminal that knows Claude Code, line by line, it connects this install.
    for (const line of taken.command.split('\r\n')) runInTerminal(w, line)
    expect(readConfig(w)).toEqual({ mcpServers: { yakala: entryFor(w.target) } })
    // The file is what counts for "connected": the copied command may have run with a Claude Code this search does not find.
    expect(await statusOf(w)).toEqual({ state: 'connected', command: claudeCommandLine(w.target) })
  })

  it('nothing registered: no file, an empty, malformed or unreadable one, or one without the entry', async () => {
    const variants: Array<[string, (w: World) => void]> = [
      ['no file', () => undefined],
      ['empty', (w) => writeFileSync(configFile(w), '')],
      ['malformed', (w) => writeFileSync(configFile(w), '{"mcpServers": {"yakala": {"command": ')],
      ['not an object', (w) => writeFileSync(configFile(w), '[1, 2]')],
      ['not UTF-8 JSON', (w) => writeFileSync(configFile(w), Buffer.from([0xff, 0xfe, 0x00, 0x7b]))],
      ['a folder', (w) => mkdirSync(configFile(w))],
      ['no mcpServers', (w) => writeConfig(w, { numStartups: 7, projects: {} })],
      ['mcpServers is a list', (w) => writeConfig(w, { mcpServers: [] })],
      ['other servers only', (w) => writeConfig(w, { mcpServers: { github: { type: 'stdio', command: 'npx', args: ['gh'] } } })],
      ['yakala is null', (w) => writeConfig(w, { mcpServers: { yakala: null } })]
    ]
    for (const [name, setup] of variants) {
      const w = makeWorld({ path: [CLI_DIR] })
      setup(w)
      expect(await statusOf(w), name).toEqual({ state: 'not-connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE })
    }
  })

  it('connected: the entry starts this exe with this script, spelled any way Windows accepts', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    writeConfig(w, { mcpServers: { yakala: entryFor(w.target) } })
    expect(await statusOf(w)).toEqual({ state: 'connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE })
    const other = makeWorld({ path: [CLI_DIR] })
    const spelled = { exe: other.target.exe.toUpperCase().replace(/\\/g, '/'), script: other.target.script.toLowerCase() }
    // With a byte order mark, as some editors save it.
    writeFileSync(configFile(other), '\ufeff' + JSON.stringify({ mcpServers: { yakala: entryFor(spelled) } }))
    expect((await statusOf(other)).state).toBe('connected')
  })

  it('another install: an entry that starts something else', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    const entries: unknown[] = [
      entryFor({ exe: 'D:\\Eski\\Yakala\\Yakala.exe', script: 'D:\\Eski\\Yakala\\resources\\mcp\\yakala-mcp.mjs' }),
      // This exe with another script, this script with another exe.
      entryFor({ exe: w.target.exe, script: 'C:\\elsewhere\\yakala-mcp.mjs' }),
      entryFor({ exe: 'C:\\Program Files\\nodejs\\node.exe', script: w.target.script }),
      { type: 'stdio', command: w.target.exe },
      { type: 'http', url: 'http://127.0.0.1:9999/mcp' },
      // Not even a program: Claude Code would still refuse a second "yakala".
      'broken'
    ]
    for (const yakala of entries) {
      writeConfig(w, { mcpServers: { yakala } })
      // By hand that entry has to go first: the command to copy says so.
      expect(await statusOf(w), JSON.stringify(yakala)).toEqual({ state: 'other-install', command: claudeReplaceCommand(w.target), replaces: true, cliPath: CLI_EXE })
    }
  })

  it('CLAUDE_CONFIG_DIR is where Claude keeps it when it is set', async () => {
    const w = makeWorld({ path: [CLI_DIR], configDir: true })
    // The home folder's file is not Claude's in this world.
    writeFileSync(join(w.home, '.claude.json'), JSON.stringify({ mcpServers: { yakala: entryFor(w.target) } }))
    expect((await statusOf(w)).state).toBe('not-connected')
    writeConfig(w, { mcpServers: { yakala: entryFor(w.target) } })
    expect((await statusOf(w)).state).toBe('connected')
  })

  it('a file of several megabytes: only mcpServers.yakala is taken from it, nothing else is returned or logged', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    const SECRET = 'sk-ant-oat01-DO-NOT-LEAK'
    const projects: Record<string, unknown> = {}
    for (let i = 0; i < 2500; i++) {
      projects[`C:\\Projeler\\proje-${i}`] = { history: Array.from({ length: 10 }, (_, j) => ({ display: `istem ${i}/${j} `.padEnd(200, '·') })), allowedTools: [] }
    }
    writeConfig(w, { numStartups: 412, oauthAccount: { accessToken: SECRET }, projects, mcpServers: { github: { command: 'npx' }, yakala: entryFor(w.target) } })
    expect(statSync(configFile(w)).size).toBeGreaterThan(5 * 1024 * 1024)
    const lines: string[] = []
    const l = link(w, { spawn: noSpawn, log: recordingLog(lines) })
    const status = await l.status()
    expect(status).toEqual({ state: 'connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE })
    expect(JSON.stringify(status)).not.toMatch(/istem|sk-ant|numStartups/)
    expect(lines.join('\n')).not.toMatch(/istem|sk-ant/)
  })

  it('a file over 32 MB with this install’s entry at its very end: connected, and it can be connected again and removed', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    writeHugeConfig(w, { github: { command: 'npx' }, yakala: entryFor(w.target) })
    expect(statSync(configFile(w)).size).toBeGreaterThan(32 * 1024 * 1024)
    const before = snapshot(w)
    const l = link(w)
    expect(await l.status()).toEqual({ state: 'connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE })
    // Reading it changed nothing.
    expect(snapshot(w)).toEqual(before)
    // Connecting again replaces the entry (it is there, so "remove" goes first) and works.
    expect(await l.connect()).toEqual({ state: 'connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE })
    expect(await l.disconnect()).toEqual({ state: 'not-connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE })
    expect(calls(w)).toEqual([[...REMOVE_ARGS], addArgs(w.target), [...REMOVE_ARGS]])
    const after = readConfig(w) as { mcpServers: unknown; projects: Record<string, unknown> }
    expect(after.mcpServers).toEqual({ github: { command: 'npx' } })
    expect(Object.keys(after.projects)).toHaveLength(34_000)
  })

  it('a file over 32 MB without the entry: connecting adds it with one "mcp add", and says it worked', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    writeHugeConfig(w)
    expect(statSync(configFile(w)).size).toBeGreaterThan(32 * 1024 * 1024)
    const l = link(w)
    expect(await l.status()).toEqual({ state: 'not-connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE })
    expect(await l.connect()).toEqual({ state: 'connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE })
    expect(calls(w)).toEqual([addArgs(w.target)])
    expect((readConfig(w) as { mcpServers: unknown }).mcpServers).toEqual({ yakala: entryFor(w.target) })
  })

  it('a change made outside the app is seen on the next look (the copied command, another Yakala)', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    const l = link(w, { spawn: noSpawn })
    expect((await l.status()).state).toBe('not-connected')
    writeConfig(w, { mcpServers: { yakala: entryFor(w.target) } })
    expect((await l.status()).state).toBe('connected')
    // The same size, another program: told apart by the file's time.
    const before = statSync(configFile(w))
    writeConfig(w, { mcpServers: { yakala: entryFor({ exe: w.target.exe.replace('Yakala.exe', 'Yakalb.exe'), script: w.target.script }) } })
    expect(statSync(configFile(w)).size).toBe(before.size)
    utimesSync(configFile(w), new Date(before.mtimeMs + 5000), new Date(before.mtimeMs + 5000))
    expect((await l.status()).state).toBe('other-install')
    // Claude Code was installed meanwhile.
    const fresh = makeWorld()
    const lf = link(fresh, { spawn: noSpawn })
    expect((await lf.status()).state).toBe('no-cli')
    fresh.env.PATH = CLI_DIR
    expect(await lf.status()).toMatchObject({ state: 'not-connected', cliPath: CLI_EXE })
  })
})

describe('connecting and disconnecting through Claude Code’s program', () => {
  it('not connected → connect: one "mcp add" with exactly these arguments, the program started directly', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    writeConfig(w, { numStartups: 3, projects: { 'C:\\p': { history: [] } } })
    const { spawn, spawned } = recordingSpawn()
    const status = await link(w, { spawn }).connect()
    expect(status).toEqual({ state: 'connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE })
    expect(spawned).toHaveLength(1)
    expect(spawned[0].file).toBe(CLI_EXE)
    expect(spawned[0].args).toEqual(['mcp', 'add', '--scope', 'user', 'yakala', '-e', 'ELECTRON_RUN_AS_NODE=1', '--', w.target.exe, w.target.script])
    // No shell, no console window, and the app's own environment (nothing else) for the program.
    expect(spawned[0].options).toMatchObject({ shell: false, windowsHide: true, env: w.env })
    expect(spawned[0].options.windowsVerbatimArguments).toBeFalsy()
    // What the program got, as it got it, and that it was this program.
    expect(runs(w)).toEqual([{ args: spawned[0].args, exe: CLI_EXE, pid: expect.any(Number) }])
    // Claude Code wrote it; the rest of its file is as it was.
    expect(readConfig(w)).toEqual({ numStartups: 3, projects: { 'C:\\p': { history: [] } }, mcpServers: { yakala: entryFor(w.target) } })
  })

  it('another install is connected → connect: its entry is removed first, then this one added', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    const old = entryFor({ exe: 'D:\\Eski\\Yakala.exe', script: 'D:\\Eski\\resources\\mcp\\yakala-mcp.mjs' })
    writeConfig(w, { mcpServers: { github: { command: 'npx' }, yakala: old } })
    const l = link(w)
    expect((await l.status()).state).toBe('other-install')
    expect(await l.connect()).toMatchObject({ state: 'connected' })
    expect(calls(w)).toEqual([[...REMOVE_ARGS], addArgs(w.target)])
    expect(readConfig(w)).toEqual({ mcpServers: { github: { command: 'npx' }, yakala: entryFor(w.target) } })
  })

  it('connected → disconnect: "mcp remove yakala -s user", then not connected', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    writeConfig(w, { mcpServers: { yakala: entryFor(w.target) } })
    const { spawn, spawned } = recordingSpawn()
    const status = await link(w, { spawn }).disconnect()
    expect(status).toEqual({ state: 'not-connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE })
    expect(spawned.map((s) => [s.file, s.args])).toEqual([[CLI_EXE, [...REMOVE_ARGS]]])
    expect(spawned[0].options).toMatchObject({ shell: false, windowsHide: true })
    expect(readConfig(w)).toEqual({ mcpServers: {} })
  })

  it('disconnect with nothing registered: Claude Code says so, and that is no failure', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    expect(await link(w).disconnect()).toEqual({ state: 'not-connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE })
  })

  it('CLAUDE_CONFIG_DIR: the program gets the same environment, so both look at the same file', async () => {
    const w = makeWorld({ path: [CLI_DIR], configDir: true })
    const l = link(w)
    expect((await l.connect()).state).toBe('connected')
    expect(readConfig(w)).toEqual({ mcpServers: { yakala: entryFor(w.target) } })
    expect(() => statSync(join(w.home, '.claude.json'))).toThrow()
    expect((await l.disconnect()).state).toBe('not-connected')
  })

  it('an .exe gets paths with spaces, brackets, & and % exactly as they are: no shell reads them', async () => {
    const w = makeWorld({ path: [CLI_DIR], install: 'Program Files (x86)\\Yakala & Co 100%' })
    expect((await link(w).connect()).state).toBe('connected')
    expect(calls(w)[0].slice(-2)).toEqual([w.target.exe, w.target.script])
  })

  it('a program that fails: its first line, without colours, is the reason; the state is what the file says', async () => {
    const w = makeWorld({ path: [CLI_DIR], mode: 'fail' })
    const lines: string[] = []
    const status = await link(w, { log: recordingLog(lines) }).connect()
    expect(status).toEqual({ state: 'not-connected', command: claudeCommandLine(w.target), cliPath: CLI_EXE, error: 'Error: something broke' })
    expect(lines.join('\n')).not.toContain('secret-details')
  })

  it('a program that says it worked but changed nothing: an error, and .claude.json is exactly as it was', async () => {
    const w = makeWorld({ path: [CLI_DIR], mode: 'lie' })
    writeConfig(w, { numStartups: 1, mcpServers: { yakala: entryFor({ exe: 'D:\\Eski\\Yakala.exe', script: 'D:\\Eski\\resources\\mcp\\yakala-mcp.mjs' }) } })
    const before = snapshot(w)
    const l = link(w)
    expect(await l.connect()).toMatchObject({ state: 'other-install', errorCode: 'not-applied', error: expect.any(String) })
    expect(await l.disconnect()).toMatchObject({ state: 'other-install', errorCode: 'not-applied' })
    await l.status()
    expect(snapshot(w)).toEqual(before)
    expect(calls(w).map((c) => c[1])).toEqual(['remove', 'add', 'remove'])
  })

  it('a program that does not finish in time is ended: a timeout, and the program is gone', async () => {
    const w = makeWorld({ path: [CLI_DIR], mode: 'hang' })
    const started = Date.now()
    const status = await link(w, { timeoutMs: 1500 }).connect()
    expect(status).toMatchObject({ state: 'not-connected', errorCode: 'timeout' })
    expect(Date.now() - started).toBeLessThan(15_000)
    const [run] = runs(w)
    await expect.poll(() => alive(run.pid)).toBe(false)
  })

  it('a program that cannot be started: start-failed', async () => {
    const w = makeWorld()
    // An empty file by the right name: not a program Windows can start.
    const bad = touch(w.dir, 'broken', 'claude.exe')
    w.env.PATH = dirname(bad)
    expect(await link(w).connect()).toMatchObject({ state: 'not-connected', errorCode: 'start-failed', cliPath: bad })
  })

  it('a program that prints megabytes: read to the end, and the reason stays one short line', async () => {
    const w = makeWorld({ path: [CLI_DIR], mode: 'flood' })
    const status = await link(w).connect()
    expect(status.errorCode).toBeUndefined()
    expect(status.error).toMatch(/^Error: x{100}/)
    expect(status.error!.length).toBeLessThanOrEqual(200)
  })

  it('of a megabyte on each stream only the first 8 KB is kept, and the rest is still read so the program can end', async () => {
    const w = makeWorld({ mode: 'flood' })
    const ran = await runCli({ path: CLI_EXE, kind: 'exe' }, addArgs(w.target), { env: w.env, spawn: nodeSpawn, timeoutMs: 20_000 })
    // It ended by itself with its own exit code: a pipe nobody reads any more would have kept it from ending.
    expect(ran).toEqual({ code: 1, output: expect.any(String) })
    const stderr = `Error: ${'x'.repeat(600)}\n${'z'.repeat(1 << 20)}`
    expect(ran.output).toBe(`${stderr.slice(0, 8 * 1024)}\n${'y'.repeat(8 * 1024)}`)
  })

  it('by default a run may take 20 seconds: then it is ended, not a moment earlier', async () => {
    const w = makeWorld()
    const exe = touch(w.dir, 'tools', 'claude.exe')
    w.env.PATH = dirname(exe)
    const started: Array<{ file: string; args: string[]; process: FakeProcess }> = []
    let cliStarted!: () => void
    const cliRunning = new Promise<void>((r) => (cliStarted = r))
    const spawn = ((file: string, args: readonly string[]) => {
      const p = new FakeProcess(4200 + started.length)
      started.push({ file, args: [...args], process: p })
      if (file === exe) cliStarted()
      return p
    }) as unknown as typeof nodeSpawn
    // Only the clock of the time limit is faked: the files are read for real.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const answer = link(w, { spawn }).connect()
      await cliRunning
      await vi.advanceTimersByTimeAsync(19_999)
      expect(started.map((s) => s.file)).toEqual([exe])
      await vi.advanceTimersByTimeAsync(1)
      const cli = started[0].process
      expect(started.map((s) => [s.file, s.args])).toEqual([
        [exe, addArgs(w.target)],
        [join(SYSTEM_ROOT, 'System32', 'taskkill.exe'), ['/PID', String(cli.pid), '/T', '/F']]
      ])
      // taskkill ended it.
      cli.signalCode = 'SIGTERM'
      cli.emit('exit', null, 'SIGTERM')
      cli.emit('close', null, 'SIGTERM')
      expect(await answer).toMatchObject({ state: 'not-connected', errorCode: 'timeout' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('one change at a time: a second click waits for the first', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    const l = link(w)
    const [connected, disconnected] = await Promise.all([l.connect(), l.disconnect()])
    expect(connected).toMatchObject({ state: 'connected' })
    expect(connected.error).toBeUndefined()
    expect(disconnected).toMatchObject({ state: 'not-connected' })
    expect(disconnected.error).toBeUndefined()
    expect(calls(w).map((c) => c[1])).toEqual(['add', 'remove'])
  })

  it('a development run or no Claude Code: nothing is started, and the reason is the app’s own', async () => {
    const w = makeWorld({ path: [CLI_DIR] })
    const dev = link(w, { target: null, spawn: noSpawn })
    expect(await dev.connect()).toMatchObject({ state: 'unavailable', command: '', errorCode: 'unavailable' })
    expect(await dev.disconnect()).toMatchObject({ state: 'unavailable', errorCode: 'unavailable' })
    const none = makeWorld()
    const l = link(none, { spawn: noSpawn })
    expect(await l.connect()).toMatchObject({ state: 'no-cli', errorCode: 'no-cli' })
    // Nothing registered and no program: nothing to remove, nothing went wrong.
    expect(await l.disconnect()).toEqual({ state: 'no-cli', command: claudeCommandLine(none.target) })
    // Registered, but no program that could remove it.
    writeConfig(none, { mcpServers: { yakala: entryFor(none.target) } })
    expect(await l.disconnect()).toMatchObject({ state: 'connected', errorCode: 'no-cli' })
  })
})

describe('an npm install (claude.cmd): through cmd.exe, quoted strictly', () => {
  it('cmd.exe from System32 with /d /s /c and every word quoted; the program gets exactly its arguments', async () => {
    const w = makeWorld({ install: 'Program Files (x86)\\Yakala Beta' })
    const shim = cmdShim(join(w.dir, 'npm global (x86)'))
    w.env.PATH = dirname(shim)
    const { spawn, spawned } = recordingSpawn()
    const l = link(w, { spawn })
    expect(await l.status()).toMatchObject({ state: 'not-connected', cliPath: shim })
    expect(await l.connect()).toMatchObject({ state: 'connected', cliPath: shim })
    const quoted = [shim, ...addArgs(w.target)].map((a) => `"${a}"`).join(' ')
    expect(spawned[0].file).toBe(CMD_EXE)
    expect(spawned[0].args).toEqual(['/d', '/s', '/c', `"${quoted}"`])
    expect(spawned[0].options).toMatchObject({ shell: false, windowsHide: true, windowsVerbatimArguments: true })
    expect(calls(w)).toEqual([addArgs(w.target)])
    expect(readConfig(w)).toEqual({ mcpServers: { yakala: entryFor(w.target) } })
    expect((await l.disconnect()).state).toBe('not-connected')
    expect(calls(w)[1]).toEqual([...REMOVE_ARGS])
  })

  it('refuses a path with a character cmd.exe would interpret, starts nothing and says to copy the command', async () => {
    for (const c of ['%', '!', '^', '&']) {
      const w = makeWorld({ install: `Yakala ${c}Beta` })
      w.env.PATH = dirname(cmdShim(join(w.dir, 'npm')))
      writeConfig(w, { numStartups: 2 })
      const before = snapshot(w)
      const status = await link(w, { spawn: noSpawn }).connect()
      expect(status, c).toMatchObject({ state: 'not-connected', errorCode: 'unsafe-path' })
      expect(status.command, c).toBe(claudeCommandLine(w.target))
      expect(snapshot(w), c).toEqual(before)
    }
    // The .cmd file itself in such a folder: not even "remove" goes through cmd.exe.
    const w = makeWorld()
    w.env.PATH = dirname(cmdShim(join(w.dir, 'npm & co')))
    writeConfig(w, { mcpServers: { yakala: entryFor(w.target) } })
    expect(await link(w, { spawn: noSpawn }).disconnect()).toMatchObject({ state: 'connected', errorCode: 'unsafe-path' })
  })

  it('another install connected and "add" impossible through cmd.exe: nothing runs, its entry stays, and the copied lines replace it', async () => {
    const old = entryFor({ exe: 'D:\\Eski\\Yakala.exe', script: 'D:\\Eski\\resources\\mcp\\yakala-mcp.mjs' })
    // This install's own path, and the folder of claude.cmd: either one stops it.
    for (const [install, npm] of [
      ['Yakala 100%', 'npm'],
      ['Programs\\Yakala', 'npm & co']
    ]) {
      const w = makeWorld({ install })
      w.env.PATH = dirname(cmdShim(join(w.dir, npm)))
      writeConfig(w, { numStartups: 2, mcpServers: { yakala: old } })
      const before = snapshot(w)
      // Not even "remove": without the "add" after it, Claude would be left with no connection at all.
      const status = await link(w, { spawn: noSpawn }).connect()
      expect(status, install).toMatchObject({ state: 'other-install', errorCode: 'unsafe-path', replaces: true, command: claudeReplaceCommand(w.target) })
      expect(snapshot(w), install).toEqual(before)
      // What the row offers to copy works in a terminal: the old entry goes, this one comes.
      for (const line of status.command.split('\r\n')) runInTerminal(w, line)
      expect(readConfig(w), install).toEqual({ numStartups: 2, mcpServers: { yakala: entryFor(w.target) } })
      expect(await link(w, { spawn: noSpawn }).status(), install).toMatchObject({ state: 'connected', command: claudeCommandLine(w.target) })
    }
  })

  it('unsafeForCmd: what cmd.exe interprets even inside quotes, line breaks and control characters', () => {
    for (const c of ['"', '%', '!', '^', '&', '|', '<', '>', '\n', '\r', '\u0000', '\u001b']) expect(unsafeForCmd(`C:\\a${c}b`), JSON.stringify(c)).toBe(true)
    for (const s of ['C:\\Program Files (x86)\\Yakala\\Yakala.exe', 'D:\\Ürünler\\İş Klasörü\\Yakala.exe', "C:\\Users\\O'Brien\\x", 'C:\\a,b;c=d@e#f$g~h+[i]{j}'])
      expect(unsafeForCmd(s), s).toBe(false)
  })

  it('cmdArgs: every word in quotes, a trailing backslash cannot escape its quote', () => {
    expect(cmdArgs('C:\\npm\\claude.cmd', ['mcp', 'C:\\dir\\'])).toEqual(['/d', '/s', '/c', '""C:\\npm\\claude.cmd" "mcp" "C:\\dir\\\\""'])
    expect(cmdArgs('C:\\npm & co\\claude.cmd', ['mcp'])).toBeNull()
    expect(cmdArgs('C:\\npm\\claude.cmd', ['mcp', 'a"b'])).toBeNull()
  })

  it('a program that does not finish in time is ended with everything cmd.exe started', async () => {
    const w = makeWorld({ mode: 'hang' })
    w.env.PATH = dirname(cmdShim(join(w.dir, 'npm')))
    const status = await link(w, { timeoutMs: 1500 }).connect()
    expect(status).toMatchObject({ state: 'not-connected', errorCode: 'timeout' })
    // The stand-in ran under cmd.exe: ending only cmd.exe would have left it running.
    const [run] = runs(w)
    expect(run.exe.toLowerCase()).toBe(process.execPath.toLowerCase())
    await expect.poll(() => alive(run.pid)).toBe(false)
  })
})
