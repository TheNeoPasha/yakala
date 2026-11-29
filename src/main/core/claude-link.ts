/**
 * The Claude Code adapter of the AI connection (Settings › Bağlantılar › Yapay zekâ bağlantısı,
 * src/main/core/ai-link): tells whether Claude Code on this computer knows this install's MCP
 * bridge (mcp/yakala-mcp.mjs), and registers or removes it. The other AI apps have adapters of
 * their own in ai-link; every MCP client can also use the manual setup.
 *
 * Claude Code keeps its user-wide MCP servers in ".claude.json" in its config folder (the folder
 * in CLAUDE_CONFIG_DIR when that is set, else the user's home folder), as mcpServers.<name>. The
 * same file holds the user's projects, history and sign-in state, and every running Claude Code
 * session rewrites it. So this module never writes it: it READS mcpServers.yakala to tell the
 * status and leaves every change to Claude Code's own program ("claude mcp add" / "claude mcp
 * remove"). The history makes the file grow to tens, for some users hundreds, of megabytes: it is
 * read chunk by chunk, and nothing but mcpServers.yakala is kept from it.
 *
 * Pure Node (no electron): the environment, the home folder and this install's paths are passed
 * in. Nothing a renderer sends reaches this module: its three calls take no arguments.
 */
import { spawn as nodeSpawn } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { BRIDGE_ENV_NAME, BRIDGE_ENV_VALUE, type BridgeTarget } from '../../shared/ai-setup'
import type { Logger } from '../contracts'
import { canRun, CLI_TIMEOUT_MS, firstLine, runCli, type CliProgram, type CliRun, type RunDeps } from './ai-link/cli'
import { envVar, pathFolders, samePath, sleep } from './ai-link/system'

/** The name Claude Code knows the bridge by. */
const NAME = 'yakala'
/** How much of .claude.json is read and looked at in one go: the main process is never busy for longer. */
const CHUNK_BYTES = 1024 * 1024
/** mcpServers.yakala is a few hundred bytes. One over this is not kept: it counts as an entry of another install. */
const MAX_ENTRY_BYTES = 1024 * 1024
/** "mcpServers" with every letter written as \uXXXX is 60 bytes: a longer key cannot be it. */
const MAX_KEY_BYTES = 64
/** How often the configuration is read when it was locked or changed while it was read. */
const READ_TRIES = 3
const READ_RETRY_MS = 40

/**
 * Whether Claude Code on this computer knows this Yakala:
 *   'unavailable'    not an installed build (development run): there is no shipped MCP bridge to point Claude Code at
 *   'no-cli'         Claude Code was not found on this computer
 *   'not-connected'  Claude Code has no "yakala" entry
 *   'connected'      its "yakala" entry starts this install's bridge: this Yakala.exe with this
 *                    script and ELECTRON_RUN_AS_NODE=1 (what "claude mcp add … -e" writes)
 *   'other-install'  its "yakala" entry starts something else: another copy of Yakala, or this one
 *                    without ELECTRON_RUN_AS_NODE=1, which opens Yakala's window instead (`incomplete`)
 */
export type ClaudeCodeState = 'unavailable' | 'no-cli' | 'not-connected' | 'connected' | 'other-install'

/**
 * The adapter's own reasons why connecting / disconnecting did not work (a subset of AiLinkFailure):
 *   'unavailable'  not an installed build
 *   'no-cli'       Claude Code was not found
 *   'unsafe-path'  Claude Code is a .cmd file and a path has a character cmd.exe would interpret
 *   'start-failed' Claude Code could not be started
 *   'timeout'      Claude Code did not finish in time
 *   'cli-failed'   Claude Code ended with an error and said nothing
 *   'not-applied'  Claude Code reported success, but its configuration did not change
 */
export type ClaudeCodeFailure = 'unavailable' | 'no-cli' | 'unsafe-path' | 'start-failed' | 'timeout' | 'cli-failed' | 'not-applied'

