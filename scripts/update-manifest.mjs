// Yakala's own updates, the release side (docs/specs/app-update.md, GELISTIRME.md › "Güncelleme imzası").
//   npm run update:key      once per project: makes the two signing keys. Later: replaces one that was lost or stolen
//   npm run update:sign     signs the release in Paketler\ (npm run paket does it too, where it can ask for the pass phrase)
//   npm run update:check    after publishing: is the release on GitHub complete?
//   node scripts/update-manifest.mjs --show [file]   what a signed update file says, and who signed it
//
// The release key stays on the maintainer's computer, locked with a pass phrase: a program that only copies
// files cannot sign with it. The backup key is for the day the first one is lost or stolen. It is written to a USB
// stick (lib/key-stick.mjs), or, locked with a pass phrase of its own, into a folder that a program such as Dropbox
// copies to the internet (lib/key-cloud.mjs), and nowhere else. Neither is ever in git (keys/, *.pem). Nothing from
// node_modules runs in the process that holds them.
//
// For people the two pass phrases have names, the same everywhere: "Yayın parolası" opens the release key and is
// asked for at every release; "Yedek parolası" opens the backup key in the cloud, when something went wrong.
//
// YAKALA_UPDATE_PASSPHRASE unlocks the release key without a question, for a fork whose build service keeps both
// as its secrets. Never set it on the maintainer's own computer: the pass phrase would lie next to what it locks.
//
// The keys without questions, for forks and tests: --new-key | --replace-key | --new-backup, and
//   --backup-to <folder>      where the backup key goes (twice: to two places)
//   --backup-to-cloud <folder>
//                             instead of it: into a folder that is copied to the internet, locked with the pass phrase
//                             in YAKALA_NEW_BACKUP_PASSPHRASE (one like newPassphrase() makes them)
//   --backup-from <folder>    --replace-key: where the old backup key is, or its file. YAKALA_BACKUP_PASSPHRASE opens a locked one
//   --known-backup <id>       --replace-key, where the keys were changed before: the backup key that installed Yakalas
//                             know (knownBackup). When it is not the newest one, no new backup is made
//   --any-folder              it may go anywhere, also to this computer: only to try things out. Not even then does it
//                             go open into a folder that is known to be copied, or locked into the project
//   --no-passphrase           the release key is not locked: only to try things out
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { CLOUD_FOLDER, cloudFolder, cloudPlaces, hasLocked, lockedBackups, unlockBackup, writeLocked } from './lib/key-cloud.mjs'
import { backupName, createFile, driveType, filesIn, hasBackup, placeOf, stickFolder, StickError, takeBack, typedFolder, unlockedKeys, writeBackup } from './lib/key-stick.mjs'
import { gitIn } from './lib/source-archive.mjs'
import { fileDigest, isLocked, isPassphrase, keyFile, loadKey, MANIFEST_FILE, newKey, newPassphrase, payloadOf, publicEntry, readManifest, signersOf, signPayload, tidyPassphrase, unlockKey } from './lib/update-manifest.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const RELEASE_KEY = join('keys', 'update-release-key.pem')
const KEY_LIST = 'update-keys.json'

const json = (root, name) => JSON.parse(readFileSync(join(root, name), 'utf8'))
/** What the app itself says: APP_ID, and SOURCE_URL, the address where installed Yakalas look for a new version. */
const constant = (root, name) => new RegExp(`\\b${name} = '([^']+)'`).exec(readFileSync(join(root, 'src', 'shared', 'constants.ts'), 'utf8'))[1]

export const updateKeys = (root = ROOT) => json(root, KEY_LIST).keys ?? []
/** A fork that wants no updates says so: {"updates": "off"}. The app looks at it too (src/main/core/app-update.ts). */
export const updatesOff = (root = ROOT) => json(root, KEY_LIST).updates === 'off'
const keyFor = (root, use) => updateKeys(root).find((k) => k.use === use)

const NO_KEYS = `${KEY_LIST} boş: önce \`npm run update:key\` ile anahtarları oluştur`
const NO_RELEASE_KEY = `${RELEASE_KEY} bu bilgisayarda yok. Başka bilgisayardaysa oradan ya da özel yedek zip'inden al; kaybolduysa \`npm run update:key\` yedek anahtarı onun yerine geçirir`

/* ---------------------------------------------------------------------------------- */
/* a person at the terminal                                                            */
/* ---------------------------------------------------------------------------------- */

export class Cancelled extends Error {
  constructor(more = '') {
    super(`vazgeçildi${more}`)
  }
}

async function askLine(question) {
  console.log(question)
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return await new Promise((done, fail) => {
      const stop = () => fail(new Cancelled())
      rl.once('SIGINT', stop)
      rl.once('close', stop)
      rl.question('   > ', (answer) => done(answer.trim()))
    })
  } finally {
    rl.close()
  }
}

/** Reads a line without showing it. Undefined without a terminal. */
async function askHidden(question) {
  const { stdin, stderr } = process
  if (!stdin.isTTY) return undefined
  stderr.write(question)
  stdin.setRawMode(true)
  stdin.resume()
  stdin.setEncoding('utf8')
  return new Promise((done, fail) => {
    let text = ''
    const end = (fn) => {
      stdin.off('data', onData)
      stdin.setRawMode(false)
      stdin.pause()
      stderr.write('\n')
      fn()
    }
    const onData = (chunk) => {
      if (chunk.startsWith('\u001b')) return // an arrow key
      for (const c of chunk) {
        if (c === '\u0003') return end(() => fail(new Cancelled()))
        if (c === '\r' || c === '\n') return end(() => done(text.trim()))
        text = c === '\b' || c === '\u007f' ? text.slice(0, -1) : text + c
      }
    }
    stdin.on('data', onData)
  })
}

const terminal = {
  /** Not when the output goes to a file: the pass phrase is shown once, and must not be written down there. */
  person: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  say: (text) => console.log(text),
  ask: askLine,
  askHidden,
  /** On a page of its own (the terminal's second screen), so that it does not stay in what can be scrolled back, and saved. `fn` gets what empties it. */
  async aside(fn) {
    process.stdout.write('\u001b[?1049h\u001b[H')
    try {
      return await fn(() => void process.stdout.write('\u001b[2J\u001b[H'))
    } finally {
      process.stdout.write('\u001b[?1049l')
    }
  }
}

/* ---------------------------------------------------------------------------------- */
/* the keys                                                                            */
/* ---------------------------------------------------------------------------------- */

