/**
 * R2-AI-NOENV (the second review of 1.0.5): an AI app's "yakala" entry that starts this install's
 * Yakala.exe and script, but without ELECTRON_RUN_AS_NODE=1 (added by hand, the variable missed),
 * opens Yakala's window instead of the bridge. Its row says the connection is incomplete
 * ('other-install' with `incomplete`: "Bağlantı eksik · yeniden bağla") instead of naming another
 * install, and Claude Code no longer calls such an entry "Bağlı". "Yeniden bağla" writes it anew.
 * What Claude Code's own "claude mcp add … -e ELECTRON_RUN_AS_NODE=1" writes stays connected.
 *
 * Every computer here is a temp folder: no real AI app's settings are read or written, and nothing
 * is started. Claude Code's program is an empty file found on PATH, and a stand-in for starting it
 * changes the temp .claude.json the way the real program does.
 */
import type { spawn as nodeSpawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterAll, describe, expect, it } from 'vitest'
import { createAiLink } from '../../src/main/core/ai-link'
import { addArgs, claudeCommandLine, claudeReplaceCommand, createClaudeLink, REMOVE_ARGS } from '../../src/main/core/claude-link'
import { serverEntry, tomlString, type BridgeTarget } from '../../src/shared/ai-setup'
import type { AiAppLink } from '../../src/shared/types'
import { dicts } from '../../src/renderer/src/i18n'
import { en } from '../../src/renderer/src/i18n/en'
import { tr } from '../../src/renderer/src/i18n/tr'
import { aiButtonLabel, aiButtons } from '../../src/renderer/src/lib/ai'

const ROOT = mkdtempSync(join(tmpdir(), 'yk-ai-noenv-'))
afterAll(() => rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))

let count = 0

interface World {
  home: string
  roaming: string
  /** Where the stand-in Claude Code program is (an empty claude.exe on PATH). */
  cliDir: string
  target: BridgeTarget
  env: NodeJS.ProcessEnv
}

/** A computer of its own: home, AppData, an install of Yakala, and Claude Code's program on PATH. */
function makeWorld(): World {
  const dir = join(ROOT, `w${++count}`)
  const home = join(dir, 'home')
  const local = join(home, 'AppData', 'Local')
  const roaming = join(home, 'AppData', 'Roaming')
  const cliDir = join(dir, 'claude')
  for (const d of [local, roaming, cliDir]) mkdirSync(d, { recursive: true })
  writeFileSync(join(cliDir, 'claude.exe'), '')
  const install = join(dir, 'Programs', 'yakala')
  const env: NodeJS.ProcessEnv = { PATH: cliDir, USERPROFILE: home, LOCALAPPDATA: local, APPDATA: roaming, SystemRoot: process.env.SystemRoot ?? 'C:\\Windows', TEMP: dir, TMP: dir }
  return { home, roaming, cliDir, target: { exe: join(install, 'Yakala.exe'), script: join(install, 'resources', 'mcp', 'yakala-mcp.mjs') }, env }
}

const writeJson = (file: string, value: unknown): void => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2))
}
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))

/** Fails the test if anything is started. */
const noSpawn = (() => {
  throw new Error('nothing may be started here')
}) as unknown as typeof nodeSpawn

/** No AI app's program runs on the fake computer. */
const noPrograms = async (): Promise<[]> => []

const link = (w: World, spawn: typeof nodeSpawn = noSpawn) => createAiLink({ target: w.target, env: w.env, homeDir: w.home, spawn, processes: noPrograms })
const row = async (w: World, id: AiAppLink['id']): Promise<AiAppLink | undefined> => (await link(w).status()).apps.find((a) => a.id === id)

/** This install's exe and script, with whatever env is given (none: no env at all). */
const bare = (t: BridgeTarget, env?: unknown): Record<string, unknown> => ({ command: t.exe, args: [t.script], ...(env === undefined ? {} : { env }) })

/** Env values that do not start the bridge. */
const NOT_AS_NODE: unknown[] = [undefined, {}, { OTHER: 'x' }, 'ELECTRON_RUN_AS_NODE=1']

