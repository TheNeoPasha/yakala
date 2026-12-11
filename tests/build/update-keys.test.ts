/**
 * The two signing keys of Yakala's own updates (`npm run update:key`): what is asked, where they are written,
 * and what happens when one is lost. Here the backup key goes to a USB stick and to nothing else, in
 * update-cloud.test.ts into a folder that is copied to the internet. Whatever fails on the way, nothing half done
 * stays behind. The computer, its drives and the person are pretended (update-project.ts).
 */
import { spawnSync } from 'node:child_process'
import { createPrivateKey, createPublicKey } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { keyId, readManifest, type TrustedKey } from '../../src/main/update/manifest'
import { APP_ID } from '../../src/shared/constants'
// @ts-expect-error no type declarations
import * as stick from '../../scripts/lib/key-stick.mjs'
// @ts-expect-error no type declarations
import * as lib from '../../scripts/lib/update-manifest.mjs'
import { Cancelled, everything, nobody, PASSPHRASE, person, pretendedProject, RELEASE, signRelease, updateKeys, updatesOff, type Entry, type Project } from './update-project'

const { newPassphrase, tidyPassphrase } = lib as { newPassphrase(): string; tidyPassphrase(typed: string): string }
const { inside, placeOf, driveType, stickFolder } = stick as {
  inside(path: string, folder: string): boolean
  placeOf(folder: string): { path: string; drive: string }
  driveType(drive: string): string
  stickFolder(text: string, o: object): { path?: string; problem?: string; doubt?: string }
}

