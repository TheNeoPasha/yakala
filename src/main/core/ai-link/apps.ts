/**
 * What Yakala knows about each AI app it connects with one click: how to tell it is on this
 * computer (folders that exist, its program on PATH: never by starting it), where it keeps its
 * MCP servers, what our entry looks like there, and its own way of adding one, which comes first.
 * Facts and sources: docs/extension-protocol.md §7. Claude Code has an adapter of its own
 * (claude-link.ts); every app not listed here gets the manual setup in Settings.
 */
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { MCP_SERVER_NAME, BRIDGE_ENV_NAME, BRIDGE_ENV_VALUE, serverEntry, stdioEntry, type BridgeTarget } from '../../../shared/ai-setup'
import type { AiAppId } from '../../../shared/types'
import { findProgram, type CliProgram } from './cli'
import type { RunningProgram } from './processes'
import { appDataFolders, folderVar, isDirectory, isFile } from './system'

export interface AppContext {
  env: NodeJS.ProcessEnv
  /** The user's home folder (%USERPROFILE%). */
  homeDir: string
}

/** One app found on this computer: where its entry is, and how it is changed. */
export interface FoundApp {
  /** The settings file the app reads its MCP servers from. */
  file: string
  format: 'json' | 'toml'
  /** JSON: the object that holds the servers ("mcpServers", "servers"). */
  container?: 'mcpServers' | 'servers'
  /** JSON: our entry as the app wants it. */
  entry?: (target: BridgeTarget) => Record<string, unknown>
  /** The app's own program for adding and removing servers, when it has one and it was found. */
  cli?: CliProgram
  /** Its arguments to add this install (an entry of another install is removed first). */
  addArgs?: (target: BridgeTarget) => string[]
  /** Its arguments to remove our entry; none: the entry is removed from the file. */
  removeArgs?: readonly string[]
  /** An argument of addArgs holds double quotes (VS Code's JSON). */
  cliQuotes?: boolean
  /** The app rewrites its settings while it runs: nothing is written then, it has to be quit first. */
  quitFirst?: { names: readonly string[]; isApp: (p: RunningProgram) => boolean }
  /** The app reads its MCP servers when it starts: when it runs while it is connected, it has to be restarted. */
  restartIfRunning?: readonly string[]
}

export interface AppAdapter {
  id: Exclude<AiAppId, 'claude-code'>
  /** Cheap and read-only. undefined: not on this computer, so it is not listed and nothing is created for it. */
  find(ctx: AppContext): Promise<FoundApp | undefined>
}

/** How the bridge's variable is written on a command line: ELECTRON_RUN_AS_NODE=1. */
const ENV_ARG = `${BRIDGE_ENV_NAME}=${BRIDGE_ENV_VALUE}`

/** The folders in `dir` whose names match, newest first. */
async function subfolders(dir: string, name: RegExp): Promise<string[]> {
  try {
    const entries = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && name.test(e.name))
    const timed = await Promise.all(entries.map(async (e) => ({ name: e.name, time: await stat(join(dir, e.name)).then((s) => s.mtimeMs, () => 0) })))
    return timed.sort((a, b) => b.time - a.time).map((f) => f.name)
  } catch {
    return []
  }
}

/** A folder Claude Desktop left behind when its data moved elsewhere: ".user-data-left.<package>". */
async function movedAway(dir: string): Promise<boolean> {
  try {
    return (await readdir(dir)).some((name) => name.startsWith('.user-data-left.'))
  } catch {
    return false
  }
}

/** A package family name in Claude-Data: the package's name, "_" and the 13 characters of its publisher ("claude_pzs8sxrjxfjjc"). */
const PACKAGE_FOLDER = /^[a-z0-9.-]+_[a-z0-9]{13}$/i

const CLAUDE_DESKTOP_CONFIG = 'claude_desktop_config.json'

/**
 * The folder whose claude_desktop_config.json Claude Desktop really reads. It moved in 2026, and
 * older copies are left behind. The places, in this order:
 *  1. %LOCALAPPDATA%\Claude-Data\<package folder>\ — current MSIX installs (Windows 11 since an
 *     October 2026 update, Windows 10 21H2+ since v5.1231.0); of several, the newest first;
 *  2. %LOCALAPPDATA%\Claude-Data\ itself, when it holds the file (the relocateUncUserData policy);
 *  3. %LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Roaming\Claude\ (AnthropicPBC.Claude_<id> for
 *     the Microsoft Store build, which did not move) — MSIX before the move;
 *  4. %APPDATA%\Claude\ — the documented place and the old (non-MSIX) installs.
 * A folder that holds the ".user-data-left.*" mark (the data moved away from it) is skipped. Of
 * the rest, the first that holds the file is the one: an MSIX app opens its private copy (3) first
 * and the real %APPDATA% file only when there is none, so a new private file would hide the user's
 * own. Only when none holds it is the first of them the place where it is created.
 */