describe('an entry for this install without ELECTRON_RUN_AS_NODE=1 is incomplete, not another install’s', () => {
  it('LM Studio and Cursor: the row says so and offers “Yeniden bağla”, which writes the entry anew', async () => {
    for (const [id, folder] of [
      ['lmstudio', '.lmstudio'],
      ['cursor', '.cursor']
    ] as const) {
      const w = makeWorld()
      const file = join(w.home, folder, 'mcp.json')
      for (const env of NOT_AS_NODE) {
        writeJson(file, { mcpServers: { yakala: bare(w.target, env), other: { command: 'x' } } })
        const status = await row(w, id)
        expect(status, `${id} ${JSON.stringify(env)}`).toEqual({ id, state: 'other-install', file, incomplete: true })
        expect(aiButtons(status as AiAppLink)).toEqual(['connect'])
        expect(aiButtonLabel(tr.settings.connections, 'connect', status as AiAppLink, null)).toBe('Yeniden bağla')
      }
      // "Yeniden bağla": the entry is written anew, with the variable; the other servers stay.
      expect(await link(w).connect(id)).toEqual({ id, state: 'connected', file })
      expect((readJson(file) as { mcpServers: Record<string, unknown> }).mcpServers).toMatchObject({ yakala: { command: w.target.exe, args: [w.target.script], env: { ELECTRON_RUN_AS_NODE: '1' } }, other: { command: 'x' } })
      // Removing it needs no yes either: it starts this install's Yakala.exe.
      writeJson(file, { mcpServers: { yakala: bare(w.target) } })
      expect(await link(w).disconnect(id)).toEqual({ id, state: 'not-connected', file })
    }
  })

  it('what the row says: its own words in both languages, not “another install”', () => {
    expect(tr.settings.connections.aiIncomplete).toBe('Bağlantı eksik · yeniden bağla')
    expect(en.settings.connections.aiIncomplete).toBe('Incomplete · reconnect')
    for (const d of Object.values(dicts)) {
      expect(d.settings.connections.aiIncomplete).not.toBe(d.settings.connections.aiStates['other-install'])
      expect(d.settings.connections.aiIncomplete).not.toBe(d.settings.connections.aiStates.connected)
    }
  })

  it('VS Code’s "servers" and Codex’s config.toml: the same', async () => {
    const w = makeWorld()
    const vscode = join(w.roaming, 'Code', 'User', 'mcp.json')
    writeJson(vscode, { servers: { yakala: { type: 'stdio', ...bare(w.target) } } })
    expect(await row(w, 'vscode')).toMatchObject({ state: 'other-install', incomplete: true })
    const toml = join(w.home, '.codex', 'config.toml')
    mkdirSync(dirname(toml), { recursive: true })
    writeFileSync(toml, `[mcp_servers.yakala]\ncommand = ${tomlString(w.target.exe)}\nargs = [${tomlString(w.target.script)}]\n`)
    expect(await row(w, 'codex')).toMatchObject({ state: 'other-install', incomplete: true })
    expect(await link(w).connect('codex')).toEqual({ id: 'codex', state: 'connected', file: toml })
  })

  it('another install’s entry, or this exe with another script, is still “another install”: no flag', async () => {
    const w = makeWorld()
    const file = join(w.home, '.lmstudio', 'mcp.json')
    const old: BridgeTarget = { exe: 'D:\\Eski\\Yakala\\Yakala.exe', script: 'D:\\Eski\\Yakala\\resources\\mcp\\yakala-mcp.mjs' }
    for (const entry of [serverEntry(old), bare(old), bare({ exe: w.target.exe, script: 'C:\\elsewhere\\yakala-mcp.mjs' }), { command: w.target.exe }, 'broken']) {
      writeJson(file, { mcpServers: { yakala: entry } })
      expect(await row(w, 'lmstudio'), JSON.stringify(entry)).toEqual({ id: 'lmstudio', state: 'other-install', file })
    }
    // The bridge itself: connected, no flag.
    writeJson(file, { mcpServers: { yakala: serverEntry(w.target) } })
    expect(await row(w, 'lmstudio')).toEqual({ id: 'lmstudio', state: 'connected', file })
  })
})