const KEEP_STICK = 'Belleği çıkar ve evde güvenli bir yerde sakla. İki bellek varsa ayrı yerlerde dursunlar.'
/** Of a backup key that has become the release key. Until then it is the only copy that reaches everybody. */
const backupLater = (old) =>
  old.pem
    ? `O sürüm yayımlandıktan sonra eski yedeği sil, eski Yedek parolasının da üstünü çiz. O güne kadar ikisi de\n     dursun. Eski yedek artık yayın anahtarının bir kopyası: ${basename(old.file)}`
    : `O sürüm yayımlandıktan sonra eski yedeği bellekten sil, artık yayın anahtarının parolasız bir kopyası:\n     ${basename(old.file)}`
/** Whether the folder is copied at all, only a look from elsewhere tells. `gone`: what is void now. */
const keepCloud = (name, file, gone = '') => [
  `Yedek internete ulaştı mı, bak: telefonundan ya da tarayıcıdan ${{ Dropbox: "Dropbox'a", OneDrive: "OneDrive'a" }[name] ?? 'bulut hesabına'} gir. Orada
     "${CLOUD_FOLDER}" klasöründe şu dosya görünmeli: ${basename(file)}
     Görünmüyorsa bulut programını aç ve hesabına girilmiş mi bak.`,
  `${gone}Parolaları kâğıda yazdıysan onu evde güvenli bir yerde sakla: buluta koyma, fotoğrafını da çekme.
     Telefondaki fotoğraflar da çoğu zaman buluta gider.`
]
const COMMIT = `${KEY_LIST} değişti, onu commit'le. İçinde gizli bir şey yok.`

/** The day on this computer's calendar (2026-12-03), and how people read it. */
const today = () => new Date().toLocaleDateString('sv')
const readable = (date) => date.split('-').reverse().join('.')
/** So short ago that many have not installed the release that brought it. */
const lately = (date) => Date.now() - Date.parse(date) < 30 * 24 * 60 * 60 * 1000

/** What stands above a pass phrase on its page. Where there can be several, each needs its name and its day on the sheet. */
const KEEP_PHRASE = `Yalnızca şimdi gösterilir. Parola yöneticine kaydet ya da kâğıda yazıp sakla. Bu bilgisayarda bir
dosyaya, nota ya da mesaja yazma.`
const RELEASE_PAGE = `${KEEP_PHRASE} Her yeni sürümde sorulacak; unutursan yedek anahtar yardım eder.`
const onSheet = (name, date) => `Yanına adını ve bugünün tarihini de yaz: ${name}, ${readable(date)}.`
const cloudReleasePage = (date) => `${RELEASE_PAGE}

${onSheet('Yayın parolası', date)} Birazdan ikinci bir parola
gelecek, kâğıtta ona da yer bırak. İkisini de buluttaki klasöre koyma.`
const cloudBackupPage = (date) => `${KEEP_PHRASE} Yalnızca bir şey ters giderse sorulacak; o gün buluttaki yedeği
bu paroladan başka hiçbir şey açmaz.

${onSheet('Yedek parolası', date)} Buluttaki klasöre koyma: kilitli
dosya ile parolası aynı yerde durursa kilit işe yaramaz. Parola yöneticin bulutla aynı hesaptaysa
(Google Drive ile Google, OneDrive ile Microsoft) bunu kâğıda yaz.`

/** What the commands say before and after. `end`: `file` is the new backup key, `old` the one that took over, `replaced` the list's entry until now. */
const COMMANDS = {
  '--new-key': {
    intro: `YAKALA'NIN GÜNCELLEME ANAHTARLARI

Anahtar küçük bir dosyadır. Kurulu Yakala'lar bir güncellemeyi ancak senin anahtarınla imzalanmışsa,
yani gerçekten senden geldiyse kurar. Şimdi iki anahtar yapılacak:
  - Yayın anahtarı bu bilgisayarda kalır, parolayla kilitlidir. Parolanın adı Yayın parolası: her yeni
    sürümde onu yazarsın.
  - Yedek anahtar USB bellekte ya da Dropbox gibi bir bulut klasöründe durur, birazdan seçeceksin. Bu
    bilgisayar bozulursa, çalınırsa ya da Yayın parolasını unutursan işe yarar.

Gerekenler: parolayı kaydedeceğin yer, yani parola yöneticin ya da bir kâğıt. Yedeği USB belleğe
koyacaksan bir de bellek (iki olursa daha iyi). Vazgeçmek için Ctrl+C; parola işi bitene kadar hiçbir
şey değişmez.`,
    end: ({ to, file }) => [...(to.cloud ? keepCloud(to.cloud, file) : [KEEP_STICK]), COMMIT, 'Anahtarlar kurulum dosyasına derlenirken girer: önce `npm run dist`, sonra `npm run paket` çalıştır.']
  },
  '--replace-key': {
    intro: `YAYIN ANAHTARINI YENİLEMEK

Yayın anahtarı kaybolduysa, çalındıysa ya da Yayın parolasını unuttuysan yedek anahtar onun yerine
geçer: kurulu Yakala'lar onu zaten tanır. Ardından yeni bir yedek yapılır. Bilgisayarına başkasının
girdiğini düşünüyorsan bunu temiz bir bilgisayarda yap. Bilgisayarın yalnızca bozulduysa ve keys
klasörü özel yedek zip'inde duruyorsa buna gerek yok: onu oradan geri koy.

Vazgeçmek için Ctrl+C; parola işi bitene kadar hiçbir şey değişmez.`,
    end: ({ to, file, old, soon }) => [
      ...(to.cloud ? keepCloud(to.cloud, file, 'Eski Yayın parolası artık geçersiz, üstünü çiz ya da sil.\n     ') : [KEEP_STICK]),
      COMMIT,
      // A Yakala that has installed no release since the last change knows neither key of this one.
      soon
        ? "Yeni bir sürüm çıkar: yayın anahtarı çalındıysa beklemeden, çalınmadıysa birkaç hafta sonra. Anahtarlar\n     kısa süre önce de değişti; son sürümü o zamana kadar kurmamış Yakala'lara bir daha güncelleme ulaşmaz."
        : "Beklemeden yeni bir sürüm çıkar: kurulu Yakala'lar yeni anahtarları ancak o sürümle öğrenir.",
      backupLater(old)
    ]
  },
  '--new-backup': {
    intro: `YENİ YEDEK ANAHTAR

Yedek anahtar kaybolduysa, bozulduysa, başkasının eline geçtiyse, Yedek parolasını unuttuysan ya da
yedeği başka bir yere almak istiyorsan yeni bir yedek yapılır ve eskisinin yerini alır. Yayın
anahtarın ve Yayın parolası aynı kalır.

Vazgeçmek için Ctrl+C.`,
    end: ({ to, file, replaced }) => [
      ...(to.cloud ? keepCloud(to.cloud, file) : [KEEP_STICK]),
      COMMIT,
      "Beklemeden yeni bir sürüm çıkar: kurulu Yakala'lar eski yedeğe ancak o sürümle güvenmeyi bırakır.",
      `Eski yedek duruyorsa o sürüm yayımlanana kadar silme, parolası varsa onu da sakla: kurulu Yakala'lar\n     yenisini henüz tanımaz. Sonra ikisini de sil: ${backupName(replaced.id)}`
    ]
  }
}
/** --replace-key, when no release has brought the last change: installed Yakalas do not know the newest backup key yet. */
const AGAIN = {
  intro: `YAYIN ANAHTARINI GERİ GETİRMEK

Kurulu Yakala'lar son yaptığın yedek anahtarı henüz tanımıyor: onu ancak yeni bir sürümle öğrenirler.
Tanıdıkları, ondan önceki yedek anahtar. Şimdi yayın anahtarının yerine o geçer. Son yedeğin olduğu
gibi kalır, yeni bir yedek yapılmaz.

Vazgeçmek için Ctrl+C; parola işi bitene kadar hiçbir şey değişmez.`,
  end: ({ old, changed }) => [
    'Daha önceki Yayın parolaları artık geçersiz, üstlerini çiz ya da sil. Yedek parolaların varsa hepsi dursun.',
    ...(changed ? [COMMIT] : []),
    "Beklemeden yeni bir sürüm çıkar: kurulu Yakala'lar son yedeği ancak o sürümle tanır.",
    backupLater(old),
    // The key that is the release key now may have been replaced because somebody else has it. Not at once: a Yakala
    // that skips this release knows neither key of the next one.
    `${changed ? 'Önceki yedek' : 'Yayın anahtarı'} başkasının eline geçtiyse o sürümden birkaç hafta sonra bu komutu yeniden çalıştır,\n     1'i seç: yerine son yedek geçer. Daha erken yapma: o sürümü henüz kurmamış Yakala'lara bir daha\n     güncelleme ulaşmaz.`
  ]
}

