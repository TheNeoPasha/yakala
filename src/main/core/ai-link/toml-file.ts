/**
 * Codex's config.toml (shared by the ChatGPT desktop app, the Codex CLI and its IDE extension),
 * changed the way settings-file.ts changes JSON files, with one more rule: only the
 * [mcp_servers.yakala] table and its sub-tables ([mcp_servers.yakala.env] …) are ever written or
 * removed, and every other byte of the file stays as it was. TOML has no editing library that
 * keeps a file as written, so the tables are found in the text itself; smol-toml then checks the
 * file before and after: it has to be valid TOML, and the only difference may be our entry.
 *
 * Our entry can be changed only when it is written as table headers. One written another way (an
 * inline table, dotted keys) is still read for the state, but never edited: 'layout'.
 */
import { parse as parseToml } from 'smol-toml'
import { codexToml, MCP_SERVER_NAME, serverEntry, type BridgeTarget } from '../../../shared/ai-setup'
import { editSettingsFile, readSettingsText, type EditResult, type SettingsRead, type UnreadableReason } from './settings-file'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const TABLE = 'mcp_servers'

/** The document, or undefined when it is not valid TOML. */
function parseDoc(text: string): Record<string, unknown> | undefined {
  try {
    const doc: unknown = parseToml(text)
    return isRecord(doc) ? doc : undefined
  } catch {
    return undefined
  }
}

/** mcp_servers.yakala in config.toml (undefined when there is none). */
export async function readTomlEntry(file: string): Promise<SettingsRead> {
  const read = await readSettingsText(file)
  if (read.kind !== 'ok') return read
  const doc = parseDoc(read.text)
  if (!doc) return { kind: 'unreadable', reason: 'invalid' }
  const servers = doc[TABLE]
  if (servers !== undefined && !isRecord(servers)) return { kind: 'unreadable', reason: 'not-object' }
  return { kind: 'ok', entry: isRecord(servers) ? servers[MCP_SERVER_NAME] : undefined, stamp: read.stamp }
}

/* ---------------------------------------------------------------------------------- */
/* Finding the tables in the text                                                      */
/* ---------------------------------------------------------------------------------- */

/** One line of the file: where it starts and ends (its line break included), and what it is. */
interface Line {
  start: number
  end: number
  /** 'header': [table] or [[table]]; 'content': part of a key = value (also the inner lines of a value over several lines). */
  kind: 'header' | 'content' | 'blank' | 'comment'
  /** The table a header names, its keys unquoted; undefined when it cannot be read. */
  path?: string[]
}

const BARE_KEY = /^[A-Za-z0-9_-]+/

/** A TOML basic string's escapes undone (\" \\ \b \t \n \f \r \e \xHH \uXXXX \UXXXXXXXX). */
function unescapeBasic(body: string): string | undefined {
  let out = ''
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c !== '\\') {
      out += c
      continue
    }
    const e = body[++i]
    const simple: Record<string, string> = { '"': '"', '\\': '\\', b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\u001b' }
    if (e !== undefined && Object.hasOwn(simple, e)) out += simple[e]
    else if (e === 'x' || e === 'u' || e === 'U') {
      const digits = e === 'x' ? 2 : e === 'u' ? 4 : 8
      const hex = body.slice(i + 1, i + 1 + digits)
      if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== digits) return undefined
      out += String.fromCodePoint(Number.parseInt(hex, 16))
      i += digits
    } else return undefined
  }
  return out
}

