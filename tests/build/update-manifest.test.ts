/**
 * The signed update file of a release (scripts/update-manifest.mjs): what is signed, what keeps it from being
 * signed, and the look at the published release. Everything happens in a pretended project folder with
 * throw-away keys (update-project.ts). What the script signs is read with the app's own reader.
 */
import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readManifest, type TrustedKey, type UpdateManifest } from '../../src/main/update/manifest'
import { APP_ID } from '../../src/shared/constants'
import { checkPublished, NOTES, PASSPHRASE, person, pretendedProject, RELEASE, REPO, signingProblem, signRelease, updateKeys, type Entry, type Project } from './update-project'

const made: string[] = []
afterAll(() => {
  vi.unstubAllEnvs()
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

let p: Project
let root = ''
beforeEach(() => {
  vi.unstubAllEnvs()
  vi.stubEnv('SystemDrive', 'C:')
  p = pretendedProject()
  root = p.root
  made.push(p.base)
})

const manifestFile = (): Buffer => readFileSync(p.at('Paketler', 'yakala-update.json'))
const read = (keys: readonly TrustedKey[]): UpdateManifest => readManifest(manifestFile(), keys, { appId: APP_ID })
const ask = (answer?: string) => async (): Promise<string | undefined> => answer
const notes = (o: object): void => p.put('release-notes.json', JSON.stringify({ ...NOTES, ...o }))
const sha = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')
/** The keys as the owner makes them: the release key is locked. */
async function lockedKeys(): Promise<{ keys: Entry[]; phrase: string }> {
  const me = person(['1', 'H', ''])
  const { keys } = await p.run(['--new-key'], me)
  p.dist()
  return { keys, phrase: PASSPHRASE.exec(me.screen())?.[0] as string }
}

describe('signing a release', () => {
  it('the app reads what the script signed', async () => {
    const { keys, phrase } = await lockedKeys()
    const r = await signRelease({ root, ask: ask(phrase) })
    expect(r?.signers).toEqual([keys[0].id])
    expect(read(keys)).toEqual({
      version: '1.0.7',
      date: '2026-12-15',
      notes: { tr: ['Şu değişti'], en: ['This changed'] },
      installer: {
        url: `${REPO}/releases/download/v1.0.7/Yakala-Setup-1.0.7.exe`,
        size: 1_500_000,
        sha256: sha(readFileSync(p.at('Paketler', 'Yakala-Setup-1.0.7.exe'))),
        unpacked: readFileSync(p.at('dist', 'win-unpacked', 'resources', 'app.asar')).length + 1000
      },
      requires: { windows: '10.0.10240' }
    })
    expect(() => read([keys[1]])).toThrow(/no trusted key/)
  })

  it('the notes in the other languages of the app go along when release-notes.json has them', async () => {
    const { keys, phrase } = await lockedKeys()
    notes({ de: ['Das ist neu'], 'pt-BR': ['Isto mudou'], fr: ['Ceci a changé'] })
    await signRelease({ root, ask: ask(phrase) })
    expect(read(keys).notes).toEqual({ tr: ['Şu değişti'], en: ['This changed'], de: ['Das ist neu'], 'pt-BR': ['Isto mudou'] })
  })

  it('the pass phrase: typed from paper, or from the environment of a build service', async () => {
    const { keys, phrase } = await lockedKeys()
    await signRelease({ root, ask: ask(phrase.toLowerCase().replaceAll('-', '')) })
    expect(read(keys).version).toBe('1.0.7')
    rmSync(p.at('Paketler', 'yakala-update.json'))
    vi.stubEnv('YAKALA_UPDATE_PASSPHRASE', phrase)
    await signRelease({ root, ask: () => Promise.reject(new Error('asks all the same')) })
    expect(read(keys).version).toBe('1.0.7')
  })

  it('writes nothing without the pass phrase, and says what is wrong', async () => {
    await expect(signRelease({ root })).rejects.toThrow(/npm run update:key/)
    const { keys, phrase } = await lockedKeys()
    expect(await signRelease({ root, ask: ask(undefined) })).toBeUndefined()
    await expect(signRelease({ root, ask: ask('wrong') })).rejects.toThrow(/parola yanlış/)
    p.put('update-keys.json', JSON.stringify({ keys: [keys[1]] }))
    await expect(signRelease({ root, ask: ask(phrase) })).rejects.toThrow(/tanımaz/)
    p.put('update-keys.json', '{ "updates": "off", "keys": [] }')
    await expect(signRelease({ root, ask: ask(phrase) })).rejects.toThrow(/güncelleme yayımlamıyor/)
    expect(existsSync(p.at('Paketler', 'yakala-update.json'))).toBe(false)
  })

  it('only the installer that was built last is signed', async () => {
    await p.keys()
    p.put('Paketler/Yakala-Setup-1.0.7.exe', Buffer.alloc(1_500_000, 4))
    await expect(signRelease({ root })).rejects.toThrow(/dist içindekiyle aynı değil/)
    rmSync(p.at('Paketler', 'Yakala-Setup-1.0.7.exe'))
    await expect(signRelease({ root })).rejects.toThrow(/hazır değil/)
    expect(existsSync(p.at('Paketler', 'yakala-update.json'))).toBe(false)
  })

  it.each<[string, object, RegExp]>([
    ['no notes in one language', { en: [] }, /notes \(en\)/],
    ['a note that is far too long', { tr: ['a'.repeat(301)] }, /notes \(tr\)/],
    ['no Windows version', { windows: undefined }, /Windows version/],
    ['a day that is none', { date: '15.12.2026' }, /date/],
    ['an oldest version that is none', { from: '1.0' }, /oldest version/],
    ['notes in another language that are no short list', { ru: ['x'.repeat(301)] }, /notes \(ru\)/],
    ['notes so long that the file would be too large', Object.fromEntries(['tr', 'en', 'de', 'es', 'id', 'it', 'pt-BR', 'ru'].map((l) => [l, Array.from({ length: 12 }, () => 'я'.repeat(300))])), /too large/]
  ])('never signs what installed Yakalas would refuse: %s', async (_what, o, said) => {
    await p.keys()
    notes(o)
    await expect(signRelease({ root })).rejects.toThrow(said)
    expect(existsSync(p.at('Paketler', 'yakala-update.json'))).toBe(false)
  })
})

it('no package runs in the process that holds a private key: only Node and the project’s own files', () => {
  const project = resolve(__dirname, '..', '..')
  const seen = new Set<string>()
  const follow = (file: string): void => {
    if (seen.has(file)) return
    seen.add(file)
    const text = readFileSync(join(project, file), 'utf8')
    const needs = Array.from(text.matchAll(/^import .* from '([^']+)'$|createRequire\(import\.meta\.url\)\('([^']+)'\)/gm), (m) => m[1] ?? m[2])
    expect(needs.length, file).toBeGreaterThanOrEqual(text.match(/^import /gm)?.length ?? 0)
    for (const need of needs.filter((n) => !n.startsWith('node:'))) follow(relative(project, resolve(project, dirname(file), need)).replaceAll('\\', '/'))
  }
  follow('scripts/update-manifest.mjs')
  expect([...seen].sort()).toEqual([
    'scripts/lib/key-cloud.mjs',
    'scripts/lib/key-stick.mjs',
    'scripts/lib/source-archive.mjs',
    'scripts/lib/update-manifest.mjs',
    'scripts/update-manifest.mjs',
    'src/main/update/manifest.ts'
  ])
})

describe('what keeps a release from being signed is known before anything is packed', () => {
  it('keys, notes and the build', async () => {
    expect(signingProblem(root)).toMatch(/npm run update:key/)
    const { keys } = await p.keys()
    expect(signingProblem(root)).toBeNull()
    notes({ version: '1.0.6' })
    expect(signingProblem(root)).toMatch(/1\.0\.6 için yazılmış, package\.json 1\.0\.7/)
    notes({})
    p.put('update-keys.json', JSON.stringify({ keys: [keys[0], { ...keys[1], id: keys[0].id }] }))
    expect(signingProblem(root)).toMatch(/update-keys\.json bozuk/)
    p.put('update-keys.json', JSON.stringify({ keys }))
    rmSync(p.at(RELEASE))
    expect(signingProblem(root)).toMatch(/update-release-key\.pem bu bilgisayarda yok/)
    p.put('update-keys.json', '{ "updates": "off", "keys": [] }')
    expect(signingProblem(root)).toBeNull()
  })

  it('an installer that does not know the keys: whoever installs it would never get an update again', async () => {
    const { keys } = await p.keys()
    for (const inside of [[], [keys[0]], [keys[1]]]) {
      p.dist(inside)
      expect(signingProblem(root)).toMatch(/bir daha güncelleme alamaz\. `npm run dist`/)
    }
    rmSync(p.at('dist'), { recursive: true })
    expect(signingProblem(root)).toMatch(/npm run dist/)
    p.dist()
    expect(signingProblem(root)).toBeNull()
  })

  it('the backup key in keys\\, under whatever name: the private backup would take it along', async () => {
    const { backup } = await p.keys()
    // What belongs there: the extension's key, and a release key without a pass phrase.
    p.put('keys/extension-private-key.pem', generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }))
    expect(signingProblem(root)).toBeNull()
    // And what does not: the backup key, also one that the list does not name any more.
    const older = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' })
    for (const [name, pem] of [['keys/yedek-anahtar/anahtar.pem', backup.pem], ['keys/notlar.txt', backup.pem], ['keys/eski.pem', older]] as [string, string][]) {
      p.put(name, pem)
      expect(signingProblem(root)).toContain(`${name.replaceAll('/', '\\')}: yedek imza anahtarı bu bilgisayarda durmamalı`)
      rmSync(p.at(name))
    }
    p.put(RELEASE, backup.pem)
    expect(signingProblem(root)).toMatch(/yedek imza anahtarı/)
  })
})