/** Why this cannot be done here at all. */
function keyProblem(root, what) {
  const here = existsSync(join(root, RELEASE_KEY))
  if (what !== '--new-key') return !keyFor(root, 'release') || !keyFor(root, 'backup') ? NO_KEYS : what === '--new-backup' && !here ? NO_RELEASE_KEY : undefined
  if (updateKeys(root).length) {
    return (
      `${KEY_LIST} içinde anahtar var. Yeni anahtarlar, kurulu bütün Yakala'ların tanıdıklarının yerine geçer: hiçbirine güncelleme ulaşmaz. ` +
      `Önce GELISTIRME.md içindeki "Anahtarı değiştirmek" bölümünü oku. Kendi çatalını çıkarıyorsan ${KEY_LIST} içindeki listeyi boşalt: { "keys": [] }`
    )
  }
  return here
    ? `${RELEASE_KEY} var, ama ${KEY_LIST} boş. Anahtarlar başka bir dalda (branch) yapılmış olabilir: ${KEY_LIST} dosyasını oradan al. ` +
        'Anahtar dosyası gerçekten gerekmiyorsa onu başka bir klasöre taşı ve komutu yeniden çalıştır. ' +
        'Bu komut yarıda kesildiyse de öyle yap ve o sırada yazdığın parolaları sil'
    : undefined
}

/**
 * The backup key that installed Yakalas know. They learn the one in the list only with a release: after a change that
 * no release has brought yet, it is still the one of before that change, and any other key would cut them all off.
 * What was published, only a person knows. `said`: --known-backup, the first 8 signs will do.
 */
async function knownBackup(root, io, said) {
  const changes = (json(root, KEY_LIST).changes ?? []).reverse() // the last one first
  const ids = [keyFor(root, 'backup').id, ...changes.map((c) => c.backupBefore)]
  if (said || (changes.length && !io.person)) {
    const known = ids.find((id) => id.slice(0, 8) === said?.slice(0, 8).toLowerCase())
    if (known) return known
    const when = (n) => (changes[n] ? ` (${readable(changes[n].date)} günündeki değişiklikten sonra bir sürüm yayımlandıysa)` : changes.length ? ' (yayımlanmadıysa)' : '')
    throw new Error(`--known-backup ile kurulu Yakala'ların tanıdığı yedek anahtarı ver: ${ids.map((id, n) => id.slice(0, 8) + when(n)).join(', ')}`)
  }
  for (const [n, { date }] of changes.entries()) {
    // Not by the day of the release: it may have been made before the change and published after it.
    const id = ids[n].slice(0, 8)
    io.say(
      n
        ? `
Ondan önce ${readable(date)} günü değişmişti. Bu iki değişiklik arasında yeni bir sürüm hazırlayıp yayımladın mı?
Aynı dosyadaki "backup" anahtarının numarası ${id} ile başlıyorsa evet.
`
        : `
Anahtarlar en son ${readable(date)} günü değişti, kurulu Yakala'lar bunu ancak yeni bir sürümle öğrenir.
Bu değişiklikten sonra yeni bir sürüm hazırlayıp GitHub'da yayımladın mı?
Emin değilsen ${constant(root, 'SOURCE_URL')}/releases/latest sayfasını aç, sürümün etiketine bas
(v1.0.7 gibi) ve listeden update-keys.json dosyasını aç. "backup" anahtarının numarası ("id") ${id} ile
başlıyorsa evet.
`
    )
    let answer = ''
    while (!/^(e(vet)?|h(ay[ıi]r)?)$/i.test(answer)) {
      answer = await io.ask('evet ya da hayır yaz (vazgeçmek için Enter)')
      if (!answer) throw new Cancelled()
    }
    if (/^e/i.test(answer)) return ids[n]
  }
  return ids.at(-1)
}

/**
 * Makes the keys and puts them where they belong, all or nothing: the backup key on the stick or in the cloud folder,
 * the release key, and last the public halves, which make them the project's keys. `old`: the backup key that takes
 * over as the release key. Installed Yakalas trust it, so a release signed with it reaches them all. Without `to` the
 * newest backup key stays what it is.
 */