export async function claudeDesktopFolder(ctx: AppContext): Promise<string | undefined> {
  const { roaming, local } = appDataFolders(ctx.env, ctx.homeDir)
  const data = join(local, 'Claude-Data')
  const packages = join(local, 'Packages')
  const places = [
    ...(await subfolders(data, PACKAGE_FOLDER)).map((name) => join(data, name)),
    ...((await isFile(join(data, CLAUDE_DESKTOP_CONFIG))) ? [data] : []),
    ...(await subfolders(packages, /^(?:AnthropicPBC\.)?Claude_[a-z0-9]{13}$/i)).map((pkg) => join(packages, pkg, 'LocalCache', 'Roaming', 'Claude')),
    join(roaming, 'Claude')
  ]
  const live: string[] = []
  for (const dir of places) if ((await isDirectory(dir)) && !(await movedAway(dir))) live.push(dir)
  for (const dir of live) if (await isFile(join(dir, CLAUDE_DESKTOP_CONFIG))) return dir
  return live[0]
}

/** Claude Desktop's own installs: the MSIX package in WindowsApps, the classic installer's AnthropicClaude folder, a Claude folder in Programs or Program Files, Scoop's "claude" app. */
const CLAUDE_DESKTOP_PATH = /\\WindowsApps\\(?:AnthropicPBC\.)?Claude_[^\\]+\\|\\AnthropicClaude\\|\\(?:Programs|Program Files|Program Files \(x86\))\\Claude\\|\\scoop\\apps\\claude\\/i

/**
 * Claude Code's claude.exe has the same name: its native installer (.local), its copy in Claude
 * Desktop's data (claude-code), the editor extensions (anthropic.claude-code-…), npm, WinGet,
 * Scoop's "claude-code" app, and Scoop's shims (the program a shim starts is listed on its own).
 */
const CLAUDE_CODE_PATH = /\\\.local\\(?:bin|share\\claude)\\|\\claude-code\\|\\anthropic\.claude-code-[^\\]*\\|\\node_modules\\|\\npm\\|\\WinGet\\|\\scoop\\(?:apps\\claude-code|shims)\\/i

/** Whether a running claude.exe is Claude Desktop, by where it is installed. One whose path is unknown, or fits neither app, counts. */
export function isClaudeDesktop(p: RunningProgram): boolean {
  return !p.path || CLAUDE_DESKTOP_PATH.test(p.path) || !CLAUDE_CODE_PATH.test(p.path)
}

