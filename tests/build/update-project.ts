/**
 * For the tests of scripts/update-manifest.mjs: a pretended project folder with everything the script reads, a
 * pretended computer with its drives and cloud folders, and somebody at the terminal. Throw-away keys only; the
 * project's own keys\ is never read, and neither is what this computer says about its own cloud folders.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import type { TrustedKey } from '../../src/main/update/manifest'
import { APP_ID } from '../../src/shared/constants'
// @ts-expect-error no type declarations
import * as script from '../../scripts/update-manifest.mjs'

export type Entry = TrustedKey & { use: 'release' | 'backup' }
export interface Io {
  person: boolean
  say(text: string): void
  ask(question: string): Promise<string>
  askHidden(question: string): Promise<string | undefined>
  /** A page of its own. `clear` empties it. */
  aside<T>(fn: (clear: () => void) => Promise<T>): Promise<T>
}
export type Env = Record<string, string | undefined>
export interface Computer {
  root: string
  look(folder: string): { path: string; drive: string }
  type(drive: string): string
}
interface Open {
  id: string
  pem: string
}
interface Made {
  keys: Entry[]
  /** The key as it lies on a stick. In the cloud it is locked. */
  backup?: Open
  file: string
  aside?: string
}

export const { keysCommand, signRelease, signingProblem, updateKeys, updatesOff, checkPublished, Cancelled } = script as {
  keysCommand(args: string[], o: Computer & { io: Io; env?: Env }): Promise<Made>
  signRelease(o: { root: string; ask?: (question: string) => Promise<string | undefined> }): Promise<{ signers: string[]; size: number; sha256: string } | undefined>
  signingProblem(root: string): string | null
  updateKeys(root: string): Entry[]
  updatesOff(root: string): boolean
  checkPublished(o: { root: string; fetcher: (url: string, init?: { method?: string }) => Promise<Response> }): Promise<string[]>
  Cancelled: new () => Error
}

export const REPO = 'https://github.com/ornek-hesap/yakala'
export const RELEASE = 'keys/update-release-key.pem'
export const NOTES = { version: '1.0.7', date: '2026-12-15', windows: '10.0.10240', tr: ['Şu değişti'], en: ['This changed'] }
export const PASSPHRASE = /\b[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){4}\b/
/** The pass phrases on a screen, in the order in which they were shown. */
export const phrases = (screen: string): string[] => Array.from(screen.matchAll(new RegExp(PASSPHRASE, 'g')), (m) => m[0])

/** C: has Windows and E: the project; H: and I: are sticks, D: is a disk, N: is a folder on the network. */
const DRIVES: Record<string, string> = { 'C:': 'Fixed', 'D:': 'Fixed', 'E:': 'Fixed', 'H:': 'Removable', 'I:': 'Removable', 'N:': 'Network' }

/** Every file below a folder with what is in it. */
export const everything = (dir: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(dir, { withFileTypes: true, recursive: true })
      .filter((e) => e.isFile())
      .map((e) => [join(e.parentPath, e.name), readFileSync(join(e.parentPath, e.name), 'latin1')])
  )

/** Every file and folder below a folder: one that stayed behind empty is seen too. */
export const tree = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()

export interface Project extends Computer {
  base: string
  at(...path: string[]): string
  put(file: string, data: string | Buffer): void
  /** The folder behind a drive of the pretended computer. */
  drive(letter: string): string
  /** An account with Dropbox in D:\Dropbox and OneDrive in C:\OneDrive: the variables that say so. */
  cloud(): Env
  /** Without `env` nothing on this computer is copied to the internet. */
  run(args: string[], io: Io, env?: Env): Promise<Made>
  /** Both keys, the release key without a pass phrase, the backup key on H:. */
  keys(): Promise<Made & { backup: Open }>
  /** `npm run dist`: an installer and an app that know the keys. */
  dist(keys?: Entry[]): void
}