export interface ClaudeCodeStatus {
  state: ClaudeCodeState
  /**
   * The command line that connects this install by hand, with its real paths, for a terminal ('' when
   * unavailable). When another install's entry has the name (`replaces`), two lines: the old entry
   * is removed first, as Claude Code refuses to add a name that is taken.
   */
  command: string
  /** `command` removes another install's "yakala" entry before it adds this one. */
  replaces?: boolean
  /**
   * With 'other-install': the entry starts this install's Yakala.exe and script, but without
   * ELECTRON_RUN_AS_NODE=1 (added by hand without -e). It belongs to no other install; it is
   * incomplete, and connecting again writes it anew.
   */
  incomplete?: true
  /** The Claude Code program that was found. */
  cliPath?: string
  /**
   * Only after a connect / disconnect that did not work: the short reason in English. Either one
   * of the adapter's own (then `errorCode` names it) or the first line of what Claude Code printed.
   */
  error?: string
  /** `error` as one of the adapter's own reasons, so the UI can say it in its language. */
  errorCode?: ClaudeCodeFailure
}

export type ClaudeCli = CliProgram

export interface ClaudeLinkDeps {
  /** null in a development run: nothing is shipped there that Claude Code could be pointed at. */
  target: BridgeTarget | null
  /** The app's environment: where Claude Code is looked for, and what its program inherits (CLAUDE_CONFIG_DIR). */
  env: NodeJS.ProcessEnv
  /** The user's home folder (%USERPROFILE%). */
  homeDir: string
  log?: Logger
  spawn?: typeof nodeSpawn
  /** For tests: how long one run of the program may take (default 20 s). */
  timeoutMs?: number
}

export interface ClaudeLink {
  /** Never starts anything: looks for the program and reads the configuration. */
  status(): Promise<ClaudeCodeStatus>
  connect(): Promise<ClaudeCodeStatus>
  disconnect(): Promise<ClaudeCodeStatus>
}

/* ---------------------------------------------------------------------------------- */
/* Finding Claude Code                                                                 */
/* ---------------------------------------------------------------------------------- */

/** When the file was last changed; undefined when there is no such file. */
async function fileTime(path: string): Promise<number | undefined> {
  try {
    const s = await stat(path)
    return s.isFile() ? s.mtimeMs : undefined
  } catch {
    return undefined
  }
}

async function subfolders(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)
  } catch {
    return []
  }
}

/** "2.1.34" against "2.1.330", number by number: as text they would sort the wrong way round. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.')
  const pb = b.split('.')
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = Number.parseInt(pa[i] ?? '0', 10)
    const nb = Number.parseInt(pb[i] ?? '0', 10)
    // A folder that is not named like a version loses against every real one.
    const diff = (Number.isNaN(na) ? -1 : na) - (Number.isNaN(nb) ? -1 : nb)
    if (diff) return diff
  }
  return 0
}

/**
 * Claude's desktop app carries its own Claude Code, never on PATH:
 *   %LOCALAPPDATA%\Claude-Data\<one folder>\claude-code\<version>\<hash>\claude.exe
 * and keeps older versions next to the current one. The highest version wins; of two files with
 * the same version, the newer one.
 */
async function desktopAppCli(localAppData: string): Promise<string | undefined> {
  const root = join(localAppData, 'Claude-Data')
  let best: { path: string; version: string; time: number } | undefined
  for (const folder of await subfolders(root)) {
    const versions = join(root, folder, 'claude-code')
    for (const version of await subfolders(versions)) {
      for (const hash of await subfolders(join(versions, version))) {
        const path = join(versions, version, hash, 'claude.exe')
        const time = await fileTime(path)
        if (time === undefined) continue
        if (!best || (compareVersions(version, best.version) || time - best.time) > 0) best = { path, version, time }
      }
    }
  }
  return best?.path
}

/**
 * Finds Claude Code's program by looking at files only: nothing is ever started to find out. It
 * is often not on PATH, so the places its installers use are looked at too, in this order: PATH,
 * the native installer's folder, the desktop app's own copy, npm's global folder.
 */
