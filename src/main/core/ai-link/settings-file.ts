/**
 * Reading and changing another app's settings file, the one way every adapter does it (Claude
 * Desktop, Cursor, VS Code, Gemini CLI, LM Studio, Windsurf …). The file belongs to that app, so:
 *   - it is only ever changed on the user's click, never at start-up;
 *   - at most a few MB are read, and a file that is not valid (JSON with comments and trailing
 *     commas is) is never written: it is 'unreadable', and the manual setup is the way;
 *   - only our own entry (<container>.yakala) is added, replaced or removed; the container itself
 *     ("mcpServers", "servers") is never removed. Comments, order, formatting, the byte order mark,
 *     the line endings and the final newline stay as they were (jsonc-parser's edits touch only the
 *     entry);
 *   - before the first change one copy of the file is kept next to it (<name>.yakala-yedek): the
 *     very bytes the change is made to, written only once the file is known not to have changed;
 *   - it is written atomically (a temporary file in the same folder, then renamed over it, again
 *     when Windows says the file is busy), and a link is followed to the file it points at; a file
 *     with more than one name (a hard link) is written over in place, so every name keeps it;
 *   - a file (and its folder) is created only for an app that was found on this computer;
 *   - when the app changed the file while it was being edited, the edit starts over from the
 *     file as it is now.
 * The text is TOML for Codex: toml-file.ts does the same for its one table.
 */
import { lstat, mkdir, open, readFile, realpath, rename, stat, unlink, writeFile, type FileHandle } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { applyEdits, modify, parse, parseTree, type FormattingOptions, type Node, type ParseError } from 'jsonc-parser'
import { sleep } from './system'

/** More than any app keeps in its MCP settings: a bigger file is not read at all. */
export const MAX_SETTINGS_BYTES = 4 * 1024 * 1024
/** The copy kept next to a file before Yakala first changed it. */
export const BACKUP_SUFFIX = '.yakala-yedek'
/** How often an edit starts over when the file changed while it was being edited. */
const EDIT_TRIES = 3
/** How often a busy file is tried again (an editor, a virus scanner or the app itself holds it). */
const RENAME_TRIES = 8

const BOM = Buffer.from([0xef, 0xbb, 0xbf])

/** Why a file cannot be used. Only the kind is ever told: never a word of what the file holds. */
export type UnreadableReason = 'too-big' | 'invalid' | 'not-object' | 'duplicate' | 'access' | 'not-a-file'

/** A settings file as it is on disk: its bytes, its text (without the byte order mark) and when it was last changed. */
export type SettingsText =
  | { kind: 'missing' }
  | { kind: 'unreadable'; reason: UnreadableReason }
  | { kind: 'ok'; text: string; bom: boolean; stamp: string; bytes: Buffer }

/** What a reader found under our name; `entry` is undefined when there is none. */
export type SettingsRead = { kind: 'missing' } | { kind: 'unreadable'; reason: UnreadableReason } | { kind: 'ok'; entry: unknown; stamp: string }

/** Where our entry lives: <container>.<name> in the file, e.g. mcpServers.yakala. */
export interface EntrySpot {
  file: string
  container: string
  name: string
}

export type EditResult = { ok: true; changed: boolean } | { ok: false; reason: 'unreadable'; detail: UnreadableReason | 'layout' } | { ok: false; reason: 'write-failed'; detail: string }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The size and times of a file as one text: when it is the same again, nobody wrote it meanwhile. */
const stampOf = (s: { size: number; mtimeMs: number; ctimeMs: number }): string => `${s.size}:${s.mtimeMs}:${s.ctimeMs}`

/**
 * The file a path really is: a link is followed (an app's settings may live in a dotfiles folder).
 * A path that is not there is used as it is; a link that points nowhere is not a file to write.
 */
export async function realFile(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return null
    try {
      // There is something by that name (a link to nothing): not ours to replace.
      await lstat(path)
      return null
    } catch {
      return path
    }
  }
}

