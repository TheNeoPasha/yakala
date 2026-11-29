/**
 * Changing another app's settings file (src/main/core/ai-link/settings-file.ts and toml-file.ts):
 * only our entry changes, everything else of the file stays as it was (comments, order, formatting,
 * byte order mark, line endings, final newline), a file that cannot be read is never written, one
 * copy of the file is kept before the first change, and the file is replaced in one step. Every
 * file here lives in a temp folder of this test.
 */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { afterAll, describe, expect, it } from 'vitest'
import { codexToml, mcpServersJson, manualSetup, serverEntry, stdioEntry, tomlString, type BridgeTarget } from '../../src/shared/ai-setup'
import {
  BACKUP_SUFFIX,
  editJsonText,
  formattingOf,
  MAX_SETTINGS_BYTES,
  readJsonEntry,
  writeJsonEntry
} from '../../src/main/core/ai-link/settings-file'
import { editTomlText, readTomlEntry, tomlLines, writeTomlEntry } from '../../src/main/core/ai-link/toml-file'

const ROOT = mkdtempSync(join(tmpdir(), 'yk-ai-files-'))
afterAll(() => rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))

let dirs = 0
const freshDir = (): string => {
  const d = join(ROOT, `d${++dirs}`)
  mkdirSync(d, { recursive: true })
  return d
}

const T: BridgeTarget = {
  exe: 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\Yakala.exe',
  script: 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\resources\\mcp\\yakala-mcp.mjs'
}
const OLD: BridgeTarget = { exe: 'D:\\Eski\\Yakala\\Yakala.exe', script: 'D:\\Eski\\Yakala\\resources\\mcp\\yakala-mcp.mjs' }
const SPOT = { container: 'mcpServers', name: 'yakala' }

/** A settings file the way people and apps write them: comments, trailing commas, other servers and keys. */
const CURSOR_LIKE = `// Cursor's MCP servers
{
    /* the user's own */
    "mcpServers": {
        "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], }, // trailing comma
        "fetch": {
            "command": "uvx",
            "args": ["mcp-server-fetch"]
        }
    },
    "other": [1, 2, 3]
}
`

describe('the manual setup texts', () => {
  it('the JSON to paste: mcpServers.yakala with this install’s real paths, every backslash doubled', () => {
    const json = mcpServersJson(T)
    expect(JSON.parse(json)).toEqual({ mcpServers: { yakala: { command: T.exe, args: [T.script], env: { ELECTRON_RUN_AS_NODE: '1' } } } })
    expect(json).toContain('"command": "C:\\\\Users\\\\Kullanici\\\\AppData\\\\Local\\\\Programs\\\\yakala\\\\Yakala.exe"')
    expect(json).toContain('"ELECTRON_RUN_AS_NODE": "1"')
    // Nothing a client would have to expand.
    expect(json).not.toMatch(/%[A-Z]+%/)
  })

  it('the Codex TOML: basic strings (an apostrophe in a user folder is fine), the env as its own table', () => {
    const toml = codexToml(T)
    expect(toml).toBe(
      [
        '[mcp_servers.yakala]',
        'command = "C:\\\\Users\\\\Kullanici\\\\AppData\\\\Local\\\\Programs\\\\yakala\\\\Yakala.exe"',
        'args = ["C:\\\\Users\\\\Kullanici\\\\AppData\\\\Local\\\\Programs\\\\yakala\\\\resources\\\\mcp\\\\yakala-mcp.mjs"]',
        '',
        '[mcp_servers.yakala.env]',
        'ELECTRON_RUN_AS_NODE = "1"',
        ''
      ].join('\n')
    )
    expect(parseToml(toml)).toEqual({ mcp_servers: { yakala: { command: T.exe, args: [T.script], env: { ELECTRON_RUN_AS_NODE: '1' } } } })
    const odd = { exe: "C:\\Users\\O'Neil \"x\"\\Yakala.exe", script: 'C:\\Users\\Işık\\tab\there\\y.mjs' }
    expect(parseToml(codexToml(odd))).toEqual({ mcp_servers: { yakala: { command: odd.exe, args: [odd.script], env: { ELECTRON_RUN_AS_NODE: '1' } } } })
    expect(tomlString('a\\b"c\u0001')).toBe('"a\\\\b\\"c\\u0001"')
    expect(codexToml(T, '\r\n')).toBe(codexToml(T).replace(/\n/g, '\r\n'))
  })

  it('the plain fields: the command, the one argument and the variable', () => {
    expect(manualSetup(T)).toMatchObject({ command: T.exe, argument: T.script, env: 'ELECTRON_RUN_AS_NODE=1' })
    expect(stdioEntry(T)).toEqual({ type: 'stdio', ...serverEntry(T) })
  })
})

