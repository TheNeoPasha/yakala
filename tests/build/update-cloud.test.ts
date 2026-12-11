/**
 * The backup key in a folder that a program copies to the internet (`npm run update:key`, scripts/lib/key-cloud.mjs):
 * which folder, the two pass phrases, what is written there and what never is, and how it is read when the release
 * key is gone. Every folder and every variable is passed in (update-project.ts): nothing here looks for the cloud
 * folders of the computer it runs on.
 */
import { spawnSync } from 'node:child_process'
import { createPrivateKey, createPublicKey } from 'node:crypto'
import fs, { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { keyId, readManifest, type TrustedKey } from '../../src/main/update/manifest'
import { APP_ID } from '../../src/shared/constants'
// @ts-expect-error no type declarations
import * as cloudLib from '../../scripts/lib/key-cloud.mjs'
// @ts-expect-error no type declarations
import * as stickLib from '../../scripts/lib/key-stick.mjs'
// @ts-expect-error no type declarations
import * as lib from '../../scripts/lib/update-manifest.mjs'
import { Cancelled, everything, keysCommand, nobody, PASSPHRASE, person, phrases, pretendedProject, RELEASE, signingProblem, signRelease, tree, updateKeys, type Computer, type Entry, type Env, type Io, type Project } from './update-project'

type Undo = (() => void)[]
const { isLocked, newKey, newPassphrase } = lib as { isLocked(pem: string): boolean; newKey(): object; newPassphrase(): string }
const { cloudPlaces, hasLocked, writeLocked } = cloudLib as {
  cloudPlaces(env: Env, look: Computer['look']): { name: string; typed: string; path: string }[]
  hasLocked(path: string): boolean
  writeLocked(folder: string, o: { key: object; passphrase?: string; date: string }, undo?: Undo): string
}
const { hasBackup, placeOf, takeBack } = stickLib as {
  hasBackup(folder: string, id: string, passphrase?: string): boolean
  placeOf(folder: string): { path: string; drive: string }
  takeBack(undo: Undo): string
}

const made: string[] = []
afterAll(() => {
  vi.unstubAllEnvs()
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

let p: Project
/** What the pretended account says: Dropbox is D:\Dropbox, OneDrive is C:\OneDrive. */
let env: Env
beforeEach(() => {
  vi.stubEnv('SystemDrive', 'C:')
  p = pretendedProject()
  made.push(p.base)
  env = p.cloud()
})

const OWN = 'Yakala-yedek-anahtar'
const NOTE = 'Yakala-yedek-anahtar-OKU-BENI.txt'
const nameOf = (key: Entry): string => `Yakala-yedek-anahtar-${key.id.slice(0, 8)}.pem`
const dropbox = (...more: string[]): string => join(p.drive('D'), 'Dropbox', ...more)
const oneDrive = (...more: string[]): string => join(p.drive('C'), 'OneDrive', ...more)
const text = (file: string): string => readFileSync(file, 'utf8')
const keyIn = (folder: string): string => tree(folder).find((f) => f.endsWith('.pem')) as string
const release = (): string => text(p.at(RELEASE))
const idOf = (pem: string, passphrase?: string): string => keyId(createPublicKey(createPrivateKey({ key: pem, ...(passphrase ? { passphrase } : {}) })).export({ type: 'spki', format: 'der' }))
/** Every file with what is in it, and the folders: an empty one that stayed behind is a difference too. */
const state = (): unknown => [tree(p.base), everything(p.base)]

const WHERE = 'Numarasını yaz (vazgeçmek için Enter)'
const PICK = "Başka bir bulutsa klasörünü Dosya Gezgini'nde aç ve adres çubuğundaki yolu kopyala.\n   Numarasını yaz ya da kopyaladığın yolu yapıştır"
const PASTE = "Bulut klasörünü Dosya Gezgini'nde aç ve adres çubuğundaki yolu kopyala.\n   Kopyaladığın yolu yapıştır, örneğin D:\\Dropbox"
const BACK = 'Kaydettiğin yere bakarak yaz (yazdıkların görünmez):'
const YEDEK = 'Yedek parolası (yazdıkların görünmez):'
const PUBLISHED = 'evet ya da hayır yaz (vazgeçmek için Enter)'
const STICK = 'Yedek anahtarın yazılacağı USB belleğin klasörü, örneğin H:\\'
const SECOND = 'İkinci belleğin klasörü (istemiyorsan yalnızca Enter)'
const LOCKED_THERE = 'Orada kilitli dursun mu? Kilidi ayrı bir parola açar: Yedek parolası. (evet / hayır)'

interface Sheet {
  keys: Entry[]
  file: string
  screen: string
  /** What is on the sheet of paper now. */
  yayin: string
  yedek: string
}
/** The keys as somebody makes them who has Dropbox and no stick. */
async function inCloud(): Promise<Sheet> {
  const me = person(['2', '1'])
  const { keys, file } = await p.run(['--new-key'], me, env)
  const [yayin, yedek] = phrases(me.screen())
  return { keys, file, screen: me.screen(), yayin, yedek }
}
/** On a day of December 2026. The computer's own day counts: right after midnight and before it, UTC is elsewhere. */
async function onDay<T>(day: number, hour: number, fn: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, day, hour, 30) })
  try {
    return await fn()
  } finally {
    vi.useRealTimers()
  }
}
/** Types a new pass phrase as it is shown, and these where the Yedek parolası is asked for. */
const opensWith =
  (...typed: string[]) =>
  (shown: string, question: string): string =>
    question.includes('Yedek parolası') ? (typed.shift() ?? 'Ctrl+C') : shown

/** Can a Yakala that trusts `keys` read what is signed now? */
async function reaches(keys: readonly TrustedKey[], passphrase: string): Promise<boolean> {
  p.dist()
  await signRelease({ root: p.root, ask: async () => passphrase })
  try {
    return readManifest(readFileSync(p.at('Paketler', 'yakala-update.json')), keys, { appId: APP_ID }).version === '1.0.7'
  } catch {
    return false
  }
}

/** Nothing is broken in the middle of a word where a terminal has 120 columns. */
function easyToRead(screen: string): void {
  expect(screen).not.toMatch(/[\u2014\u2013]/)
  for (const line of screen.split('\n')) if (!line.includes(p.base)) expect(line.length, line).toBeLessThanOrEqual(116)
}

/** A locked file that still opens, but another key comes out of it: one bit of what is locked has changed. */
function damaged(pem: string): string {
  const [whole, body] = /KEY-----\n([^-]+)-----END/.exec(pem) as RegExpExecArray
  const bytes = Buffer.from(body, 'base64')
  bytes[bytes.length - 40] ^= 1
  return pem.replace(whole, whole.replace(body, bytes.toString('base64').replace(/(.{64})/g, '$1\n') + '\n'))
}

describe('the folders that programs copy to the internet', () => {
  const said = (o: object | string, where = 'Local'): void => {
    mkdirSync(join(p.base, 'profil', where, 'Dropbox'), { recursive: true })
    writeFileSync(join(p.base, 'profil', where, 'Dropbox', 'info.json'), typeof o === 'string' ? o : JSON.stringify(o))
  }
  const names = (e: Env = env): string[] => cloudPlaces(e, p.look).map((c) => `${c.name}: ${c.typed}`)
  beforeEach(() => {
    for (const d of ['Dropbox (Kişisel)', 'Dropbox (Şirket)']) mkdirSync(join(p.drive('D'), d))
    mkdirSync(join(p.drive('C'), 'OneDrive - Şirket'))
  })

  it('Dropbox says it in its info.json, for a private account and for one of a company, in either of two places', () => {
    expect(names()).toEqual(['Dropbox: D:\\Dropbox', 'OneDrive: C:\\OneDrive'])
    said({ personal: { path: 'D:\\Dropbox (Kişisel)' }, business: { path: 'D:\\Dropbox (Şirket)' } })
    expect(names()).toEqual(['Dropbox: D:\\Dropbox (Kişisel)', 'Dropbox: D:\\Dropbox (Şirket)', 'OneDrive: C:\\OneDrive'])
    rmSync(join(p.base, 'profil', 'Local', 'Dropbox'), { recursive: true })
    said({ business: { path: 'D:\\Dropbox (Şirket)' } }, 'Roaming')
    expect(names()).toEqual(['Dropbox: D:\\Dropbox (Şirket)', 'OneDrive: C:\\OneDrive'])
  })

  it('OneDrive says it in three variables; a folder that several of them name is there once', () => {
    expect(names({ OneDrive: 'C:\\OneDrive', OneDriveConsumer: 'C:\\OneDrive', OneDriveCommercial: 'C:\\OneDrive - Şirket' })).toEqual(['OneDrive: C:\\OneDrive', 'OneDrive: C:\\OneDrive - Şirket'])
    expect(names({ OneDriveCommercial: 'C:\\OneDrive - Şirket' })).toEqual(['OneDrive: C:\\OneDrive - Şirket'])
  })

  it('what is broken, empty or no longer there is left out', () => {
    for (const o of ['', '{', '[]', 'null', '{"personal":null}', '{"personal":{"path":5}}', '{"personal":{"path":""}}', '{"personal":{"path":"D:\\\\Silindi"}}']) {
      said(o)
      expect(names(), o).toEqual(['OneDrive: C:\\OneDrive'])
    }
    expect(names({ OneDrive: '', OneDriveConsumer: 'Q:\\OneDrive' })).toEqual([])
  })

  it('the account of whoever runs this is not asked: only the variables that are passed in', async () => {
    const look = vi.fn(p.look)
    expect(cloudPlaces({}, look)).toEqual([])
    expect(look).not.toHaveBeenCalled()
    for (const [name, value] of Object.entries({ ...env, OneDriveCommercial: '' })) vi.stubEnv(name, value)
    const me = person(['2', 'Ctrl+C'])
    await expect(keysCommand(['--new-key'], { root: p.root, look: p.look, type: p.type, io: me })).rejects.toThrow(Cancelled)
    vi.unstubAllEnvs()
    expect(me.asked).toEqual([WHERE, PASTE])
  })
})