export async function findClaudeCli(env: NodeJS.ProcessEnv, homeDir: string): Promise<ClaudeCli | null> {
  const folders = pathFolders(env)
  // An .exe anywhere on PATH comes before a .cmd: it starts directly, without cmd.exe in between.
  for (const folder of folders) {
    const path = join(folder, 'claude.exe')
    if ((await fileTime(path)) !== undefined) return { path, kind: 'exe' }
  }
  for (const folder of folders) {
    const path = join(folder, 'claude.cmd')
    if ((await fileTime(path)) !== undefined) return { path, kind: 'cmd' }
  }
  if (!homeDir) return null
  const native = join(homeDir, '.local', 'bin', 'claude.exe')
  if ((await fileTime(native)) !== undefined) return { path: native, kind: 'exe' }
  const desktop = await desktopAppCli(envVar(env, 'LOCALAPPDATA') || join(homeDir, 'AppData', 'Local'))
  if (desktop) return { path: desktop, kind: 'exe' }
  const npm = join(envVar(env, 'APPDATA') || join(homeDir, 'AppData', 'Roaming'), 'npm', 'claude.cmd')
  if ((await fileTime(npm)) !== undefined) return { path: npm, kind: 'cmd' }
  return null
}

/* ---------------------------------------------------------------------------------- */
/* Reading what Claude Code knows                                                      */
/* ---------------------------------------------------------------------------------- */

/** Claude Code's own rule: the folder in CLAUDE_CONFIG_DIR when that is set, else the home folder. */
export function claudeConfigFile(env: NodeJS.ProcessEnv, homeDir: string): string {
  return join(envVar(env, 'CLAUDE_CONFIG_DIR') || homeDir, '.claude.json')
}

/**
 * What mcpServers.yakala starts: the only values of the file that ever leave the scanner (of its
 * env, only whether it holds ELECTRON_RUN_AS_NODE=1).
 */
export interface Registration {
  command?: string
  script?: string
  /** Its env sets ELECTRON_RUN_AS_NODE=1: without it, Yakala.exe opens its window instead of running the bridge. */
  asNode?: boolean
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** What the entry under the name starts; null when there is none. */
function registrationOf(entry: unknown): Registration | null {
  if (entry === undefined || entry === null) return null
  // Something is there under the name, even if it is not a program to start: Claude Code will
  // refuse to add a second one, so it counts as an entry (of "another install").
  if (!isRecord(entry)) return {}
  const args: unknown = entry['args']
  const first: unknown = Array.isArray(args) ? args[0] : undefined
  const env: unknown = entry['env']
  return {
    command: typeof entry['command'] === 'string' ? entry['command'] : undefined,
    script: typeof first === 'string' ? first : undefined,
    asNode: isRecord(env) && env[BRIDGE_ENV_NAME] === BRIDGE_ENV_VALUE
  }
}

// What the scanner expects next.
const START = 0 // the first bytes: a byte order mark, or the document's value
const VALUE = 1 // a value: the document's, after "key":, or after "," in a list
const FIRST_VALUE = 2 // right after "[": a value or "]"
const FIRST_KEY = 3 // right after "{": a key or "}"
const KEY = 4 // after "," in an object
const COLON = 5
const NEXT = 6 // after a value: "," or the end of its object or list
const END = 7 // after the document's value: white space only
const STRING = 8
const ESCAPE = 9 // right after "\" in a string
const HEX = 10 // the four digits of "\uXXXX"
const LITERAL = 11 // true, false or null
const MINUS = 12 // a number, after its "-"
const ZERO = 13 // a number that starts with "0"
const INTEGER = 14
const POINT = 15 // after the "." of a number
const FRACTION = 16
const EXPONENT = 17 // after the "e" of a number
const EXPONENT_SIGN = 18
const EXPONENT_DIGITS = 19
const BROKEN = 20 // not JSON: nothing more is looked at

const IN_OBJECT = 1
const IN_LIST = 2

const BYTE_ORDER_MARK = [0xef, 0xbb, 0xbf]
const LITERALS: Partial<Record<number, string>> = { 0x74: 'true', 0x66: 'false', 0x6e: 'null' }

const isSpace = (b: number): boolean => b === 0x20 || b === 0x0a || b === 0x0d || b === 0x09
const isDigit = (b: number): boolean => b >= 0x30 && b <= 0x39
const isHex = (b: number): boolean => isDigit(b) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66)
const isExponent = (b: number): boolean => b === 0x65 || b === 0x45
/** What may follow "\" besides "u": " \ / b f n r t. */
const isEscape = (b: number): boolean => b === 0x22 || b === 0x5c || b === 0x2f || b === 0x62 || b === 0x66 || b === 0x6e || b === 0x72 || b === 0x74

