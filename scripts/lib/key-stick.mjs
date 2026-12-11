// The backup key of Yakala's own updates on a USB stick: which folders are good enough for it, and the writing
// itself. It lies open there, so it goes to a stick and to nothing else: a folder that is copied to the internet
// gets a locked one (key-cloud.mjs). scripts/update-manifest.mjs asks the questions.
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import { isLocked, loadPrivateKey, publicEntry, unlockKey } from './update-manifest.mjs'

function realPath(folder) {
  try {
    return realpathSync.native(folder)
  } catch (e) {
    // The drive letter of a cloud program is no disk, and Windows may have no real name for what lies there.
    if (e.code !== 'EISDIR') throw e
    return realpathSync(folder)
  }
}

/** A folder as Windows sees it: links, SUBST letters and network folders lead to where they really are. */
export function placeOf(folder) {
  const path = realPath(folder)
  if (!statSync(path).isDirectory()) throw new Error('not a folder')
  return { path, drive: /^[a-z]:/i.exec(path)?.[0].toUpperCase() ?? '' }
}

/** Is it this folder, or something in it? Both as Windows sees them. */
export function inside(path, folder) {
  const way = relative(folder, path)
  return way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way)
}

/** 'Removable', 'Fixed', 'Network' …: what Windows says about a drive (H:), or '' when it cannot be asked. */
export function driveType(drive) {
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  try {
    return execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', `[IO.DriveInfo]::new('${drive[0]}').DriveType`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 20_000,
      windowsHide: true
    }).trim()
  } catch {
    return ''
  }
}