function makeKeys(root, what, { to, passphrase, backupPassphrase, old, date }) {
  const replaced = keyFor(root, 'backup')
  const backup = to && newKey()
  const second = backup ? publicEntry(backup, 'backup') : replaced
  /** The key as it lies on a stick. For the cloud no open text of it is ever made. */
  const open = to && !to.cloud ? { id: second.id, pem: keyFile(backup) } : undefined
  let first = keyFor(root, 'release')
  /** When the backup key was another one until then, for knownBackup. The app does not read it. */
  const changes = what === '--new-key' ? [] : [...(json(root, KEY_LIST).changes ?? []), ...(backup ? [{ date, backupBefore: replaced.id }] : [])]
  const undo = []
  try {
    const file = open ? writeBackup(to.path, open, undo) : to ? writeLocked(to.path, { key: backup, passphrase: backupPassphrase, date }, undo) : undefined
    let aside
    if (what !== '--new-backup') {
      const key = old?.key ?? newKey()
      const place = join(root, RELEASE_KEY)
      const folder = mkdirSync(dirname(place), { recursive: true }) // undefined when it was there
      if (folder) undo.push(() => rmdirSync(folder))
      if (existsSync(place)) {
        // It was stolen, or its pass phrase is forgotten. Nothing is thrown away, nor what was put aside before.
        const name = `${place.slice(0, -'.pem'.length)}.eski-${first.id.slice(0, 8)}`
        aside = `${name}.pem`
        for (let n = 2; existsSync(aside); n++) aside = `${name}-${n}.pem`
        renameSync(place, aside)
        undo.push(() => renameSync(aside, place))
      }
      createFile(place, keyFile(key, passphrase), undo)
      first = publicEntry(key, 'release')
    }
    const list = join(root, KEY_LIST)
    rmSync(`${list}.yeni`, { force: true }) // from a run that was cut off
    createFile(`${list}.yeni`, JSON.stringify({ keys: [first, second], ...(changes.length ? { changes } : {}) }, null, 2) + '\n', undo)
    renameSync(`${list}.yeni`, list)
    return { keys: [first, second], backup: open, file, aside }
  } catch (e) {
    const left = takeBack(undo)
    if (left) e.message += `.${left}`
    throw e
  }
}

/** Keys are there already: which of them is gone? */
async function whatHappened(io) {
  io.say(`
Bu projenin güncelleme anahtarları zaten var. Ne oldu?

  1  Bilgisayar bozuldu ya da çalındı, yayın anahtarı kayboldu ya da başkasının eline geçti, ya da
     Yayın parolasını unuttum
  2  Yedek anahtarın durduğu USB bellek kayboldu, bozuldu ya da çalındı
  3  Buluttaki yedek anahtar silindi, başkasının eline geçti ya da Yedek parolasını unuttum

Hiçbir şey olmadıysa ve yedeği başka bir yere almak istiyorsan 2'yi ya da 3'ü seç.
(Başkasının projesinden kendi Yakala'nı çıkarıyorsan önce ${KEY_LIST} içine { "keys": [] } yaz.)
`)
  const answer = await io.ask('Numarasını yaz (vazgeçmek için Enter)')
  if (answer === '1') return '--replace-key'
  if (answer === '2' || answer === '3') return '--new-backup'
  throw new Cancelled()
}

/**
 * Makes or replaces the keys. Asks for whatever the flags do not say, and writes nothing before everything is said.
 * `env`: the variables that say where the cloud folders are, and the pass phrases that go with flags. Without it there
 * is no cloud folder, so that no test ever looks for those of the computer it runs on.
 */
export async function keysCommand(args, { io = terminal, ...o } = {}) {
  const probes = []
  try {
    return await askAndMake(args, { io, ...o, probes })
  } finally {
    // Whatever held one may have let go of it by now.
    const left = takeBack(probes)
    if (left) io.say(`\n${left.trim()} Yalnızca yazma denemesiydi, silebilirsin.\n`)
  }
}