/** Reads a settings file: at most MAX_SETTINGS_BYTES, UTF-8 only (a file in another encoding would be damaged by writing it back). */
export async function readSettingsText(path: string): Promise<SettingsText> {
  const real = await realFile(path)
  if (real === null) return { kind: 'unreadable', reason: 'access' }
  let info
  try {
    info = await stat(real)
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? { kind: 'missing' } : { kind: 'unreadable', reason: 'access' }
  }
  if (!info.isFile()) return { kind: 'unreadable', reason: 'not-a-file' }
  if (info.size > MAX_SETTINGS_BYTES) return { kind: 'unreadable', reason: 'too-big' }
  let bytes: Buffer
  try {
    bytes = await readFile(real)
  } catch {
    return { kind: 'unreadable', reason: 'access' }
  }
  if (bytes.length > MAX_SETTINGS_BYTES) return { kind: 'unreadable', reason: 'too-big' }
  const bom = bytes.subarray(0, 3).equals(BOM)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bom ? bytes.subarray(3) : bytes)
  } catch {
    return { kind: 'unreadable', reason: 'invalid' }
  }
  return { kind: 'ok', text, bom, stamp: stampOf(info), bytes }
}

/* ---------------------------------------------------------------------------------- */
/* JSON with comments                                                                  */
/* ---------------------------------------------------------------------------------- */

const PARSE_OPTIONS = { allowTrailingComma: true, disallowComments: false, allowEmptyContent: true } as const

/** Valid without a comma before a closing bracket (comments still allowed). */
function withoutTrailingCommas(text: string): boolean {
  const errors: ParseError[] = []
  parse(text, errors, { ...PARSE_OPTIONS, allowTrailingComma: false })
  return errors.length === 0
}

/** The keys of an object node, as written (several times when the file repeats one). */
const keysOf = (node: Node | undefined): string[] =>
  (node?.children ?? []).flatMap((p) => (p.type === 'property' && p.children?.[0]?.type === 'string' ? [String(p.children[0].value)] : []))

const valueOf = (node: Node | undefined, key: string): Node | undefined =>
  node?.children?.find((p) => p.type === 'property' && p.children?.[0]?.value === key)?.children?.[1]

/**
 * The file's document, and whether our entry can be changed in it: valid JSON (comments and
 * trailing commas allowed), an object, its container an object when it is there, and neither the
 * container nor our name written twice (an app reads the last one, an edit would change the first).
 */
function parseSettings(text: string, spot: Pick<EntrySpot, 'container' | 'name'>): { ok: true; doc: Record<string, unknown> } | { ok: false; reason: UnreadableReason } {
  if (!text.trim()) return { ok: true, doc: {} }
  const errors: ParseError[] = []
  const doc: unknown = parse(text, errors, PARSE_OPTIONS)
  if (errors.length) return { ok: false, reason: 'invalid' }
  if (!isRecord(doc)) return { ok: false, reason: 'not-object' }
  const tree = parseTree(text, [], PARSE_OPTIONS)
  if (keysOf(tree).filter((k) => k === spot.container).length > 1) return { ok: false, reason: 'duplicate' }
  const container = doc[spot.container]
  if (container === undefined) return { ok: true, doc }
  if (!isRecord(container)) return { ok: false, reason: 'not-object' }
  if (keysOf(valueOf(tree, spot.container)).filter((k) => k === spot.name).length > 1) return { ok: false, reason: 'duplicate' }
  return { ok: true, doc }
}

/** The entry under our name in a JSON (with comments) settings file. */
export async function readJsonEntry(spot: EntrySpot): Promise<SettingsRead> {
  const file = await readSettingsText(spot.file)
  if (file.kind !== 'ok') return file
  const parsed = parseSettings(file.text, spot)
  if (!parsed.ok) return { kind: 'unreadable', reason: parsed.reason }
  const container = parsed.doc[spot.container]
  return { kind: 'ok', entry: isRecord(container) ? container[spot.name] : undefined, stamp: file.stamp }
}

/** How the file writes its lines and indents, so that what is added looks like the rest. */
export function formattingOf(text: string): FormattingOptions {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n'
  const indent = /^([ \t]+)\S/m.exec(text)?.[1] ?? '  '
  return indent.startsWith('\t') ? { insertSpaces: false, tabSize: 4, eol } : { insertSpaces: true, tabSize: Math.min(8, indent.length), eol }
}

const unitOf = (f: FormattingOptions): string => (f.insertSpaces ? ' '.repeat(f.tabSize || 2) : '\t')

/** The white space a line starts with: the line `offset` is on. */
function lineIndent(text: string, offset: number): string {
  const start = text.lastIndexOf('\n', offset - 1) + 1
  return /^[ \t]*/.exec(text.slice(start))?.[0] ?? ''
}

/** Whether only white space stands before `offset` on its line. */
const startsLine = (text: string, offset: number): boolean => /^[ \t]*$/.test(text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset))

const splice = (text: string, at: number, remove: number, insert: string): string => text.slice(0, at) + insert + text.slice(at + remove)