describe('npm run update:key, the backup in the cloud', () => {
  it('asks where it goes, finds the folder itself, and has two pass phrases typed back', async () => {
    const me = person(['2', '1'])
    const { keys, file, backup } = await p.run(['--new-key'], me, env)
    expect(updateKeys(p.root)).toEqual(keys)
    expect(keys.map((k) => k.use)).toEqual(['release', 'backup'])
    expect(me.asked).toEqual([WHERE, PICK, BACK, BACK])
    expect(me.screen()).toContain('     1  Dropbox: D:\\Dropbox\n     2  OneDrive: C:\\OneDrive\n')
    // A folder of its own, whose name says what it is.
    expect(file).toBe(dropbox(OWN, nameOf(keys[1])))
    expect(tree(dropbox())).toEqual([OWN, join(OWN, nameOf(keys[1])), join(OWN, NOTE)].sort())
    expect(tree(oneDrive())).toEqual([])
    // Each pass phrase opens its own key and not the other one.
    const [yayin, yedek, ...more] = phrases(me.screen())
    expect(more).toEqual([])
    expect(yedek).not.toBe(yayin)
    expect(idOf(release(), yayin)).toBe(keys[0].id)
    expect(idOf(text(file), yedek)).toBe(keys[1].id)
    for (const [pem, phrase] of [[release(), yedek], [text(file), yayin], [text(file), '']]) expect(() => idOf(pem, phrase)).toThrow()
    // Nowhere does a key lie open, and no file has a pass phrase in it.
    expect(backup).toBeUndefined()
    for (const [name, data] of Object.entries(everything(p.base))) for (const secret of ['BEGIN PRIVATE KEY', yayin, yedek]) expect(data, name).not.toContain(secret)
  })

  it('says in short numbered steps what it does, which pass phrase is which, and what to do then', async () => {
    const { screen, keys } = await inCloud()
    expect(screen.match(/^\d\. .+$/gm)).toEqual(['1. Bulut klasörü', '2. Parolalar', '3. Anahtarlar'])
    expect(screen).toMatch(/^Yedek anahtar nerede dursun\?$/m)
    expect(screen).toContain('2. Parolalar\n   Tamam, ikisini de kaydettin. Bir daha gösterilmeyecekler.\n')
    expect(screen).toContain(`   Yayın anahtarı bu bilgisayarda: ${join(RELEASE)}\n`)
    const [, first, second] = /^YAYIN PAROLASI\n\n([^]+)^YEDEK PAROLASI\n\n([^]+)^2\. Parolalar$/m.exec(screen) as RegExpExecArray
    for (const page of [first, second]) {
      expect(page).toMatch(PASSPHRASE)
      expect(page).toContain('Parola yöneticine kaydet ya da kâğıda yazıp sakla.')
    }
    expect(first).toMatch(/Her yeni sürümde sorulacak[^]+adını ve bugünün tarihini de yaz: Yayın parolası, \d\d\.\d\d\.\d{4}\.[^]+buluttaki klasöre koyma/)
    expect(second).toMatch(/Yalnızca bir şey ters giderse sorulacak[^]+adını ve bugünün tarihini de yaz: Yedek parolası, \d\d\.\d\d\.\d{4}\. Buluttaki klasöre koyma/)
    // Whoever gets into that account would find both.
    expect(second.replace(/\s+/g, ' ')).toContain('Parola yöneticin bulutla aynı hesaptaysa (Google Drive ile Google, OneDrive ile Microsoft) bunu kâğıda yaz')
    expect(screen.replace(/\s+/g, ' ')).toContain(`Seçeceğin klasörün içinde "${OWN}" adında bir klasör açılır`)
    expect(screen).toMatch(new RegExp(`BİTTİ\\. Şimdi:\\n {2}1\\. .+ Dropbox'a gir\\. Orada\\n.+"${OWN}" klasöründe .+: ${nameOf(keys[1])}\\n.+\\n {2}2\\. Parolaları .+\\n.+\\n {2}3\\. update-keys\\.json .+\\n {2}4\\. .+\`npm run dist\`, sonra \`npm run paket\``))
    expect(screen).not.toMatch(/Belleği (tak|çıkar ve)/)
    easyToRead(screen)
  })

  it('the text beside the key says that it is locked, what it is for, and where the pass phrase is', async () => {
    await inCloud()
    const note = text(dropbox(OWN, NOTE))
    expect(note.startsWith('\ufeffYAKALA YEDEK ANAHTARI\r\n')).toBe(true)
    expect(note.replaceAll('\r\n', '')).not.toContain('\n')
    const said = note.replace(/\s+/g, ' ')
    for (const must of ['Dosya kilitlidir', 'BU KLASÖRÜ SİLME', 'NE İŞE YARAR?', 'NE ZAMAN GEREKİR? Yalnızca o gün', 'npm run update:key', 'YEDEK PAROLASI NEREDE? Burada değil: bir kâğıtta ya da parola yöneticisinde', 'Kilitli de olsa bu dosyayı kimseye verme']) expect(said).toContain(must)
    // It is not the text of the stick, and nothing secret is in it.
    expect(note).not.toMatch(/[\u2014\u2013]|USB|bellek/i)
    expect(note).not.toMatch(PASSPHRASE)
    easyToRead(note.replaceAll('\r', ''))
  })

  it('an open key is never written, not for a moment and not under another name', async () => {
    const real = { openSync: fs.openSync, writeFileSync: fs.writeFileSync, fsyncSync: fs.fsyncSync, renameSync: fs.renameSync }
    const opened = new Map<unknown, string>()
    const written: { file: string; data: Buffer }[] = []
    const onDisk: unknown[] = []
    const renamed: string[] = []
    Object.assign(fs, {
      openSync: (...a: Parameters<typeof real.openSync>) => {
        const fd = real.openSync(...a)
        opened.set(fd, String(a[0]))
        return fd
      },
      writeFileSync: (...a: Parameters<typeof real.writeFileSync>) => {
        written.push({ file: opened.get(a[0]) ?? String(a[0]), data: Buffer.from(a[1] as string) })
        real.writeFileSync(...a)
      },
      fsyncSync: (fd: number) => {
        onDisk.push(opened.get(fd))
        real.fsyncSync(fd)
      },
      renameSync: (...a: Parameters<typeof real.renameSync>) => {
        renamed.push(String(a[1]))
        real.renameSync(...a)
      }
    })
    syncBuiltinESMExports()
    let sheet: Sheet
    try {
      sheet = await inCloud()
    } finally {
      Object.assign(fs, real)
      syncBuiltinESMExports()
    }
    // Everything that came to lie in the cloud folder was seen here, and went through to the disk.
    const inThere = written.map((w) => w.file).filter((file) => file.startsWith(dropbox()))
    expect(inThere).toEqual(expect.arrayContaining(Object.keys(everything(dropbox()))))
    expect(onDisk).toEqual(expect.arrayContaining([p.at(RELEASE), ...Object.keys(everything(dropbox()))]))
    expect(renamed.filter((file) => file.startsWith(dropbox()))).toEqual([])
    const key = createPrivateKey({ key: text(sheet.file), passphrase: sheet.yedek })
    const seed = Buffer.from(key.export({ format: 'jwk' }).d as string, 'base64url')
    const secrets = [seed, seed.toString('hex'), seed.toString('base64'), seed.toString('base64url'), String(key.export({ type: 'pkcs8', format: 'pem' })).split('\n')[1], 'BEGIN PRIVATE KEY', sheet.yayin, sheet.yedek]
    for (const { file, data } of written) for (const secret of secrets) expect(data.includes(secret), file).toBe(false)
  })

  it('the only way in there takes no pass phrase but one of ours', () => {
    const key = newKey()
    const ours = newPassphrase()
    for (const passphrase of [undefined, '', ' ', 'parola', ours.toLowerCase(), ours.replaceAll('-', ''), ours.slice(1), `${ours}-${ours}`, `${ours}\n`]) {
      expect(() => writeLocked(dropbox(OWN), { key, passphrase, date: '2026-12-03' }), passphrase).toThrow('buluta yalnızca kilitli bir anahtar yazılır')
    }
    expect(tree(dropbox())).toEqual([])
    const pem = text(writeLocked(dropbox(OWN), { key, passphrase: ours, date: '2026-12-03' }))
    expect(pem).toMatch(/^Yakala-yedek-anahtar: [0-9a-f]{16}, 2026-12-03\n-----BEGIN ENCRYPTED PRIVATE KEY-----\n/)
    expect(pem.split('\n')[0]).toBe(`Yakala-yedek-anahtar: ${idOf(pem, ours)}, 2026-12-03`)
    // A text is not locked as long as an open key is in it as well.
    expect([pem, `${pem}-----BEGIN PRIVATE KEY-----\n`].map(isLocked)).toEqual([true, false])
  })

  it('anything but 1 or 2 is asked again, and Enter ends it', async () => {
    const before = state()
    const me = person(['0', '3', 'bulut', ''])
    await expect(p.run(['--new-key'], me, env)).rejects.toThrow(/^vazgeçildi$/)
    expect(me.asked).toEqual([WHERE, WHERE, WHERE, WHERE])
    expect(state()).toEqual(before)
  })
})

describe('which folder', () => {
  it('one inside a known folder can be typed, and there is nothing more to ask', async () => {
    mkdirSync(dropbox('Belgeler'))
    const me = person(['2', '"D:\\Dropbox\\Belgeler"'])
    const { file } = await p.run(['--new-key'], me, env)
    expect(dirname(file)).toBe(dropbox('Belgeler', OWN))
    expect(me.asked).toEqual([WHERE, PICK, BACK, BACK])
    expect(me.screen()).toContain("Dropbox'a gir")
  })

  it('the computer’s own disks are all right here: there is a copy elsewhere', async () => {
    const me = person(['2', '2'])
    const { file } = await p.run(['--new-key'], me, env)
    expect(dirname(file)).toBe(oneDrive(OWN))
    expect(me.screen()).toContain("OneDrive'a gir")
  })

  it('one that no program is known to copy: asked in plain words, and only a yes will do', async () => {
    mkdirSync(join(p.drive('D'), 'Drive'))
    const me = person(['2', 'D:\\Drive', 'hayır', 'D:\\Drive', '', 'D:\\Drive', 'evet'])
    const { file } = await p.run(['--new-key'], me)
    expect(me.asked.slice(1, 3)).toEqual([PASTE, 'Oradaki dosyalar gerçekten internete kopyalanıyor mu, örneğin telefonundan da görünüyor mu? (evet / hayır)'])
    expect(me.said()).toMatch(/internete kopyalanıp kopyalanmadığı buradan anlaşılmıyor\. .*bilgisayarla birlikte kaybolur/)
    expect(me.said()).not.toContain('Bu bilgisayarda bulunanlar')
    expect(me.asked.filter((q) => q.startsWith('Oradaki dosyalar'))).toHaveLength(3)
    expect(dirname(file)).toBe(join(p.drive('D'), 'Drive', OWN))
    expect(me.screen()).toContain('bulut hesabına gir')
    easyToRead(me.screen())
  })

  it('never in the project, in keys\\ or on the network, and only where there is a folder; it asks again', async () => {
    for (const d of ['keys', 'Dropbox']) mkdirSync(p.at(d))
    const me = person(['2', '', p.root, p.at('Dropbox'), p.at('keys'), 'N:\\', '\\\\sunucu\\ortak', 'D:\\Yok', '7', '1'])
    const { file } = await p.run(['--new-key'], me, env)
    expect(me.said().match(/bu projenin içinde\. Proje kaybolur ya da çalınırsa yedek de onunla gider/g)).toHaveLength(3)
    expect(me.said().match(/ağdaki bir klasör/g)).toHaveLength(2)
    expect(me.said()).toMatch(/D:\\Yok diye bir klasör yok\. .+ 7 diye bir klasör yok\. /)
    expect(me.said().match(/diye bir klasör yok/g)).toHaveLength(2)
    expect(dirname(file)).toBe(dropbox(OWN))
    expect(tree(p.root).filter((f) => f.includes(OWN))).toEqual([])
  })

  it('and not through a link that leads there', async () => {
    mkdirSync(p.at('keys'))
    symlinkSync(p.root, dropbox('proje'), 'junction')
    symlinkSync(p.at('keys'), dropbox(OWN), 'junction')
    const me = person(['2', '1', 'D:\\Dropbox\\proje', '2'])
    const { file } = await p.run(['--new-key'], me, env)
    expect(me.said().match(/bu projenin içinde/g)).toHaveLength(2)
    expect(dirname(file)).toBe(oneDrive(OWN))
    expect(tree(p.at('keys'))).toEqual(['update-release-key.pem'])
    // keys\ itself may be a link: where it leads, the release key is.
    const elsewhere = join(p.drive('D'), 'Anahtarlar')
    renameSync(p.at('keys'), elsewhere)
    symlinkSync(elsewhere, p.at('keys'), 'junction')
    const there = person(['2', 'D:\\Anahtarlar', 'Ctrl+C'])
    await expect(p.run(['--new-backup'], there, env)).rejects.toThrow(Cancelled)
    expect(there.said()).toContain('bu projenin içinde')
    // A folder that the cloud program does not copy, behind a link in one that it does.
    mkdirSync(join(p.drive('D'), 'Yerel'))
    rmSync(dropbox(OWN))
    symlinkSync(join(p.drive('D'), 'Yerel'), dropbox(OWN), 'junction')
    const doubt = person(['2', '1', 'Ctrl+C'])
    await expect(p.run(['--new-backup'], doubt, env)).rejects.toThrow(Cancelled)
    expect(doubt.said()).toContain('buradan anlaşılmıyor')
  })

  it('the folder of its own is used again, whether it is typed or the one above; nothing in it is touched', async () => {
    await inCloud()
    writeFileSync(dropbox(OWN, NOTE), 'kendi notum')
    for (const typed of ['1', `D:\\Dropbox\\${OWN}`]) {
      const before = everything(dropbox())
      const { file } = await p.run(['--new-backup'], person(['2', typed]), env)
      expect(dirname(file)).toBe(dropbox(OWN))
      expect(everything(dropbox())).toEqual({ ...before, [file]: readFileSync(file, 'latin1') })
    }
  })
})

