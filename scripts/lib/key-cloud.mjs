// The backup key of Yakala's own updates in a folder that a program such as Dropbox, OneDrive or Google Drive
// copies to the internet: where such folders are, which of them are good enough, the writing and the reading. The
// key never lies open there. It is locked with a pass phrase of its own: the release key's is typed at every
// release, and whoever steals the computer's files and watches that must not have both keys.
// scripts/update-manifest.mjs asks the questions.
import { existsSync, mkdirSync, readFileSync, rmdirSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { canWrite, filesIn, inside, putBackup, StickError, takeBack, typedFolder } from './key-stick.mjs'
import { isLocked, isPassphrase, keyFile, publicEntry, unlockKey } from './update-manifest.mjs'

/** The folder that the key gets in there: its name says what it is to whoever tidies up years later. */
export const CLOUD_FOLDER = 'Yakala-yedek-anahtar'

/**
 * The folders that programs copy to the internet, as far as they say where those are: Dropbox in its info.json,
 * OneDrive in variables of its own. `env`: the variables of the person's account; nothing else is looked at.
 */
export function cloudPlaces(env, look) {
  const said = []
  for (const dir of [env.LOCALAPPDATA, env.APPDATA]) {
    try {
      const info = JSON.parse(readFileSync(join(dir, 'Dropbox', 'info.json'), 'utf8'))
      said.push(...[info.personal, info.business].map((account) => ['Dropbox', account?.path]))
    } catch {
      // no Dropbox here
    }
  }
  said.push(...['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial'].map((name) => ['OneDrive', env[name]]))
  const places = []
  for (const [name, typed] of said.filter((s) => s[1])) {
    try {
      const { path } = look(typed)
      if (!places.some((p) => p.path === path)) places.push({ name, typed, path })
    } catch {
      // none, or it was there once
    }
  }
  return places
}

/**
 * The folder that somebody chose or typed, as the folder of its own that the backup key gets in there. `problem`:
 * why not there. `doubt`: no program is known to copy it; only a person can tell. `any`: that does not matter, for
 * trying things out. Unlike a stick it may be on the computer's own disks, for there is a copy elsewhere. But the
 * repository and keys\ are never right: what takes the release key away would take the backup along.
 */
export function cloudFolder(text, { root, any, look, type, clouds, probes = [] }) {
  const typed = typedFolder(text)
  const at = (folder) => {
    try {
      return look(folder)
    } catch {
      return undefined
    }
  }
  const chosen = at(typed)
  if (!chosen) return { problem: `${typed} diye bir klasör yok.` }
  // Its own folder may have been typed, or be there already; a link of that name leads to where it really is.
  const own = basename(chosen.path) === CLOUD_FOLDER ? chosen : at(join(typed, CLOUD_FOLDER))
  const { path, drive } = own ?? { path: join(chosen.path, CLOUD_FOLDER), drive: chosen.drive }
  if (!drive || type(drive) === 'Network') return { problem: 'Burası ağdaki bir klasör. Yedek anahtar ağda durmamalı: bu bilgisayardaki bulut klasörünü yaz.' }
  if ([root, join(root, 'keys')].some((folder) => inside(path, at(folder)?.path ?? folder))) {
    return { problem: `${typed} bu projenin içinde. Proje kaybolur ya da çalınırsa yedek de onunla gider: projenin dışında bir klasör yaz.` }
  }
  if (!canWrite((own ?? chosen).path, probes)) return { problem: `${typed} içine yazılamıyor. Dolu ya da yazmaya karşı kilitli olabilir; içindeki bir klasörü dene.` }
  const known = clouds.find((c) => inside(path, c.path))
  const place = { path, cloud: known?.name ?? 'Bulut' }
  if (known || any) return place
  return { ...place, doubt: 'Bu klasörün internete kopyalanıp kopyalanmadığı buradan anlaşılmıyor. Kopyalanmıyorsa yedek orada işe yaramaz: bilgisayarla birlikte kaybolur.' }
}

const NOTE = `YAKALA YEDEK ANAHTARI

Bu klasörde Yakala güncellemelerini imzalayan anahtarın yedeği var: adı "Yakala-yedek-anahtar-" ile
başlayan ve ".pem" ile biten dosya. Dosya kilitlidir, Yedek parolası olmadan açılmaz.

BU KLASÖRÜ SİLME
İçindekileri de silme, taşıma, adlarını değiştirme. Eskiyen bir dosya silinebilecekse bunu aşağıdaki
komut söyler.

NE İŞE YARAR?
Kurulu Yakala'lar bir güncellemeyi ancak projenin anahtarıyla imzalanmışsa kurar. Asıl anahtar, yeni
sürümlerin hazırlandığı bilgisayarda durur. O kaybolursa, çalınırsa ya da Yayın parolası unutulursa
kurulu Yakala'lara ulaşmanın tek yolu bu yedektir.

NE ZAMAN GEREKİR?
Yalnızca o gün. Yakala'nın kaynak kodunun durduğu bilgisayarda, proje klasöründe
    npm run update:key
komutunu çalıştır ve sorularını cevapla. Komut Yedek parolasını sorar, gerisini kendisi yapar.
Bilgisayar yeniyse önce bulut programını kur ve bu klasörün gelmesini bekle.

YEDEK PAROLASI NEREDE?
Burada değil: bir kâğıtta ya da parola yöneticisinde, "Yedek parolası" adıyla yazılı. Onu buraya
koyma: kilitli dosya ile parolası aynı yerde durursa kilit işe yaramaz.

NELERE DİKKAT ETMELİ?
- Kilitli de olsa bu dosyayı kimseye verme, gönderme; bu klasörü kimseyle paylaşma. Parolayı da
  bulan biri, Yakala'nın kendi güncellemesi sanıp kuracağı bir program hazırlayabilir.
- Dosya silinirse, Yedek parolası kaybolursa ya da ikisinden biri başkasının eline geçerse aynı
  komutla hemen yeni bir yedek yap.
`

/**
 * The backup key in its folder: locked, read back and opened once. This is the only way into a cloud folder, and it
 * takes no pass phrase but one of ours. The first line of the file is the key's public name and the day that stands
 * beside the pass phrase on paper: so it is known for what it is, whatever the file is called. Answers the file.
 */
export function writeLocked(folder, { key, passphrase, date }, undo = []) {
  const { id } = publicEntry(key, '')
  const pem = isPassphrase(passphrase) ? `Yakala-yedek-anahtar: ${id}, ${date}\n${keyFile(key, passphrase)}` : ''
  if (!isLocked(pem)) throw new Error('buluta yalnızca kilitli bir anahtar yazılır')
  const mine = []
  try {
    if (!existsSync(folder)) {
      mkdirSync(folder)
      mine.push(() => rmdirSync(folder))
    }
    const file = putBackup(folder, { id, pem, passphrase, note: NOTE }, mine)
    undo.push(...mine)
    return file
  } catch (e) {
    throw new StickError(`Bulut klasörüne yazılamadı (${e.code ?? e.message}). Taşınmış, dolu ya da yazmaya karşı kilitli olabilir.${takeBack(mine)}`)
  }
}

/** The locked backup keys in a folder or in the named file. Whose they are, and of what day, the file says; or only its name: its first 8 signs then. */
export function lockedBackups(place, deep = false) {
  return filesIn(place, deep).flatMap((file) => {
    try {
      const pem = statSync(file).size < 16_384 ? readFileSync(file, 'utf8') : ''
      const [, id, date] = /^Yakala-yedek-anahtar: ([0-9a-f]{16}), (\d{4}-\d\d-\d\d)\r?$/m.exec(pem) ?? /^yakala-yedek-anahtar-([0-9a-f]{8})/.exec(basename(file).toLowerCase()) ?? []
      return id && isLocked(pem) ? [{ file, pem, id, date }] : []
    } catch {
      return [] // a folder, or nothing that can be read
    }
  })
}

/**
 * Did the command put a locked backup key into this folder, or into one above it? Then a program copies it to the
 * internet, also one that says nowhere which folders it copies.
 */
export function hasLocked(path) {
  // Only what is called so is read: a file that is not on this computer yet would be fetched for it.
  const there = (folder) => filesIn(folder).some((file) => /\.pem$/i.test(file) && lockedBackups(file).length > 0)
  if (there(path)) return true
  for (let folder = path; ; folder = dirname(folder)) {
    if (basename(folder).toLowerCase() === CLOUD_FOLDER.toLowerCase() || there(join(folder, CLOUD_FOLDER))) return true
    if (dirname(folder) === folder) return false
  }
}

/** The key `id` out of one of these files, with the pass phrase as somebody typed it. Undefined: it is in none, or does not open. */
export function unlockBackup(files, typed, id) {
  for (const { file, pem } of files) {
    const key = unlockKey(pem, typed)
    if (key && publicEntry(key, '').id === id) return { file, pem, key, id }
  }
  return undefined
}
