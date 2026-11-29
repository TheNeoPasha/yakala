/**
 * The AI connection after the 1.0.5 review (src/main/core/ai-link): which Claude Desktop settings
 * file is the live one (AI-1), when a claude.exe is Claude Desktop (AI-3), the copy kept before the
 * first change (AI-4), hard-linked settings files (AI-5), and when an entry counts as connected
 * (AI-6). Every computer here is a temp folder, which programs run is a fake list, and nothing is
 * started: no real AI app's settings are read or written.
 */
import type { spawn as nodeSpawn } from 'node:child_process'
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createAiLink, type AiLinkDeps } from '../../src/main/core/ai-link'
import { claudeDesktopFolder, isClaudeDesktop } from '../../src/main/core/ai-link/apps'
import type { RunningProgram } from '../../src/main/core/ai-link/processes'
import { BACKUP_SUFFIX, editJsonText, editSettingsFile, writeJsonEntry } from '../../src/main/core/ai-link/settings-file'
import { writeTomlEntry } from '../../src/main/core/ai-link/toml-file'
import { codexToml, serverEntry, stdioEntry, tomlString, type BridgeTarget } from '../../src/shared/ai-setup'
import type { AiAppLink } from '../../src/shared/types'
import { tr } from '../../src/renderer/src/i18n/tr'
import { aiButtonLabel, aiButtons, aiStateText } from '../../src/renderer/src/lib/ai'

const ROOT = mkdtempSync(join(tmpdir(), 'yk-ai-review-'))
afterAll(() => rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))

let count = 0

interface World {
  home: string
  local: string
  roaming: string
  target: BridgeTarget
  env: NodeJS.ProcessEnv
}

/** A computer of its own: home, AppData, an empty PATH and an install of Yakala. */
function makeWorld(): World {
  const dir = join(ROOT, `w${++count}`)
  const home = join(dir, 'home')
  const local = join(home, 'AppData', 'Local')
  const roaming = join(home, 'AppData', 'Roaming')
  for (const d of [local, roaming]) mkdirSync(d, { recursive: true })
  const install = join(dir, 'Programs', 'yakala')
  const env: NodeJS.ProcessEnv = { PATH: '', USERPROFILE: home, LOCALAPPDATA: local, APPDATA: roaming, SystemRoot: process.env.SystemRoot ?? 'C:\\Windows', TEMP: dir, TMP: dir }
  return { home, local, roaming, target: { exe: join(install, 'Yakala.exe'), script: join(install, 'resources', 'mcp', 'yakala-mcp.mjs') }, env }
}

const freshDir = (): string => {
  const d = join(ROOT, `d${++count}`)
  mkdirSync(d, { recursive: true })
  return d
}

/** Fails the test if anything is started. */
const noSpawn = (() => {
  throw new Error('nothing may be started here')
}) as unknown as typeof nodeSpawn

/** Which programs run on the fake computer. */
const running =
  (list: RunningProgram[] | null = []): AiLinkDeps['processes'] =>
  async (names) =>
    list === null ? null : list.filter((p) => names.some((n) => n.toLowerCase() === p.name.toLowerCase()))

const link = (w: World, list: RunningProgram[] | null = []) => createAiLink({ target: w.target, env: w.env, homeDir: w.home, spawn: noSpawn, processes: running(list) })

const row = async (w: World, id: AiAppLink['id']): Promise<AiAppLink | undefined> => (await link(w).status()).apps.find((a) => a.id === id)

const writeJson = (file: string, value: unknown): void => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2))
}
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))

const CONFIG = 'claude_desktop_config.json'
const PRIVATE = ['Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude']