/** A value as JSON in the file's indentation, its later lines indented like the line it starts on. */
const formatValue = (value: unknown, indent: string, f: FormattingOptions): string =>
  JSON.stringify(value, null, unitOf(f)).split('\n').join((f.eol ?? '\n') + indent)

/**
 * The object with one more property, written the way the object already is. Over several lines:
 * on a line of its own after the last property (a comma added after that one when it has none; its
 * comment stays on its line). On one line: right after the last property. Nothing of the other
 * properties is written anew.
 */
function addProperty(text: string, object: Node, key: string, value: unknown, f: FormattingOptions): string {
  const eol = f.eol ?? '\n'
  const unit = unitOf(f)
  const props = object.children ?? []
  const name = JSON.stringify(key)
  if (props.length) {
    const last = props[props.length - 1]
    const end = last.offset + last.length
    let at = end
    const skipBlanks = (): void => {
      while (text[at] === ' ' || text[at] === '\t') at++
    }
    skipBlanks()
    const comma = text[at] === ','
    if (comma) at++
    skipBlanks()
    if (text.startsWith('//', at)) while (at < text.length && text[at] !== '\r' && text[at] !== '\n') at++
    else if (text.startsWith('/*', at)) {
      const close = text.indexOf('*/', at + 2)
      if (close >= 0 && !/[\r\n]/.test(text.slice(at, close))) at = close + 2
      skipBlanks()
    }
    if (startsLine(text, last.offset) && (text[at] === '\n' || text.startsWith('\r\n', at))) {
      const indent = lineIndent(text, last.offset)
      // A file that ends its properties with a comma gets one after ours too.
      const withEntry = splice(text, at, 0, `${eol}${indent}${name}: ${formatValue(value, indent, f)}${comma ? ',' : ''}`)
      return comma ? withEntry : splice(withEntry, end, 0, ',')
    }
    return splice(text, end, 0, `, ${name}: ${JSON.stringify(value)}`)
  }
  // An empty object: {} becomes one over several lines; one that spans lines already gets a line after its "{".
  const open = object.offset
  const close = object.offset + object.length - 1
  const indent = lineIndent(text, open)
  const entry = `${indent}${unit}${name}: ${formatValue(value, indent + unit, f)}`
  const inside = text.slice(open + 1, close)
  if (/[\r\n]/.test(inside)) return splice(text, open + 1, 0, `${eol}${entry}`)
  if (!inside.trim()) return splice(text, open, close + 1 - open, `{${eol}${entry}${eol}${indent}}`)
  return splice(text, open + 1, 0, ` ${name}: ${JSON.stringify(value)} `)
}

/** After `at`: blanks, then a comment that ends on this line. Where that leaves off. */
function lineTail(text: string, at: number): number {
  const blanks = (): void => {
    while (text[at] === ' ' || text[at] === '\t') at++
  }
  blanks()
  if (text.startsWith('//', at)) while (at < text.length && text[at] !== '\r' && text[at] !== '\n') at++
  else if (text.startsWith('/*', at)) {
    const close = text.indexOf('*/', at + 2)
    if (close >= 0 && !/[\r\n]/.test(text.slice(at, close))) at = close + 2
    blanks()
  }
  return at
}

const atLineEnd = (text: string, at: number): boolean => at >= text.length || text[at] === '\n' || text.startsWith('\r\n', at)

/** Where the line break before the line `offset` is on begins (a CRLF is two characters). */
const breakBefore = (text: string, offset: number): number => {
  const start = text.lastIndexOf('\n', offset - 1)
  return start > 0 && text[start - 1] === '\r' ? start - 1 : Math.max(0, start)
}

/**
 * The object without one of its properties: the property's own lines go, with the comma that
 * separated it, and nothing else. Comments on the other lines stay; a file that ends properties
 * with a comma keeps doing so, and one that does not is left without a comma at the end (strict
 * JSON readers refuse one). The inverse of addProperty. A property that shares its line with
 * others is left to jsonc-parser's own removal (without its formatting).
 */