export const APP_ADAPTERS: readonly AppAdapter[] = [
  {
    id: 'claude-desktop',
    async find(ctx) {
      const dir = await claudeDesktopFolder(ctx)
      if (!dir) return undefined
      return {
        file: join(dir, CLAUDE_DESKTOP_CONFIG),
        format: 'json',
        container: 'mcpServers',
        entry: serverEntry,
        // Claude rewrites this file while it runs, and builds before v6.28899.2 dropped a server
        // added meanwhile: it has to be quit before Yakala writes. A claude.exe that is Claude Code
        // does not count; one that cannot be told does.
        quitFirst: { names: ['claude'], isApp: isClaudeDesktop }
      }
    }
  },
  {
    // The ChatGPT desktop app, the Codex CLI and the Codex IDE extension share one config.toml.
    id: 'codex',
    async find(ctx) {
      const home = folderVar(ctx.env, 'CODEX_HOME') || join(ctx.homeDir, '.codex')
      const { roaming, local } = appDataFolders(ctx.env, ctx.homeDir)
      const cli = await findProgram(ctx.env, { name: 'codex', extra: [join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'), join(roaming, 'npm', 'codex.cmd')] })
      if (!cli && !(await isDirectory(home))) return undefined
      return {
        file: join(home, 'config.toml'),
        format: 'toml',
        cli: cli ?? undefined,
        addArgs: (t) => ['mcp', 'add', MCP_SERVER_NAME, '--env', ENV_ARG, '--', t.exe, t.script],
        removeArgs: ['mcp', 'remove', MCP_SERVER_NAME]
      }
    }
  },
  {
    id: 'cursor',
    async find(ctx) {
      const dir = join(ctx.homeDir, '.cursor')
      if (!(await isDirectory(dir))) return undefined
      return { file: join(dir, 'mcp.json'), format: 'json', container: 'mcpServers', entry: stdioEntry, restartIfRunning: ['Cursor'] }
    }
  },
  {
    // VS Code with GitHub Copilot: `code --add-mcp` writes the user profile's mcp.json ("servers").
    id: 'vscode',
    async find(ctx) {
      const { roaming, local } = appDataFolders(ctx.env, ctx.homeDir)
      const user = join(roaming, 'Code', 'User')
      const programFiles = folderVar(ctx.env, 'ProgramFiles')
      // Only code.cmd, the editor's command-line shim: a code.exe on PATH would be the editor itself.
      const cli = await findProgram(ctx.env, {
        name: 'code',
        kinds: ['cmd'],
        extra: [join(local, 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd'), ...(programFiles ? [join(programFiles, 'Microsoft VS Code', 'bin', 'code.cmd')] : [])]
      })
      if (!cli && !(await isDirectory(user))) return undefined
      return {
        file: join(user, 'mcp.json'),
        format: 'json',
        container: 'servers',
        entry: stdioEntry,
        cli: cli ?? undefined,
        addArgs: (t) => ['--add-mcp', JSON.stringify({ name: MCP_SERVER_NAME, ...stdioEntry(t) })],
        cliQuotes: true
      }
    }
  },
  {
    id: 'gemini',
    async find(ctx) {
      const file = join(folderVar(ctx.env, 'GEMINI_CLI_HOME') || ctx.homeDir, '.gemini', 'settings.json')
      const cli = await findProgram(ctx.env, { name: 'gemini', extra: [join(appDataFolders(ctx.env, ctx.homeDir).roaming, 'npm', 'gemini.cmd')] })
      // Not the .gemini folder alone: Google Antigravity keeps its files there too.
      if (!cli && !(await isFile(file))) return undefined
      return {
        file,
        format: 'json',
        container: 'mcpServers',
        entry: serverEntry,
        cli: cli ?? undefined,
        // -e before -s: should -e take several values, the next option ends them (the default scope is the project's).
        addArgs: (t) => ['mcp', 'add', '-e', ENV_ARG, '-s', 'user', MCP_SERVER_NAME, t.exe, t.script],
        removeArgs: ['mcp', 'remove', '-s', 'user', MCP_SERVER_NAME]
      }
    }
  },
  {
    // GitHub Copilot CLI: found by its program only (VS Code's Copilot uses %USERPROFILE%\.copilot too).
    id: 'copilot-cli',
    async find(ctx) {
      const cli = await findProgram(ctx.env, { name: 'copilot', extra: [join(appDataFolders(ctx.env, ctx.homeDir).roaming, 'npm', 'copilot.cmd')] })
      if (!cli) return undefined
      return {
        file: join(folderVar(ctx.env, 'COPILOT_HOME') || join(ctx.homeDir, '.copilot'), 'mcp-config.json'),
        format: 'json',
        container: 'mcpServers',
        entry: (t) => ({ ...stdioEntry(t), tools: ['*'] }),
        cli,
        // A tool call may take a minute: Copilot CLI's own default is shorter.
        addArgs: (t) => ['mcp', 'add', MCP_SERVER_NAME, '--env', ENV_ARG, '--timeout', '600000', '--', t.exe, t.script],
        removeArgs: ['mcp', 'remove', MCP_SERVER_NAME]
      }
    }
  },
  {
    id: 'lmstudio',
    async find(ctx) {
      const dir = join(ctx.homeDir, '.lmstudio')
      if (!(await isDirectory(dir))) return undefined
      return { file: join(dir, 'mcp.json'), format: 'json', container: 'mcpServers', entry: serverEntry }
    }
  },
  {
    // Windsurf became Devin Desktop in June 2026; the old Windsurf file only where nothing newer is there.
    id: 'windsurf',
    async find(ctx) {
      const devin = join(appDataFolders(ctx.env, ctx.homeDir).roaming, 'devin')
      const legacy = join(ctx.homeDir, '.codeium', 'windsurf')
      const dir = (await isDirectory(devin)) ? devin : (await isDirectory(legacy)) ? legacy : undefined
      if (!dir) return undefined
      return { file: join(dir, 'mcp_config.json'), format: 'json', container: 'mcpServers', entry: serverEntry }
    }
  }
]