export interface RegistrationScanner {
  /** The next bytes of the file. false once they are not JSON: the rest need not be read. */
  write(chunk: Uint8Array): boolean
  /** After the last bytes: mcpServers.yakala, or null when there is none or the file was not JSON. */
  end(): Registration | null
}

/**
 * Takes mcpServers.yakala out of .claude.json while the file streams past: a file of any size
 * costs one chunk of memory, and nothing else of it (history, sign-in) is ever kept. It goes by
 * JSON.parse's rules, and is tested against it: a file that is not JSON from its first byte to its
 * last has no entry at all, and of two equal keys the last one counts.
 *
 * It reads bytes, not text: everything JSON is built of is ASCII, and in UTF-8 no byte of any other
 * letter is an ASCII one. Only the entry's own bytes are turned into text. It never says where or
 * why a text is not JSON, on purpose: that would quote the user's Claude configuration.
 */
export function registrationScanner(): RegistrationScanner {
  let mode = START
  /** Of the byte order mark or a literal: how many bytes were seen. Of "\u": how many digits are left. */
  let at = 0
  let literal = ''
  /** The objects and lists that are open, innermost last. */
  let stack = new Uint8Array(64)
  let depth = 0
  /** The string being read is a key (not a value), and one whose name matters (see nameKey). */
  let isKey = false
  let named = false
  let key = ''
  /** The document's key being read is "mcpServers"; its value (an object) is open; its key "yakala". */
  let atServers = false
  let inServers = false
  let atEntry = false
  /** While mcpServers.yakala is read: a copy of its bytes, unless it is too long to keep. */
  let reading = false
  let parts: Buffer[] = []
  let size = 0
  let oversize = false
  let entry: Registration | null = null

  const broken = (): false => {
    mode = BROKEN
    return false
  }

  /** A key that matters has been read: is it "mcpServers" (in the document) or "yakala" (in mcpServers)? */
  const nameKey = (): void => {
    let name = ''
    // Only ASCII spells those names (a byte above 0x7f belongs to another letter), and the
    // escapes are undone the way JSON.parse undoes them: a letter written as \uXXXX is that letter.
    if (key.length <= MAX_KEY_BYTES && !/[^\x20-\x7e]/.test(key)) {
      try {
        name = JSON.parse(`"${key}"`) as string
      } catch {
        name = ''
      }
    }
    if (depth === 1) {
      atServers = name === 'mcpServers'
      // Of two "mcpServers" the last one counts: it replaces whatever the first one held.
      if (atServers) entry = null
    } else atEntry = name === NAME
  }

  const open = (type: number): void => {
    // The value of the document's "mcpServers" is the object the entry is in.
    if (type === IN_OBJECT && depth === 1 && atServers) inServers = true
    if (depth === stack.length) {
      const bigger = new Uint8Array(depth * 2)
      bigger.set(stack)
      stack = bigger
    }
    stack[depth++] = type
  }

  const close = (type: number): boolean => {
    if (depth === 0 || stack[depth - 1] !== type) return false
    depth--
    if (depth === 1) inServers = false
    return true
  }

  const write = (chunk: Uint8Array): boolean => {
    if (mode === BROKEN) return false
    const n = chunk.length
    let i = 0
    // Where the entry's bytes in this chunk begin.
    let from = 0
    const keep = (to: number): void => {
      if (oversize) return
      if (size + to - from > MAX_ENTRY_BYTES) {
        oversize = true
        parts = []
        return
      }
      // A copy: the chunk itself is not held on to.
      parts.push(Buffer.from(chunk.subarray(from, to)))
      size += to - from
    }
    const addToKey = (start: number, to: number): void => {
      for (let k = start; k < to && key.length <= MAX_KEY_BYTES; k++) key += String.fromCharCode(chunk[k])
    }
    /** A value ended right before `to`: its object or list goes on, or the document is complete. */
    const ended = (to: number): void => {
      if (reading && depth === 2) {
        keep(to)
        reading = false
        let value: unknown = {}
        if (!oversize) {
          try {
            value = JSON.parse(Buffer.concat(parts).toString('utf8'))
          } catch {
            // Cannot happen (the bytes were read as JSON); if it did, it is still an entry.
          }
        }
        entry = registrationOf(value)
        parts = []
      }
      mode = depth === 0 ? END : NEXT
    }

    while (i < n) {
      const b = chunk[i]
      switch (mode) {
        case STRING: {
          // Most of the file: straight on to the next quote, backslash or (not allowed) control character.
          const start = i
          while (i < n) {
            const c = chunk[i]
            if (c === 0x22 || c === 0x5c || c < 0x20) break
            i++
          }
          if (named) addToKey(start, i)
          // At the end of the chunk the string simply goes on in the next one.
          if (i < n) {
            const c = chunk[i]
            if (c < 0x20) return broken()
            i++
            if (c === 0x5c) {
              // The escape stays in the key's text: nameKey undoes it.
              if (named) addToKey(i - 1, i)
              mode = ESCAPE
            } else if (!isKey) ended(i)
            else {
              if (named) nameKey()
              mode = COLON
            }
          }
          break
        }
        case ESCAPE:
          if (b === 0x75) {
            at = 4
            mode = HEX
          } else if (isEscape(b)) mode = STRING
          else return broken()
          if (named) addToKey(i, i + 1)
          i++
          break
        case HEX:
          if (!isHex(b)) return broken()
          if (named) addToKey(i, i + 1)
          i++
          if (--at === 0) mode = STRING
          break
        case START:
          // Some editors start a file with a byte order mark (EF BB BF): it is skipped, once.
          if (at === 0 && b !== BYTE_ORDER_MARK[0]) {
            mode = VALUE
            break
          }
          if (b !== BYTE_ORDER_MARK[at]) return broken()
          i++
          if (++at === BYTE_ORDER_MARK.length) {
            at = 0
            mode = VALUE
          }
          break
        case VALUE:
        case FIRST_VALUE:
          if (isSpace(b)) {
            i++
            break
          }
          if (b === 0x5d && mode === FIRST_VALUE) {
            close(IN_LIST)
            i++
            ended(i)
            break
          }
          if (mode === VALUE && depth === 2 && inServers && atEntry) {
            // mcpServers.yakala starts here.
            reading = true
            parts = []
            size = 0
            oversize = false
            from = i
          }
          i++
          if (b === 0x22) {
            isKey = false
            named = false
            mode = STRING
          } else if (b === 0x7b) {
            open(IN_OBJECT)
            mode = FIRST_KEY
          } else if (b === 0x5b) {
            open(IN_LIST)
            mode = FIRST_VALUE
          } else if (b === 0x2d) mode = MINUS
          else if (b === 0x30) mode = ZERO
          else if (isDigit(b)) mode = INTEGER
          else {
            const word = LITERALS[b]
            if (!word) return broken()
            literal = word
            at = 1
            mode = LITERAL
          }
          break
        case FIRST_KEY:
        case KEY:
          if (isSpace(b)) {
            i++
            break
          }
          if (b === 0x7d && mode === FIRST_KEY) {
            close(IN_OBJECT)
            i++
            ended(i)
            break
          }
          if (b !== 0x22) return broken()
          isKey = true
          // Only two keys can matter: the document's own, and those of its mcpServers.
          named = depth === 1 || (depth === 2 && inServers)
          key = ''
          mode = STRING
          i++
          break
        case COLON:
          if (isSpace(b)) {
            i++
            break
          }
          if (b !== 0x3a) return broken()
          mode = VALUE
          i++
          break
        case NEXT:
          if (isSpace(b)) {
            i++
            break
          }
          if (b === 0x2c) {
            mode = stack[depth - 1] === IN_OBJECT ? KEY : VALUE
            i++
            break
          }
          if ((b === 0x7d && close(IN_OBJECT)) || (b === 0x5d && close(IN_LIST))) {
            i++
            ended(i)
            break
          }
          return broken()
        case END:
          if (!isSpace(b)) return broken()
          i++
          break
        case LITERAL:
          if (b !== literal.charCodeAt(at)) return broken()
          i++
          if (++at === literal.length) ended(i)
          break
        case MINUS:
          if (!isDigit(b)) return broken()
          mode = b === 0x30 ? ZERO : INTEGER
          i++
          break
        case ZERO:
        case INTEGER:
        case FRACTION:
          if (isDigit(b) && mode !== ZERO) i++
          else if (b === 0x2e && mode !== FRACTION) {
            mode = POINT
            i++
          } else if (isExponent(b)) {
            mode = EXPONENT
            i++
          } else {
            // The number ended before this byte, which is then read again as what follows it.
            ended(i)
          }
          break
        case POINT:
          if (!isDigit(b)) return broken()
          mode = FRACTION
          i++
          break
        case EXPONENT:
          if (b === 0x2b || b === 0x2d) mode = EXPONENT_SIGN
          else if (isDigit(b)) mode = EXPONENT_DIGITS
          else return broken()
          i++
          break
        case EXPONENT_SIGN:
          if (!isDigit(b)) return broken()
          mode = EXPONENT_DIGITS
          i++
          break
        case EXPONENT_DIGITS:
          if (isDigit(b)) i++
          else ended(i)
          break
        default:
          return false
      }
    }
    // The entry goes on in the next chunk.
    if (reading) keep(n)
    return true
  }

  // Cut off, or a number as the whole document: JSON.parse would have thrown, or found no object.
  return { write, end: () => (mode === END ? entry : null) }
}

