/**
 * What a GitHub release gets (scripts/make-release.mjs, npm run yayin): exactly the public files under the names
 * that links point at, all of one version, and a list of their SHA-256 values that the lines in the READMEs and on
 * the site can read. Everything happens in a temporary folder with small stand-ins and a throw-away key; nothing is
 * built or packed, and the project's own keys\ is never read.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { windowsPowerShellEnv } from '../../src/main/util/system32'
import { APP_ID } from '../../src/shared/constants'
// @ts-expect-error no type declarations
import { zipFiles } from '../../scripts/build-firefox.mjs'
// @ts-expect-error no type declarations
import { payloadOf, publicEntry, signPayload } from '../../scripts/lib/update-manifest.mjs'
// @ts-expect-error no type declarations
import { makeRelease } from '../../scripts/make-release.mjs'
// @ts-expect-error no type declarations
import en from '../../site/text/en.mjs'
// @ts-expect-error no type declarations
import tr from '../../site/text/tr.mjs'

const project = resolve(__dirname, '..', '..')
const REPO = 'https://github.com/ornek-hesap/yakala'
const VERSION = '9.9.9'
const pkg = { version: VERSION, repository: { type: 'git', url: `git+${REPO}.git` } }
const root = mkdtempSync(join(tmpdir(), 'yakala-yayin-'))
const yayin = join(root, 'Paketler', 'Yayin')
afterAll(() => rmSync(root, { recursive: true, force: true }))

const put = (file: string, data: string | Buffer): void => {
  mkdirSync(dirname(join(root, file)), { recursive: true })
  writeFileSync(join(root, file), data)
}
const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')
const newKey = (): KeyObject => generateKeyPairSync('ed25519').privateKey
const key = newKey()

type Git = (args: string[]) => string
const HEAD = '1'.repeat(40)
/** A clean checkout whose HEAD is the tag v9.9.9, unless `o` says otherwise. */
const gitOf =
  (o: { status?: string; tag?: string } = {}): Git =>
  (args) => {
    if (args[0] === 'status') return o.status ?? ''
    if (args.includes('HEAD')) return HEAD
    if (args.includes(`v${VERSION}^{commit}`)) return o.tag ?? HEAD
    throw new Error(`unexpected git ${args.join(' ')}`)
  }
const run = (git: Git | null = gitOf()): Promise<{ dir: string; files: string[] }> => makeRelease({ root, pkg, ...(git ? { git } : {}) })

const INSTALLER = `stand-in for the installer ${VERSION}`
const share = (installer: string, name = `Yakala-Setup-${VERSION}.exe`): Buffer =>
  zipFiles([{ name, data: Buffer.from(installer) }, { name: 'KURULUM.txt', data: Buffer.from('x') }]) as Buffer
/** yakala-update.json as npm run paket leaves it. */
const signed = (o: { installer?: string; version?: string; repository?: string; by?: KeyObject } = {}): Buffer => {
  const version = o.version ?? VERSION
  const installer = Buffer.from(o.installer ?? INSTALLER)
  return signPayload(
    payloadOf({
      appId: APP_ID,
      version,
      notes: { version, date: '2026-12-15', windows: '10.0.10240', tr: ['Yeni.'], en: ['New.'] },
      repository: o.repository ?? REPO,
      installer: { size: installer.length, sha256: sha256(installer) },
      unpacked: 1234
    }),
    [o.by ?? key]
  ) as Buffer
}
const addon = (version: string): Buffer => zipFiles([{ name: 'manifest.json', data: Buffer.from(JSON.stringify({ version })) }, { name: 'META-INF/mozilla.rsa', data: Buffer.from('x') }]) as Buffer

const SETUP = `Paketler/Yakala-Setup-${VERSION}.exe`
const SHARE = `Paketler/Yakala-${VERSION}-Kurulum.zip`
const SOURCES = `Paketler/Yakala-${VERSION}-Bilesen-Kaynaklari.zip`
const UPDATE = 'Paketler/yakala-update.json'
const ADDON = 'resources/extension-firefox/yakala-firefox.xpi'
/** What is uploaded, when there is no Firefox add-on yet. */
const PUBLIC = [
  'SHA256SUMS.txt',
  `Yakala-${VERSION}-Bilesen-Kaynaklari.zip`,
  `Yakala-${VERSION}-Kurulum.zip`,
  `Yakala-Setup-${VERSION}.exe`,
  'Yakala-Setup.exe',
  'Yakala.mcpb',
  'yakala-update.json'
]