async function askAndMake(args, { root = ROOT, io, look = placeOf, type = driveType, env = {}, probes }) {
  const given = (flag) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]] : []))
  const [from] = given('--backup-from')
  const [toCloud, ...more] = given('--backup-to-cloud')
  if (toCloud && (more.length || given('--backup-to').length)) throw new Error('--backup-to-cloud yalnızca bir kez ve --backup-to olmadan verilir')
  /** Whoever is at the terminal gets a pass phrase that is made here: this one is only for those who give flags. */
  const ownPhrase = toCloud && env.YAKALA_NEW_BACKUP_PASSPHRASE ? tidyPassphrase(env.YAKALA_NEW_BACKUP_PASSPHRASE) : undefined
  const open = args.includes('--no-passphrase')
  let what = ['--new-backup', '--replace-key', '--new-key'].find((f) => args.includes(f))
  const answered = (given('--backup-to').length > 0 || ownPhrase !== undefined) && (open || what === '--new-backup') && (from !== undefined || what !== '--replace-key')
  if (!answered && !io.person) throw new Error('bunu kendin bir terminalde çalıştır: parola bir kez ekranda görünür, bir günlüğe ya da yapay zekâ oturumuna yazılmamalı')
  if (!answered && what === '--new-key' && updateKeys(root).length) what = await whatHappened(io)
  const problem = keyProblem(root, what)
  if (problem) throw new Error(problem)
  if (ownPhrase && !isPassphrase(ownPhrase)) throw new Error('YAKALA_NEW_BACKUP_PASSPHRASE, komutun yaptığı parolalar gibi olmalı: rastgele 25 harf ve rakam (I, O, 0 ve 1 olmadan)')
  const before = { release: keyFor(root, 'release'), backup: keyFor(root, 'backup'), changed: json(root, KEY_LIST).changes?.at(-1)?.date }
  const date = today()

  const WHERE = 'Yedek anahtarın yazılacağı USB belleğin klasörü, örneğin H:\\'
  let n = 0
  const step = (title) => io.say(`\n${++n}. ${title}`)
  /** Below a step: indented, and broken between words. */
  const tell = (text) => {
    const lines = ['']
    for (const word of text.split(' ')) {
      if (lines.at(-1).length + word.length > 96) lines.push('')
      lines[lines.length - 1] += `${lines.at(-1) ? ' ' : ''}${word}`
    }
    io.say(lines.filter(Boolean).map((line) => `   ${line}`).join('\n'))
  }

  let known
  /** The folders that programs copy to the internet. Looked for when there is a folder to choose or to check, not before. */
  const clouds = () => (known ??= cloudPlaces(env, look))
  const rules = { root, any: args.includes('--any-folder'), look, type, probes }
  const stick = (text) => stickFolder(text, { ...rules, clouds: clouds(), hasLocked })
  const cloud = (text) => cloudFolder(text, { ...rules, clouds: clouds() })
  /** A folder that a flag gave: there is nobody to ask about it. */
  const sure = (s) => {
    if (s.problem ?? s.doubt) throw new Error(`${s.problem ?? s.doubt}${s.copied ? ' Kilitli yazılsın istiyorsan --backup-to yerine --backup-to-cloud ver' : ''}`)
    return s
  }
  const sticks = given('--backup-to').map((text) => sure(stick(text)))
  const yes = async (question) => /^e(vet)?$/i.test(await io.ask(`   ${question} (evet / hayır)`))
  /** A folder that somebody typed. Undefined: the backup key may not go there, and why was said. */
  const accept = async (s, isIt) => {
    if (s.problem ?? s.doubt) tell(s.problem ?? s.doubt)
    return s.path && (!s.doubt || (await yes(isIt))) ? s : undefined
  }
  const askCloud = async (typed) => {
    const found = clouds()
    const check = (text) => accept(cloud(found[text - 1]?.typed ?? text), 'Oradaki dosyalar gerçekten internete kopyalanıyor mu, örneğin telefonundan da görünüyor mu?')
    let to = typed && (await check(typed))
    if (!to && found.length) io.say(`   Bu bilgisayarda bulunanlar:\n${found.map((c, i) => `     ${i + 1}  ${c.name}: ${c.typed}`).join('\n')}`)
    while (!to) {
      const text = await io.ask(
        found.length
          ? "   Başka bir bulutsa klasörünü Dosya Gezgini'nde aç ve adres çubuğundaki yolu kopyala.\n   Numarasını yaz ya da kopyaladığın yolu yapıştır"
          : "   Bulut klasörünü Dosya Gezgini'nde aç ve adres çubuğundaki yolu kopyala.\n   Kopyaladığın yolu yapıştır, örneğin D:\\Dropbox"
      )
      to = text && (await check(text))
    }
    return to
  }
  /**
   * The folder of a stick. Of a cloud: then the key can lie there locked, and it goes on there; nobody is sent away to
   * answer the first question anew, which is another one where keys exist. `second`: only a stick, and Enter for none.
   */
  const askStick = async (question, second = false) => {
    for (;;) {
      const text = await io.ask(`   ${question}`)
      if (!text && second) return undefined
      const s = text ? stick(text) : {}
      const to = await accept(s, 'Bu, çıkarıp dolaba koyabileceğin bir USB disk mi?')
      if (to) return to
      if (s.copied && second) tell('İkinci bir belleğin yoksa yalnızca Enter.')
      else if (s.copied && (await yes('Orada kilitli dursun mu? Kilidi ayrı bir parola açar: Yedek parolası.'))) return askCloud(text)
    }
  }
  /** On a stick, or in the cloud? */
  const askWhere = async () => {
    io.say(`
${what === '--new-key' ? 'Yedek' : 'Yeni yedek'} anahtar nerede dursun?

  1  USB bellekte. Belleği çıkarıp evde saklarsın.
  2  Bulutta: Dropbox, OneDrive ya da Google Drive gibi bir programın internete kopyaladığı bir klasörde.
     Orada kilitli durur ve ayrı bir parolayla açılır: Yedek parolası.
`)
    for (;;) {
      const answer = await io.ask('Numarasını yaz (vazgeçmek için Enter)')
      if (!answer) throw new Cancelled()
      if (answer === '1' || answer === '2') return answer === '2'
    }
  }
  const fresh = what === '--new-key' ? '' : 'yeni '
  /** The pass phrases that somebody has on paper by now. If there are no keys in the end, these open nothing; those from before do. */
  const shown = []
  const unchanged = (left) =>
    `${left ? 'Projenin anahtarları' : 'Hiçbir şey'} değişmedi` +
    (shown.length ? `. Az önce gösterilen ${shown.map((name) => fresh + name).join(' ile ')} geçersiz, sil${fresh && '. Daha önce sakladıkların geçerli, onlara dokunma'}` : '')
  const orVoid = (asking) =>
    asking.catch((e) => {
      throw e instanceof Cancelled ? new Cancelled(`. ${unchanged()}`) : e
    })
  /** Makes a pass phrase and shows it once, on a page of its own, until it was typed as it was written down. */
  const keep = async (name, about) => {
    const phrase = newPassphrase()
    shown.push(name)
    await io.aside(async (clear) => {
      // Right above the question, and drawn anew after each wrong try: what has left this page cannot be scrolled back.
      const page = `${(fresh + name).toLocaleUpperCase('tr')}\n\n${about}\n\n    ${phrase}\n`
      io.say(page)
      for (;;) {
        const typed = await io.askHidden('Kaydettiğin yere bakarak yaz (yazdıkların görünmez): ')
        if (typed === undefined) throw new Cancelled()
        if (tidyPassphrase(typed) === phrase) return
        clear()
        io.say(`${page}\nAynı değil. Kaydettiğine bak ve yeniden yaz.`)
      }
    })
    return phrase
  }

  let to = toCloud ? sure(cloud(toCloud)) : sticks[0]
  const id = what === '--replace-key' ? await knownBackup(root, io, given('--known-backup')[0]) : undefined
  const again = id !== undefined && id !== before.backup.id
  if (again) to = undefined
  const texts = again ? AGAIN : COMMANDS[what]
  io.say(`\n${texts.intro}`)
  let old
  if (what === '--replace-key') {
    /** Where a backup key can be when somebody typed this: a folder, or the key's own path as the Explorer copies it. */
    const placesIn = (text) => {
      const typed = typedFolder(text)
      const real = (folder) => {
        try {
          return look(folder).path
        } catch {
          return undefined // no such folder
        }
      }
      const folder = real(typed)
      if (folder) return [join(folder, CLOUD_FOLDER), folder]
      const above = real(dirname(typed))
      const file = above && join(above, basename(typed))
      return file && existsSync(file) ? [file, above] : []
    }
    /** The project's backup key in there: open, or the files where it is locked. */
    const find = (text) => {
      for (const place of placesIn(text)) {
        const locked = lockedBackups(place).filter((b) => id.startsWith(b.id))
        const key = unlockedKeys(place).find((k) => k.id === id) ?? (locked.length ? { locked } : undefined)
        if (key) return key
      }
      return undefined
    }
    /** Opens it with the pass phrase from the sheet. Undefined: it is to be looked for elsewhere. */
    const unlock = async (files) => {
      const said = from && env.YAKALA_BACKUP_PASSPHRASE
      if (said || !io.person) {
        const key = said && unlockBackup(files, said, id)
        if (!key) throw new Error(`${files[0].file} kilitli, YAKALA_BACKUP_PASSPHRASE ${said ? 'onu açmıyor' : 'verilmemiş'}`)
        return key
      }
      // There may be several on paper. The file says of what day its own is.
      const { date: day } = files.find((f) => f.date) ?? {}
      const which = `${day ? `${readable(day)} tarihli ` : ''}Yedek parolası`
      tell(`Kilitli. Sakladığın ${which}nı yaz. Yedek başka yerdeyse yalnızca Enter.`)
      for (;;) {
        const typed = await io.askHidden('   Yedek parolası (yazdıkların görünmez): ')
        if (typed === undefined) throw new Cancelled()
        if (!typed) return undefined
        const key = unlockBackup(files, typed, id)
        if (key) return key
        tell(`Açılmadı. Gereken, ${which}; Yayın parolası bunu açmaz. Doğru yazdığından eminsen dosya bozulmuş olabilir: bulutun sitesinden önceki sürümünü geri yükle.`)
      }
    }
    /** Nothing was found there. Another one may lie there, and then it helps to know the name of the right one. */
    const notThere = (text) => {
      const name = backupName(id)
      const names = placesIn(text).flatMap((place) => filesIn(place).map((file) => basename(file)))
      const other = names.find((n) => /^yakala-yedek-anahtar-[0-9a-f]{8}.*\.pem$/i.test(n))
      tell(`Orada bu projenin yedek anahtarı yok. Aranan dosya: ${name}`)
      if (names.includes(name)) tell('Bu adda bir dosya var, ama okunamıyor: bozulmuş ya da henüz inmemiş olabilir.')
      else if (other) tell(`Oradaki ${other} başka bir yedek. Aranan belki bir USB bellekte ya da başka bir bulutta.`)
      else tell("Onu Dosya Gezgini'nde bulursan yolunu kopyalayıp buraya yapıştır. Bulut programını yeni kurduysan dosyaların gelmesini bekle.")
    }
    step(again ? 'Önceki yedek anahtar' : 'Eldeki yedek anahtar')
    if (again) tell(`Aranan dosya: ${backupName(id)}`)
    let found = from && find(from)
    if (from && !found) throw new Error(`${from} içinde bu projenin yedek anahtarı yok. Aranan dosya: ${backupName(id)}`)
    found ??= clouds().map((c) => find(join(c.typed, CLOUD_FOLDER))).find(Boolean)
    while (!old) {
      while (!found) {
        const text = await io.ask('   Yedek anahtarın durduğu klasör: USB bellekteyse örneğin H:\\, buluttaysa örneğin D:\\Dropbox')
        found = text ? find(text) : undefined
        if (text && !found) notThere(text)
      }
      io.say(`   Bulundu: ${(found.locked?.[0] ?? found).file}`)
      old = found.locked ? await unlock(found.locked) : found
      found = undefined
    }
    if (old.pem) tell('Açıldı.')
  }
  if (ownPhrase) {
    // One pass phrase that opens two keys gives both away at once. Those that are made here are never the same.
    const release = join(root, RELEASE_KEY)
    const backups = [to?.path, ...clouds().map((c) => join(c.path, CLOUD_FOLDER))].flatMap((folder) => (folder ? lockedBackups(folder) : []))
    const others = [old?.pem, existsSync(release) ? readFileSync(release, 'utf8') : undefined, ...backups.map((b) => b.pem)]
    if (others.some((pem) => pem && isLocked(pem) && unlockKey(pem, ownPhrase))) throw new Error('YAKALA_NEW_BACKUP_PASSPHRASE başka bir anahtarın da parolası: yedeğin kendi parolası olmalı')
  }

  if (!to && !again) {
    const inCloud = await askWhere()
    step(old ? 'Yeni yedek anahtar' : inCloud ? 'Bulut klasörü' : 'USB bellek')
    if (inCloud) tell(`Seçeceğin klasörün içinde "${CLOUD_FOLDER}" adında bir klasör açılır, öbür dosyalarına dokunulmaz. Başkalarıyla paylaştığın bir klasörü seçme.`)
    else tell(old ? 'Başka bir belleğin varsa onu tak, yoksa aynısı da olur. İçindekilere dokunulmaz.' : 'Belleği tak. Boş olması gerekmez, içindekilere dokunulmaz.')
    to = await (inCloud ? askCloud() : askStick(WHERE))
  }

  let passphrase
  if (!open && what !== '--new-backup') {
    const about = to?.cloud ? cloudReleasePage(date) : again ? `${RELEASE_PAGE}\n\n${onSheet('Yayın parolası', date)}` : RELEASE_PAGE
    passphrase = await orVoid(keep('Yayın parolası', about))
  }
  let backupPassphrase = ownPhrase
  const keepBackupPhrase = async () => {
    backupPassphrase = await orVoid(keep('Yedek parolası', cloudBackupPage(date)))
  }
  if (to?.cloud && !backupPassphrase) await keepBackupPhrase()
  if (shown.length) {
    step(shown.length === 2 ? 'Parolalar' : 'Parola')
    tell(shown.length === 2 ? 'Tamam, ikisini de kaydettin. Bir daha gösterilmeyecekler.' : 'Tamam, kaydettin. Bir daha gösterilmeyecek.')
  }

  step('Anahtarlar')
  let made
  while (!made) {
    try {
      made = makeKeys(root, what, { to, passphrase, backupPassphrase, old, date })
    } catch (e) {
      if (sticks.length || toCloud || !(e instanceof StickError)) throw new Error(`${e.message.replace(/\.$/, '')}. ${unchanged(e.message.includes('Geride kalan'))}`)
      tell(e.message)
      to = await orVoid(to.cloud ? askCloud() : askStick(WHERE))
      if (to.cloud && !backupPassphrase) {
        await keepBackupPhrase()
        tell('Tamam, Yedek parolasını da kaydettin. Bir daha gösterilmeyecek.')
      }
    }
  }
  if (to?.cloud) io.say(`   Yedek anahtar kilitlendi, bulut klasörüne yazıldı, geri okundu ve Yedek parolasıyla açıldı:\n   ${made.file}`)
  else if (to) tell(`Yedek anahtar bellekte, geri okundu ve denendi: ${made.file}`)
  if (what !== '--new-backup') tell(`Yayın anahtarı bu bilgisayarda: ${RELEASE_KEY}`)
  if (made.aside) tell(`Eski yayın anahtarı artık kullanılmıyor: ${made.aside.slice(root.length + 1)}`)

  /** The same backup on another stick. Nothing depends on this one any more: whatever goes wrong, it is asked for again. */
  const second = async () => {
    for (;;) {
      const other = await askStick('İkinci belleğin klasörü (istemiyorsan yalnızca Enter)', true)
      if (!other) return
      try {
        if (!hasBackup(other.path, made.backup.id)) return tell(`Yazıldı, geri okundu ve denendi: ${writeBackup(other.path, made.backup)}`)
        tell('Bu, az önceki bellek. Onu çıkar, ikincisini tak.')
      } catch (e) {
        tell(e.message)
      }
    }
  }
  if (to && sticks.length) for (const other of sticks.slice(1)) tell(`Bir kopyası da burada: ${writeBackup(other.path, made.backup)}`)
  else if (to && !to.cloud) {
    step('İkinci USB bellek')
    tell('Bellekler bozulur, kaybolur. Aynı yedek ikinci bir belleğe de yazılabilir. Tek yuvan varsa ilkini çıkarıp ikincisini tak.')
    // The keys are made: Ctrl+C only means that there is no second stick.
    await second().catch((e) => {
      if (!(e instanceof Cancelled)) throw e
    })
  }
  const then = texts.end({ to, file: made.file, old, replaced: before.backup, changed: made.keys[0].id !== before.release?.id, soon: lately(before.changed) })
  if (to?.cloud) {
    // Of a run that was cut off, or of a change before this one. Only the file itself says whose it is, and that by a number.
    const named = [made.keys[1], before.backup]
    const others = lockedBackups(to.path).filter((b) => !named.some((k) => k?.id.startsWith(b.id)))
    if (others.length) then.push(`Aynı klasörde başka yedekler de var. Başka bir projenin değillerse yeni sürüm yayımlandıktan sonra\n     onları da sil:\n     ${others.map((b) => basename(b.file)).join('\n     ')}`)
  }
  io.say(`\nBİTTİ. Şimdi:\n${then.map((line, i) => `  ${i + 1}. ${line}`).join('\n')}\n`)
  return made
}