describe('Claude Desktop: the folder that holds its settings file is the one it reads (AI-1)', () => {
  it('an MSIX private folder without the file and the real %APPDATA%\\Claude file: the real one is read and changed, no private file is made', async () => {
    const w = makeWorld()
    // The packaged app's own newer files, but no settings file of its own.
    const privateDir = join(w.local, ...PRIVATE)
    mkdirSync(join(privateDir, 'logs'), { recursive: true })
    const classic = join(w.roaming, 'Claude')
    const file = join(classic, CONFIG)
    const original = { preferences: { menuBarEnabled: true }, mcpServers: { github: { command: 'npx' }, yakala: serverEntry(w.target) } }
    writeJson(file, original)
    expect(await claudeDesktopFolder({ env: w.env, homeDir: w.home })).toBe(classic)
    // The row tells what the file Claude reads says.
    expect(await row(w, 'claude-desktop')).toEqual({ id: 'claude-desktop', state: 'connected', file })
    const l = link(w)
    expect(await l.disconnect('claude-desktop')).toEqual({ id: 'claude-desktop', state: 'not-connected', file })
    expect(readJson(file)).toEqual({ preferences: { menuBarEnabled: true }, mcpServers: { github: { command: 'npx' } } })
    expect(await l.connect('claude-desktop')).toEqual({ id: 'claude-desktop', state: 'connected', file })
    expect(readJson(file)).toEqual(original)
    // The user's own file is the one changed, its copy next to it; nothing was made that would hide it.
    expect(readJson(file + BACKUP_SUFFIX)).toEqual(original)
    expect(existsSync(join(privateDir, CONFIG))).toBe(false)
  })

  it('a private folder that holds the file is the one: the packaged app opens it first', async () => {
    const w = makeWorld()
    const privateDir = join(w.local, ...PRIVATE)
    writeJson(join(privateDir, CONFIG), { preferences: {} })
    writeJson(join(w.roaming, 'Claude', CONFIG), { preferences: { old: true } })
    expect(await claudeDesktopFolder({ env: w.env, homeDir: w.home })).toBe(privateDir)
    // Even an empty one (the packaged app may leave a 0-byte file).
    writeFileSync(join(privateDir, CONFIG), '')
    expect(await claudeDesktopFolder({ env: w.env, homeDir: w.home })).toBe(privateDir)
    expect(await link(w).connect('claude-desktop')).toMatchObject({ state: 'connected', file: join(privateDir, CONFIG) })
    expect(readJson(join(w.roaming, 'Claude', CONFIG))).toEqual({ preferences: { old: true } })
  })

  it('no folder holds the file: it is created in the first place by the order, Claude-Data before the others', async () => {
    const w = makeWorld()
    const ctx = { env: w.env, homeDir: w.home }
    const classic = join(w.roaming, 'Claude')
    const privateDir = join(w.local, ...PRIVATE)
    mkdirSync(classic)
    mkdirSync(privateDir, { recursive: true })
    expect(await claudeDesktopFolder(ctx)).toBe(privateDir)
    const data = join(w.local, 'Claude-Data', 'claude_pzs8sxrjxfjjc')
    mkdirSync(data, { recursive: true })
    expect(await claudeDesktopFolder(ctx)).toBe(data)
    expect(await link(w).connect('claude-desktop')).toMatchObject({ state: 'connected', file: join(data, CONFIG) })
    expect(readJson(join(data, CONFIG))).toEqual({ mcpServers: { yakala: serverEntry(w.target) } })
    expect(readdirSync(classic)).toEqual([])
    expect(readdirSync(privateDir)).toEqual([])
  })

  it('Claude-Data: of several package folders the one with the file; Claude-Data itself when only it holds the file; a marked folder never', async () => {
    const w = makeWorld()
    const ctx = { env: w.env, homeDir: w.home }
    const data = join(w.local, 'Claude-Data')
    const older = join(data, 'claude_pzs8sxrjxfjjc')
    const newer = join(data, 'claude-beta_pzs8sxrjxfjjc')
    writeJson(join(older, CONFIG), { preferences: {} })
    mkdirSync(newer)
    const hour = Date.now() / 1000 - 3600
    utimesSync(older, hour, hour)
    expect(await claudeDesktopFolder(ctx)).toBe(older)
    // The data moved away from it: the mark says so.
    writeFileSync(join(older, '.user-data-left.claude_pzs8sxrjxfjjc'), '')
    expect(await claudeDesktopFolder(ctx)).toBe(newer)
    // The relocateUncUserData policy keeps the file in Claude-Data itself.
    writeJson(join(data, CONFIG), { preferences: {} })
    expect(await claudeDesktopFolder(ctx)).toBe(data)
  })

  it('a Claude-Data package folder without the file and a %APPDATA%\\Claude file it did not leave: the file that is there is read', async () => {
    const w = makeWorld()
    mkdirSync(join(w.local, 'Claude-Data', 'claude_pzs8sxrjxfjjc', 'claude-code'), { recursive: true })
    writeJson(join(w.roaming, 'Claude', CONFIG), { mcpServers: { other: { command: 'x' } } })
    expect(await claudeDesktopFolder({ env: w.env, homeDir: w.home })).toBe(join(w.roaming, 'Claude'))
  })
})