beforeEach(() => {
  for (const dir of ['Paketler', 'resources']) rmSync(join(root, dir), { recursive: true, force: true })
  put('update-keys.json', JSON.stringify({ keys: [publicEntry(key, 'release')] }))
  put('extension/manifest.json', JSON.stringify({ version: '1.2.0' }))
  put(SETUP, INSTALLER)
  put(SHARE, share(INSTALLER))
  put(SOURCES, 'stand-in for the sources')
  put(UPDATE, signed())
  // What else may lie there: the maintainer's private backup, the files of the last version, a list somebody made.
  for (const f of [`Yakala-${VERSION}-Gelistirme-OZEL-YEDEK.zip`, 'Yakala-9.9.8-Kurulum.zip', 'Yakala-Setup-9.9.8.exe', 'OKU-BENI.txt', 'SHA256SUMS.txt']) put(`Paketler/${f}`, `not for anybody: ${f}`)
  // The folder of the last release.
  put('Paketler/Yayin/Yakala-Setup.exe', 'the installer of 9.9.8')
  put('Paketler/Yayin/left-over.txt', 'x')
})

describe('the folder that is uploaded', () => {
  it('has the public files and nothing else', async () => {
    const r = await run()
    expect(r.dir).toBe(yayin)
    expect(readdirSync(yayin).sort()).toEqual(PUBLIC)
    expect([...r.files].sort()).toEqual(PUBLIC)
    for (const name of ['Yakala-Setup.exe', `Yakala-Setup-${VERSION}.exe`]) expect(readFileSync(join(yayin, name), 'utf8'), name).toBe(INSTALLER)
    expect(readFileSync(join(yayin, 'yakala-update.json'))).toEqual(readFileSync(join(root, UPDATE)))
    // Nothing is made next to it: the registry's entry is no part of a release.
    expect(readdirSync(join(root, 'Paketler')).filter((f) => !/\./.test(f))).toEqual(['Yayin'])
  })

  it('has the signed Firefox add-on when there is one', async () => {
    put(ADDON, addon('1.2.0'))
    await run()
    expect(readdirSync(yayin).sort()).toEqual([...PUBLIC, 'yakala-firefox.xpi'].sort())
  })

  it('has copies: what the next npm run paket writes does not reach them', async () => {
    await run()
    const before = readdirSync(yayin).map((f) => sha256(readFileSync(join(yayin, f))))
    for (const file of [SETUP, SHARE, SOURCES, UPDATE]) writeFileSync(join(root, file), 'the next version')
    expect(readdirSync(yayin).map((f) => sha256(readFileSync(join(yayin, f))))).toEqual(before)
  })

  it('is the same when it is made again', async () => {
    const list = async (): Promise<string> => (await run(), readFileSync(join(yayin, 'SHA256SUMS.txt'), 'utf8'))
    expect(await list()).toBe(await list())
  })

  it('of a fork whose Yakala does not update itself has no update file', async () => {
    put('update-keys.json', '{ "updates": "off", "keys": [] }')
    rmSync(join(root, UPDATE))
    await run()
    expect(readdirSync(yayin).sort()).toEqual(PUBLIC.filter((f) => !['yakala-update.json', `Yakala-Setup-${VERSION}.exe`].includes(f)))
  })
})