describe('Claude Code: "connected" needs ELECTRON_RUN_AS_NODE=1 too', () => {
  const config = (w: World): string => join(w.home, '.claude.json')
  /** What "claude mcp add --scope user yakala -e ELECTRON_RUN_AS_NODE=1 -- exe script" records. */
  const written = (t: BridgeTarget) => ({ type: 'stdio', command: t.exe, args: [t.script], env: { ELECTRON_RUN_AS_NODE: '1' } })

  it('its own "claude mcp add … -e" entry counts as connected, also with more variables beside it', async () => {
    const w = makeWorld()
    const cliPath = join(w.cliDir, 'claude.exe')
    writeJson(config(w), { numStartups: 3, mcpServers: { yakala: written(w.target) } })
    const l = createClaudeLink({ target: w.target, env: w.env, homeDir: w.home, spawn: noSpawn })
    expect(await l.status()).toEqual({ state: 'connected', command: claudeCommandLine(w.target), cliPath })
    writeJson(config(w), { mcpServers: { yakala: { ...written(w.target), env: { DEBUG: '1', ELECTRON_RUN_AS_NODE: '1' } } } })
    expect((await l.status()).state).toBe('connected')
  })

  it('without the variable: not “Bağlı” any more but incomplete, with “Yeniden bağla”; the copied command removes it first', async () => {
    const w = makeWorld()
    const cliPath = join(w.cliDir, 'claude.exe')
    const l = createClaudeLink({ target: w.target, env: w.env, homeDir: w.home, spawn: noSpawn })
    for (const env of NOT_AS_NODE) {
      writeJson(config(w), { mcpServers: { yakala: { type: 'stdio', ...bare(w.target, env) } } })
      expect(await l.status(), JSON.stringify(env)).toEqual({ state: 'other-install', command: claudeReplaceCommand(w.target), replaces: true, incomplete: true, cliPath })
    }
    // The row of the list: the same, and its button connects again.
    const status = (await link(w).status()).apps.find((a) => a.id === 'claude-code') as AiAppLink
    expect(status).toMatchObject({ id: 'claude-code', state: 'other-install', incomplete: true, replaces: true })
    expect(aiButtons(status)).toEqual(['connect'])
    expect(aiButtonLabel(tr.settings.connections, 'connect', status, null)).toBe('Yeniden bağla')
    // Another install's entry has no such flag.
    writeJson(config(w), { mcpServers: { yakala: written({ exe: 'D:\\Eski\\Yakala.exe', script: 'D:\\Eski\\resources\\mcp\\yakala-mcp.mjs' }) } })
    expect(await l.status()).toEqual({ state: 'other-install', command: claudeReplaceCommand(w.target), replaces: true, cliPath })
    // Without Claude Code's program it is not "connected" either: the command to copy replaces it.
    rmSync(cliPath)
    writeJson(config(w), { mcpServers: { yakala: bare(w.target) } })
    expect(await createClaudeLink({ target: w.target, env: w.env, homeDir: w.home, spawn: noSpawn }).status()).toEqual({
      state: 'no-cli',
      command: claudeReplaceCommand(w.target),
      replaces: true
    })
  })

  it('“Yeniden bağla”: Claude Code removes the incomplete entry and adds the bridge with -e; then it is connected', async () => {
    const w = makeWorld()
    const cliPath = join(w.cliDir, 'claude.exe')
    writeJson(config(w), { numStartups: 3, mcpServers: { github: { command: 'npx' }, yakala: bare(w.target) } })
    const claude = standInClaude(config(w))
    const l = createAiLink({ target: w.target, env: w.env, homeDir: w.home, spawn: claude.spawn, processes: noPrograms })
    expect(await l.connect('claude-code')).toEqual({ id: 'claude-code', state: 'connected', file: config(w), command: claudeCommandLine(w.target), cliPath })
    expect(claude.calls).toEqual([
      [cliPath, [...REMOVE_ARGS]],
      [cliPath, addArgs(w.target)]
    ])
    expect(readJson(config(w))).toEqual({ numStartups: 3, mcpServers: { github: { command: 'npx' }, yakala: written(w.target) } })
  })
})

/* ------------------------------------------------------------------------------------ */

/** A started program as runCli sees it: it ends at once with `code`. */
class EndedProcess extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  pid = 4242
  kill(): boolean {
    return true
  }
  unref(): void {}
}

/**
 * Starting Claude Code's program, as a stand-in: "mcp remove yakala -s user" and "mcp add --scope
 * user yakala -e K=V … -- exe script" change `file` the way the real program does. Nothing runs.
 */
function standInClaude(file: string) {
  const calls: Array<[string, string[]]> = []
  const spawn = ((program: string, args: string[]) => {
    calls.push([program, [...args]])
    const config = readJson(file) as { mcpServers?: Record<string, unknown> }
    const servers = (config.mcpServers ??= {})
    let code = 0
    if (args[1] === 'remove' && servers[args[2]] !== undefined) delete servers[args[2]]
    else if (args[1] === 'add') {
      const dd = args.indexOf('--')
      const env: Record<string, string> = {}
      for (let i = args.indexOf('-e') + 1; i > 0 && i < dd && !args[i].startsWith('-'); i++) env[args[i].slice(0, args[i].indexOf('='))] = args[i].slice(args[i].indexOf('=') + 1)
      if (servers[args[4]] !== undefined) code = 1
      else servers[args[4]] = { type: 'stdio', command: args[dd + 1], args: args.slice(dd + 2), env }
    } else code = 1
    writeFileSync(file, JSON.stringify(config, null, 2))
    const child = new EndedProcess()
    setImmediate(() => {
      child.exitCode = code
      child.stdout.end()
      child.stderr.end()
      child.emit('exit', code, null)
      child.emit('close', code, null)
    })
    return child
  }) as unknown as typeof nodeSpawn
  return { spawn, calls }
}