function removeProperty(text: string, object: Node, prop: Node, spot: Pick<EntrySpot, 'container' | 'name'>): string {
  const props = object.children ?? []
  const i = props.indexOf(prop)
  const end = prop.offset + prop.length
  let after = end
  while (text[after] === ' ' || text[after] === '\t') after++
  const comma = text[after] === ','
  if (comma) after++
  const tail = lineTail(text, after)
  if (!startsLine(text, prop.offset) || !atLineEnd(text, tail)) return applyEdits(text, modify(text, [spot.container, spot.name], undefined, {}))
  const lineStart = text.lastIndexOf('\n', prop.offset - 1) + 1
  if (i < props.length - 1) {
    // A property follows: our lines go, up to and with the line break after them.
    const next = text.startsWith('\r\n', tail) ? tail + 2 : text[tail] === '\n' ? tail + 1 : tail
    return splice(text, lineStart, next - lineStart, '')
  }
  const from = breakBefore(text, prop.offset)
  if (i === 0) {
    // The only property: an object of nothing but white space around it becomes {}.
    const inside = text.slice(object.offset + 1, from) + text.slice(tail, object.offset + object.length - 1)
    if (!inside.trim()) return splice(text, object.offset, object.length, '{}')
    return splice(text, from, tail - from, '')
  }
  // The last of several: the line break before ours, our lines, and the comma after the one before.
  let result = splice(text, from, tail - from, '')
  if (!comma) {
    const previous = props[i - 1]
    let at = previous.offset + previous.length
    while (result[at] === ' ' || result[at] === '\t') at++
    if (result[at] === ',') result = splice(result, at, 1, '')
  }
  return result
}

/**
 * The file's text with our entry set to `value` (removed when undefined), or the reason it cannot
 * be changed. Pure: tests feed it any text. Only our entry's text is written or taken away
 * (jsonc-parser's own formatting would rewrite the lines around it). Checked by parsing the
 * result: only our entry differs.
 */
export function editJsonText(text: string, spot: Pick<EntrySpot, 'container' | 'name'>, value: unknown): { ok: true; text: string } | { ok: false; reason: UnreadableReason | 'layout' } {
  const parsed = parseSettings(text, spot)
  if (!parsed.ok) return parsed
  const before = parsed.doc
  const container = before[spot.container]
  if (value === undefined && !(isRecord(container) && Object.hasOwn(container, spot.name))) return { ok: true, text }
  const format = formattingOf(text)
  let next: string
  if (!text.trim()) {
    // An empty file (or one that is not there yet): a document of our own, with a final newline.
    const eol = format.eol ?? '\n'
    next = JSON.stringify({ [spot.container]: { [spot.name]: value } }, null, unitOf(format)).replace(/\n/g, eol) + eol
  } else {
    const tree = parseTree(text, [], PARSE_OPTIONS)
    if (!tree) return { ok: false, reason: 'layout' }
    const containerNode = valueOf(tree, spot.container)
    const property = containerNode?.children?.find((p) => p.type === 'property' && p.children?.[0]?.value === spot.name)
    const valueNode = property?.children?.[1]
    if (value === undefined) next = containerNode && property ? removeProperty(text, containerNode, property, spot) : text
    else if (property && valueNode) next = splice(text, valueNode.offset, valueNode.length, formatValue(value, lineIndent(text, property.offset), format))
    else if (containerNode) next = addProperty(text, containerNode, spot.name, value, format)
    else next = addProperty(text, tree, spot.container, { [spot.name]: value }, format)
  }
  // A file without trailing commas stays without them: some apps read strict JSON.
  if ((!text.trim() || withoutTrailingCommas(text)) && !withoutTrailingCommas(next)) return { ok: false, reason: 'layout' }
  // What the app will read now: the same document, with only our entry changed.
  const errors: ParseError[] = []
  const after: unknown = parse(next, errors, PARSE_OPTIONS)
  const expected: Record<string, unknown> = structuredClone(before)
  const target: Record<string, unknown> = isRecord(expected[spot.container]) ? (expected[spot.container] as Record<string, unknown>) : {}
  if (value === undefined) delete target[spot.name]
  else target[spot.name] = value
  expected[spot.container] = target
  if (errors.length || JSON.stringify(after) !== JSON.stringify(expected)) return { ok: false, reason: 'layout' }
  return { ok: true, text: next }
}

/* ---------------------------------------------------------------------------------- */
/* Writing                                                                             */
/* ---------------------------------------------------------------------------------- */

const busy = (e: unknown): boolean => ['EBUSY', 'EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')

/**
 * The copy kept before Yakala first changed the file: `bytes`, the file as it was read and found
 * unchanged. One that is there already (from an earlier change) stays; one that could not be
 * written whole is taken away again, so a later change writes it anew.
 */