/* ---------------------------------------------------------------------------------- */
/* a release                                                                           */
/* ---------------------------------------------------------------------------------- */

/** A signing key that lies open in keys\ and is not the release key: the private backup of `npm run paket` takes the folder along. */
function strayKey(root) {
  const backup = keyFor(root, 'backup')
  return unlockedKeys(join(root, 'keys'), true).find((k) => k.file !== join(root, RELEASE_KEY) || k.id === backup?.id)?.file.slice(root.length + 1)
}

/**
 * Will installed Yakalas take it? They know the keys that the last release was built with: its tag has the list. The
 * release key is one of them, unless `npm run update:key` was told the wrong thing (knownBackup). A list that has nothing
 * in common with that one was begun anew: both keys were lost, or it is a fork's own.
 */
function strangerProblem(root, version, git) {
  const { keys, changes = [] } = json(root, KEY_LIST)
  let last
  let known
  try {
    last = git(['describe', '--tags', '--abbrev=0', '--match', 'v*', '--exclude', `v${version}`, 'HEAD'])
    known = JSON.parse(git(['show', `${last}:${KEY_LIST}`])).keys.map((k) => k.id)
  } catch {
    return null // there was no release before this one, or it had no keys
  }
  const { id } = keyFor(root, 'release')
  if (known.includes(id) || ![...keys.map((k) => k.id), ...changes.map((c) => c.backupBefore)].some((k) => known.includes(k))) return null
  return (
    `kurulu Yakala'lar bu sürümü kabul etmez: ${last} ile gelenler yayın anahtarını (${id.slice(0, 8)}) tanımıyor. ` +
    '`npm run update:key`, bir değişikliğin yayımlanıp yayımlanmadığını sorduğunda yanlış cevap almış olabilir. ' +
    'Nasıl düzeleceği GELISTIRME.md içinde, "Anahtarı değiştirmek" bölümünde'
  )
}