export function pretendedProject(): Project {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'yakala-signing-')))
  const root = join(base, 'proje')
  const at = (...p: string[]): string => join(root, ...p)
  const put = (file: string, data: string | Buffer): void => {
    mkdirSync(dirname(at(file)), { recursive: true })
    writeFileSync(at(file), data)
  }
  const drive = (letter: string): string => join(base, 'drives', letter)
  for (const d of Object.keys(DRIVES)) mkdirSync(drive(d[0]), { recursive: true })
  put('package.json', JSON.stringify({ version: '1.0.7' }))
  put('src/shared/constants.ts', `export const APP_ID = '${APP_ID}'\nexport const SOURCE_URL = '${REPO}'\n`)
  put('release-notes.json', JSON.stringify(NOTES))
  put('update-keys.json', '{ "keys": [] }')

  const look: Project['look'] = (folder) => {
    if (folder.startsWith('\\\\')) return { path: folder, drive: '' }
    const there = folder.startsWith(root) ? folder : join(drive(folder[0].toUpperCase()), folder.slice(3))
    if (!/^[a-z]:\\/i.test(folder) || !existsSync(there)) throw new Error('ENOENT')
    // A link leads to where it really is: to another drive, or to the project on E:.
    const path = realpathSync.native(there)
    if (!statSync(path).isDirectory()) throw new Error('not a folder')
    return { path, drive: path.startsWith(root) ? 'E:' : `${relative(join(base, 'drives'), path)[0]}:` }
  }
  const type: Project['type'] = (d) => DRIVES[d]
  const cloud = (): Env => {
    const local = join(base, 'profil', 'Local')
    for (const folder of [join(drive('D'), 'Dropbox'), join(drive('C'), 'OneDrive'), join(local, 'Dropbox')]) mkdirSync(folder, { recursive: true })
    writeFileSync(join(local, 'Dropbox', 'info.json'), JSON.stringify({ personal: { path: 'D:\\Dropbox', host: 1, is_team: false, subscription_type: 'Basic' } }))
    return { LOCALAPPDATA: local, APPDATA: join(base, 'profil', 'Roaming'), OneDrive: 'C:\\OneDrive', OneDriveConsumer: 'C:\\OneDrive' }
  }
  const run: Project['run'] = (args, io, env = {}) => keysCommand(args, { root, io, look, type, env })
  const dist = (keys = updateKeys(root)): void => {
    put('dist/win-unpacked/Yakala.exe', Buffer.alloc(1000))
    put('dist/win-unpacked/resources/app.asar', Buffer.concat([Buffer.alloc(500, 1), Buffer.from(JSON.stringify(keys))]))
    for (const dir of ['dist', 'Paketler']) put(`${dir}/Yakala-Setup-1.0.7.exe`, Buffer.alloc(1_500_000, 3))
  }
  const keys: Project['keys'] = async () => {
    const { backup, ...made } = await run(['--new-key', '--no-passphrase', '--backup-to', 'H:\\'], nobody())
    if (!backup) throw new Error('no open key on H:')
    dist()
    return { ...made, backup }
  }
  return { base, root, at, put, drive, look, type, cloud, run, keys, dist }
}

/** A script without a terminal. */
export function nobody(): Io {
  const no = async (question: string): Promise<never> => {
    throw new Error(`asks although nobody is there: ${question}`)
  }
  return { person: false, say: () => undefined, ask: no, askHidden: no, aside: (fn) => fn(() => undefined) }
}

/**
 * Somebody at the terminal. `answers`: what is typed, question by question (a function: at that moment); 'Ctrl+C'
 * ends the command. A pass phrase is typed as the last one was shown, unless `types` says otherwise.
 */
export function person(answers: (string | (() => string))[], types: (shown: string, question: string) => string = (shown) => shown): Io & { screen(): string; said(): string; asked: string[] } {
  const lines: string[] = []
  const asked: string[] = []
  const left = [...answers]
  const typed = (question: string, answer: string): string => {
    lines.push(question)
    // A command that is never content with the answer would hang the tests.
    if (asked.push(question.trim()) > 50) throw new Error(`asks for ever: ${question}`)
    if (answer === 'Ctrl+C') throw new Cancelled()
    return answer
  }
  return {
    person: true,
    asked,
    screen: () => lines.join('\n'),
    /** The same without the line breaks inside a message. */
    said: () => lines.join('\n').replace(/\s+/g, ' '),
    say: (text) => void lines.push(text),
    ask: async (question) => {
      const next = left.shift()
      if (next === undefined) throw new Error(`nobody answers: ${question}\n${lines.join('\n')}`)
      return typed(question, typeof next === 'function' ? next() : next)
    },
    askHidden: async (question) => typed(question, types(phrases(lines.join('\n')).at(-1) ?? '', question)),
    aside: (fn) => {
      const start = lines.length
      return fn(() => void (lines.length = start))
    }
  }
}