describe('installed Yakalas know the keys of the last release: one of them has to sign the next', () => {
  const git = (...args: string[]): string =>
    execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.org', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' })
  const list = (): string => readFileSync(p.at('update-keys.json'), 'utf8')
  /** What is in the folder now becomes a commit, and this tag's. */
  const release = (version: string): void => {
    if (!existsSync(p.at('.git'))) git('init', '-q')
    git('add', 'update-keys.json', 'package.json', 'release-notes.json')
    git('commit', '-q', '--allow-empty', '-m', version)
    git('tag', `v${version}`)
  }
  /** `npm run update:key`, with what is asked on the way. */
  const change = async (...args: string[]): Promise<void> => {
    const { aside } = await p.run([...args, '--no-passphrase', '--backup-to', 'H:\\'], person([]))
    // The one that was replaced. Without a pass phrase it must not stay in keys\, the owner's has one.
    if (aside) rmSync(aside)
  }
  const replace = (known: Entry): Promise<void> => change('--replace-key', '--backup-from', 'H:\\', '--known-backup', known.id)
  /** Signs it with the keys of now. Can a Yakala with these keys read it? */
  const reaches = async (keys: readonly TrustedKey[]): Promise<boolean> => {
    p.dist()
    await signRelease({ root })
    try {
      return read(keys).version === '1.0.7'
    } catch {
      return false
    }
  }
  const STRANGER = /^kurulu Yakala'lar bu sürümü kabul etmez: v1\.0\.6 ile gelenler yayın anahtarını \([0-9a-f]{8}\) tanımıyor\. .+GELISTIRME\.md/

  // The last release was made before the backup was moved and published after it: "published since?" was answered by its day.
  it('a change that was taken for published and is not: nothing is signed, and what GELISTIRME.md says repairs it', async () => {
    const installed = (await p.keys()).keys
    release('1.0.6')
    await change('--new-backup')
    const moved = updateKeys(root)
    git('commit', '-q', '-a', '-m', 'the backup has moved')
    await replace(moved[1])
    p.dist()
    expect(signingProblem(root)).toMatch(STRANGER)
    await expect(signRelease({ root })).rejects.toThrow(STRANGER)
    expect(existsSync(p.at('Paketler', 'yakala-update.json'))).toBe(false)
    // Also once this version has its tag, and when it was committed.
    release('1.0.7')
    expect(signingProblem(root)).toMatch(STRANGER)

    const last = git('log', '--format=%h', '--', 'update-keys.json').split('\n')[0]
    git('checkout', `${last}~1`, '--', 'update-keys.json')
    expect(updateKeys(root)).toEqual(moved)
    rmSync(p.at(RELEASE))
    await replace(installed[1])
    expect(updateKeys(root).map((k) => k.id)).toEqual([installed[1].id, moved[1].id])
    expect(await reaches(installed)).toBe(true)
  })

  it('a change that was published and is taken for one that was not', async () => {
    const before = (await p.keys()).keys
    await change('--new-backup')
    release('1.0.6')
    await replace(before[1])
    p.dist()
    expect(signingProblem(root)).toMatch(STRANGER)
  })

  it('every other way is right: no change, another backup, the backup in place of the release key', async () => {
    const installed = (await p.keys()).keys
    release('1.0.6')
    expect(await reaches(installed)).toBe(true)
    await change('--new-backup')
    expect(await reaches(installed)).toBe(true)
    await replace(installed[1])
    release('1.0.7')
    expect(await reaches(installed)).toBe(true)
  })

  it('a release that was the first, one without keys, and keys that were begun anew (both were lost, or it is a fork)', async () => {
    release('1.0.5')
    const first = (await p.keys()).keys
    expect(await reaches(first)).toBe(true)
    release('1.0.6')
    p.put('update-keys.json', '{ "keys": [] }')
    rmSync(p.at(RELEASE))
    const { keys } = await p.run(['--new-key', '--no-passphrase', '--backup-to', 'I:\\'], person([]))
    expect(await reaches(keys)).toBe(true)
    expect(await reaches(first)).toBe(false)
    expect(JSON.parse(list())).toEqual({ keys })
  })
})