/** mcpServers.yakala of the file, read chunk by chunk; null when there is none. Throws when the file cannot be read. */
async function readRegistration(file: string): Promise<Registration | null> {
  const scanner = registrationScanner()
  for await (const chunk of createReadStream(file, { highWaterMark: CHUNK_BYTES })) {
    // Not JSON: the rest does not change that (leaving the loop closes the file).
    if (!scanner.write(chunk as Buffer)) return null
  }
  return scanner.end()
}

/** The size and times of a file as one text: when it is the same again, the file was not changed. undefined when there is no such file. */
async function stampOf(file: string): Promise<string | undefined> {
  try {
    const s = await stat(file)
    return s.isFile() ? `${s.size}:${s.mtimeMs}:${s.ctimeMs}` : undefined
  } catch {
    return undefined
  }
}

/* ---------------------------------------------------------------------------------- */
/* The commands                                                                        */
/* ---------------------------------------------------------------------------------- */

/**
 * `claude mcp add …` for this install. The name stands before -e (which takes several values, and
 * would take the name as one), and "--" ends Claude Code's own options: what follows is the
 * program to start and its argument.
 */
export function addArgs(target: BridgeTarget): string[] {
  return ['mcp', 'add', '--scope', 'user', NAME, '-e', 'ELECTRON_RUN_AS_NODE=1', '--', target.exe, target.script]
}