describe('a stick stays a stick', () => {
  it('its open key never goes into a folder that is known to be copied, whatever the flags say', async () => {
    mkdirSync(dropbox('Belgeler'))
    const me = person(['1', 'D:\\Dropbox\\Belgeler', 'hayır', 'H', 'C:\\OneDrive', ''])
    await p.run(['--new-key'], me, env)
    expect(me.said()).toMatch(/D:\\Dropbox\\Belgeler internete kopyalanan bir klasör \(Dropbox\)\. Yedek anahtar oraya kilitlenmeden yazılmaz\./)
    expect(me.said()).toContain('C:\\OneDrive internete kopyalanan bir klasör (OneDrive)')
    expect(me.asked).toEqual([WHERE, STICK, LOCKED_THERE, STICK, BACK, SECOND, SECOND])
    const before = state()
    for (const folder of ['D:\\Dropbox', 'D:\\Dropbox\\Belgeler', 'C:\\OneDrive']) {
      await expect(p.run(['--new-backup', '--backup-to', folder, '--any-folder'], nobody(), env)).rejects.toThrow(/oraya kilitlenmeden yazılmaz\. .*--backup-to-cloud ver$/)
      await expect(p.run(['--new-backup', '--backup-to', 'I:\\', '--backup-to', folder, '--any-folder'], nobody(), env)).rejects.toThrow(/oraya kilitlenmeden yazılmaz/)
    }
    expect(state()).toEqual(before)
    expect([tree(dropbox()), tree(oneDrive())]).toEqual([['Belgeler'], []])
  })

  it('a cloud folder at the question for the stick: the command goes on there, locked, and never sends anybody away', async () => {
    const me = person(['1', 'D:\\Dropbox', 'evet'])
    const { keys, file, backup } = await p.run(['--new-key'], me, env)
    expect(me.asked).toEqual([WHERE, STICK, LOCKED_THERE, BACK, BACK])
    expect([dirname(file), backup]).toEqual([dropbox(OWN), undefined])
    const [yayin, yedek] = phrases(me.screen())
    expect([idOf(release(), yayin), idOf(text(file), yedek)]).toEqual(keys.map((k) => k.id))
    expect(me.screen()).toContain("Dropbox'a gir")
    expect(me.said()).not.toMatch(/yeniden çalıştır|Bu bilgisayarda bulunanlar/)
    easyToRead(me.screen())
  })

  it('a cloud that says nowhere where it is: the locked key that the command put there gives it away', async () => {
    const drive = (...more: string[]): string => join(p.drive('D'), 'Drive', ...more)
    mkdirSync(drive('Belgeler'), { recursive: true })
    const { file } = await p.run(['--new-key'], person(['2', 'D:\\Drive', 'evet']))
    mkdirSync(join(p.drive('D'), 'Kopya'))
    cpSync(file, join(p.drive('D'), 'Kopya', 'yedek (1).pem'))
    const before = everything(p.drive('D'))
    for (const typed of ['D:\\Drive', `D:\\Drive\\${OWN}`, 'D:\\Drive\\Belgeler', 'D:\\Kopya']) {
      const me = person(['1', typed, 'hayır', 'Ctrl+C'])
      await expect(p.run(['--new-backup'], me), typed).rejects.toThrow(Cancelled)
      // Nobody is asked whether that is a USB disk: a yes by mistake would put an open key into the cloud.
      expect(me.asked).toEqual([WHERE, STICK, LOCKED_THERE, STICK])
      expect(me.said()).toContain(`${typed} internete kopyalanıyor olabilir: bu komut oraya kilitli bir yedek koymuş. Yedek anahtar oraya kilitlenmeden yazılmaz.`)
      await expect(p.run(['--new-backup', '--backup-to', typed, '--any-folder'], nobody())).rejects.toThrow(/oraya kilitlenmeden yazılmaz\. .*--backup-to-cloud ver$/)
    }
    expect(everything(p.drive('D'))).toEqual(before)
    // What can be pulled out is a stick, also where somebody has copied the folder to it.
    cpSync(drive(OWN), join(p.drive('H'), OWN), { recursive: true })
    const me = person(['1', 'H', ''])
    expect(dirname((await p.run(['--new-backup'], me)).file)).toBe(p.drive('H'))
    expect(me.asked).toEqual([WHERE, STICK, SECOND])
    // The folder's name is enough when the file was deleted there. Only a .pem is looked into: anything else may not
    // be on this computer yet, and would be fetched for it.
    renameSync(file, drive('not.txt'))
    expect([drive(OWN), drive(OWN, 'x'), drive()].map(hasLocked)).toEqual([true, true, false])
  })

  it('when the release key is gone as well: the next release still reaches every installed Yakala', async () => {
    const before = await inCloud()
    const me = person(['1', '1', 'D:\\Dropbox', 'evet'], opensWith(before.yedek))
    const { keys } = await p.run(['--new-key'], me, env)
    expect(keys[0].id).toBe(before.keys[1].id)
    expect(me.said()).not.toContain('yeniden çalıştır')
    expect(await reaches(before.keys, phrases(me.screen())[0])).toBe(true)
  })

  it('the second stick: the keys are made, so another stick or none, and no word about the cloud', async () => {
    const me = person(['1', 'H', 'D:\\Dropbox', ''])
    await p.run(['--new-key'], me, env)
    const said = me.said().slice(me.said().indexOf('4. İkinci USB bellek'))
    expect(said).toMatch(/oraya kilitlenmeden yazılmaz\. İkinci bir belleğin yoksa yalnızca Enter\. İkinci belleğin klasörü/)
    expect(said).not.toMatch(/vazgeç,|yeniden çalıştır|bulutta/i)
  })

  it('a stick that fails when the key is to be written: the cloud will do there too, with a pass phrase of its own', async () => {
    const me = person(['1', 'H', 'D:\\Dropbox', 'evet'], (shown) => {
      rmSync(p.drive('H'), { recursive: true, force: true })
      return shown
    })
    const { keys, file } = await p.run(['--new-key'], me, env)
    expect(me.asked).toEqual([WHERE, STICK, BACK, STICK, LOCKED_THERE, BACK])
    const [yayin, yedek] = phrases(me.screen())
    expect([idOf(release(), yayin), idOf(text(file), yedek)]).toEqual(keys.map((k) => k.id))
    expect(me.said()).toMatch(/Belleğe yazılamadı \(ENOENT\)\. .* Tamam, Yedek parolasını da kaydettin\. .* Yedek anahtar kilitlendi/)
  })
})