describe('JSON settings: only our entry changes', () => {
  it('adds the entry and keeps the comments, the other servers, the order and the formatting', () => {
    const r = editJsonText(CURSOR_LIKE, SPOT, stdioEntry(T))
    expect(r.ok).toBe(true)
    const text = (r as { text: string }).text
    // Everything that was there is still there, as it was written.
    for (const line of CURSOR_LIKE.split('\n').filter((l) => !/^\s*}\s*,?$/.test(l))) expect(text).toContain(line.trimEnd())
    expect(text.startsWith("// Cursor's MCP servers\n{\n    /* the user's own */")).toBe(true)
    expect(text.endsWith('}\n')).toBe(true)
    // In the file's own indentation (4 spaces).
    expect(text).toMatch(/\n {8}"yakala": \{\n {12}"type": "stdio",/)
    const errors: unknown[] = []
    expect(JSON.parse(text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/,(\s*[}\]])/g, '$1'))).toEqual({
      mcpServers: {
        github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] },
        fetch: { command: 'uvx', args: ['mcp-server-fetch'] },
        yakala: stdioEntry(T)
      },
      other: [1, 2, 3]
    })
    expect(errors).toEqual([])
  })

  it('removing it gives back the file it was added to, byte for byte, in every layout', () => {
    const layouts = [
      CURSOR_LIKE,
      '{\n  "mcpServers": {\n    "github": { "command": "npx" }\n  }\n}\n',
      // A comment on the line before ours stays on its line.
      '{\n  "mcpServers": {\n    "github": { "command": "npx" } // the GitHub one\n  }\n}\n',
      // A file that ends its properties with commas keeps doing so.
      '{\n  "mcpServers": {\n    "github": { "command": "npx" }, // the GitHub one\n  },\n}\n',
      '{\n  "mcpServers": {}\n}\n',
      '{"mcpServers": {"a": 1}}',
      '{\r\n\t"servers": {\r\n\t\t"a": {}\r\n\t}\r\n}'
    ]
    for (const text of layouts) {
      const spot = text.includes('"servers"') ? { container: 'servers', name: 'yakala' } : SPOT
      const added = editJsonText(text, spot, stdioEntry(T)) as { ok: boolean; text: string }
      expect(added.ok, text).toBe(true)
      // Every line that was there is still there, as it was written (the one before ours may get a
      // comma); only an empty {} or a one-line object gets ours inside it.
      for (const line of text.split(/\r?\n/)) if (!/\{\s*\}|^\{.*\}$/.test(line)) expect(added.text, text).toContain(line.replace(/ \/\/.*$/, ''))
      expect(editJsonText(added.text, spot, undefined), text).toEqual({ ok: true, text })
    }
  })

  it('a strict JSON file stays strict JSON: no comma is left before a closing bracket', () => {
    const strictJson = '{\n  "mcpServers": {\n    "a": { "command": "x" },\n    "yakala": { "command": "y" }\n  }\n}\n'
    const r = editJsonText(strictJson, SPOT, undefined) as { ok: boolean; text: string }
    expect(r).toEqual({ ok: true, text: '{\n  "mcpServers": {\n    "a": { "command": "x" }\n  }\n}\n' })
    expect(() => JSON.parse(r.text)).not.toThrow()
    // Our entry first: its lines go, the next one moves up.
    const first = '{\n  "mcpServers": {\n    "yakala": { "command": "y" }, // ours\n    "a": { "command": "x" }\n  }\n}\n'
    expect(editJsonText(first, SPOT, undefined)).toEqual({ ok: true, text: '{\n  "mcpServers": {\n    "a": { "command": "x" }\n  }\n}\n' })
  })

  it('the container stays even when our entry was its only one', () => {
    const only = editJsonText('{\n  "mcpServers": {\n    "yakala": { "command": "x" }\n  },\n  "x": 1\n}\n', SPOT, undefined) as { text: string }
    expect(only.text).toBe('{\n  "mcpServers": {},\n  "x": 1\n}\n')
    // With a comment inside, only our line goes.
    const commented = editJsonText('{\n  "mcpServers": {\n    // servers\n    "yakala": { "command": "x" }\n  }\n}\n', SPOT, undefined) as { text: string }
    expect(commented.text).toBe('{\n  "mcpServers": {\n    // servers\n  }\n}\n')
    // A container that was not there is added with our entry, and stays when it goes.
    const added = editJsonText('{\n  "other": true\n}\n', SPOT, serverEntry(T)) as { text: string }
    expect(JSON.parse(added.text)).toEqual({ other: true, mcpServers: { yakala: serverEntry(T) } })
    expect(editJsonText(added.text, SPOT, undefined)).toEqual({ ok: true, text: '{\n  "other": true,\n  "mcpServers": {}\n}\n' })
    // Nothing to remove: the text comes back as it is.
    expect(editJsonText(CURSOR_LIKE, SPOT, undefined)).toEqual({ ok: true, text: CURSOR_LIKE })
  })

  it('replaces another install’s entry in place, and only that', () => {
    const text = `{\r\n\t"servers": {\r\n\t\t"yakala": {"type": "stdio", "command": "${OLD.exe.replace(/\\/g, '\\\\')}", "args": [], "disabled": true},\r\n\t\t"other": {"command": "x"}\r\n\t},\r\n\t"inputs": []\r\n}`
    const r = editJsonText(text, { container: 'servers', name: 'yakala' }, stdioEntry(T)) as { ok: boolean; text: string }
    expect(r.ok).toBe(true)
    // Tabs and CRLF, and still no final newline.
    expect(r.text).not.toMatch(/[^\r]\n/)
    expect(r.text.endsWith('}')).toBe(true)
    expect(r.text).toContain('\t\t"other": {"command": "x"}\r\n')
    expect(JSON.parse(r.text)).toEqual({ servers: { yakala: stdioEntry(T), other: { command: 'x' } }, inputs: [] })
  })

  it('an empty file or one that is not there gets a document of its own', () => {
    expect(editJsonText('', SPOT, serverEntry(T))).toEqual({ ok: true, text: `${JSON.stringify({ mcpServers: { yakala: serverEntry(T) } }, null, 2)}\n` })
    expect(editJsonText('  \n', SPOT, serverEntry(T))).toEqual({ ok: true, text: `${JSON.stringify({ mcpServers: { yakala: serverEntry(T) } }, null, 2)}\n` })
    expect(editJsonText('{}', SPOT, serverEntry(T))).toMatchObject({ ok: true })
    expect(JSON.parse((editJsonText('{}', SPOT, serverEntry(T)) as { text: string }).text)).toEqual({ mcpServers: { yakala: serverEntry(T) } })
  })

  it('refuses what it cannot change safely: not JSON, not an object, a container that is not one, a name or container written twice', () => {
    const cases: Array<[string, string]> = [
      ['{"mcpServers": {', 'invalid'],
      ['{"a": 1 "b": 2}', 'invalid'],
      ['[1, 2]', 'not-object'],
      ['"x"', 'not-object'],
      ['// only a comment\n', 'not-object'],
      ['{"mcpServers": []}', 'not-object'],
      ['{"mcpServers": null}', 'not-object'],
      ['{"mcpServers": {}, "mcpServers": {}}', 'duplicate'],
      ['{"mcpServers": {"yakala": {}, "yakala": {}}}', 'duplicate']
    ]
    for (const [text, reason] of cases) expect(editJsonText(text, SPOT, serverEntry(T)), text).toEqual({ ok: false, reason })
  })

  it('formatting: the file’s indentation and line ending', () => {
    expect(formattingOf('{\n    "a": 1\n}')).toMatchObject({ insertSpaces: true, tabSize: 4, eol: '\n' })
    expect(formattingOf('{\r\n\t"a": 1\r\n}')).toMatchObject({ insertSpaces: false, eol: '\r\n' })
    expect(formattingOf('{"a":1}')).toMatchObject({ insertSpaces: true, tabSize: 2 })
  })
})