export const REMOVE_ARGS: readonly string[] = ['mcp', 'remove', NAME, '-s', 'user']

/**
 * The same registration as one line for a terminal, with this install's real paths. Double quotes
 * are enough: a Windows path cannot contain one.
 */
export function claudeCommandLine(target: BridgeTarget): string {
  // "--" in quotes: PowerShell drops a bare -- on its way into npm's claude.ps1 shim, so -e would take
  // the two paths as well. Quoted, it reaches Claude Code as -- from cmd.exe, PowerShell and the shim.
  const args = addArgs(target).slice(0, -2).map((a) => (a === '--' ? '"--"' : a))
  return ['claude', ...args, `"${target.exe}"`, `"${target.script}"`].join(' ')
}

/**
 * What connects this install by hand while another entry has the name: Claude Code refuses to add
 * a name that is taken, so the old entry is removed first. Two lines, not one joined with "&" or
 * ";": each shell joins commands its own way, and a terminal runs pasted lines one after the other.
 */
export function claudeReplaceCommand(target: BridgeTarget): string {
  return `${['claude', ...REMOVE_ARGS].join(' ')}\r\n${claudeCommandLine(target)}`
}

/** English, for the log and as a fallback: the UI has its own text for each (AiLinkFailure). */
const REASONS: Record<ClaudeCodeFailure, string> = {
  unavailable: 'Only an installed Yakala can be connected to an AI app',
  'no-cli': 'Claude Code was not found on this computer',
  'unsafe-path': 'A path has a character that cmd.exe would interpret; run the copied command in a terminal instead',
  'start-failed': 'Claude Code could not be started',
  timeout: 'Claude Code did not finish in time',
  'cli-failed': 'Claude Code ended with an error',
  'not-applied': 'Claude Code reported success, but its configuration did not change'
}