const made: string[] = []
afterAll(() => {
  vi.unstubAllEnvs()
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

let p: Project
beforeEach(() => {
  vi.stubEnv('SystemDrive', 'C:')
  p = pretendedProject()
  made.push(p.base)
})

const NOTE = 'Yakala-yedek-anahtar-OKU-BENI.txt'
const nameOf = (key: Entry): string => `Yakala-yedek-anahtar-${key.id.slice(0, 8)}.pem`
const on = (letter: string): string[] => readdirSync(p.drive(letter)).sort()
const release = (): string => readFileSync(p.at(RELEASE), 'utf8')
const idOf = (pem: string, passphrase?: string): string => keyId(createPublicKey(createPrivateKey({ key: pem, ...(passphrase ? { passphrase } : {}) })).export({ type: 'spki', format: 'der' }))
/** Can a Yakala that trusts `keys` read what is signed now? */
async function reaches(keys: readonly TrustedKey[], passphrase?: string): Promise<boolean> {
  p.dist()
  await signRelease({ root: p.root, ask: async () => passphrase })
  try {
    return readManifest(readFileSync(p.at('Paketler', 'yakala-update.json')), keys, { appId: APP_ID }).version === '1.0.7'
  } catch {
    return false
  }
}

describe('npm run update:key, the first time', () => {
  it('asks for the stick, then for the pass phrase; the backup key lies on the stick and nowhere else', async () => {
    const me = person(['1', 'H', ''])
    const { keys } = await p.run(['--new-key'], me)
    expect(keys.map((k) => k.use)).toEqual(['release', 'backup'])
    expect(updateKeys(p.root)).toEqual(keys)
    expect(me.asked).toEqual([
      'Numarasını yaz (vazgeçmek için Enter)',
      'Yedek anahtarın yazılacağı USB belleğin klasörü, örneğin H:\\',
      'Kaydettiğin yere bakarak yaz (yazdıkların görünmez):',
      'İkinci belleğin klasörü (istemiyorsan yalnızca Enter)'
    ])
    expect(on('H')).toEqual([nameOf(keys[1]), NOTE].sort())
    const backup = readFileSync(join(p.drive('H'), nameOf(keys[1])), 'utf8')
    expect(idOf(backup)).toBe(keys[1].id)
    // The release key opens with the pass phrase that was shown, and only with it.
    const phrase = PASSPHRASE.exec(me.screen())?.[0]
    expect(release()).toContain('BEGIN ENCRYPTED PRIVATE KEY')
    expect(idOf(release(), phrase)).toBe(keys[0].id)
    expect(() => idOf(release(), 'BASKA')).toThrow()
    // Nothing of the backup key is on the computer, and no private key is open there.
    const secret = backup.split('\n')[1]
    for (const [file, data] of Object.entries(everything(p.root))) {
      expect(data, file).not.toContain(secret)
      expect(data, file).not.toContain('BEGIN PRIVATE KEY')
    }
    expect(Object.keys(everything(join(p.base, 'drives')))).toHaveLength(2)
  })

  it('says in short numbered steps what it does and what to do then', async () => {
    const me = person(['1', 'H', ''])
    const { file } = await p.run(['--new-key'], me)
    const steps = me.screen().match(/^\d\. .+$/gm)
    expect(steps).toEqual(['1. USB bellek', '2. Parola', '3. Anahtarlar', '4. İkinci USB bellek'])
    expect(me.said()).toContain('1. USB bellek Belleği tak. Boş olması gerekmez, içindekilere dokunulmaz. ')
    expect(me.said()).toContain(
      `2. Parola Tamam, kaydettin. Bir daha gösterilmeyecek. 3. Anahtarlar Yedek anahtar bellekte, geri okundu ve denendi: ${file} Yayın anahtarı bu bilgisayarda: ${join(RELEASE)} 4. İkinci USB bellek Bellekler bozulur, kaybolur. `
    )
    expect(me.screen()).toContain('Parola yöneticine kaydet ya da kâğıda yazıp sakla.')
    expect(me.screen()).toMatch(/BİTTİ\. Şimdi:\n {2}1\. Belleği çıkar .+\n {2}2\. update-keys\.json değişti, onu commit'le\..+\n {2}3\. .+`npm run dist`, sonra `npm run paket`/)
    expect(me.screen()).not.toMatch(/[—–]/)
    // Nothing is broken in the middle of a word where a terminal has 120 columns.
    for (const line of me.screen().split('\n')) if (!line.includes(p.base)) expect(line.length, line).toBeLessThanOrEqual(116)
  })

  it('the text on the stick explains it to whoever finds it', async () => {
    await p.keys()
    const note = readFileSync(join(p.drive('H'), NOTE), 'utf8')
    expect(note.startsWith('\ufeffYAKALA YEDEK ANAHTARI\r\n')).toBe(true)
    expect(note.replaceAll('\r\n', '')).not.toContain('\n')
    for (const must of ['NE İŞE YARAR?', 'NE ZAMAN GEREKİR?', 'npm run update:key', 'Bu dosyayı kimseye verme']) expect(note).toContain(must)
    expect(note).not.toMatch(/[—–]/)
  })

  it('the computer’s own disks, the network and folders that are not there are refused; it asks again', async () => {
    mkdirSync(join(p.drive('E'), 'Yedek'))
    const me = person(['1', '', 'C', 'e:\\Yedek', '\\\\sunucu\\ortak', 'N:\\', 'Q:', 'masaüstü', '"H:\\"', ''])
    await p.run(['--new-key'], me)
    const said = me.said()
    expect(said).toMatch(/C: Windows'un kurulu olduğu disk\. .*USB bellek tak/)
    expect(said).toMatch(/E: bu projenin durduğu disk/)
    expect(said.match(/ağdaki bir klasör/g)).toHaveLength(2)
    expect(said).toMatch(/Q:\\ diye bir klasör yok\. Bellek takılı mı/)
    expect(said).toMatch(/masaüstü diye bir klasör yok/)
    expect(said.match(/diye bir klasör yok/g)).toHaveLength(2)
    expect(on('H')).toHaveLength(2)
    for (const d of ['C', 'E', 'N']) expect(Object.keys(everything(p.drive(d)))).toEqual([])
  })

  it('a drive that Windows does not call removable: only after a yes', async () => {
    const no = person(['1', 'D:\\', 'hayır', 'D:\\', '', 'H:\\', ''])
    await p.run(['--new-key'], no)
    expect(no.said()).toMatch(/D: çıkarılabilir bir bellek değil\. .*bilgisayarla birlikte kaybolur/)
    expect(no.asked.filter((q) => q.includes('USB disk mi? (evet / hayır)'))).toHaveLength(2)
    expect(on('D')).toEqual([])
    const other = pretendedProject()
    made.push(other.base)
    const { keys } = await other.run(['--new-key'], person(['1', 'D:\\', 'Evet', '']))
    expect(readdirSync(other.drive('D'))).toContain(nameOf(keys[1]))
    // The open key that lies there by now is no sign of a cloud.
    const again = await other.run(['--new-key'], person(['2', '1', 'D:\\', 'evet', '']))
    expect(dirname(again.file)).toBe(other.drive('D'))
  })

  it('a pass phrase that was copied wrong is asked for again; small letters and no dashes are all right', async () => {
    let n = 0
    const me = person(['1', 'H', ''], (shown) => (n++ ? shown.toLowerCase().replaceAll('-', '') : shown.replace(/.$/, 'A').replace(/^./, 'B')))
    await p.run(['--new-key'], me)
    expect(me.screen().match(/Aynı değil/g)).toHaveLength(1)
    expect(idOf(release(), PASSPHRASE.exec(me.screen())?.[0])).toBe(updateKeys(p.root)[0].id)
  })

  it('Ctrl+C before the pass phrase was typed: nothing has changed', async () => {
    const before = everything(p.base)
    for (const answers of [['Ctrl+C'], [''], ['1', 'Ctrl+C']]) await expect(p.run(['--new-key'], person(answers))).rejects.toThrow(/^vazgeçildi$/)
    // It was on the screen, and maybe on paper already.
    await expect(p.run(['--new-key'], person(['1', 'H'], () => 'Ctrl+C'))).rejects.toThrow(/^vazgeçildi\. Hiçbir şey değişmedi\. Az önce gösterilen Yayın parolası geçersiz, sil$/)
    expect(everything(p.base)).toEqual(before)
    // At the question for a second stick the keys are there already.
    const me = person(['1', 'H', 'Ctrl+C'])
    const { keys } = await p.run(['--new-key'], me)
    expect(updateKeys(p.root)).toEqual(keys)
    expect(me.screen()).toContain('BİTTİ')
  })

  it('a stick that was pulled out meanwhile: it asks for another, with the same pass phrase', async () => {
    const me = person(['1', 'H', 'I', ''], (shown) => {
      rmSync(p.drive('H'), { recursive: true })
      return shown
    })
    const { keys } = await p.run(['--new-key'], me)
    expect(me.screen()).toMatch(/Belleğe yazılamadı \(ENOENT\)/)
    expect(on('I')).toEqual([nameOf(keys[1]), NOTE].sort())
    expect(idOf(release(), PASSPHRASE.exec(me.screen())?.[0])).toBe(keys[0].id)
    expect(me.screen().match(new RegExp(PASSPHRASE, 'g'))).toHaveLength(1)
  })

  it.each([
    ['the list of keys cannot be written', 'update-keys.json.yeni/x'],
    ['the release key cannot be written', 'keys']
  ])('%s: the stick is as it was, and the command can be run again', async (_what, obstacle) => {
    p.put(obstacle, 'x')
    const before = everything(p.base)
    await expect(p.run(['--new-key'], person(['1', 'H']))).rejects.toThrow(/Hiçbir şey değişmedi\. Az önce gösterilen Yayın parolası geçersiz, sil$/)
    expect(everything(p.base)).toEqual(before)
    rmSync(p.at(obstacle.split('/')[0]), { recursive: true })
    const { keys } = await p.run(['--new-key'], person(['1', 'H', '']))
    expect(on('H')).toEqual([nameOf(keys[1]), NOTE].sort())
  })

  it('offers the same backup for a second stick, also in the same socket', async () => {
    const me = person([
      '1',
      'H',
      'H', // still the first one
      () => {
        // The first one is out, the second one in: the same letter.
        cpSync(p.drive('H'), join(p.base, 'drawer'), { recursive: true })
        rmSync(p.drive('H'), { recursive: true })
        mkdirSync(p.drive('H'))
        return 'H'
      }
    ])
    const { keys } = await p.run(['--new-key'], me)
    expect(me.screen()).toContain('Bu, az önceki bellek. Onu çıkar, ikincisini tak.')
    expect(on('H')).toEqual([nameOf(keys[1]), NOTE].sort())
    expect(Object.values(everything(p.drive('H')))).toEqual(Object.values(everything(join(p.base, 'drawer'))))
  })

  it('a second stick that fails is asked for again, and half of a key on it is written anew', async () => {
    const onI = (): string => join(p.drive('I'), nameOf(updateKeys(p.root)[1]))
    const me = person([
      '1',
      'H',
      () => {
        mkdirSync(onI()) // nothing can be written there
        return 'I'
      },
      () => {
        rmSync(onI(), { recursive: true })
        writeFileSync(onI(), '-----BEGIN PRIVATE KEY-----\nMC4C')
        return 'I'
      }
    ])
    await p.run(['--new-key'], me)
    expect(me.screen()).toMatch(/Belleğe yazılamadı/)
    expect(readFileSync(onI())).toEqual(readFileSync(join(p.drive('H'), nameOf(updateKeys(p.root)[1]))))
  })

  it('does nothing where the pass phrase would be written down: no terminal', () => {
    const project = resolve(__dirname, '..', '..')
    // Nothing of this computer's account, so nothing of its own cloud folders.
    const env = { SystemRoot: process.env.SystemRoot, SystemDrive: process.env.SystemDrive } as NodeJS.ProcessEnv
    for (const flag of ['--new-key', '--replace-key', '--new-backup']) {
      const r = spawnSync(process.execPath, [join(project, 'scripts', 'update-manifest.mjs'), flag], { env, encoding: 'utf8', input: '', windowsHide: true })
      expect(r.status, flag).toBe(1)
      expect(r.stderr, flag).toMatch(/^\[update\] bunu kendin bir terminalde çalıştır/)
      expect(r.stdout, flag).toBe('')
    }
  })
})

describe('a pass phrase', () => {
  it('has 125 bits and no signs that look alike', () => {
    const some = Array.from({ length: 200 }, newPassphrase)
    expect(new Set(some).size).toBe(200)
    for (const s of some) expect(s).toMatch(/^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){4}$/)
  })

  it('is recognized as people type it; another one is left alone', () => {
    const ours = newPassphrase()
    for (const typed of [ours, ours.toLowerCase(), ours.replaceAll('-', ' '), ours.replaceAll('-', '')]) expect(tidyPassphrase(typed)).toBe(ours)
    for (const other of ['kendi parolam', 'O0O0O-O0O0O-O0O0O-O0O0O-O0O0O', `${ours}X`]) expect(tidyPassphrase(other)).toBe(other)
  })
})

describe('where there are keys already', () => {
  it('new ones are never made: that would cut off every installed Yakala', async () => {
    await p.keys()
    const before = everything(p.base)
    await expect(p.run(['--new-key', '--no-passphrase', '--backup-to', 'I:\\'], nobody())).rejects.toThrow(/Anahtarı değiştirmek/)
    await expect(p.run(['--new-key'], person(['']))).rejects.toThrow(Cancelled)
    expect(everything(p.base)).toEqual(before)
    // The repository on another computer, or another branch: the release key without its list.
    p.put('update-keys.json', '{ "keys": [] }')
    await expect(p.run(['--new-key'], person([]))).rejects.toThrow(/başka bir dalda/)
    expect(Object.keys(everything(p.base))).toEqual(Object.keys(before))
  })

  it('the same command asks which one is gone', async () => {
    const first = (await p.keys()).keys
    const me = person(['2', '1', 'I', ''])
    const second = (await p.run(['--new-key'], me)).keys
    expect(me.said()).toMatch(/ 1 Bilgisayar bozuldu ya da çalındı, yayın anahtarı kayboldu ya da başkasının eline geçti, ya da Yayın parolasını unuttum 2 Yedek anahtarın durduğu USB bellek kayboldu, .+ 3 Buluttaki yedek anahtar silindi, /)
    // Nothing has to be lost: a backup can also be moved.
    expect(me.said()).toContain("Hiçbir şey olmadıysa ve yedeği başka bir yere almak istiyorsan 2'yi ya da 3'ü seç.")
    expect(second[0]).toEqual(first[0])
    const broken = person(['1', 'evet', 'I', '1', 'H', ''])
    const third = (await p.run(['--new-key'], broken)).keys
    expect(third[0].id).toBe(second[1].id)
    // A broken computer alone needs none of this where the release key is in the private backup.
    expect(broken.said()).toContain("keys klasörü özel yedek zip'inde duruyorsa buna gerek yok: onu oradan geri koy.")
  })

  it('a fork can say that it wants none', () => {
    expect(updatesOff(p.root)).toBe(false)
    p.put('update-keys.json', '{ "updates": "off", "keys": [] }')
    expect(updatesOff(p.root)).toBe(true)
  })
})

describe('the release key is lost or stolen', () => {
  it('the backup key takes over, read from its stick; installed Yakalas believe the next release', async () => {
    const before = (await p.run(['--new-key'], person(['1', 'H', '']))).keys
    rmSync(p.at('keys'), { recursive: true })
    const me = person(['H:\\', '1', 'I:\\', ''])
    const after = (await p.run(['--replace-key'], me)).keys
    expect(after.map((k) => k.use)).toEqual(['release', 'backup'])
    expect(after[0].id).toBe(before[1].id)
    expect(after.map((k) => k.id)).not.toContain(before[0].id)
    const phrase = PASSPHRASE.exec(me.screen())?.[0]
    expect(idOf(release(), phrase)).toBe(after[0].id)
    expect(on('I')).toEqual([nameOf(after[1]), NOTE].sort())
    expect(await reaches(before, phrase)).toBe(true)
    expect(await reaches(after, phrase)).toBe(true)
    // The old backup stays on its stick until the release is out.
    expect(on('H')).toContain(nameOf(before[1]))
    expect(me.screen()).toMatch(new RegExp(`4\\. O sürüm yayımlandıktan sonra eski yedeği bellekten sil.*:\\n {5}${nameOf(before[1])}$`, 'm'))
    expect(me.screen().match(/^\d\. .+$/gm)).toEqual(['1. Eldeki yedek anahtar', '2. Yeni yedek anahtar', '3. Parola', '4. Anahtarlar', '5. İkinci USB bellek'])
    expect(me.said()).toContain('2. Yeni yedek anahtar Başka bir belleğin varsa onu tak, yoksa aynısı da olur. ')
  })

  it('the same stick may take the new backup key; a release key that is still there is put aside', async () => {
    const before = (await p.keys()).keys
    const old = release()
    const me = person(['H', '1', 'H', ''])
    const { keys, aside } = await p.run(['--replace-key'], me)
    expect(on('H')).toEqual([nameOf(before[1]), nameOf(keys[1]), NOTE].sort())
    const name = join('keys', `update-release-key.eski-${before[0].id.slice(0, 8)}.pem`)
    expect(aside).toBe(p.at(name))
    expect(me.said()).toContain(`Eski yayın anahtarı artık kullanılmıyor: ${name} `)
    expect(readFileSync(aside as string, 'utf8')).toBe(old)
  })

  it('another stick, a wrong key, a locked key or no stick: it says so and asks again', async () => {
    const { keys } = await p.run(['--new-key'], person(['1', 'H', '']))
    writeFileSync(join(p.drive('I'), 'kilitli.pem'), release())
    writeFileSync(join(p.drive('D'), 'baska.pem'), readFileSync(join(p.drive('H'), nameOf(keys[1]))).subarray(0, 60))
    const before = everything(p.base)
    const me = person(['', 'I', 'D', 'Q', 'H', 'Ctrl+C'])
    await expect(p.run(['--replace-key'], me)).rejects.toThrow(Cancelled)
    expect(me.screen().match(/Orada bu projenin yedek anahtarı yok/g)).toHaveLength(3)
    expect(me.said()).toContain(`Bulundu: ${join(p.drive('H'), nameOf(keys[1]))}`)
    expect(everything(p.base)).toEqual(before)
  })

  it('when it fails, the release key is back in its place', async () => {
    await p.keys()
    p.put('update-keys.json.yeni/x', 'x')
    const before = everything(p.base)
    await expect(p.run(['--replace-key'], person(['H', '1', 'I']))).rejects.toThrow(/Hiçbir şey değişmedi/)
    expect(everything(p.base)).toEqual(before)
  })
})

describe('the backup key is lost or stolen', () => {
  it('a new one takes its place; the release key stays as it is', async () => {
    const before = (await p.run(['--new-key'], person(['1', 'H', '']))).keys
    const pem = release()
    const me = person(['1', 'I', ''])
    const after = (await p.run(['--new-backup'], me)).keys
    expect(after[0]).toEqual(before[0])
    expect(after[1]).toMatchObject({ use: 'backup' })
    expect(after[1].id).not.toBe(before[1].id)
    expect(release()).toBe(pem)
    expect(me.screen()).not.toMatch(PASSPHRASE)
    expect(me.screen()).toContain('Beklemeden yeni bir sürüm çıkar')
  })

  it('not where no release could be signed with it', async () => {
    for (const flag of ['--new-backup', '--replace-key']) await expect(p.run([flag], person([]))).rejects.toThrow(/^update-keys\.json boş: önce `npm run update:key`/)
    await p.keys()
    rmSync(p.at('keys'), { recursive: true })
    const before = everything(p.base)
    await expect(p.run(['--new-backup'], person([]))).rejects.toThrow(/update-release-key\.pem bu bilgisayarda yok/)
    expect(everything(p.base)).toEqual(before)
  })
})

describe('without questions, for forks and tests', () => {
  it('flags answer everything; the same rules hold for the folder', async () => {
    const { keys } = await p.run(['--new-key', '--no-passphrase', '--backup-to', 'H:\\', '--backup-to', 'I'], nobody())
    expect(idOf(release())).toBe(keys[0].id)
    expect(on('I')).toEqual(on('H'))
    const next = await p.run(['--replace-key', '--no-passphrase', '--backup-from', 'I:\\', '--backup-to', 'H:\\'], nobody())
    expect(next.keys[0].id).toBe(keys[1].id)
    const last = await p.run(['--new-backup', '--backup-to', 'H:\\'], nobody())
    expect(last.keys[0]).toEqual(next.keys[0])
    expect(on('H')).toEqual([keys[1], next.keys[1], last.keys[1]].map(nameOf).concat(NOTE).sort())
  })

  it('refuses what only a person can decide, unless any folder will do', async () => {
    const before = everything(p.base)
    const to = (folder: string, ...more: string[]): Promise<unknown> => p.run(['--new-key', '--no-passphrase', '--backup-to', 'H:\\', '--backup-to', folder, ...more], nobody())
    await expect(to('C:\\')).rejects.toThrow(/Windows'un kurulu olduğu disk/)
    await expect(to('D:\\')).rejects.toThrow(/çıkarılabilir bir bellek değil(?!.*--backup-to-cloud)/)
    await expect(to('Q:\\')).rejects.toThrow(/diye bir klasör yok/)
    await expect(p.run(['--new-key', '--backup-to', 'H:\\'], nobody())).rejects.toThrow(/terminalde çalıştır/)
    await expect(p.run(['--new-key', '--no-passphrase'], nobody())).rejects.toThrow(/terminalde çalıştır/)
    expect(everything(p.base)).toEqual(before)
    await to('C:\\', '--any-folder')
    expect(on('C')).toEqual(on('H'))
  })

  it('--replace-key needs the old backup key', async () => {
    await p.keys()
    await expect(p.run(['--replace-key', '--no-passphrase', '--backup-to', 'I:\\'], nobody())).rejects.toThrow(/terminalde çalıştır/)
    await expect(p.run(['--replace-key', '--no-passphrase', '--backup-from', 'I:\\', '--backup-to', 'I:\\'], nobody())).rejects.toThrow(/I:\\ içinde bu projenin yedek anahtarı yok/)
  })
})

describe.skipIf(process.platform !== 'win32')('what the real Windows says', () => {
  it('in a folder is what lies in it: not the one above, not one whose name begins the same, and nothing on another drive', () => {
    const there = (path: string): boolean => inside(path, 'C:\\OneDrive')
    expect(['C:\\OneDrive', 'C:\\OneDrive\\Belgeler', 'C:\\OneDrive\\..a'].map(there)).toEqual([true, true, true])
    expect(['C:\\', 'C:\\OneDrive2', 'C:\\Belgeler\\OneDrive', 'D:\\', 'D:\\OneDrive'].map(there)).toEqual([false, false, false, false, false])
  })

  it('a link leads to where it really is, and the system drive is no stick', () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'yakala-stick-')))
    made.push(dir)
    mkdirSync(join(dir, 'gercek'))
    symlinkSync(join(dir, 'gercek'), join(dir, 'baglanti'), 'junction')
    expect(placeOf(join(dir, 'baglanti'))).toEqual({ path: join(dir, 'gercek'), drive: dir.slice(0, 2).toUpperCase() })
    writeFileSync(join(dir, 'dosya'), '')
    expect(() => placeOf(join(dir, 'dosya'))).toThrow()
    vi.unstubAllEnvs()
    const system = (process.env.SystemDrive ?? 'C:').toUpperCase()
    expect(driveType(system)).toBe('Fixed')
    const real = { root: dir, any: false, look: placeOf, type: driveType }
    expect(stickFolder(`${system}\\`, real).problem).toContain("Windows'un kurulu olduğu disk")
    expect(stickFolder(dir, real).problem).toMatch(/disk\. Bilgisayar bozulur/)
    expect(stickFolder(dir, { ...real, any: true })).toEqual({ path: dir })
    expect(existsSync(join(dir, 'gercek'))).toBe(true)
    expect(readdirSync(dir).sort()).toEqual(['baglanti', 'dosya', 'gercek'])
  })
})