/** What would keep this release from being signed, as far as it can be seen before anything is packed. */
export function signingProblem(root = ROOT, git = gitIn(root)) {
  const keys = updateKeys(root)
  if (!keys.every((k) => loadKey(k))) return `${KEY_LIST} bozuk: git'teki hâline döndür`
  const stray = strayKey(root)
  if (stray) return `${stray}: yedek imza anahtarı bu bilgisayarda durmamalı. USB bellekte de varsa buradan sil, yoksa önce belleğe taşı (GELISTIRME.md, "Güncelleme imzası")`
  const [copy] = lockedBackups(join(root, 'keys'), true)
  if (copy) return `${copy.file.slice(root.length + 1)}: buluttaki yedek imza anahtarı burada durmamalı. Bulut klasöründe de varsa buradan sil, yoksa önce oraya taşı (GELISTIRME.md, "Güncelleme imzası")`
  if (updatesOff(root)) return null
  if (!keys.length) return NO_KEYS
  if (!existsSync(join(root, RELEASE_KEY))) return NO_RELEASE_KEY
  const { version } = json(root, 'package.json')
  const stranger = strangerProblem(root, version, git)
  if (stranger) return stranger
  // The program in the installer must know the keys itself: whoever installs one that does not never gets an update again.
  const program = join(root, 'dist', 'win-unpacked', 'resources', 'app.asar')
  const bytes = existsSync(program) ? readFileSync(program) : Buffer.alloc(0)
  if (!keys.every((k) => bytes.includes(k.publicKey))) return `dist içindeki Yakala, ${KEY_LIST} dosyasındaki anahtarları tanımıyor; onu kuran bir daha güncelleme alamaz. \`npm run dist\` ile yeniden derle`
  const notes = json(root, 'release-notes.json')
  return notes.version === version ? null : `release-notes.json ${notes.version} için yazılmış, package.json ${version} diyor: yenilikleri yaz`
}

/** The release key, unlocked; undefined when nobody gave the pass phrase. */
async function releaseKey(root, ask) {
  const pem = readFileSync(join(root, RELEASE_KEY), 'utf8')
  let passphrase
  if (pem.includes('ENCRYPTED PRIVATE KEY')) {
    passphrase = process.env.YAKALA_UPDATE_PASSPHRASE || (await ask('Yayın parolası (yazdıkların görünmez): '))
    if (!passphrase) return undefined
  }
  const key = unlockKey(pem, passphrase)
  if (!key) throw new Error(passphrase ? 'anahtar açılamadı: parola yanlış. Gereken, Yayın parolası' : `${RELEASE_KEY} okunamadı`)
  return key
}