describe('Claude Desktop running: told by where claude.exe is installed (AI-3)', () => {
  const home = 'C:\\Users\\Kullanici'
  const desktop = [
    'C:\\Program Files\\WindowsApps\\Claude_6.28899.6.0_x64__pzs8sxrjxfjjc\\app\\Claude.exe',
    'C:\\Program Files\\WindowsApps\\AnthropicPBC.Claude_1.2.3.0_x64__8wekyb3d8bbwe\\app\\claude.exe',
    `${home}\\AppData\\Local\\AnthropicClaude\\app-0.14.10\\claude.exe`,
    `${home}\\AppData\\Local\\AnthropicClaude\\claude.exe`,
    `${home}\\AppData\\Local\\Programs\\Claude\\Claude.exe`,
    'C:\\Program Files\\Claude\\Claude.exe',
    `${home}\\scoop\\apps\\claude\\current\\claude.exe`,
    `${home}\\scoop\\apps\\claude\\7.37095.0\\claude.exe`,
    'C:\\ProgramData\\scoop\\apps\\claude\\current\\claude.exe',
    // A home folder named like one of Claude Code's places does not hide Claude Desktop's own installs.
    'C:\\Users\\npm\\AppData\\Local\\AnthropicClaude\\app-1.0.0\\claude.exe',
    'C:\\Users\\claude-code\\scoop\\apps\\claude\\current\\claude.exe'
  ]
  const code = [
    `${home}\\.local\\bin\\claude.exe`,
    `${home}\\.local\\share\\claude\\versions\\2.1.145\\claude.exe`,
    `${home}\\AppData\\Local\\Claude-Data\\claude_pzs8sxrjxfjjc\\claude-code\\2.1.330\\6f1e2d\\claude.exe`,
    `${home}\\.vscode\\extensions\\anthropic.claude-code-2.1.145-win32-x64\\resources\\native-binary\\claude.exe`,
    `${home}\\.vscode-insiders\\extensions\\anthropic.claude-code-2.1.145-win32-x64\\resources\\native-binary\\claude.exe`,
    `${home}\\.cursor\\extensions\\anthropic.claude-code-2.1.145-win32-x64\\resources\\native-binary\\claude.exe`,
    `${home}\\.windsurf\\extensions\\anthropic.claude-code-2.1.145-universal\\resources\\native-binary\\claude.exe`,
    `${home}\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`,
    `${home}\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe\\claude.exe`,
    `${home}\\scoop\\apps\\claude-code\\current\\claude.exe`,
    // A Scoop shim: the program it starts is listed with its own path.
    `${home}\\scoop\\shims\\claude.exe`
  ]

  it('Claude Desktop’s installs count, Claude Code’s claude.exe does not, and one that cannot be told counts', () => {
    for (const path of desktop) expect(isClaudeDesktop({ pid: 1, name: 'claude', path }), path).toBe(true)
    for (const path of code) expect(isClaudeDesktop({ pid: 1, name: 'claude', path }), path).toBe(false)
    expect(isClaudeDesktop({ pid: 1, name: 'claude' })).toBe(true)
    expect(isClaudeDesktop({ pid: 1, name: 'claude', path: 'D:\\Tools\\Claude\\claude.exe' })).toBe(true)
  })

  it('a Claude Code session in an editor does not stop the connection; Claude Desktop from Scoop does', async () => {
    const w = makeWorld()
    const file = join(w.roaming, 'Claude', CONFIG)
    writeJson(file, { preferences: {} })
    const extension = { pid: 10, name: 'claude', path: join(w.home, '.vscode', 'extensions', 'anthropic.claude-code-2.1.145-win32-x64', 'resources', 'native-binary', 'claude.exe') }
    const scoop = { pid: 11, name: 'Claude', path: join(w.home, 'scoop', 'apps', 'claude', 'current', 'claude.exe') }
    const before = readFileSync(file)
    for (const list of [[scoop], [extension, scoop]]) {
      expect(await link(w, list).connect('claude-desktop'), JSON.stringify(list)).toMatchObject({ state: 'not-connected', errorCode: 'app-running' })
      expect(readFileSync(file)).toEqual(before)
    }
    expect(await link(w, [extension]).connect('claude-desktop')).toEqual({ id: 'claude-desktop', state: 'connected', file })
    expect(await link(w, [extension, scoop]).disconnect('claude-desktop')).toMatchObject({ state: 'connected', errorCode: 'app-running' })
    expect(await link(w, [extension]).disconnect('claude-desktop')).toEqual({ id: 'claude-desktop', state: 'not-connected', file })
  })
})