/** The keys of a header's text after its opening bracket(s): `mcp_servers . "yakala" ]`; undefined when it cannot be read. */
function headerPath(text: string, array: boolean): string[] | undefined {
  const path: string[] = []
  let rest = text
  for (;;) {
    rest = rest.replace(/^[ \t]+/, '')
    let key: string | undefined
    if (rest.startsWith('"')) {
      const m = /^"((?:[^"\\\r\n]|\\.)*)"/.exec(rest)
      if (!m) return undefined
      key = unescapeBasic(m[1])
      rest = rest.slice(m[0].length)
    } else if (rest.startsWith("'")) {
      const m = /^'([^'\r\n]*)'/.exec(rest)
      if (!m) return undefined
      key = m[1]
      rest = rest.slice(m[0].length)
    } else {
      const m = BARE_KEY.exec(rest)
      if (!m) return undefined
      key = m[0]
      rest = rest.slice(m[0].length)
    }
    if (key === undefined) return undefined
    path.push(key)
    rest = rest.replace(/^[ \t]+/, '')
    if (rest.startsWith('.')) {
      rest = rest.slice(1)
      continue
    }
    const close = array ? ']]' : ']'
    if (!rest.startsWith(close)) return undefined
    rest = rest.slice(close.length).replace(/^[ \t]+/, '')
    return rest === '' || rest.startsWith('#') ? path : undefined
  }
}

/**
 * The file's lines and what each one is. A [ at the start of a line is a header only where a new
 * statement starts: not inside a multi-line string ("""…""", '''…''') or a value that goes on
 * over several lines (an array, an inline table).
 */
export function tomlLines(text: string): Line[] {
  const lines: Line[] = []
  let i = 0
  /** Inside a multi-line string: its quote; inside brackets of a value: how deep. */
  let multi: '"""' | "'''" | '' = ''
  let depth = 0
  while (i < text.length) {
    const start = i
    let end = text.indexOf('\n', i)
    end = end < 0 ? text.length : end + 1
    const line = text.slice(start, end)
    const body = line.replace(/\r?\n$/, '')
    const continues = multi !== '' || depth > 0
    let kind: Line['kind'] = 'content'
    let path: string[] | undefined
    const trimmed = body.trimStart()
    if (!continues && trimmed === '') kind = 'blank'
    else if (!continues && trimmed.startsWith('#')) kind = 'comment'
    else if (!continues && trimmed.startsWith('[')) {
      kind = 'header'
      const array = trimmed.startsWith('[[')
      path = headerPath(trimmed.slice(array ? 2 : 1), array)
    }
    if (kind === 'content') {
      // Follow the strings and brackets of this line to know whether the next one goes on with it.
      let j = 0
      while (j < body.length) {
        const c = body[j]
        if (multi) {
          if (multi === '"""' && c === '\\') {
            j += 2
            continue
          }
          if (body.startsWith(multi, j)) {
            // Up to two more quotes right before the closing ones belong to the string.
            let n = 0
            while (body[j + n] === multi[0]) n++
            j += n
            if (n >= 3) multi = ''
            continue
          }
          j++
          continue
        }
        if (c === '#') break
        if (body.startsWith('"""', j) || body.startsWith("'''", j)) {
          multi = body.startsWith('"""', j) ? '"""' : "'''"
          j += 3
          continue
        }
        if (c === '"' || c === "'") {
          // A string on one line: to its closing quote.
          j++
          while (j < body.length && body[j] !== c) j += c === '"' && body[j] === '\\' ? 2 : 1
          j++
          continue
        }
        if (c === '[' || c === '{') depth++
        else if ((c === ']' || c === '}') && depth > 0) depth--
        j++
      }
    }
    lines.push({ start, end, kind, path })
    i = end
  }
  return lines
}

const ours = (path: string[] | undefined): boolean => !!path && path.length >= 2 && path[0] === TABLE && path[1] === MCP_SERVER_NAME

/**
 * Where our tables are: from a header of ours to the last line of content before a table that is
 * not ours ([mcp_servers.yakala] and the [mcp_servers.yakala.env] right after it are one stretch).
 * Comments and blank lines after that belong to whatever comes next and stay.
 */