type Failure = Required<Pick<ClaudeCodeStatus, 'error'>> & Pick<ClaudeCodeStatus, 'errorCode'>

const own = (code: ClaudeCodeFailure): Failure => ({ error: REASONS[code], errorCode: code })

/** Why a run did not do what it was started for. Of the program's own words, the first line only. */
function failureOf(run: CliRun): Failure {
  if (run.failure) return own(run.failure)
  if (run.code === 0) return own('not-applied')
  const said = firstLine(run.output)
  return said ? { error: said } : own('cli-failed')
}

/* ---------------------------------------------------------------------------------- */
/* The connection                                                                      */
/* ---------------------------------------------------------------------------------- */

export function createClaudeLink(deps: ClaudeLinkDeps): ClaudeLink {
  const { target, env, homeDir, log } = deps
  const run: RunDeps = { env, spawn: deps.spawn ?? nodeSpawn, timeoutMs: deps.timeoutMs ?? CLI_TIMEOUT_MS }
  const command = target ? claudeCommandLine(target) : ''
  const configFile = claudeConfigFile(env, homeDir)

  let knownCli: ClaudeCli | null = null

  /**
   * Claude Code's program. The status is asked for every time the window gets the focus: as long
   * as the program found last time is still there, that costs one look at one file, not a search.
   */
  const findCli = async (): Promise<ClaudeCli | null> => {
    if (knownCli && (await fileTime(knownCli.path)) !== undefined) return knownCli
    knownCli = await findClaudeCli(env, homeDir)
    return knownCli
  }

  let parsed: { stamp: string; entry: Registration | null } | undefined

  /**
   * mcpServers.yakala as it is on disk. The file is read again only when its size or time
   * changed: it can be hundreds of megabytes. `fresh` skips that shortcut (Claude Code has just
   * been run).
   */
  const registration = async (fresh: boolean): Promise<Registration | null> => {
    for (let attempt = 1; ; attempt++) {
      const stamp = await stampOf(configFile)
      // Missing: nothing registered. Not remembered, it may be there next time.
      if (stamp === undefined) return null
      if (!fresh && parsed?.stamp === stamp) return parsed.entry
      let entry: Registration | null | undefined
      try {
        entry = await readRegistration(configFile)
      } catch {
        entry = undefined
      }
      // Every running Claude Code session rewrites this file. Read at that moment it can be locked, or
      // half old and half new: then it is read once more instead of reporting "not connected".
      const whole = entry !== undefined && (await stampOf(configFile)) === stamp
      if (whole || attempt === READ_TRIES) {
        if (entry === undefined) return null
        parsed = { stamp, entry }
        return entry
      }
      await sleep(READ_RETRY_MS)
    }
  }

  interface Look {
    status: ClaudeCodeStatus
    cli: ClaudeCli | null
    /** There is a "yakala" entry, whatever it starts. */
    registered: boolean
  }

  const look = async (fresh: boolean): Promise<Look> => {
    if (!target) return { status: { state: 'unavailable', command }, cli: null, registered: false }
    const [cli, entry] = await Promise.all([findCli(), registration(fresh)])
    const here =
      entry?.command !== undefined && entry.script !== undefined && samePath(entry.command, target.exe) && samePath(entry.script, target.script)
    // Connected only when it starts the bridge: this exe, this script, and the variable.
    const mine = here && entry?.asNode === true
    // "Connected" is what the file says, with or without the program: the copied command may have
    // been run in a terminal that knows a Claude Code this search does not find.
    const state: ClaudeCodeState = mine ? 'connected' : !cli ? 'no-cli' : entry ? 'other-install' : 'not-connected'
    const status: ClaudeCodeStatus = { state, command }
    // This install's exe and script without the variable: no other install's, but incomplete.
    if (here && !mine && state === 'other-install') status.incomplete = true
    // The name is taken by another install's entry (or a damaged one): a bare "mcp add" in a
    // terminal would be refused, so the command to copy removes that entry first.
    if (entry && !mine) {
      status.command = claudeReplaceCommand(target)
      status.replaces = true
    }
    if (cli) status.cliPath = cli.path
    return { status, cli, registered: entry !== null }
  }

  // One change at a time: a second click (or a second window) must not start "remove" while the
  // first one's "add" is still running.
  let last: Promise<unknown> = Promise.resolve()
  const oneAtATime = <T>(job: () => Promise<T>): Promise<T> => {
    const next = last.then(job, job)
    last = next.catch(() => undefined)
    return next
  }

  const report = (what: string, status: ClaudeCodeStatus): ClaudeCodeStatus => {
    if (status.error) log?.warn(`${what} did not work (${status.errorCode ?? 'claude said'}: ${status.error}); now ${status.state}`)
    else log?.info(`${what}: ${status.state}`)
    return status
  }

  const connect = (): Promise<ClaudeCodeStatus> =>
    oneAtATime(async () => {
      const before = await look(true)
      if (!target) return report('connect', { ...before.status, ...own('unavailable') })
      if (!before.cli) return report('connect', { ...before.status, ...own('no-cli') })
      // Nothing is started unless the "add" can run too: removing the old entry and then failing
      // to add this one would leave Claude with no connection at all.
      if (!canRun(before.cli, addArgs(target))) return report('connect', { ...before.status, ...own('unsafe-path') })
      log?.info(`connect: using ${before.cli.path}`)
      // Claude Code refuses a name that is taken: the entry of another install (or a damaged one)
      // goes first.
      let ran = before.registered ? await runCli(before.cli, REMOVE_ARGS, run) : undefined
      // A "remove" that Claude Code itself turned down is no reason to stop; a program that
      // cannot be run at all is.
      if (!ran?.failure) ran = await runCli(before.cli, addArgs(target), run)
      const after = await look(true)
      // What counts is what Claude Code knows now, not what the program said about itself.
      return report('connect', after.status.state === 'connected' ? after.status : { ...after.status, ...failureOf(ran) })
    })

  const disconnect = (): Promise<ClaudeCodeStatus> =>
    oneAtATime(async () => {
      const before = await look(true)
      if (!target) return report('disconnect', { ...before.status, ...own('unavailable') })
      // Without the program an entry cannot be removed; without an entry there is nothing to remove.
      if (!before.cli) return report('disconnect', before.registered ? { ...before.status, ...own('no-cli') } : before.status)
      log?.info(`disconnect: using ${before.cli.path}`)
      const ran = await runCli(before.cli, REMOVE_ARGS, run)
      const after = await look(true)
      // As with connect: gone is gone, whatever the program said.
      return report('disconnect', after.registered ? { ...after.status, ...failureOf(ran) } : after.status)
    })

  return { status: async () => (await look(false)).status, connect, disconnect }
}