describe('the copy kept before the first change is the text the change was made to (AI-4)', () => {
  const SPOT = { container: 'mcpServers', name: 'yakala' }
  const T: BridgeTarget = { exe: 'C:\\Programs\\yakala\\Yakala.exe', script: 'C:\\Programs\\yakala\\resources\\mcp\\yakala-mcp.mjs' }
  const ORIGINAL = '{\n  "mcpServers": {\n    "github": { "command": "npx" }\n  }\n}\n'
  const FINISHED = '{\n  "mcpServers": {\n    "github": { "command": "npx" },\n    "fetch": { "command": "uvx" }\n  }\n}\n'

  it('a file the app was writing while Yakala read it: no copy of the half-written text; the next change keeps the finished one', async () => {
    const file = join(freshDir(), 'mcp.json')
    writeFileSync(file, ORIGINAL)
    let calls = 0
    // The app saves without a temporary file: it has written half of its new text when Yakala's edit is ready.
    const result = await editSettingsFile(
      file,
      (text) => {
        if (++calls === 1) writeFileSync(file, FINISHED.slice(0, 40))
        return editJsonText(text, SPOT, serverEntry(T))
      },
      { create: true }
    )
    expect(result).toEqual({ ok: false, reason: 'unreadable', detail: 'invalid' })
    expect(existsSync(file + BACKUP_SUFFIX)).toBe(false)
    // The app has finished; the next click changes the finished file and keeps a copy of it.
    writeFileSync(file, FINISHED)
    expect(await writeJsonEntry({ file, ...SPOT }, serverEntry(T), { create: true })).toEqual({ ok: true, changed: true })
    expect(readFileSync(file + BACKUP_SUFFIX, 'utf8')).toBe(FINISHED)
  })

  it('a file that keeps changing is not written, and no copy is left', async () => {
    const dir = freshDir()
    const file = join(dir, 'mcp.json')
    writeFileSync(file, ORIGINAL)
    let calls = 0
    const result = await editSettingsFile(
      file,
      (text) => {
        writeFileSync(file, `${ORIGINAL}${' '.repeat(++calls)}`)
        return editJsonText(text, SPOT, serverEntry(T))
      },
      { create: true }
    )
    expect(result).toEqual({ ok: false, reason: 'write-failed', detail: 'the file kept changing' })
    expect(readdirSync(dir)).toEqual(['mcp.json'])
  })

  it('the copy is the very bytes the change was applied to (byte order mark and all); an earlier copy stays', async () => {
    const file = join(freshDir(), 'mcp.json')
    const bom = Buffer.from([0xef, 0xbb, 0xbf])
    writeFileSync(file, Buffer.concat([bom, Buffer.from(ORIGINAL.replace(/\n/g, '\r\n'))]))
    const saved = Buffer.concat([bom, Buffer.from(FINISHED.replace(/\n/g, '\r\n'))])
    let calls = 0
    // The app saved a whole new version while Yakala was editing: the edit starts over from it.
    const result = await editSettingsFile(
      file,
      (text) => {
        if (++calls === 1) writeFileSync(file, saved)
        return editJsonText(text, SPOT, serverEntry(T))
      },
      { create: true }
    )
    expect(result).toEqual({ ok: true, changed: true })
    expect(calls).toBe(2)
    expect(readFileSync(file + BACKUP_SUFFIX)).toEqual(saved)
    expect(JSON.parse(readFileSync(file, 'utf8').slice(1))).toMatchObject({ mcpServers: { fetch: { command: 'uvx' }, yakala: serverEntry(T) } })
    // A later change keeps the copy of the file as it was before Yakala first changed it.
    expect(await writeJsonEntry({ file, ...SPOT }, undefined, { create: true })).toEqual({ ok: true, changed: true })
    expect(readFileSync(file + BACKUP_SUFFIX)).toEqual(saved)
  })
})