describe('a release is refused, and no folder is left', () => {
  const other = newKey()
  it.each<[string, () => Git | void, RegExp]>([
    ['without the installer', () => rmSync(join(root, SETUP)), /Yakala-Setup-9\.9\.9\.exe not found: run `npm run paket` first/],
    ['without the share package', () => rmSync(join(root, SHARE)), /Yakala-9\.9\.9-Kurulum\.zip not found: run `npm run paket` first/],
    ['without the sources of the components', () => rmSync(join(root, SOURCES)), /Yakala-9\.9\.9-Bilesen-Kaynaklari\.zip not found: run `npm run paket` first/],
    ['without the signed file', () => rmSync(join(root, UPDATE)), /yakala-update\.json not found: run `npm run update:sign` first/],
    ['without a tag', () => gitOf({ tag: '' }), /there is no tag v9\.9\.9/],
    ['when HEAD is not the tag', () => gitOf({ tag: '2'.repeat(40) }), /HEAD is not v9\.9\.9/],
    ['with changes that are not in the tag', () => gitOf({ status: ' M mcp/yakala-mcp.mjs' }), /uncommitted or untracked/],
    ['before there are keys', () => put('update-keys.json', '{ "keys": [] }'), /update-keys\.json has no keys: run `npm run update:key` first/],
    ['with a file that somebody else signed', () => put(UPDATE, signed({ by: other })), /not signed with a key of update-keys\.json/],
    ['with a file that nobody signed', () => put(UPDATE, JSON.stringify({ ...(JSON.parse(signed().toString()) as object), signatures: [] })), /not signed with a key/],
    ['with a file that is none of ours', () => put(UPDATE, '<!doctype html>'), /not signed with a key/],
    ['with the signed file of another version', () => put(UPDATE, signed({ version: '9.9.8' })), /yakala-update\.json is for 9\.9\.8, package\.json says 9\.9\.9/],
    ['when the installer was made again after signing', () => (put(SETUP, 'made again'), put(SHARE, share('made again'))), /was signed for another Yakala-Setup-9\.9\.9\.exe/],
    ['when the signed file leads somewhere else', () => put(UPDATE, signed({ repository: 'https://github.com/baska-hesap/yakala' })), /leads to https:\/\/github\.com\/baska-hesap\/.*the release will have https:\/\/github\.com\/ornek-hesap\//],
    ['when the share package has another installer', () => put(SHARE, share('of yesterday')), /Yakala-9\.9\.9-Kurulum\.zip has another Yakala-Setup-9\.9\.9\.exe/],
    ['when the share package has none', () => put(SHARE, share(INSTALLER, 'Yakala-Setup-9.9.8.exe')), /Yakala-9\.9\.9-Kurulum\.zip has another/],
    ['when the share package is damaged', () => put(SHARE, share(INSTALLER).subarray(0, 60)), /Yakala-9\.9\.9-Kurulum\.zip cannot be read/],
    ['when the Firefox add-on is of another version', () => put(ADDON, addon('1.1.0')), /yakala-firefox\.xpi is version 1\.1\.0, extension\/manifest\.json says 1\.2\.0/]
  ])('%s', async (_what, prepare, message) => {
    const git = prepare() ?? gitOf()
    await expect(run(git)).rejects.toThrow(message)
    // Not the last release's either: it would be uploaded instead.
    expect(existsSync(yayin)).toBe(false)
  })
})

it('looks at the real tag', async () => {
  // Never the repository these tests are run from: a git hook hands its address on in GIT_DIR.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)))
  const git = (...args: string[]): void => {
    const own = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=.']
    execFileSync('git', [...own, ...args], { cwd: root, env: { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: 'NUL' }, stdio: 'ignore', windowsHide: true })
  }
  put('.gitignore', 'Paketler/\n*.xpi\n')
  git('init', '--quiet', root)
  try {
    git('add', '-A')
    git('commit', '--quiet', '-m', 'one')
    await expect(run(null)).rejects.toThrow(/there is no tag v9\.9\.9/)
    git('tag', `v${VERSION}`)
    expect((await run(null)).files).toHaveLength(PUBLIC.length)
    put('mcp/new.mjs', 'x')
    await expect(run(null)).rejects.toThrow(/uncommitted or untracked/)
    git('add', '-A')
    git('commit', '--quiet', '-m', 'two')
    await expect(run(null)).rejects.toThrow(/HEAD is not v9\.9\.9/)
  } finally {
    for (const f of ['.git', '.gitignore', 'mcp']) rmSync(join(root, f), { recursive: true, force: true })
  }
})

describe('SHA256SUMS.txt', () => {
  it('lists every other file as sha256sum writes it', async () => {
    await run()
    const list = readFileSync(join(yayin, 'SHA256SUMS.txt'))
    expect(list[0]).not.toBe(0xef) // no byte order mark
    expect(list.toString('latin1')).toMatch(/^(?:[0-9a-f]{64} {2}[\w.-]+\n)+$/)
    const lines = list.toString('latin1').trimEnd().split('\n')
    expect(lines.map((l) => l.slice(66))).toEqual(PUBLIC.filter((f) => f !== 'SHA256SUMS.txt'))
    for (const l of lines) expect(l.slice(0, 64), l).toBe(sha256(readFileSync(join(yayin, l.slice(66)))))
  })

  /** The lines as they stand where people copy them from, with the answer each should give for the right file. */
  const lines = (file: string): string[] => [...readFileSync(join(project, file), 'utf8').matchAll(/```powershell\n\s*(.+?)\s*\n\s*```/g)].map((m) => m[1])
  it.each([
    // The GitHub page: English first, the Turkish text under it.
    ['README.md (English)', lines('README.md')[0], 'The file is right.', 'The file is different: do not run it.'],
    ['README.md (Türkçe)', lines('README.md')[1], 'Dosya doğru.', 'Dosya farklı: çalıştırma.'],
    ['README.en.md', lines('README.en.md')[0], 'The file is right.', 'The file is different: do not run it.'],
    ['site/text/tr.mjs', tr.safe.command as string, 'Dosya doğru.', 'Dosya farklı: çalıştırma.'],
    ['site/text/en.mjs', en.safe.command as string, 'The file is right.', 'The file is different: do not run it.']
  ])('the line in %s tells a right file from a wrong one', async (_where, command, right, wrong) => {
    await run()
    // Windows PowerShell as the address bar of a folder opens it: without what a PowerShell 7 around these tests hands on.
    const env = windowsPowerShellEnv(process.env)
    const answer = (): string =>
      spawnSync('powershell.exe', ['-NoProfile', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${command}`], { cwd: yayin, env, encoding: 'utf8', windowsHide: true }).stdout.trim()
    expect(answer()).toBe(right)
    writeFileSync(join(yayin, 'Yakala-Setup.exe'), 'something else')
    expect(answer()).toBe(wrong)
    rmSync(join(yayin, 'SHA256SUMS.txt'))
    expect(answer()).not.toBe(right)
  })
})