function ourBlocks(lines: Line[]): Array<{ start: number; end: number }> {
  const blocks: Array<{ start: number; end: number }> = []
  for (let k = 0; k < lines.length; k++) {
    if (lines[k].kind !== 'header' || !ours(lines[k].path)) continue
    let last = k
    let n = k + 1
    for (; n < lines.length; n++) {
      if (lines[n].kind === 'header' && !ours(lines[n].path)) break
      if (lines[n].kind === 'header' || lines[n].kind === 'content') last = n
    }
    blocks.push({ start: lines[k].start, end: lines[last].end })
    k = n - 1
  }
  return blocks
}

/** The document without our entry, for comparing (an mcp_servers left empty counts as none). */
function withoutOurs(doc: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = structuredClone(doc)
  const servers = copy[TABLE]
  if (isRecord(servers)) {
    delete servers[MCP_SERVER_NAME]
    if (!Object.keys(servers).length) delete copy[TABLE]
  }
  return copy
}

const same = (a: unknown, b: unknown): boolean => {
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

/**
 * config.toml's text with our entry set to this install's (removed when `target` is undefined), or
 * why it cannot be changed. Pure: tests feed it any text.
 *  - Replaced where it was (its first table; any other table of it goes).
 *  - Added at the end, after one blank line; when the file has no final newline, it still has none.
 *  - Removed: its tables and nothing else. At the end of the file the blank line before it goes
 *    too, so that adding and then removing it gives back the file as it was.
 */
export function editTomlText(text: string, target: BridgeTarget | undefined): { ok: true; text: string } | { ok: false; reason: UnreadableReason | 'layout' } {
  const before = text.trim() ? parseDoc(text) : {}
  if (!before) return { ok: false, reason: 'invalid' }
  const servers = before[TABLE]
  if (servers !== undefined && !isRecord(servers)) return { ok: false, reason: 'not-object' }
  const present = isRecord(servers) && Object.hasOwn(servers, MCP_SERVER_NAME)
  if (!target && !present) return { ok: true, text }
  const eol = /\r\n/.test(text) ? '\r\n' : '\n'
  const blocks = ourBlocks(tomlLines(text))
  // An entry that is not written as tables (inline, dotted keys) is never touched.
  if (present && !blocks.length) return { ok: false, reason: 'layout' }
  const finalNewline = text === '' || /\n$/.test(text)
  const block = target ? codexToml(target, eol) : ''

  let next: string
  if (!blocks.length) {
    // Added: at the end, after a blank line; a file without a final newline keeps having none.
    next = text === '' ? block : `${finalNewline ? text : text + eol}${eol}${finalNewline ? block : block.slice(0, -eol.length)}`
  } else {
    next = ''
    let at = 0
    blocks.forEach((b, k) => {
      let head = text.slice(at, b.start)
      const atEnd = b.end >= text.length
      let piece = k === 0 && target ? block : ''
      if (atEnd) {
        const hadNewline = /\n$/.test(text)
        if (!piece) {
          // Removed from the end: the blank line before it goes with it, and the file ends as it did.
          if (head.endsWith(eol + eol)) head = head.slice(0, -eol.length)
          if (!hadNewline && head.endsWith(eol)) head = head.slice(0, -eol.length)
        } else if (!hadNewline) piece = piece.slice(0, -eol.length)
      }
      next += head + piece
      at = b.end
    })
    next += text.slice(at)
  }
  // smol-toml reads the result: valid, our entry exactly as meant, and everything else unchanged.
  const after = parseDoc(next)
  if (!after || !same(withoutOurs(after), withoutOurs(before))) return { ok: false, reason: 'layout' }
  const entry = isRecord(after[TABLE]) ? (after[TABLE] as Record<string, unknown>)[MCP_SERVER_NAME] : undefined
  if (target ? !same(entry, serverEntry(target)) : entry !== undefined) return { ok: false, reason: 'layout' }
  return { ok: true, text: next }
}

/** Sets (or, without a target, removes) our table in config.toml. */
export function writeTomlEntry(file: string, target: BridgeTarget | undefined, opts: { create: boolean }): Promise<EditResult> {
  return editSettingsFile(file, (text) => editTomlText(text, target), opts)
}