describe('a hard-linked settings file stays linked (AI-5)', () => {
  const SPOT = { container: 'mcpServers', name: 'yakala' }
  const T: BridgeTarget = { exe: 'C:\\Programs\\yakala\\Yakala.exe', script: 'C:\\Programs\\yakala\\resources\\mcp\\yakala-mcp.mjs' }

  it('the file is written over in place: both names see each change, and they stay one file', async () => {
    const dir = freshDir()
    const dotfiles = join(dir, 'dotfiles', 'mcp.json')
    const original = '{\n  "mcpServers": {\n    "github": { "command": "npx" }\n  }\n}\n'
    mkdirSync(dirname(dotfiles))
    writeFileSync(dotfiles, original)
    const appFile = join(dir, '.cursor', 'mcp.json')
    mkdirSync(dirname(appFile))
    linkSync(dotfiles, appFile)
    expect(await writeJsonEntry({ file: appFile, ...SPOT }, stdioEntry(T), { create: true })).toEqual({ ok: true, changed: true })
    expect(statSync(appFile).nlink).toBe(2)
    expect(statSync(appFile).ino).toBe(statSync(dotfiles).ino)
    expect(JSON.parse(readFileSync(dotfiles, 'utf8'))).toEqual({ mcpServers: { github: { command: 'npx' }, yakala: stdioEntry(T) } })
    expect(readFileSync(appFile + BACKUP_SUFFIX, 'utf8')).toBe(original)
    // Removing makes the file shorter: it is cut to its new length, byte for byte the original again.
    expect(await writeJsonEntry({ file: appFile, ...SPOT }, undefined, { create: true })).toEqual({ ok: true, changed: true })
    expect(readFileSync(dotfiles, 'utf8')).toBe(original)
    expect(statSync(dotfiles).nlink).toBe(2)
    expect(readdirSync(dirname(appFile)).sort()).toEqual(['mcp.json', `mcp.json${BACKUP_SUFFIX}`])
    // Codex's config.toml goes the same way.
    const toml = join(dir, 'dotfiles', 'config.toml')
    writeFileSync(toml, 'model = "x"\n')
    linkSync(toml, join(dir, 'config.toml'))
    expect(await writeTomlEntry(join(dir, 'config.toml'), T, { create: true })).toEqual({ ok: true, changed: true })
    expect(readFileSync(toml, 'utf8')).toBe(`model = "x"\n\n${codexToml(T)}`)
    expect(statSync(toml).nlink).toBe(2)
  })

  it('a hard-linked file that cannot be written: write-failed, and both names keep the old text', async () => {
    const dir = freshDir()
    const dotfiles = join(dir, 'dot.json')
    const original = '{\n  "mcpServers": {}\n}\n'
    writeFileSync(dotfiles, original)
    const appFile = join(dir, 'mcp.json')
    linkSync(dotfiles, appFile)
    chmodSync(appFile, 0o444)
    try {
      expect(await writeJsonEntry({ file: appFile, ...SPOT }, serverEntry(T), { create: true })).toMatchObject({ ok: false, reason: 'write-failed' })
      expect(readFileSync(appFile, 'utf8')).toBe(original)
      expect(readFileSync(dotfiles, 'utf8')).toBe(original)
      expect(statSync(appFile).nlink).toBe(2)
    } finally {
      chmodSync(appFile, 0o666)
    }
  })

  it('a file with one name is still replaced in one step', async () => {
    const dir = freshDir()
    const file = join(dir, 'mcp.json')
    writeFileSync(file, '{}\n')
    const before = statSync(file).ino
    expect(await writeJsonEntry({ file, ...SPOT }, serverEntry(T), { create: true })).toEqual({ ok: true, changed: true })
    // A new file took its name (where the file system tells files apart by number).
    if (before) expect(statSync(file).ino).not.toBe(before)
    expect(statSync(file).nlink).toBe(1)
  })
})