/** A cloud program or a virus scanner can hold a fresh file for a moment, and then it cannot be removed. */
function patiently(fn) {
  for (let left = 20; ; left--) {
    try {
      return fn()
    } catch (e) {
      if (!left || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
}

let tried = 0
/** Can a file be written there? What takes the probe away again goes to `probes` when something holds it: that says nothing about the folder. */
export function canWrite(folder, probes) {
  const probe = join(folder, `yakala-deneme-${process.pid}-${++tried}.tmp`)
  const away = () => rmSync(probe, { force: true })
  let written = true
  try {
    writeFileSync(probe, 'deneme', { flag: 'wx' })
  } catch {
    written = false // on a full disk an empty one is there all the same
  }
  try {
    patiently(away)
  } catch {
    probes.push(away)
  }
  return written
}

/** H, H:, "H:\Yedek": a folder as people type it. */
export function typedFolder(text) {
  const t = text.trim().replace(/^"(.*)"$/, '$1')
  return /^[a-z]:?$/i.test(t) ? `${t[0].toUpperCase()}:\\` : t
}

/**
 * The folder that somebody typed for the backup key. `problem`: why the key must not lie there. `doubt`: Windows
 * does not call it removable, which is so for some USB disks too; only a person can tell. `any`: no rules, for
 * trying things out. `clouds`: the folders that are copied to the internet, and `hasLocked`: did the command put a
 * locked key there (key-cloud.mjs)? No open key goes into such a folder, ever; `copied` says that this was the problem.
 * `probes`: see canWrite.
 */
export function stickFolder(text, { root, any, look, type, clouds = [], hasLocked = () => false, probes = [] }) {
  let place
  try {
    place = look(typedFolder(text))
  } catch {
    return { problem: `${typedFolder(text)} diye bir klasör yok. Bellek takılı mı, harfi doğru mu? Dosya Gezgini'nde "Bu bilgisayar"a bakabilirsin.` }
  }
  const { path, drive } = place
  const cloud = clouds.find((c) => inside(path, c.path))
  // A stick may have a copy of the folder from the cloud.
  if (cloud || (hasLocked(path) && !(drive && type(drive) === 'Removable'))) {
    const why = cloud ? `internete kopyalanan bir klasör (${cloud.name})` : 'internete kopyalanıyor olabilir: bu komut oraya kilitli bir yedek koymuş'
    return { copied: true, problem: `${typedFolder(text)} ${why}. Yedek anahtar oraya kilitlenmeden yazılmaz.` }
  }
  const kind = any ? 'Removable' : drive ? type(drive) : 'Network'
  if (kind === 'Network') return { problem: 'Burası ağdaki bir klasör. Yedek anahtar ağda durmamalı: USB bellek tak, onun klasörünü yaz.' }
  const own = any ? '' : drive === (process.env.SystemDrive ?? 'C:').toUpperCase() ? "Windows'un kurulu olduğu disk" : drive === look(root).drive ? 'bu projenin durduğu disk' : ''
  if (own) return { problem: `${drive} ${own}. Bilgisayar bozulur ya da çalınırsa yedek de onunla gider: USB bellek tak, onun klasörünü yaz.` }
  if (!canWrite(path, probes)) return { problem: `${path} içine yazılamıyor. Bellek dolu ya da yazmaya karşı kilitli olabilir.` }
  if (kind === 'Removable') return { path }
  return { path, doubt: `Windows'a göre ${drive} çıkarılabilir bir bellek değil. Bilgisayarın içindeki bir diskse yedek anahtar orada işe yaramaz: bilgisayarla birlikte kaybolur.` }
}

/** Writes a new file, through to the disk, and reads it back. What takes it away again goes to `undo`. */
export function createFile(file, data, undo) {
  const fd = openSync(file, 'wx', 0o600)
  undo.push(() => rmSync(file, { force: true }))
  try {
    writeFileSync(fd, data)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  if (!readFileSync(file).equals(Buffer.from(data))) throw new Error(`${file} yazıldığı gibi geri okunmuyor`)
}

/** Answers what is to be said about the files that it could not put right; '' as a rule. */
export function takeBack(undo) {
  const left = []
  for (const back of undo.splice(0).reverse()) {
    try {
      patiently(back)
    } catch (e) {
      left.push(e.path ?? e.message) // a stick that was pulled out; the rest all the same
    }
  }
  return left.length ? ` Geride kalan: ${left.join(', ')}.` : ''
}

/** The names say what the files are when somebody finds the stick in a drawer years later. */
export const backupName = (id) => `Yakala-yedek-anahtar-${id.slice(0, 8)}.pem`
const NOTE_NAME = 'Yakala-yedek-anahtar-OKU-BENI.txt'
const NOTE = `YAKALA YEDEK ANAHTARI

Bu bellekte Yakala güncellemelerini imzalayan anahtarın yedeği var: adı "Yakala-yedek-anahtar-" ile
başlayan ve ".pem" ile biten dosya.

NE İŞE YARAR?
Kurulu Yakala'lar bir güncellemeyi ancak projenin anahtarıyla imzalanmışsa kurar. Asıl anahtar, yeni
sürümlerin hazırlandığı bilgisayarda durur. O kaybolursa, çalınırsa ya da parolası unutulursa kurulu
Yakala'lara ulaşmanın tek yolu bu yedektir.

NE ZAMAN GEREKİR?
Yalnızca o gün. Belleği, Yakala'nın kaynak kodunun durduğu bilgisayara tak, proje klasöründe
    npm run update:key
komutunu çalıştır ve sorularını cevapla. Gerisini komut yapar.

NELERE DİKKAT ETMELİ?
- Bu dosyayı kimseye verme, gönderme, buluta yükleme. Onu alan biri, Yakala'nın kendi güncellemesi
  sanıp kuracağı bir program hazırlayabilir.
- Bilgisayara kopyalama. Belleği çıkar, evde güvenli bir yerde sakla.
- Komut söylemedikçe buradaki dosyaları silme.
- Bellek kaybolur ya da başkasının eline geçerse aynı komutla hemen yeni bir yedek yap.
`

/** Is this backup key in the folder already, whole? `passphrase`: then it must be locked, and open with this one. */
export function hasBackup(folder, id, passphrase) {
  const file = join(folder, backupName(id))
  if (!passphrase) return unlockedKeys(file).some((k) => k.id === id)
  try {
    const pem = readFileSync(file, 'utf8')
    const key = isLocked(pem) ? unlockKey(pem, passphrase) : undefined
    // A damaged file can open all the same: then another key comes out of it.
    return key !== undefined && publicEntry(key, '').id === id
  } catch {
    return false
  }
}

/** The fault of the stick, or of the cloud folder: gone, full or locked. Another try may do. */
export class StickError extends Error {}

/** The backup key and a text that explains it, written, read back and opened. Answers the key's file. */
export function putBackup(folder, { id, pem, passphrase, note }, undo) {
  const file = join(folder, backupName(id))
  rmSync(file, { force: true }) // half of this very key, from a stick that was pulled out
  createFile(file, pem, undo)
  if (!hasBackup(folder, id, passphrase)) throw new Error('geri okunan anahtar başka')
  if (!existsSync(join(folder, NOTE_NAME))) createFile(join(folder, NOTE_NAME), '\ufeff' + note.replace(/\n/g, '\r\n'), undo)
  return file
}

/** The backup key on the stick, open. Answers its file. */
export function writeBackup(folder, { id, pem }, undo = []) {
  const mine = []
  try {
    const file = putBackup(folder, { id, pem, note: NOTE }, mine)
    undo.push(...mine)
    return file
  } catch (e) {
    throw new StickError(`Belleğe yazılamadı (${e.code ?? e.message}). Çıkmış, dolu ya da yazmaya karşı kilitli olabilir.${takeBack(mine)}`)
  }
}

/** The files in a folder, or the named file itself. */
export function filesIn(place, deep) {
  try {
    return statSync(place).isDirectory() ? readdirSync(place, { recursive: deep }).map((name) => join(place, name)) : [place]
  } catch {
    return [] // no such place
  }
}

/** The signing keys that nothing locks, in a folder or in the named file. */
export function unlockedKeys(place, deep = false) {
  return filesIn(place, deep).flatMap((file) => {
    try {
      const key = statSync(file).size < 16_384 ? loadPrivateKey(readFileSync(file)) : undefined
      return key?.asymmetricKeyType === 'ed25519' ? [{ file, key, id: publicEntry(key, '').id }] : []
    } catch {
      return [] // any other file
    }
  })
}