describe('JSON settings on disk', () => {
  it('writes atomically, keeps one copy of the file before the first change, and keeps the byte order mark', async () => {
    const dir = freshDir()
    const file = join(dir, 'mcp.json')
    const original = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(CURSOR_LIKE.replace(/\n/g, '\r\n'), 'utf8')])
    writeFileSync(file, original)
    expect(await writeJsonEntry({ file, ...SPOT }, stdioEntry(T), { create: true })).toEqual({ ok: true, changed: true })
    const after = readFileSync(file)
    expect(after.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]))
    expect(after.toString('utf8').slice(1)).not.toMatch(/[^\r]\n/)
    expect(readFileSync(file + BACKUP_SUFFIX)).toEqual(original)
    // No temporary file is left behind.
    expect(readdirSync(dir).sort()).toEqual(['mcp.json', `mcp.json${BACKUP_SUFFIX}`])
    expect(await readJsonEntry({ file, ...SPOT })).toMatchObject({ kind: 'ok', entry: stdioEntry(T) })
    // A second change keeps the first copy: it is the file as it was before Yakala changed it.
    expect(await writeJsonEntry({ file, ...SPOT }, undefined, { create: true })).toEqual({ ok: true, changed: true })
    expect(readFileSync(file + BACKUP_SUFFIX)).toEqual(original)
    expect(await readJsonEntry({ file, ...SPOT })).toMatchObject({ kind: 'ok', entry: undefined })
    // Nothing to change: the file is not even written.
    const before = statSync(file).mtimeMs
    utimesSync(file, new Date(before - 60_000), new Date(before - 60_000))
    const stamp = statSync(file).mtimeMs
    expect(await writeJsonEntry({ file, ...SPOT }, undefined, { create: true })).toEqual({ ok: true, changed: false })
    expect(statSync(file).mtimeMs).toBe(stamp)
  })

  it('creates the file and its folder only when it may (for an app that was found)', async () => {
    const dir = freshDir()
    const file = join(dir, 'new folder', 'mcp.json')
    expect(await writeJsonEntry({ file, ...SPOT }, serverEntry(T), { create: false })).toEqual({ ok: true, changed: false })
    expect(existsSync(join(dir, 'new folder'))).toBe(false)
    // Removing from a file that is not there creates nothing either.
    expect(await writeJsonEntry({ file, ...SPOT }, undefined, { create: true })).toEqual({ ok: true, changed: false })
    expect(existsSync(join(dir, 'new folder'))).toBe(false)
    expect(await writeJsonEntry({ file, ...SPOT }, serverEntry(T), { create: true })).toEqual({ ok: true, changed: true })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ mcpServers: { yakala: serverEntry(T) } })
    // A new file has no copy: there was nothing before it.
    expect(existsSync(file + BACKUP_SUFFIX)).toBe(false)
  })

  it('never writes a file it cannot read: not JSON, too big, not UTF-8, a folder; the file stays byte for byte', async () => {
    const dir = freshDir()
    const cases: Array<[string, Buffer | 'folder', string]> = [
      ['broken.json', Buffer.from('{"mcpServers": {"yakala": '), 'invalid'],
      ['big.json', Buffer.from(`{"x": "${'a'.repeat(MAX_SETTINGS_BYTES)}"}`), 'too-big'],
      ['latin1.json', Buffer.from([0x7b, 0x22, 0xfc, 0x22, 0x3a, 0x31, 0x7d]), 'invalid'],
      ['folder.json', 'folder', 'not-a-file']
    ]
    for (const [name, bytes, reason] of cases) {
      const file = join(dir, name)
      if (bytes === 'folder') mkdirSync(file)
      else writeFileSync(file, bytes)
      expect(await readJsonEntry({ file, ...SPOT }), name).toEqual({ kind: 'unreadable', reason })
      expect(await writeJsonEntry({ file, ...SPOT }, serverEntry(T), { create: true }), name).toEqual({ ok: false, reason: 'unreadable', detail: reason })
      if (bytes !== 'folder') expect(readFileSync(file), name).toEqual(bytes)
      expect(existsSync(file + BACKUP_SUFFIX), name).toBe(false)
    }
  })

  it('a link is followed: the file it points at is changed and the link stays a link', async () => {
    const dir = freshDir()
    // A settings folder that is a junction to another folder (no privilege needed to make one).
    const target = join(dir, 'dotfiles')
    mkdirSync(target)
    writeFileSync(join(target, 'mcp.json'), '{\n  "mcpServers": {}\n}\n')
    symlinkSync(target, join(dir, '.cursor'), 'junction')
    expect(await writeJsonEntry({ file: join(dir, '.cursor', 'mcp.json'), ...SPOT }, serverEntry(T), { create: true })).toMatchObject({ ok: true })
    expect(JSON.parse(readFileSync(join(target, 'mcp.json'), 'utf8'))).toEqual({ mcpServers: { yakala: serverEntry(T) } })
    expect(lstatSync(join(dir, '.cursor')).isSymbolicLink()).toBe(true)
    // A file that is a symbolic link itself, where this computer lets a test make one.
    const real = join(target, 'settings.json')
    writeFileSync(real, '{}\n')
    const link = join(dir, 'settings.json')
    try {
      symlinkSync(real, link, 'file')
    } catch {
      return // creating symbolic links needs a privilege on Windows
    }
    expect(await writeJsonEntry({ file: link, ...SPOT }, serverEntry(T), { create: true })).toMatchObject({ ok: true })
    expect(JSON.parse(readFileSync(real, 'utf8'))).toEqual({ mcpServers: { yakala: serverEntry(T) } })
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
  })

  it('a missing file reads as missing, and a link that points nowhere is not written', async () => {
    const dir = freshDir()
    expect(await readJsonEntry({ file: join(dir, 'none.json'), ...SPOT })).toEqual({ kind: 'missing' })
    let dangling = ''
    try {
      symlinkSync(join(dir, 'gone.json'), join(dir, 'dangling.json'), 'file')
      dangling = join(dir, 'dangling.json')
    } catch {
      return // no privilege to create symbolic links: nothing more to check
    }
    expect(await writeJsonEntry({ file: dangling, ...SPOT }, serverEntry(T), { create: true })).toEqual({ ok: false, reason: 'unreadable', detail: 'access' })
  })
})