/** Bytes of the installed app: what the installer unpacks. */
function bytesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .reduce((sum, e) => sum + statSync(join(e.parentPath, e.name)).size, 0)
}

/**
 * Signs the release that is ready in Paketler\ and writes Paketler\yakala-update.json. Answers undefined
 * when the pass phrase was not given (no terminal to ask in): then nothing is written.
 */
export async function signRelease({ root = ROOT, ask = askHidden, git = gitIn(root) } = {}) {
  const problem = updatesOff(root) ? `${KEY_LIST} "updates": "off" diyor: bu proje güncelleme yayımlamıyor` : signingProblem(root, git)
  if (problem) throw new Error(problem)
  const pkg = json(root, 'package.json')
  const name = `Yakala-Setup-${pkg.version}.exe`
  const [installer, built] = [join(root, 'Paketler', name), join(root, 'dist', name)]
  if (!existsSync(installer) || !existsSync(built)) throw new Error(`${name} hazır değil: önce \`npm run dist\`, sonra \`npm run paket\``)
  const digest = await fileDigest(installer)
  // signingProblem looked into dist\: what is signed must be that build.
  if ((await fileDigest(built)).sha256 !== digest.sha256) throw new Error(`Paketler içindeki ${name} dist içindekiyle aynı değil: \`npm run paket\` çalıştır`)
  const key = await releaseKey(root, ask)
  if (!key) return undefined
  const keys = updateKeys(root)
  if (!keys.some((k) => k.id === publicEntry(key, '').id)) throw new Error(`${RELEASE_KEY}, ${KEY_LIST} dosyasındaki anahtarlardan biri değil: kurulu Yakala'lar bu imzayı tanımaz`)
  const payload = payloadOf({
    appId: constant(root, 'APP_ID'),
    version: pkg.version,
    notes: json(root, 'release-notes.json'),
    repository: constant(root, 'SOURCE_URL'),
    installer: digest,
    unpacked: bytesUnder(join(root, 'dist', 'win-unpacked'))
  })
  const file = signPayload(payload, [key])
  try {
    readManifest(file, keys, { appId: constant(root, 'APP_ID') })
  } catch (e) {
    throw new Error(`kurulu Yakala'lar bu güncelleme dosyasını kabul etmezdi, release-notes.json dosyasına bak: ${e.message}`)
  }
  const signed = join(root, 'Paketler', MANIFEST_FILE)
  writeFileSync(signed, file)
  return { file: signed, signers: signersOf(file, keys).map((k) => k.id), ...digest }
}

/**
 * What is wrong with the release on GitHub, if anything. The installer is not downloaded for it: the SHA-256 that
 * was signed, the one in SHA256SUMS.txt and the size that GitHub gives must agree, under both of its names.
 */
export async function checkPublished({ root = ROOT, fetcher = fetch } = {}) {
  const { INSTALLER_ASSET, SUMS_ASSET } = await import('./lib/site.mjs')
  const pkg = json(root, 'package.json')
  const latest = `${constant(root, 'SOURCE_URL')}/releases/latest/download/`
  const get = (url, method = 'GET') => fetcher(url, { method, headers: { 'User-Agent': 'Yakala' } })
  const missing = (name, status) => `${name} sürümde yok (HTTP ${status}): Paketler\\Yayin içindekini ekle`
  const res = await get(latest + MANIFEST_FILE)
  if (!res.ok) return [missing(MANIFEST_FILE, res.status)]
  let said
  try {
    said = readManifest(Buffer.from(await res.arrayBuffer()), updateKeys(root), { appId: constant(root, 'APP_ID') })
  } catch (e) {
    return [`${MANIFEST_FILE}: kurulu Yakala'lar bunu kabul etmez (${e.message})`]
  }
  const problems = said.version === pkg.version ? [] : [`GitHub'daki son sürüm ${said.version}, beklenen ${pkg.version}`]
  const sums = await get(latest + SUMS_ASSET)
  const listed = sums.ok ? Object.fromEntries(Array.from((await sums.text()).matchAll(/^([0-9a-f]{64}) [ *](.+?)\r?$/gm), ([, hash, name]) => [name, hash])) : undefined
  if (!listed) problems.push(missing(SUMS_ASSET, sums.status))
  for (const url of [said.installer.url, latest + INSTALLER_ASSET]) {
    const name = url.slice(url.lastIndexOf('/') + 1)
    const exe = await get(url, 'HEAD')
    const size = exe.headers.get('content-length')
    if (!exe.ok) problems.push(missing(name, exe.status))
    else if (Number(size) !== said.installer.size) problems.push(`${name}: GitHub'daki ${size ?? '?'} bayt, imzalanan ${said.installer.size} bayt`)
    if (listed && listed[name] !== said.installer.sha256) problems.push(`${name}: ${SUMS_ASSET} ${listed[name] ? 'başka bir dosyanın özetini veriyor' : 'onu saymıyor'}`)
  }
  return problems
}

async function main(args) {
  if (args.some((a) => Object.hasOwn(COMMANDS, a))) {
    process.on('SIGINT', () => undefined) // Ctrl+C ends an open question, never the writing
    await keysCommand(args, { env: process.env })
  } else if (args.includes('--sign')) {
    const r = await signRelease()
    if (!r) throw new Error('Yayın parolası gerekiyor: bunu kendin bir terminalde çalıştır (npm run update:sign)')
    console.log(`[update] ${r.file}\n  ${r.sha256}  ${r.size} bytes, signed by ${r.signers.join(', ')}`)
  } else if (args.includes('--show')) {
    const raw = readFileSync(args[args.indexOf('--show') + 1] ?? join(ROOT, 'Paketler', MANIFEST_FILE))
    console.log(Buffer.from(JSON.parse(raw.toString('utf8')).payload, 'base64').toString('utf8'))
    console.log('signed by', signersOf(raw, updateKeys()).map((k) => k.id).join(', ') || 'NO TRUSTED KEY')
  } else if (args.includes('--check')) {
    const problems = await checkPublished()
    if (problems.length) throw new Error(`yayımlanan sürümde sorun var:\n  - ${problems.join('\n  - ')}\nÇoğu zaman çözümü: \`npm run yayin\`, sonra Paketler\\Yayin içindekilerin hepsini sürüme yükle.`)
    console.log('[update] yayımlanan sürüm tamam: imza, sürüm, kurulum dosyası ve SHA-256 listesi birbirini tutuyor')
  } else throw new Error('--new-key, --replace-key, --new-backup, --sign, --show or --check')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`[update] ${e.message}`)
    process.exit(1)
  })
}