describe('after publishing', () => {
  const INSTALLER = 'Yakala-Setup-1.0.7.exe'
  const list = (o: Record<string, string> = {}): string => {
    const exe = sha(readFileSync(p.at('Paketler', INSTALLER)))
    return Object.entries({ 'Yakala-Setup-1.0.7.exe': exe, 'Yakala-Setup.exe': exe, 'Yakala.mcpb': sha('x'), ...o })
      .filter(([, hash]) => hash)
      .map(([name, hash]) => `${hash}  ${name}\n`)
      .join('')
  }
  /** GitHub: every file that is asked for, with its status and size. */
  const github =
    (o: { file?: Buffer; sums?: string; gone?: string[]; size?: Record<string, string | null> } = {}, asked: string[] = []) =>
    async (url: string, init?: { method?: string }): Promise<Response> => {
      asked.push(`${init?.method} ${url}`)
      const name = url.slice(url.lastIndexOf('/') + 1)
      if (o.gone?.includes(name)) return new Response(null, { status: 404 })
      if (name === 'yakala-update.json') return new Response(new Uint8Array(o.file ?? manifestFile()))
      if (name === 'SHA256SUMS.txt') return new Response(o.sums ?? list())
      expect(init?.method).toBe('HEAD')
      const size = o.size && name in o.size ? o.size[name] : '1500000'
      return new Response(null, { headers: size === null ? {} : { 'content-length': size } })
    }
  const look = (o?: Parameters<typeof github>[0], asked?: string[]): Promise<string[]> => checkPublished({ root, fetcher: github(o, asked) })

  beforeEach(async () => {
    await p.keys()
    await signRelease({ root })
  })

  it('the signed file, the list and the sizes agree: nothing is downloaded but two small files', async () => {
    const asked: string[] = []
    expect(await look({}, asked)).toEqual([])
    expect(asked).toEqual([
      `GET ${REPO}/releases/latest/download/yakala-update.json`,
      `GET ${REPO}/releases/latest/download/SHA256SUMS.txt`,
      `HEAD ${REPO}/releases/download/v1.0.7/Yakala-Setup-1.0.7.exe`,
      `HEAD ${REPO}/releases/latest/download/Yakala-Setup.exe`
    ])
    expect(await look({ sums: list().replaceAll('  ', ' *').replaceAll('\n', '\r\n') })).toEqual([])
  })

  it('finds forgotten files', async () => {
    expect(await look({ gone: ['yakala-update.json'] })).toEqual([expect.stringMatching(/^yakala-update\.json sürümde yok \(HTTP 404\)/)])
    expect(await look({ gone: ['SHA256SUMS.txt'] })).toEqual([expect.stringMatching(/^SHA256SUMS\.txt sürümde yok/)])
    expect(await look({ gone: ['Yakala-Setup.exe'] })).toEqual([expect.stringMatching(/^Yakala-Setup\.exe sürümde yok/)])
    expect(await look({ gone: [INSTALLER] })).toEqual([expect.stringMatching(/^Yakala-Setup-1\.0\.7\.exe sürümde yok/)])
  })

  it('finds another installer: by its size, or by its place in the list', async () => {
    expect(await look({ size: { [INSTALLER]: '1499999' } })).toEqual([`${INSTALLER}: GitHub'daki 1499999 bayt, imzalanan 1500000 bayt`])
    expect(await look({ size: { 'Yakala-Setup.exe': null } })).toEqual(["Yakala-Setup.exe: GitHub'daki ? bayt, imzalanan 1500000 bayt"])
    expect(await look({ sums: list({ [INSTALLER]: sha('an older build') }) })).toEqual([`${INSTALLER}: SHA256SUMS.txt başka bir dosyanın özetini veriyor`])
    expect(await look({ sums: list({ 'Yakala-Setup.exe': '' }) })).toEqual(['Yakala-Setup.exe: SHA256SUMS.txt onu saymıyor'])
  })

  it('finds an older release, and a file that installed Yakalas would not believe', async () => {
    const genuine = manifestFile()
    p.put('package.json', JSON.stringify({ ...(JSON.parse(readFileSync(p.at('package.json'), 'utf8')) as object), version: '1.0.8' }))
    expect(await look({ file: genuine })).toEqual(["GitHub'daki son sürüm 1.0.7, beklenen 1.0.8"])
    const asked: string[] = []
    p.put('update-keys.json', JSON.stringify({ keys: [updateKeys(root)[1]] }))
    expect(await look({ file: genuine }, asked)).toEqual([expect.stringMatching(/^yakala-update\.json: kurulu Yakala'lar bunu kabul etmez \(no trusted key/)])
    // Nothing that nobody signed is followed.
    expect(asked).toHaveLength(1)
    expect(await look({ file: Buffer.from('<html>') })).toEqual([expect.stringMatching(/not JSON/)])
  })
})