describe('Codex config.toml: only [mcp_servers.yakala] changes', () => {
  /** A config.toml the way people keep it: comments, other tables, other servers, a multi-line string with a [ at line start. */
  const CONFIG = `# Codex settings
model = "gpt-5.5"
approval_policy = "on-request"

[mcp_servers.docs]
command = "npx"
args = [
  "-y",          # inline comment
  "docs-server",
]

[mcp_servers.docs.env]
TOKEN_FILE = 'C:\\Users\\Kullanici\\token.txt'

# notes for the profile below
[profiles.work]
instructions = """
[mcp_servers.yakala]
this is text, not a table
"""
`

  it('adds the table at the end after a blank line, and removing it gives the file back byte for byte', () => {
    const added = editTomlText(CONFIG, T) as { ok: boolean; text: string }
    expect(added.ok).toBe(true)
    expect(added.text).toBe(`${CONFIG}\n${codexToml(T)}`)
    expect(parseToml(added.text)).toMatchObject({ mcp_servers: { docs: { command: 'npx' }, yakala: serverEntry(T) }, profiles: { work: {} } })
    expect(editTomlText(added.text, undefined)).toEqual({ ok: true, text: CONFIG })
  })

  it('keeps the final newline as it was, and CRLF line endings', () => {
    for (const text of ['model = "x"', 'model = "x"\n', 'model = "x"\n\n', '', '# only a comment\n', 'a = 1\r\nb = 2\r\n', 'a = 1\r\nb = 2']) {
      const added = editTomlText(text, T) as { ok: boolean; text: string }
      expect(added.ok, JSON.stringify(text)).toBe(true)
      expect(/\n$/.test(added.text), JSON.stringify(text)).toBe(text === '' || /\n$/.test(text))
      if (text.includes('\r\n')) expect(added.text, JSON.stringify(text)).not.toMatch(/[^\r]\n/)
      expect(parseToml(added.text)).toMatchObject({ mcp_servers: { yakala: serverEntry(T) } })
      expect(editTomlText(added.text, undefined), JSON.stringify(text)).toEqual({ ok: true, text })
    }
  })

  it('replaces another install’s table where it is, with its env table and nothing else', () => {
    const text = `a = 1\n\n# Yakala\n[mcp_servers.yakala]\ncommand = ${tomlString(OLD.exe)}\nargs = [${tomlString(OLD.script)}]\nstartup_timeout_sec = 30\n\n[mcp_servers.yakala.env]\nELECTRON_RUN_AS_NODE = "1"\nOLD = "x"\n\n# the next one\n[mcp_servers.other]\ncommand = "o"\n`
    const r = editTomlText(text, T) as { ok: boolean; text: string }
    expect(r.ok).toBe(true)
    expect(r.text).toBe(`a = 1\n\n# Yakala\n${codexToml(T)}\n# the next one\n[mcp_servers.other]\ncommand = "o"\n`)
    // Removing it takes only its tables: the comments around stay.
    expect(editTomlText(r.text, undefined)).toEqual({ ok: true, text: 'a = 1\n\n# Yakala\n\n# the next one\n[mcp_servers.other]\ncommand = "o"\n' })
  })

  it('finds the table however its header is spelled, and its sub-tables wherever they are', () => {
    const text = `[ mcp_servers . "yakala" ]\ncommand = "x"\n\n[x]\ny = 1\n\n[mcp_servers.'yakala'.env]\nA = "1"\n`
    const r = editTomlText(text, undefined) as { ok: boolean; text: string }
    expect(r.ok).toBe(true)
    expect(parseToml(r.text)).toEqual({ x: { y: 1 } })
    expect(r.text).toContain('[x]\ny = 1\n')
  })

  it('never edits an entry it cannot see as tables (inline, dotted keys), nor a file that is not TOML', () => {
    expect(editTomlText('[mcp_servers]\nyakala = { command = "x" }\n', T)).toEqual({ ok: false, reason: 'layout' })
    expect(editTomlText('mcp_servers.yakala.command = "x"\n', undefined)).toEqual({ ok: false, reason: 'layout' })
    expect(editTomlText('a = \n', T)).toEqual({ ok: false, reason: 'invalid' })
    expect(editTomlText('mcp_servers = 5\n', T)).toEqual({ ok: false, reason: 'not-object' })
    // Not there, nothing to remove: the text comes back as it is.
    expect(editTomlText(CONFIG, undefined)).toEqual({ ok: true, text: CONFIG })
  })

  it('reads the lines the way TOML does: a [ inside a multi-line string or array is no header', () => {
    const kinds = tomlLines(CONFIG).map((l) => `${l.kind}${l.path ? `:${l.path.join('.')}` : ''}`)
    expect(kinds.filter((k) => k.startsWith('header'))).toEqual(['header:mcp_servers.docs', 'header:mcp_servers.docs.env', 'header:profiles.work'])
  })

  it('on disk: reads the entry, writes with a copy kept first, and refuses a file that is not TOML', async () => {
    const dir = freshDir()
    const file = join(dir, 'config.toml')
    writeFileSync(file, CONFIG)
    expect(await readTomlEntry(file)).toMatchObject({ kind: 'ok', entry: undefined })
    expect(await writeTomlEntry(file, T, { create: true })).toEqual({ ok: true, changed: true })
    expect(await readTomlEntry(file)).toMatchObject({ kind: 'ok', entry: serverEntry(T) })
    expect(readFileSync(file + BACKUP_SUFFIX, 'utf8')).toBe(CONFIG)
    expect(await writeTomlEntry(file, undefined, { create: true })).toEqual({ ok: true, changed: true })
    expect(readFileSync(file, 'utf8')).toBe(CONFIG)
    writeFileSync(file, 'model = \n')
    expect(await readTomlEntry(file)).toEqual({ kind: 'unreadable', reason: 'invalid' })
    expect(await writeTomlEntry(file, T, { create: true })).toEqual({ ok: false, reason: 'unreadable', detail: 'invalid' })
    expect(readFileSync(file, 'utf8')).toBe('model = \n')
  })
})