describe('whatever goes wrong', () => {
  it('Ctrl+C at any question: nothing has changed, and it says which pass phrases are void', async () => {
    const before = state()
    const onPage = (n: number) => {
      let page = 0
      return (shown: string): string => (++page === n ? 'Ctrl+C' : shown)
    }
    for (const [answers, page, said] of [
      [['Ctrl+C'], 0, /^vazgeçildi$/],
      [['2', 'Ctrl+C'], 0, /^vazgeçildi$/],
      [['2', 'D:\\', 'Ctrl+C'], 0, /^vazgeçildi$/],
      [['2', '1'], 1, /^vazgeçildi\. Hiçbir şey değişmedi\. Az önce gösterilen Yayın parolası geçersiz, sil$/],
      [['2', '1'], 2, /^vazgeçildi\. Hiçbir şey değişmedi\. Az önce gösterilen Yayın parolası ile Yedek parolası geçersiz, sil$/]
    ] as [string[], number, RegExp][]) {
      const end = await p.run(['--new-key'], person(answers, onPage(page)), env).catch((e: unknown) => e)
      expect(end).toBeInstanceOf(Cancelled)
      expect((end as Error).message).toMatch(said)
      expect(state()).toEqual(before)
    }
  })

  it('the pass phrases from before are not meant: it names the new ones, and says that the others stay', async () => {
    const { yedek } = await inCloud()
    const before = state()
    const onPage = (n: number) => {
      let page = 0
      return (shown: string, question: string): string => (question.includes('Yedek parolası') ? yedek : ++page === n ? 'Ctrl+C' : shown)
    }
    const isVoid = (names: string): string => `Hiçbir şey değişmedi. Az önce gösterilen ${names} geçersiz, sil. Daha önce sakladıkların geçerli, onlara dokunma`
    const both = 'yeni Yayın parolası ile yeni Yedek parolası'
    for (const [flag, page, names] of [['--new-backup', 1, 'yeni Yedek parolası'], ['--replace-key', 1, 'yeni Yayın parolası'], ['--replace-key', 2, both]] as [string, number, string][]) {
      await expect(p.run([flag], person(['2', '1'], onPage(page)), env)).rejects.toThrow(new RegExp(`^vazgeçildi\\. ${isVoid(names)}$`))
    }
    expect(state()).toEqual(before)
    // The same when it was written down, and then the keys could not be.
    p.put('update-keys.json.yeni/x', 'x')
    for (const [flag, names] of [['--new-backup', 'yeni Yedek parolası'], ['--replace-key', both]]) {
      await expect(p.run([flag], person(['2', '1'], onPage(0)), env)).rejects.toThrow(new RegExp(`\\. ${isVoid(names)}$`))
    }
  })

  it('a pass phrase that was copied wrong is asked for again, on each page', async () => {
    const typed: string[] = []
    const me = person(['2', '1'], (shown) => {
      // A slip of the pen; right; the one from the page before; right, as people write.
      const next = [shown.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')), shown, typed[1], shown.toLowerCase().replaceAll('-', ' ')][typed.length]
      typed.push(next)
      return next
    })
    const { keys, file } = await p.run(['--new-key'], me, env)
    expect(me.screen().match(/Aynı değil/g)).toHaveLength(2)
    const [yayin, yedek] = phrases(me.screen())
    expect(idOf(release(), yayin)).toBe(keys[0].id)
    expect(idOf(text(file), yedek)).toBe(keys[1].id)
  })

  it('however often it is copied wrong, the pass phrase stays on its page, right above the question', async () => {
    const me = person(['2', '1'])
    let page = ''
    /** What was on the page at each question. */
    const pages: string[] = []
    const io: Io = {
      ...me,
      say: (line) => {
        page += `${line}\n`
        me.say(line)
      },
      aside: (fn) => {
        page = ''
        return me.aside((clear) =>
          fn(() => {
            page = ''
            clear()
          })
        )
      },
      askHidden: async (question) => {
        pages.push(page)
        return pages.length % 13 ? 'yanlış' : me.askHidden(question)
      }
    }
    await p.run(['--new-key'], io, env)
    expect(pages).toHaveLength(26)
    for (const [first, ...more] of [pages.slice(0, 13), pages.slice(13)]) {
      const [phrase] = phrases(first)
      expect(first.endsWith(`\n\n    ${phrase}\n\n`)).toBe(true)
      expect(new Set(more)).toEqual(new Set([`${first}Aynı değil. Kaydettiğine bak ve yeniden yaz.\n`]))
    }
  })

  it('nothing is there before both pass phrases were typed back', async () => {
    const before = state()
    let pages = 0
    await p.run(['--new-key'], person(['2', '1'], (shown) => {
      expect(state()).toEqual(before)
      pages++
      return shown
    }), env)
    expect(pages).toBe(2)
  })

  it('a folder that takes no file is a bad one, and the empty file of the try does not stay', async () => {
    // Where the key would lie is what counts: its own folder, when that is there already.
    mkdirSync(dropbox(OWN))
    const tried: string[] = []
    const { writeFileSync: write } = fs
    Object.assign(fs, {
      writeFileSync: (...a: Parameters<typeof write>) => {
        const full = basename(String(a[0])).startsWith('yakala-deneme')
        if (full) tried.push(dirname(String(a[0])))
        write(a[0], full ? '' : a[1], a[2])
        if (full) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
      }
    })
    syncBuiltinESMExports()
    const before = state()
    try {
      for (const [answers, said] of [[['2', '1', 'Ctrl+C'], 'D:\\Dropbox içine yazılamıyor. Dolu ya da'], [['1', 'H', 'Ctrl+C'], 'içine yazılamıyor. Bellek dolu ya da']] as [string[], string][]) {
        const me = person(answers)
        await expect(p.run(['--new-key'], me, env)).rejects.toThrow(Cancelled)
        expect(me.said()).toContain(said)
      }
    } finally {
      Object.assign(fs, { writeFileSync: write })
      syncBuiltinESMExports()
    }
    expect(tried).toEqual([dropbox(OWN), p.drive('H')])
    expect(state()).toEqual(before)
  })

  it('the folder is gone when the keys are to be written: it asks for another, with the same pass phrases', async () => {
    let page = 0
    const me = person(['2', '1', '1', '2'], (shown) => {
      if (++page === 2) rmSync(dropbox(), { recursive: true })
      return shown
    })
    const { keys, file } = await p.run(['--new-key'], me, env)
    expect(me.said()).toMatch(/Bulut klasörüne yazılamadı \(ENOENT\)\. Taşınmış, dolu ya da yazmaya karşı kilitli olabilir\. .*D:\\Dropbox diye bir klasör yok/)
    expect(existsSync(dropbox())).toBe(false)
    expect(dirname(file)).toBe(oneDrive(OWN))
    const [yayin, yedek, ...more] = phrases(me.screen())
    expect(more).toEqual([])
    expect([idOf(release(), yayin), idOf(text(file), yedek)]).toEqual(keys.map((k) => k.id))
  })

  it('what is read back is opened before anything counts: if another key comes out, it is written elsewhere', async () => {
    const { readFileSync: read } = fs
    let reads = 0
    Object.assign(fs, {
      readFileSync: (...a: Parameters<typeof read>) => {
        const data = read(...a)
        return String(a[0]).startsWith(dropbox()) && ++reads === 2 ? damaged(String(data)) : data
      }
    })
    syncBuiltinESMExports()
    const me = person(['2', '1', '2'])
    const run = p.run(['--new-key'], me, env)
    const { keys, file } = await run.finally(() => {
      Object.assign(fs, { readFileSync: read })
      syncBuiltinESMExports()
    })
    expect(me.said()).toContain('Bulut klasörüne yazılamadı (geri okunan anahtar başka).')
    expect(tree(dropbox())).toEqual([])
    expect(dirname(file)).toBe(oneDrive(OWN))
    expect(idOf(text(file), phrases(me.screen())[1])).toBe(keys[1].id)
  })

  it('a release key that is not read back as it was written undoes everything, and such a stick is a bad one', async () => {
    const before = state()
    const { readFileSync: read } = fs
    let bad = p.at(RELEASE)
    Object.assign(fs, {
      readFileSync: (...a: Parameters<typeof read>) => {
        const data = read(...a)
        return String(a[0]).startsWith(bad) ? Buffer.concat([Buffer.from(data as string), Buffer.alloc(1)]) : data
      }
    })
    syncBuiltinESMExports()
    try {
      await expect(p.run(['--new-key'], person(['2', '1']), env)).rejects.toThrow(/update-release-key\.pem yazıldığı gibi geri okunmuyor\. Hiçbir şey değişmedi\. /)
      expect(state()).toEqual(before)
      bad = p.drive('H')
      const me = person(['1', 'H', 'I', ''])
      expect(dirname((await p.run(['--new-key'], me, env)).file)).toBe(p.drive('I'))
      expect(me.said()).toMatch(/Belleğe yazılamadı \(.+\.pem yazıldığı gibi geri okunmuyor\)\. /)
      expect(tree(p.drive('H'))).toEqual([])
    } finally {
      Object.assign(fs, { readFileSync: read })
      syncBuiltinESMExports()
    }
  })

  it.each([
    ['the list of keys cannot be written', 'update-keys.json.yeni/x'],
    ['the release key cannot be written', 'keys']
  ])('%s: everything is as it was, and the command can be run again', async (_what, obstacle) => {
    p.put(obstacle, 'x')
    const before = state()
    await expect(p.run(['--new-key'], person(['2', '1']), env)).rejects.toThrow(/\. Hiçbir şey değişmedi\. Az önce gösterilen Yayın parolası ile Yedek parolası geçersiz, sil$/)
    expect(state()).toEqual(before)
    // A folder of its own that was there before stays, with what is in it.
    mkdirSync(dropbox(OWN))
    writeFileSync(dropbox(OWN, 'eski.txt'), 'x')
    const there = state()
    await expect(p.run(['--new-key'], person(['2', '1']), env)).rejects.toThrow(/Hiçbir şey değişmedi/)
    expect(state()).toEqual(there)
    rmSync(p.at(obstacle.split('/')[0]), { recursive: true })
    const { keys, file, yayin } = await inCloud()
    expect(tree(dropbox(OWN))).toEqual([basename(file), NOTE, 'eski.txt'].sort())
    expect(await reaches(keys, yayin)).toBe(true)
  })

  it.each([
    ['until the end', true],
    ['for a moment', false]
  ])('something holds the file that only tried the folder, %s: that does not make the folder a bad one', async (_how, always) => {
    mkdirSync(join(p.drive('D'), 'Drive'))
    const probes = (): string[] => tree(p.drive('D')).filter((f) => f.includes('deneme'))
    const { rmSync: remove } = fs
    let held = true
    Object.assign(fs, {
      rmSync: (path: string, o?: fs.RmOptions) => {
        if (held && basename(path).startsWith('yakala-deneme')) throw Object.assign(new Error('EROFS'), { code: 'EROFS', path })
        remove(path, o)
      }
    })
    syncBuiltinESMExports()
    // The same folder twice, and it is taken both times.
    const me = person(['2', 'D:\\Drive', 'hayır', 'D:\\Drive', () => ((held = always), 'evet')])
    const off = person(['2', 'D:\\Drive', 'Ctrl+C'])
    try {
      const { keys, file } = await p.run(['--new-key'], me)
      expect(updateKeys(p.root)).toEqual(keys)
      expect(dirname(file)).toBe(join(p.drive('D'), 'Drive', OWN))
      expect(me.said()).not.toContain('yazılamıyor')
      const left = /Geride kalan: (.+)\. Yalnızca yazma denemesiydi, silebilirsin\./.exec(me.said())?.[1].split(', ') ?? []
      expect(left.map((f) => f.slice(p.drive('D').length + 1)).sort()).toEqual(probes())
      expect(probes()).toHaveLength(always ? 2 : 0)
      await expect(p.run(['--new-backup'], off)).rejects.toThrow(Cancelled)
      expect(off.said().includes('Geride kalan')).toBe(always)
    } finally {
      Object.assign(fs, { rmSync: remove })
      syncBuiltinESMExports()
    }
  })

  it('what cannot be taken back is named, and the rest is taken back all the same', () => {
    let tries = 0
    const done: string[] = []
    const fails = (code: string, path: string) => (): void => {
      throw Object.assign(new Error(code), { code, path })
    }
    // A cloud program or a virus scanner holds a fresh file for a moment.
    const held = (): void => {
      if (++tries < 3) fails('EBUSY', 'D:\\a')()
      done.push('a')
    }
    expect(takeBack([() => void done.push('first'), held])).toBe('')
    expect(done).toEqual(['a', 'first'])
    expect(takeBack([() => void done.push('b'), fails('EROFS', 'H:\\c'), fails('ENOENT', 'H:\\d')])).toBe(' Geride kalan: H:\\d, H:\\c.')
    expect(done).toEqual(['a', 'first', 'b'])
    // Two seconds, not for ever, and only where waiting can help.
    const wait = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out')
    expect(takeBack([fails('EBUSY', 'D:\\e'), fails('EROFS', 'H:\\f')])).toBe(' Geride kalan: H:\\f, D:\\e.')
    expect(wait.mock.calls.map((call) => call[3])).toEqual(Array(20).fill(100))
    wait.mockRestore()
  })

  it('and then it does not say that nothing has changed', async () => {
    p.put('keys', 'x')
    mkdirSync(dropbox(OWN))
    const { rmSync: remove } = fs
    Object.assign(fs, {
      rmSync: (path: string, o?: fs.RmOptions) => {
        if (path.startsWith(dropbox(OWN)) && path.endsWith('.pem') && existsSync(path)) throw Object.assign(new Error('EROFS'), { code: 'EROFS', path })
        remove(path, o)
      }
    })
    syncBuiltinESMExports()
    try {
      await expect(p.run(['--new-key'], person(['2', '1']), env)).rejects.toThrow(/\. Geride kalan: .+\. Projenin anahtarları değişmedi\. Az önce gösterilen Yayın parolası ile Yedek parolası geçersiz, sil$/)
    } finally {
      Object.assign(fs, { rmSync: remove })
      syncBuiltinESMExports()
    }
    // What stayed behind is locked, and no Yakala knows it.
    expect(text(dropbox(OWN, keyIn(dropbox(OWN))))).toContain('BEGIN ENCRYPTED PRIVATE KEY')
    expect(updateKeys(p.root)).toEqual([])
  })
})

describe('is the backup there, and whole?', () => {
  it('a locked file is opened for that, and the right key must come out', async () => {
    const { keys, file, yayin, yedek } = await inCloud()
    const has = (phrase?: string): boolean => hasBackup(dirname(file), keys[1].id, phrase)
    expect(has(yedek)).toBe(true)
    expect([has(yayin), has(), hasBackup(dropbox(), keys[1].id, yedek), hasBackup(dirname(file), keys[0].id, yedek)]).toEqual([false, false, false, false])
    const good = text(file)
    for (const bad of ['', good.slice(0, 150), damaged(good)]) {
      writeFileSync(file, bad)
      expect(has(yedek)).toBe(false)
    }
    // Why the id is compared: the last one opens all the same.
    expect(idOf(damaged(good), yedek)).not.toBe(keys[1].id)
    // An open key is none of a cloud folder, even the right one.
    writeFileSync(file, createPrivateKey({ key: good, passphrase: yedek }).export({ type: 'pkcs8', format: 'pem' }))
    expect([has(yedek), has()]).toEqual([false, true])
  })
})

describe('the release key is lost or stolen, and the backup lies in the cloud', () => {
  it('it is found by itself and opens with its own pass phrase; the new one is written the same way', async () => {
    const before = await inCloud()
    const old = text(before.file)
    rmSync(p.at('keys'), { recursive: true })
    const me = person(['2', '1'], opensWith(before.yayin, before.yedek.toLowerCase().replaceAll('-', '')))
    const { keys, file } = await p.run(['--replace-key'], me, env)
    expect(me.asked).toEqual([YEDEK, YEDEK, WHERE, PICK, BACK, BACK])
    expect(me.screen()).toContain(`Bulundu: ${before.file}\n`)
    expect(me.said()).toMatch(/Açılmadı\. Gereken, \d\d\.\d\d\.\d{4} tarihli Yedek parolası; Yayın parolası bunu açmaz\. .+ Açıldı\. /)
    expect(me.screen().match(/^\d\. .+$/gm)).toEqual(['1. Eldeki yedek anahtar', '2. Yeni yedek anahtar', '3. Parolalar', '4. Anahtarlar'])
    easyToRead(me.screen())
    // The old backup key signs from now on; the new one is locked with a pass phrase that was never used before.
    expect(keys[0].id).toBe(before.keys[1].id)
    const [yayin, yedek] = phrases(me.screen())
    expect(new Set([before.yayin, before.yedek, yayin, yedek]).size).toBe(4)
    expect([idOf(release(), yayin), idOf(text(file), yedek)]).toEqual(keys.map((k) => k.id))
    expect(dirname(file)).toBe(dirname(before.file))
    // Installed Yakalas believe the next release. Until it is out, the old backup stays.
    expect(await reaches(before.keys, yayin)).toBe(true)
    expect(await reaches(keys, yayin)).toBe(true)
    expect(text(before.file)).toBe(old)
    expect(me.said()).toContain(' 2. Eski Yayın parolası artık geçersiz, üstünü çiz ya da sil. Parolaları kâğıda yazdıysan ')
    expect(me.screen()).toMatch(new RegExp(`^ {2}5\\. O sürüm yayımlandıktan sonra eski yedeği sil, eski Yedek parolasının da üstünü çiz\\. .+\\n.+: ${basename(before.file)}$`, 'm'))
  })

  it('a release key that is still there is put aside; when it fails, it is back in its place', async () => {
    const before = await inCloud()
    const old = release()
    p.put('update-keys.json.yeni/x', 'x')
    const there = state()
    await expect(p.run(['--replace-key'], person(['2', '1'], opensWith(before.yedek)), env)).rejects.toThrow(/Hiçbir şey değişmedi\. /)
    expect(state()).toEqual(there)
    rmSync(p.at('update-keys.json.yeni'), { recursive: true })
    const { aside } = await p.run(['--replace-key'], person(['2', '1'], opensWith(before.yedek)), env)
    expect(text(aside as string)).toBe(old)
    // Both are locked release keys, and belong into keys\.
    p.dist()
    expect(signingProblem(p.root)).toBeNull()
  })

  it('one that was put aside before is not lost when there is another one', async () => {
    const first = await inCloud()
    const none = { ...env, OneDrive: '', OneDriveConsumer: '' }
    const replace = async (said: string[], yedek: string): Promise<string> => {
      const pem = release()
      const { aside } = await p.run(['--replace-key'], person([...said, '2', '1'], opensWith(yedek)), none)
      expect(text(aside as string)).toBe(pem)
      return basename(aside as string)
    }
    const name = await replace([], first.yedek)
    const kept = text(p.at('keys', name))
    // The release is not out, and the key comes back out of the same backup, twice: each time another file is put aside.
    const names = [name, await replace(['hayır'], first.yedek), await replace(['hayır'], first.yedek)]
    const [was, now] = [first.keys[0], first.keys[1]].map((k) => `update-release-key.eski-${k.id.slice(0, 8)}`)
    expect(names).toEqual([`${was}.pem`, `${now}.pem`, `${now}-2.pem`])
    expect(text(p.at('keys', name))).toBe(kept)
    expect(tree(p.at('keys'))).toEqual(['update-release-key.pem', ...names].sort())
  })

  it('elsewhere: in the folder that is typed, in its own folder in there, or a copy on a stick', async () => {
    const { file, yedek } = await inCloud()
    mkdirSync(join(p.drive('D'), 'İndirilenler'))
    for (const there of [join(p.drive('D'), 'İndirilenler', 'kopya (1).pem'), join(p.drive('H'), basename(file))]) cpSync(file, there)
    const before = state()
    for (const typed of ['D:\\Dropbox', `D:\\Dropbox\\${OWN}`, 'D:\\İndirilenler', 'H']) {
      const me = person(['D:\\', typed, 'Ctrl+C'], opensWith(yedek))
      await expect(p.run(['--replace-key'], me)).rejects.toThrow(Cancelled)
      expect(me.said()).toMatch(/Orada bu projenin yedek anahtarı yok\. .+ Bulundu: .+ Açıldı\. Yeni yedek anahtar nerede dursun\?/)
    }
    // The one that was found by itself is not the one that is wanted: only Enter.
    const me = person(['H', 'Ctrl+C'], opensWith('', yedek))
    await expect(p.run(['--replace-key'], me, env)).rejects.toThrow(Cancelled)
    expect(me.asked).toEqual([YEDEK, 'Yedek anahtarın durduğu klasör: USB bellekteyse örneğin H:\\, buluttaysa örneğin D:\\Dropbox', YEDEK, WHERE])
    expect(me.screen().match(/Bulundu: .+/g)).toEqual([file, join(p.drive('H'), basename(file))].map((f) => `Bulundu: ${f}`))
    expect(state()).toEqual(before)
  })

  it('the path of the file itself, as the Explorer copies it, is as good as that of its folder', async () => {
    const { file, yedek } = await inCloud()
    const there = `D:\\Dropbox\\${OWN}\\`
    for (const typed of [`"${there}${basename(file)}"`, `${there}${NOTE}`]) {
      const me = person([typed, 'Ctrl+C'], opensWith(yedek))
      await expect(p.run(['--replace-key'], me)).rejects.toThrow(Cancelled)
      expect(me.screen()).toContain(`Bulundu: ${file}\n`)
    }
    // Of several copies it is the one that was named.
    cpSync(file, dropbox(OWN, 'A.pem'))
    const second = person([`${there}${basename(file)}`, 'Ctrl+C'], opensWith(yedek))
    await expect(p.run(['--replace-key'], second)).rejects.toThrow(Cancelled)
    expect(second.screen()).toContain(`Bulundu: ${file}\n`)
    const none = person([`${there}yok.pem`, 'Ctrl+C'])
    await expect(p.run(['--replace-key'], none)).rejects.toThrow(Cancelled)
    expect(none.said()).toContain('Orada bu projenin yedek anahtarı yok')
    // On a stick, and where a flag says it.
    const onStick = await p.run(['--new-backup', '--backup-to', 'H:\\'], nobody())
    const from = `H:\\${basename(onStick.file)}`
    const { keys } = await p.run(['--replace-key', '--no-passphrase', '--backup-from', from, '--backup-to', 'I:\\', '--known-backup', onStick.keys[1].id], nobody())
    expect(keys[0].id).toBe(onStick.keys[1].id)
  })

  it('another project’s backup in the same folder is not taken for it, and a damaged one does not pass as whole', async () => {
    const { file, yedek } = await inCloud()
    const good = text(file)
    const other = newPassphrase()
    writeLocked(dropbox(OWN), { key: newKey(), passphrase: other, date: '2026-12-03' })
    rmSync(file)
    const none = person(['D:\\Dropbox', 'Ctrl+C'])
    await expect(p.run(['--replace-key'], none, env)).rejects.toThrow(Cancelled)
    expect(none.said()).not.toContain('Bulundu')
    writeFileSync(file, damaged(good))
    const bad = person([], opensWith(yedek, other))
    await expect(p.run(['--replace-key'], bad, env)).rejects.toThrow(Cancelled)
    expect(bad.said().match(/Açılmadı\. .+? dosya bozulmuş olabilir: bulutun sitesinden önceki sürümünü geri yükle\./g)).toHaveLength(2)
    // Without its first line the name of the file says whose it is, and nothing of what day.
    writeFileSync(file, good.slice(good.indexOf('\n') + 1))
    const named = person(['2', '1'], opensWith('yanlış', yedek))
    expect((await p.run(['--replace-key'], named, env)).file).toBeTruthy()
    expect(named.said()).toMatch(/Kilitli\. Sakladığın Yedek parolasını yaz\. Yedek başka yerdeyse yalnızca Enter\. .+ Açılmadı\. Gereken, Yedek parolası; /)
  })

  it('every pass phrase has its day: on the sheet, and where it is asked for', async () => {
    const first = await onDay(3, 0, inCloud)
    for (const name of ['Yayın', 'Yedek']) expect(first.screen).toContain(`Yanına adını ve bugünün tarihini de yaz: ${name} parolası, 03.12.2026.`)
    const next = person(['2', '1'], opensWith(first.yedek))
    await onDay(9, 23, () => p.run(['--replace-key'], next, env))
    expect(next.said()).toContain('Kilitli. Sakladığın 03.12.2026 tarihli Yedek parolasını yaz. Yedek başka yerdeyse yalnızca Enter.')
    expect(next.screen()).toContain('Yedek parolası, 09.12.2026.')
    // The release is not out: the older one is needed, and the sheet with the newer day is the wrong one.
    const again = person(['hayır'], opensWith(phrases(next.screen())[1], first.yedek))
    await onDay(10, 0, () => p.run(['--replace-key'], again, env))
    expect(again.said()).toMatch(/Sakladığın 03\.12\.2026 tarihli Yedek parolasını yaz\. .+ Açılmadı\. Gereken, 03\.12\.2026 tarihli Yedek parolası; .+ Yayın parolası, 10\.12\.2026\. /)
    expect(again.said()).not.toContain('ikinci bir parola')
  })

  it('from the cloud to a stick, and from a stick to the cloud', async () => {
    const first = await inCloud()
    const toStick = person(['1', 'H', ''], opensWith(first.yedek))
    const onStick = await p.run(['--replace-key'], toStick, env)
    expect(onStick.keys[0].id).toBe(first.keys[1].id)
    expect(idOf(text(onStick.file))).toBe(onStick.keys[1].id)
    expect(phrases(toStick.screen())).toHaveLength(1)
    expect(toStick.screen()).toContain('eski Yedek parolasının da üstünü çiz')
    easyToRead(toStick.screen())
    const toCloud = person(['evet', 'H', '2', '1'])
    const back = await p.run(['--replace-key'], toCloud, env)
    expect(back.keys[0].id).toBe(onStick.keys[1].id)
    expect(idOf(text(back.file), phrases(toCloud.screen())[1])).toBe(back.keys[1].id)
    expect(toCloud.said()).toContain(`eski yedeği bellekten sil, artık yayın anahtarının parolasız bir kopyası: ${basename(onStick.file)}`)
    for (const [name, data] of Object.entries(everything(dropbox()))) expect(data, name).not.toContain('BEGIN PRIVATE KEY')
  })
})

describe('a change that no release has brought yet: installed Yakalas know the backup of before and no other', () => {
  /** The release key cannot be used, and 1 is the answer. `said`: was a version published after the change (and before it)? */
  const again = async (said: string[], ...phrase: string[]): Promise<{ me: ReturnType<typeof person>; keys: Entry[]; yayin: string }> => {
    const me = person(['1', ...said], opensWith(...phrase))
    const { keys } = await p.run(['--new-key'], me, env)
    return { me, keys, yayin: phrases(me.screen())[0] }
  }
  const replaced = async (first: Sheet, ...said: string[]): Promise<Sheet> => {
    const me = person(['1', ...said, '2', '1'], opensWith(first.yedek))
    const { keys, file } = await p.run(['--new-key'], me, env)
    const [yayin, yedek] = phrases(me.screen())
    return { keys, file, screen: me.screen(), yayin, yedek }
  }

  it('the new Yayın parolası was written down wrong: the key comes back out of the old backup, and the list stays', async () => {
    const first = await inCloud()
    const second = await replaced(first)
    const [list, there] = [text(p.at('update-keys.json')), everything(dropbox())]
    const { me, keys, yayin } = await again(['hayır'], second.yedek, first.yedek)
    expect(me.asked).toEqual([WHERE, PUBLISHED, YEDEK, YEDEK, BACK])
    expect(me.screen()).toContain(`Bulundu: ${first.file}\n`)
    expect(keys).toEqual(second.keys)
    expect(text(p.at('update-keys.json'))).toBe(list)
    // The newest backup stays what it is, with its pass phrase.
    expect(everything(dropbox())).toEqual(there)
    expect(idOf(text(second.file), second.yedek)).toBe(keys[1].id)
    // What is in keys\ now is a release key like any other, and the release reaches everybody.
    expect(idOf(release(), yayin)).toBe(first.keys[1].id)
    p.dist()
    expect(signingProblem(p.root)).toBeNull()
    expect(await reaches(first.keys, yayin)).toBe(true)
    expect(await reaches(second.keys, yayin)).toBe(true)
    expect(me.screen().match(/^\d\. .+$/gm)).toEqual(['1. Önceki yedek anahtar', '2. Parola', '3. Anahtarlar'])
    // The list is as it was: there is nothing to commit. Whoever lost the key to a thief is not done with this release.
    expect(me.said()).toMatch(/BİTTİ\. Şimdi: 1\. Daha önceki Yayın parolaları artık geçersiz.+ Yedek parolaların varsa hepsi dursun\. 2\. Beklemeden yeni bir sürüm çıkar.+ 3\. O sürüm yayımlandıktan sonra eski yedeği sil.+ 4\. Yayın anahtarı başkasının eline geçtiyse o sürümden birkaç hafta sonra bu komutu yeniden çalıştır, 1'i seç: yerine son yedek geçer\. Daha erken yapma: /)
    easyToRead(me.screen())
  })

  it('the backup was only moved, and the computer dies before the release: the old file and the old pass phrase still do it', async () => {
    const first = await inCloud()
    const moving = person(['3', '2', '2'])
    const moved = await p.run(['--new-key'], moving, env)
    rmSync(p.at('keys'), { recursive: true })
    const { me, keys, yayin } = await again(['hayır'], first.yedek)
    expect(me.screen()).toContain(`Bulundu: ${first.file}\n`)
    expect(keys.map((k) => [k.use, k.id])).toEqual([
      ['release', first.keys[1].id],
      ['backup', moved.keys[1].id]
    ])
    expect(await reaches(first.keys, yayin)).toBe(true)
    expect(me.said()).toMatch(/2\. update-keys\.json değişti, onu commit'le/)
    // It was replaced for a reason, and that may have been a thief: then it must not stay the release key.
    expect(me.said()).toMatch(/5\. Önceki yedek başkasının eline geçtiyse o sürümden birkaç hafta sonra bu komutu yeniden çalıştır, 1'i seç: yerine son yedek geçer\. Daha erken yapma: o sürümü henüz kurmamış Yakala'lara bir daha güncelleme ulaşmaz\. $/)
    // Still not published: the same answer leads to the same key. Afterwards the newest backup is the right one.
    expect((await again(['h'], first.yedek)).keys).toEqual(keys)
    const later = person(['1', 'evet', '2', '1'], opensWith(phrases(moving.screen())[0]))
    expect((await p.run(['--new-key'], later, env)).keys[0].id).toBe(moved.keys[1].id)
    expect(await reaches(keys, phrases(later.screen())[0])).toBe(true)
    // This is why not at once: whoever has not installed the release in between gets no other one any more.
    expect(await reaches(first.keys, phrases(later.screen())[0])).toBe(false)
  })

  it('on sticks it is the same: it says which file it needs', async () => {
    const first = (await p.run(['--new-key'], person(['1', 'H', '']))).keys
    const second = (await p.run(['--new-key'], person(['1', 'H', '1', 'I', '']))).keys
    const me = person(['1', 'hayır', 'I', 'H'])
    const { keys } = await p.run(['--new-key'], me)
    expect(keys).toEqual(second)
    expect(me.said()).toMatch(new RegExp(`Aranan dosya: ${nameOf(first[1])} .+ Orada bu projenin yedek anahtarı yok\\. .+ Bulundu: `))
    expect(await reaches(first, phrases(me.screen())[0])).toBe(true)
    easyToRead(me.screen())
  })

  it('once the release is out, the newest backup takes over as always', async () => {
    const first = await inCloud()
    const second = await replaced(first)
    const me = person(['1', 'EVET', '2', '2'], opensWith(second.yedek))
    const { keys } = await p.run(['--new-key'], me, env)
    expect(me.asked).toEqual([WHERE, PUBLISHED, YEDEK, WHERE, PICK, BACK, BACK])
    expect(keys[0].id).toBe(second.keys[1].id)
    expect(await reaches(second.keys, phrases(me.screen())[0])).toBe(true)
  })

  it('the release of a key that is replaced soon after the last change can wait, unless it was stolen', async () => {
    const first = await inCloud()
    const second = await onDay(5, 12, () => replaced(first))
    const soon = await onDay(33, 12, () => replaced(second, 'evet'))
    // Who has not installed the release in between knows neither key of this one.
    expect(await reaches(second.keys, soon.yayin)).toBe(true)
    expect(await reaches(first.keys, soon.yayin)).toBe(false)
    expect(soon.screen.replace(/\s+/g, ' ')).toMatch(/4\. Yeni bir sürüm çıkar: yayın anahtarı çalındıysa beklemeden, çalınmadıysa birkaç hafta sonra\. Anahtarlar kısa süre önce de değişti; son sürümü o zamana kadar kurmamış Yakala'lara bir daha güncelleme ulaşmaz\. 5\. O sürüm yayımlandıktan sonra eski yedeği sil/)
    easyToRead(soon.screen)
    const later = await onDay(65, 12, () => replaced(soon, 'evet'))
    for (const { screen } of [second, later]) expect(screen).toContain("4. Beklemeden yeni bir sürüm çıkar: kurulu Yakala'lar yeni anahtarları ancak o sürümle öğrenir.\n")
  })

  it('several changes: asked from the last one back, until a release lies between two of them', async () => {
    const first = await inCloud()
    const phrase = [first.yedek]
    const lists = [first.keys]
    for (const [day, hour] of [[5, 0], [7, 23]]) {
      const me = person(['3', '2', '1'])
      lists.push((await onDay(day, hour, () => p.run(['--new-key'], me, env))).keys)
      phrase.push(phrases(me.screen())[0])
    }
    expect(JSON.parse(text(p.at('update-keys.json')))).toEqual({
      keys: lists[2],
      changes: [
        { date: '2026-12-05', backupBefore: lists[0][1].id },
        { date: '2026-12-07', backupBefore: lists[1][1].id }
      ]
    })
    const made = text(p.at('update-keys.json'))
    // None was published since the first change; one between the two.
    for (const [said, n] of [[['hayır', 'hayır'], 0], [['hayır', 'evet'], 1]] as [string[], number][]) {
      p.put('update-keys.json', made)
      const { me, keys, yayin } = await again(said, phrase[n])
      // After the change, not after its day: the release is often made on the same one.
      expect(me.said()).toMatch(/Anahtarlar en son 07\.12\.2026 günü değişti, [^.]+\. Bu değişiklikten sonra yeni bir sürüm hazırlayıp GitHub'da yayımladın mı\? .+ Ondan önce 05\.12\.2026 günü değişmişti\. /)
      // What the last release says about itself, and not its day: it may have been made before the change and published after it.
      expect(Array.from(me.said().matchAll(/"backup" anahtarının numarası (?:\("id"\) )?([0-9a-f]+) ile başlıyorsa evet\./g), (m) => m[1])).toEqual([2, 1].map((k) => lists[k][1].id.slice(0, 8)))
      expect(keys.map((k) => k.id)).toEqual([lists[n][1].id, lists[2][1].id])
      expect(await reaches(lists[n], yayin)).toBe(true)
      easyToRead(me.screen())
    }
  })

  it('only a yes or a no will do, and Enter ends it', async () => {
    await replaced(await inCloud())
    const before = state()
    const me = person(['1', 'bilmiyorum', 'e v e t', ''])
    await expect(p.run(['--new-key'], me, env)).rejects.toThrow(/^vazgeçildi$/)
    expect(me.asked).toEqual([WHERE, PUBLISHED, PUBLISHED, PUBLISHED])
    expect(state()).toEqual(before)
  })

  it('where the old file is gone too, the newest one is not taken for it', async () => {
    const first = await inCloud()
    const second = await replaced(first)
    rmSync(first.file)
    const me = person(['1', 'hayır', 'D:\\Dropbox', 'Ctrl+C'], opensWith(second.yedek))
    await expect(p.run(['--new-key'], me, env)).rejects.toThrow(Cancelled)
    expect(me.screen()).not.toContain('Bulundu')
  })

  it('keys of a project that has none yet know of no change, also where the list still says so', async () => {
    p.put('update-keys.json', JSON.stringify({ keys: [], changes: [{ date: '2026-11-01', backupBefore: 'f'.repeat(16) }] }))
    await inCloud()
    expect(Object.keys(JSON.parse(text(p.at('update-keys.json'))) as object)).toEqual(['keys'])
  })
})

describe('the backup key is not where somebody looks', () => {
  const looking = async (...typed: string[]): Promise<string> => {
    const me = person([...typed, 'Ctrl+C'])
    await expect(p.run(['--replace-key'], me)).rejects.toThrow(Cancelled)
    easyToRead(me.screen())
    return me.said()
  }

  it('it names the file, and what lies there instead', async () => {
    const first = await inCloud()
    const name = basename(first.file)
    for (const empty of ['H', 'D:\\Yok', 'C:\\OneDrive']) expect(await looking(empty)).toContain(`Orada bu projenin yedek anahtarı yok. Aranan dosya: ${name} Onu Dosya Gezgini'nde bulursan yolunu kopyalayıp buraya yapıştır. Bulut programını yeni kurduysan`)
    // It was moved to a stick: the one in Dropbox is not denied, but it is the one of before.
    const { keys } = await p.run(['--new-backup'], person(['1', 'H', '']), env)
    for (const typed of ['D:\\Dropbox', `D:\\Dropbox\\${OWN}`]) {
      expect(await looking('evet', typed)).toContain(`Aranan dosya: ${nameOf(keys[1])} Oradaki ${name} başka bir yedek. Aranan belki bir USB bellekte ya da başka bir bulutta.`)
    }
  })

  it('a file of that name that cannot be read is not called another one', async () => {
    const { file } = await inCloud()
    writeFileSync(file, text(file).slice(0, 60))
    expect(await looking('D:\\Dropbox')).toContain(`Aranan dosya: ${basename(file)} Bu adda bir dosya var, ama okunamıyor`)
  })
})

describe('the backup in the cloud is gone, or its pass phrase', () => {
  it('a new one takes its place, with a new pass phrase; the release key stays as it is', async () => {
    const before = await inCloud()
    rmSync(dropbox(OWN), { recursive: true })
    const pem = release()
    const me = person(['3', '2', '1'])
    const { keys, file } = await p.run(['--new-key'], me, env)
    expect(me.screen()).toMatch(/^ {2}3 {2}Buluttaki yedek anahtar silindi, başkasının eline geçti ya da Yedek parolasını unuttum$/m)
    expect(me.asked).toEqual([WHERE, WHERE, PICK, BACK])
    expect(keys[0]).toEqual(before.keys[0])
    expect(keys[1].id).not.toBe(before.keys[1].id)
    expect(release()).toBe(pem)
    const [yedek, ...more] = phrases(me.screen())
    expect(more).toEqual([])
    expect(yedek).not.toBe(before.yedek)
    expect(idOf(text(file), yedek)).toBe(keys[1].id)
    expect(me.screen()).toMatch(/^YENİ YEDEK PAROLASI$/m)
    expect(me.screen().match(/^\d\. .+$/gm)).toEqual(['1. Bulut klasörü', '2. Parola', '3. Anahtarlar'])
    expect(me.screen()).toMatch(/^Yeni yedek anahtar nerede dursun\?$/m)
    expect(me.screen()).toContain('2. Parola\n   Tamam, kaydettin. Bir daha gösterilmeyecek.\n')
    expect(me.screen()).not.toContain('Yayın anahtarı bu bilgisayarda')
    easyToRead(me.screen())
  })

  it.each([
    ['beside the old one', ['3', '2', '1'], "Dropbox'a gir"],
    ['in another cloud', ['3', '2', '2'], "OneDrive'a gir"],
    ['on a stick', ['2', '1', 'H', ''], 'Belleği çıkar']
  ])('%s: the old file and its pass phrase stay until the release is out, and it says which file that is', async (_where, answers, first) => {
    const before = await inCloud()
    const me = person(answers)
    await p.run(['--new-key'], me, env)
    expect(text(before.file)).toContain('ENCRYPTED')
    expect(me.said()).toMatch(new RegExp(`BİTTİ\\. Şimdi: 1\\. [^.]*${first}`))
    expect(me.said()).toMatch(new RegExp(`\\d\\. Beklemeden yeni bir sürüm çıkar: [^.]+\\. \\d\\. Eski yedek duruyorsa o sürüm yayımlanana kadar silme, parolası varsa onu da sakla: [^.]+\\. Sonra ikisini de sil: ${basename(before.file)} $`))
    expect(me.said()).not.toContain('artık geçersiz')
    easyToRead(me.screen())
  })
})

describe('other backups in the same folder', () => {
  it('what a run that was cut off left there is named at the end, and when it may go', async () => {
    const first = await inCloud()
    // The computer was switched off after the new backup was written, and before the list was.
    writeLocked(dropbox(OWN), { key: newKey(), passphrase: newPassphrase(), date: '2026-12-03' })
    const left = tree(dropbox(OWN)).find((f) => f.endsWith('.pem') && f !== basename(first.file)) as string
    const me = person(['2', '1'], opensWith(first.yedek))
    const { keys } = await p.run(['--replace-key'], me, env)
    const others = /Aynı klasörde başka yedekler de var\. Başka bir projenin değillerse yeni sürüm yayımlandıktan sonra onları da sil: (.+?) $/.exec(me.said())?.[1]
    expect(others).toBe(left)
    easyToRead(me.screen())
    // Nothing is deleted, and where nothing else lies, nothing is said.
    expect(tree(dropbox(OWN))).toEqual([first.file, left, nameOf(keys[1]), NOTE].map((f) => basename(f)).sort())
    const clean = person(['2', '2'])
    await p.run(['--new-backup'], clean, env)
    expect(clean.said()).not.toContain('Aynı klasörde')
  })

  it('so is the old backup that has become the release key', async () => {
    const first = await inCloud()
    const second = await p.run(['--replace-key'], person(['2', '1'], opensWith(first.yedek)), env)
    const me = person(['2', '1'])
    await p.run(['--new-backup'], me, env)
    expect(me.said()).toMatch(new RegExp(`Sonra ikisini de sil: ${basename(second.file)} \\d\\. Aynı klasörde .+ onları da sil: ${basename(first.file)} $`))
  })

  it('switched off right before the list of keys was written: the next run says what to do, and that works', async () => {
    const cut = await inCloud()
    renameSync(p.at('update-keys.json'), p.at('update-keys.json.yeni'))
    p.put('update-keys.json', '{ "keys": [] }')
    const before = state()
    await expect(p.run(['--new-key'], person([]), env)).rejects.toThrow(/ onu başka bir klasöre taşı ve komutu yeniden çalıştır\. Bu komut yarıda kesildiyse de öyle yap ve o sırada yazdığın parolaları sil$/)
    expect(state()).toEqual(before)
    renameSync(p.at(RELEASE), join(p.drive('D'), basename(RELEASE)))
    const { keys, yayin, yedek, file, screen } = await inCloud()
    expect([idOf(release(), yayin), idOf(text(file), yedek)]).toEqual(keys.map((k) => k.id))
    expect(screen).toContain(`onları da sil:\n     ${basename(cut.file)}\n`)
  })
})

describe('without questions, for forks and tests', () => {
  const phrase = newPassphrase()
  const NEW = { YAKALA_NEW_BACKUP_PASSPHRASE: phrase }
  const go = (args: string[], more: Env = {}, lines: string[] = []): ReturnType<Project['run']> => p.run(args, { ...nobody(), say: (line) => void lines.push(line) }, { ...env, ...more })

  it('a flag names the folder, the pass phrase comes from the environment and is never shown', async () => {
    const lines: string[] = []
    const first = await go(['--new-key', '--no-passphrase', '--backup-to-cloud', 'D:\\Dropbox'], NEW, lines)
    expect(idOf(release())).toBe(first.keys[0].id)
    expect(idOf(text(first.file), phrase)).toBe(first.keys[1].id)
    const next = newPassphrase()
    const second = await go(['--replace-key', '--no-passphrase', '--backup-from', 'D:\\Dropbox', '--backup-to-cloud', 'C:\\OneDrive'], { YAKALA_BACKUP_PASSPHRASE: phrase.toLowerCase(), YAKALA_NEW_BACKUP_PASSPHRASE: next.replaceAll('-', '') }, lines)
    expect(second.keys[0].id).toBe(first.keys[1].id)
    expect(dirname(second.file)).toBe(oneDrive(OWN))
    expect(idOf(text(second.file), next)).toBe(second.keys[1].id)
    const third = await go(['--new-backup', '--backup-to-cloud', 'C:\\OneDrive'], { YAKALA_NEW_BACKUP_PASSPHRASE: newPassphrase() }, lines)
    expect(third.keys[0]).toEqual(second.keys[0])
    expect(lines.join('\n')).not.toMatch(PASSPHRASE)
  })

  it('somebody at the terminal who names the folder with a flag is asked for the pass phrases only, and for new ones', async () => {
    const me = person([])
    const { keys, file } = await p.run(['--new-key', '--backup-to-cloud', 'D:\\Dropbox'], me, env)
    expect(me.asked).toEqual([BACK, BACK])
    expect(idOf(text(file), phrases(me.screen())[1])).toBe(keys[1].id)
    const opens = { ...env, YAKALA_BACKUP_PASSPHRASE: phrases(me.screen())[1] }
    const back = person([], () => 'Ctrl+C')
    await expect(p.run(['--replace-key', '--backup-from', 'D:\\Dropbox', '--backup-to-cloud', 'D:\\Dropbox'], back, opens)).rejects.toThrow(Cancelled)
    expect(back.asked).toEqual([BACK])
    // What is in the environment goes with the flags and with nothing else.
    const next = person(['2', '1'], opensWith('Ctrl+C'))
    await expect(p.run(['--replace-key'], next, { ...opens, ...NEW })).rejects.toThrow(Cancelled)
    expect(next.asked).toEqual([YEDEK])
    const last = person(['2', '1'])
    const made = await p.run(['--new-backup'], last, { ...env, ...NEW })
    expect(last.asked).toEqual([WHERE, PICK, BACK])
    expect(() => idOf(text(made.file), phrase)).toThrow()
  })

  it('refuses what only a person can decide, and what would weaken it', async () => {
    const before = state()
    const to = (folder: string, ...more: string[]): string[] => ['--new-key', '--no-passphrase', '--backup-to-cloud', folder, ...more]
    await expect(go(to('D:\\Dropbox'))).rejects.toThrow(/terminalde çalıştır/)
    await expect(go(['--new-key', '--backup-to-cloud', 'D:\\Dropbox'], NEW)).rejects.toThrow(/terminalde çalıştır/)
    for (const weak of ['parolam', phrase.slice(1), `${phrase}X`]) await expect(go(to('D:\\Dropbox'), { YAKALA_NEW_BACKUP_PASSPHRASE: weak })).rejects.toThrow(/YAKALA_NEW_BACKUP_PASSPHRASE, komutun yaptığı parolalar gibi olmalı/)
    for (const more of [['--backup-to', 'H:\\'], ['--backup-to-cloud', 'C:\\OneDrive']]) await expect(go(to('D:\\Dropbox', ...more), NEW)).rejects.toThrow(/--backup-to-cloud yalnızca bir kez/)
    await expect(go(to('D:\\'), NEW)).rejects.toThrow(/buradan anlaşılmıyor/)
    // Where the folder may be any, it is still locked, and never in the project or on the network.
    for (const any of [[], ['--any-folder']]) {
      await expect(go(to(p.root, ...any), NEW)).rejects.toThrow(/bu projenin içinde/)
      await expect(go(to('N:\\', ...any), NEW)).rejects.toThrow(/ağdaki bir klasör/)
      await expect(go(to('D:\\Yok', ...any), NEW)).rejects.toThrow(/diye bir klasör yok/)
    }
    expect(state()).toEqual(before)
    const { file } = await go(to('D:\\', '--any-folder'), NEW)
    expect(text(file)).not.toContain('BEGIN PRIVATE KEY')
  })

  it('a folder that is gone when the key is to be written: nobody is asked for another one', async () => {
    for (const [flag, folder, path, said] of [['--backup-to', 'H:\\', p.drive('H'), 'Belleğe'], ['--backup-to-cloud', 'D:\\Dropbox', dropbox(), 'Bulut klasörüne']]) {
      const io = { ...nobody(), say: () => rmSync(path, { recursive: true, force: true }) }
      await expect(p.run(['--new-key', '--no-passphrase', flag, folder], io, { ...env, ...NEW })).rejects.toThrow(new RegExp(`^${said} yazılamadı \\(ENOENT\\)\\. .+\\. Hiçbir şey değişmedi$`))
    }
    expect(existsSync(p.at('keys'))).toBe(false)
  })

  it('one pass phrase never opens two keys', async () => {
    const { file, yayin, yedek } = await inCloud()
    cpSync(file, join(p.drive('I'), basename(file)))
    const before = state()
    await expect(go(['--new-backup', '--backup-to-cloud', 'D:\\Dropbox'], { YAKALA_NEW_BACKUP_PASSPHRASE: yayin.toLowerCase() })).rejects.toThrow(/başka bir anahtarın da parolası/)
    await expect(go(['--replace-key', '--no-passphrase', '--backup-from', 'D:\\Dropbox', '--backup-to-cloud', 'D:\\Dropbox'], { YAKALA_BACKUP_PASSPHRASE: yedek, YAKALA_NEW_BACKUP_PASSPHRASE: yedek })).rejects.toThrow(/başka bir anahtarın da parolası/)
    // Nor the one of the backup that is replaced: in the same folder, in another known cloud, or where no cloud is known.
    for (const to of ['D:\\Dropbox', 'C:\\OneDrive']) await expect(go(['--new-backup', '--backup-to-cloud', to], { YAKALA_NEW_BACKUP_PASSPHRASE: yedek.replaceAll('-', ' ') })).rejects.toThrow(/başka bir anahtarın da parolası/)
    await expect(p.run(['--new-backup', '--backup-to-cloud', 'D:\\Dropbox', '--any-folder'], nobody(), { YAKALA_NEW_BACKUP_PASSPHRASE: yedek })).rejects.toThrow(/başka bir anahtarın da parolası/)
    // Nor the one of the backup that takes over, wherever it was read.
    const from = ['--replace-key', '--no-passphrase', '--backup-from', 'I:\\', '--backup-to-cloud', 'C:\\OneDrive', '--any-folder']
    await expect(p.run(from, nobody(), { YAKALA_BACKUP_PASSPHRASE: yedek, YAKALA_NEW_BACKUP_PASSPHRASE: yedek })).rejects.toThrow(/başka bir anahtarın da parolası/)
    expect(state()).toEqual(before)
  })

  it('where the keys were changed before, a flag says which backup key installed Yakalas know', async () => {
    const replace = (...known: string[]): ReturnType<typeof go> => go(['--replace-key', '--no-passphrase', '--backup-from', 'H:\\', '--backup-to', 'I:\\', '--backup-to', 'H:\\', ...known])
    const first = await go(['--new-key', '--no-passphrase', '--backup-to', 'H:\\'])
    await expect(replace('--known-backup', first.keys[0].id)).rejects.toThrow(new RegExp(`--known-backup ile .+: ${first.keys[1].id.slice(0, 8)}$`))
    const second = await go(['--new-backup', '--backup-to', 'I:\\'])
    const [old, now] = [first, second].map((made) => made.keys[1].id.slice(0, 8))
    const before = state()
    const which = new RegExp(`--known-backup ile .+: ${now} \\(\\d\\d\\.\\d\\d\\.\\d{4} günündeki değişiklikten sonra bir sürüm yayımlandıysa\\), ${old} \\(yayımlanmadıysa\\)$`)
    for (const none of [[], ['--known-backup'], ['--known-backup', first.keys[0].id], ['--known-backup', old.slice(1)]]) await expect(replace(...none)).rejects.toThrow(which)
    await expect(replace('--known-backup', now)).rejects.toThrow(/H:\\ içinde bu projenin yedek anahtarı yok/)
    // Somebody at the terminal who gives it is not asked what was published.
    const me = person(['Ctrl+C'])
    await expect(p.run(['--replace-key', '--known-backup', old], me)).rejects.toThrow(Cancelled)
    expect(me.said()).toContain(`Aranan dosya: ${basename(first.file)}`)
    expect(state()).toEqual(before)
    // The one of before takes over, and the newest one stays: nothing new is written for it.
    rmSync(p.at('keys'), { recursive: true })
    const drives = join(p.base, 'drives')
    const there = everything(drives)
    const back = await replace('--known-backup', old.toUpperCase())
    expect(back.keys).toEqual([{ ...first.keys[1], use: 'release' }, second.keys[1]])
    expect(everything(drives)).toEqual(there)
    expect(await reaches(first.keys, '')).toBe(true)
  })

  it('a locked backup needs its pass phrase', async () => {
    const { yayin } = await inCloud()
    const replace = ['--replace-key', '--no-passphrase', '--backup-from', 'D:\\Dropbox', '--backup-to', 'H:\\']
    await expect(go(replace)).rejects.toThrow(/\.pem kilitli, YAKALA_BACKUP_PASSPHRASE verilmemiş$/)
    await expect(go(replace, { YAKALA_BACKUP_PASSPHRASE: yayin })).rejects.toThrow(/\.pem kilitli, YAKALA_BACKUP_PASSPHRASE onu açmıyor$/)
  })
})

describe('signing a release', () => {
  it('asks for the Yayın parolası by its name, and says so when it was the other one', async () => {
    const { keys, yayin, yedek } = await inCloud()
    p.dist()
    const asked: string[] = []
    const ask = (answer: string) => async (question: string): Promise<string> => {
      asked.push(question)
      return answer
    }
    await expect(signRelease({ root: p.root, ask: ask(yedek) })).rejects.toThrow(/parola yanlış\. Gereken, Yayın parolası$/)
    expect((await signRelease({ root: p.root, ask: ask(yayin) }))?.signers).toEqual([keys[0].id])
    expect(asked).toEqual(['Yayın parolası (yazdıkların görünmez): ', 'Yayın parolası (yazdıkların görünmez): '])
  })

  it('not while the locked backup key lies in keys\\, under whatever name: the private backup would take it along', async () => {
    const { file, yayin } = await inCloud()
    p.dist()
    expect(signingProblem(p.root)).toBeNull()
    const locked = text(file)
    for (const [name, data] of [
      ['keys/yedek.pem', locked],
      ['keys/eski/notlar.txt', locked.replaceAll('\n', '\r\n')],
      [`keys/${basename(file)}`, locked.slice(locked.indexOf('\n') + 1)],
      [RELEASE, locked]
    ]) {
      const there = existsSync(p.at(name)) ? release() : undefined
      p.put(name, data)
      expect(signingProblem(p.root)).toContain(`${name.replaceAll('/', '\\')}: buluttaki yedek imza anahtarı burada durmamalı`)
      await expect(signRelease({ root: p.root, ask: async () => yayin })).rejects.toThrow(/burada durmamalı/)
      if (there) p.put(name, there)
      else rmSync(p.at(name))
    }
    expect(signingProblem(p.root)).toBeNull()
  })
})

it('a drive that is no disk, such as that of a cloud program: the folder has a name all the same', () => {
  const eisdir = vi.spyOn(fs.realpathSync, 'native').mockImplementation(() => {
    throw Object.assign(new Error('EISDIR'), { code: 'EISDIR' })
  })
  try {
    expect(placeOf(p.base)).toEqual({ path: p.base, drive: p.base.slice(0, 2).toUpperCase() })
    expect(() => placeOf(join(p.base, 'yok'))).toThrow(/ENOENT/)
  } finally {
    eisdir.mockRestore()
  }
})

describe.skipIf(process.platform !== 'win32')('the real command, in a copy of the project', () => {
  it('asks the account for its folders, and an open key does not get in there', () => {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'yakala-cloud-')))
    made.push(base)
    const root = join(base, 'proje')
    const project = resolve(__dirname, '..', '..')
    const lib = ['key-cloud', 'key-stick', 'source-archive', 'update-manifest'].map((name) => `scripts/lib/${name}.mjs`)
    for (const file of ['scripts/update-manifest.mjs', ...lib, 'src/main/update/manifest.ts']) cpSync(join(project, file), join(root, file))
    writeFileSync(join(root, 'update-keys.json'), '{ "keys": [] }')
    const [profile, folder] = [join(base, 'profil'), join(base, 'Dropbox')]
    for (const d of [join(profile, 'Dropbox'), folder]) mkdirSync(d, { recursive: true })
    writeFileSync(join(profile, 'Dropbox', 'info.json'), JSON.stringify({ personal: { path: folder } }))
    const run = (args: string[], more: Env = {}): { status: number | null; stdout: string; stderr: string } =>
      spawnSync(process.execPath, [join(root, 'scripts', 'update-manifest.mjs'), ...args], {
        // Nothing of this computer's account, so nothing of its own cloud folders.
        env: { SystemRoot: process.env.SystemRoot, SystemDrive: process.env.SystemDrive, TEMP: base, TMP: base, LOCALAPPDATA: profile, APPDATA: profile, ...more } as NodeJS.ProcessEnv,
        encoding: 'utf8',
        input: '',
        windowsHide: true
      })
    const phrase = newPassphrase()
    const locked = run(['--new-key', '--no-passphrase', '--backup-to-cloud', folder], { YAKALA_NEW_BACKUP_PASSPHRASE: phrase })
    expect(locked.status, locked.stderr).toBe(0)
    const key = keyIn(join(folder, OWN))
    expect(locked.stdout).toContain(join(folder, OWN, key))
    expect(locked.stdout).toContain("Dropbox'a gir")
    const listed = JSON.parse(text(join(root, 'update-keys.json'))) as { keys: Entry[] }
    expect(idOf(text(join(folder, OWN, key)), phrase)).toBe(listed.keys[1].id)
    const before = everything(base)
    const open = run(['--new-backup', '--backup-to', folder, '--any-folder'])
    expect(open.status).toBe(1)
    expect(open.stderr).toContain('internete kopyalanan bir klasör (Dropbox)')
    expect(everything(base)).toEqual(before)
  })
})