async function keepCopy(real: string, bytes: Buffer): Promise<void> {
  const copy = real + BACKUP_SUFFIX
  let handle: FileHandle
  try {
    handle = await open(copy, 'wx')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return
    throw e
  }
  try {
    await handle.writeFile(bytes)
    await handle.close()
  } catch (e) {
    await handle.close().catch(() => undefined)
    await unlink(copy).catch(() => undefined)
    throw e
  }
}

/** All of `bytes` from the file's start, then the file cut to their length. */
async function overwrite(handle: FileHandle, bytes: Buffer): Promise<void> {
  let at = 0
  while (at < bytes.length) at += (await handle.write(bytes, at, bytes.length - at, at)).bytesWritten
  await handle.truncate(bytes.length)
}

/**
 * A file with more than one name (a hard link, say to a dotfiles copy) is written over in place:
 * a new file renamed over it would leave the other names with the old text. The copy is kept
 * before. The room is made first, so a full disk fails before any byte has changed; the file is
 * never empty meanwhile, and when writing fails, what was there (`before`) is put back.
 */
async function writeInPlace(real: string, bytes: Buffer, before: Buffer): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    let handle: FileHandle
    try {
      handle = await open(real, 'r+')
    } catch (e) {
      if (attempt >= RENAME_TRIES || !busy(e)) throw e
      await sleep(40 * attempt)
      continue
    }
    try {
      if (bytes.length > before.length) await handle.truncate(bytes.length)
      await overwrite(handle, bytes)
    } catch (e) {
      await overwrite(handle, before).catch(() => undefined)
      throw e
    } finally {
      await handle.close()
    }
    return
  }
}

/** The new bytes replace the file in one step: a temporary file in its folder, renamed over it. */
async function replaceFile(real: string, bytes: Buffer): Promise<void> {
  const temp = join(dirname(real), `.${basename(real)}.${randomBytes(6).toString('hex')}.yakala-tmp`)
  await writeFile(temp, bytes, { flag: 'wx' })
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        await rename(temp, real)
        return
      } catch (e) {
        if (attempt >= RENAME_TRIES || !busy(e)) throw e
        await sleep(40 * attempt)
      }
    }
  } catch (e) {
    await unlink(temp).catch(() => undefined)
    throw e
  }
}

/**
 * Changes a settings file with `edit` (the new text from the old one), following every rule at the
 * top of this file. `create`: the file (and its folder) may be made when it is not there.
 */
export async function editSettingsFile(
  path: string,
  edit: (text: string) => { ok: true; text: string } | { ok: false; reason: UnreadableReason | 'layout' },
  opts: { create: boolean }
): Promise<EditResult> {
  for (let attempt = 1; ; attempt++) {
    const real = await realFile(path)
    if (real === null) return { ok: false, reason: 'unreadable', detail: 'access' }
    const file = await readSettingsText(real)
    if (file.kind === 'unreadable') return { ok: false, reason: 'unreadable', detail: file.reason }
    const old = file.kind === 'ok' ? file : undefined
    const text = old ? old.text : ''
    const result = edit(text)
    if (!result.ok) return { ok: false, reason: 'unreadable', detail: result.reason }
    // Nothing changes (also: nothing to remove from a file that is not there), and no file for an app that was not found.
    if (result.text === text || (!old && !opts.create)) return { ok: true, changed: false }
    try {
      if (!old) await mkdir(dirname(real), { recursive: true })
      // The app may have written its file while it was being read and edited: then start over.
      const now = await stat(real).catch(() => undefined)
      if ((now && stampOf(now)) !== old?.stamp) {
        if (attempt < EDIT_TRIES) continue
        return { ok: false, reason: 'write-failed', detail: 'the file kept changing' }
      }
      const bytes = Buffer.concat([old?.bom ? BOM : Buffer.alloc(0), Buffer.from(result.text, 'utf8')])
      if (!old) await replaceFile(real, bytes)
      else {
        // One copy of the file as it was before Yakala first changed it; a later change keeps that one.
        await keepCopy(real, old.bytes)
        if (now && now.nlink > 1) await writeInPlace(real, bytes, old.bytes)
        else await replaceFile(real, bytes)
      }
      return { ok: true, changed: true }
    } catch (e) {
      return { ok: false, reason: 'write-failed', detail: (e as NodeJS.ErrnoException).code ?? 'error' }
    }
  }
}

/** Sets (or, with undefined, removes) our entry in a JSON settings file. */
export function writeJsonEntry(spot: EntrySpot, value: unknown, opts: { create: boolean }): Promise<EditResult> {
  return editSettingsFile(spot.file, (text) => editJsonText(text, spot, value), opts)
}
