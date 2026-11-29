/**
 * The facts every AI app needs to start this install's MCP bridge (mcp/yakala-mcp.mjs), in the
 * forms the apps read: Settings › Bağlantılar shows them for manual setup, and the main process
 * writes the same entries into the apps' settings files (src/main/core/ai-link). Pure, so the
 * main process, the renderer and the browser-preview mock share one spelling.
 *
 * Every app starts the bridge the same way:
 *   command  <install>\Yakala.exe
 *   args     [<install>\resources\mcp\yakala-mcp.mjs]
 *   env      ELECTRON_RUN_AS_NODE=1   (without it Yakala.exe opens its window instead)
 * Clients do not expand %VARIABLES%, so the paths are always this install's real, absolute ones.
 */
import type { AiAppId } from './types'

/** The name every app knows the bridge by. */
export const MCP_SERVER_NAME = 'yakala'

/** The one variable the bridge needs: Yakala.exe runs the script as plain Node. */
export const BRIDGE_ENV_NAME = 'ELECTRON_RUN_AS_NODE'
export const BRIDGE_ENV_VALUE = '1'

/** The apps Settings can connect with one click, in the order the list shows them. */
export const AI_APP_IDS: readonly AiAppId[] = [
  'claude-code',
  'claude-desktop',
  'codex',
  'cursor',
  'vscode',
  'gemini',
  'copilot-cli',
  'lmstudio',
  'windsurf'
]

export const isAiAppId = (v: unknown): v is AiAppId => typeof v === 'string' && (AI_APP_IDS as readonly string[]).includes(v)

/** This install's bridge: what an app has to start. */
export interface BridgeTarget {
  /** Yakala.exe: with ELECTRON_RUN_AS_NODE=1 it runs the script as Node. */
  exe: string
  /** <install>\resources\mcp\yakala-mcp.mjs */
  script: string
}

/** The server entry most apps keep under "mcpServers" (Claude Desktop, Gemini CLI, LM Studio, Windsurf …). */
export function serverEntry(target: BridgeTarget): { command: string; args: string[]; env: Record<string, string> } {
  return { command: target.exe, args: [target.script], env: { [BRIDGE_ENV_NAME]: BRIDGE_ENV_VALUE } }
}

/** The same with "type": "stdio" first, for the apps whose format requires it (Cursor, VS Code). */
export function stdioEntry(target: BridgeTarget): { type: 'stdio'; command: string; args: string[]; env: Record<string, string> } {
  return { type: 'stdio', ...serverEntry(target) }
}

/** The ready-to-paste JSON: {"mcpServers":{"yakala":{…}}}, every backslash doubled as JSON writes it. */
export function mcpServersJson(target: BridgeTarget): string {
  return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: serverEntry(target) } }, null, 2)
}

/**
 * A TOML basic string ("…"): backslashes and quotes escaped, control characters as \uXXXX. A literal
 * string ('…') would keep the backslashes as they are, but cannot hold an apostrophe, and a user
 * folder can have one (C:\Users\O'Neil).
 */
export function tomlString(value: string): string {
  let out = '"'
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '\\') out += '\\\\'
    else if (ch === '"') out += '\\"'
    else if (code < 0x20 || code === 0x7f) out += `\\u${code.toString(16).padStart(4, '0').toUpperCase()}`
    else out += ch
  }
  return `${out}"`
}

/**
 * The Codex table (ChatGPT desktop app, Codex CLI and IDE extension share %USERPROFILE%\.codex\config.toml):
 *   [mcp_servers.yakala]
 *   command = "…"
 *   args = ["…"]
 *
 *   [mcp_servers.yakala.env]
 *   ELECTRON_RUN_AS_NODE = "1"
 * The same keys `codex mcp add` writes. `eol` is the file's line ending; the text ends with one.
 */
export function codexToml(target: BridgeTarget, eol = '\n'): string {
  return [
    `[mcp_servers.${MCP_SERVER_NAME}]`,
    `command = ${tomlString(target.exe)}`,
    `args = [${tomlString(target.script)}]`,
    '',
    `[mcp_servers.${MCP_SERVER_NAME}.env]`,
    `${BRIDGE_ENV_NAME} = ${tomlString(BRIDGE_ENV_VALUE)}`,
    ''
  ].join(eol)
}

/** Everything the manual setup panel offers to copy. */
export interface ManualSetup {
  /** {"mcpServers":{"yakala":{…}}} */
  json: string
  /** The Codex / ChatGPT desktop table for config.toml. */
  toml: string
  /** The plain fields of a form ("command", "argument", "environment variable"). */
  command: string
  argument: string
  env: string
}

export function manualSetup(target: BridgeTarget): ManualSetup {
  return {
    json: mcpServersJson(target),
    toml: codexToml(target),
    command: target.exe,
    argument: target.script,
    env: `${BRIDGE_ENV_NAME}=${BRIDGE_ENV_VALUE}`
  }
}