describe('an entry counts as connected only when it starts the bridge (AI-6)', () => {
  const c = tr.settings.connections

  it('this install’s exe and script without ELECTRON_RUN_AS_NODE=1: not "Bağlı"; "Yeniden bağla" writes the entry anew', async () => {
    const w = makeWorld()
    const file = join(w.home, '.lmstudio', 'mcp.json')
    const bare = { command: w.target.exe, args: [w.target.script] }
    for (const env of [undefined, {}, { ELECTRON_RUN_AS_NODE: '0' }, { ELECTRON_RUN_AS_NODE: '' }, 'ELECTRON_RUN_AS_NODE=1', ['ELECTRON_RUN_AS_NODE=1']]) {
      writeJson(file, { mcpServers: { yakala: env === undefined ? bare : { ...bare, env } } })
      const status = await row(w, 'lmstudio')
      expect(status?.state, JSON.stringify(env)).toBe('other-install')
      // What the row shows: not "Bağlı", and the one button connects again.
      expect(aiStateText(c, status as AiAppLink)).not.toBe(c.aiStates.connected)
      expect(aiButtons(status as AiAppLink)).toEqual(['connect'])
      expect(aiButtonLabel(c, 'connect', status as AiAppLink, null)).toBe(c.aiReconnect)
    }
    writeJson(file, { mcpServers: { yakala: bare, other: { command: 'x' } } })
    expect(await link(w).connect('lmstudio')).toEqual({ id: 'lmstudio', state: 'connected', file })
    expect(readJson(file)).toEqual({ mcpServers: { yakala: serverEntry(w.target), other: { command: 'x' } } })
    // Removing one that starts this install's Yakala.exe needs no yes.
    writeJson(file, { mcpServers: { yakala: bare } })
    expect(await link(w).disconnect('lmstudio')).toEqual({ id: 'lmstudio', state: 'not-connected', file })
  })

  it('the variable is read the way each app keeps it: VS Code’s "servers", Codex’s [mcp_servers.yakala.env]', async () => {
    const w = makeWorld()
    const vscode = join(w.roaming, 'Code', 'User', 'mcp.json')
    writeJson(vscode, { servers: { yakala: { type: 'stdio', command: w.target.exe, args: [w.target.script] } } })
    expect((await row(w, 'vscode'))?.state).toBe('other-install')
    writeJson(vscode, { servers: { yakala: stdioEntry(w.target) } })
    expect((await row(w, 'vscode'))?.state).toBe('connected')
    const toml = join(w.home, '.codex', 'config.toml')
    mkdirSync(dirname(toml))
    writeFileSync(toml, `[mcp_servers.yakala]\ncommand = ${tomlString(w.target.exe)}\nargs = [${tomlString(w.target.script)}]\n`)
    expect((await row(w, 'codex'))?.state).toBe('other-install')
    expect(await link(w).connect('codex')).toEqual({ id: 'codex', state: 'connected', file: toml })
    expect(readFileSync(toml, 'utf8')).toBe(codexToml(w.target))
  })
})
