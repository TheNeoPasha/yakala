// Makes the files to share or keep, in Paketler\ (npm run paket):
//   Yakala-Setup-<version>.exe       the installer on its own, for the maintainer's own computers.
//   Yakala-<version>-Kurulum.zip     installer, KURULUM.txt, Lisanslar\ and Kaynak-Kodu\: the GPL
//                                    sources of Yakala itself (git archive of the tag v<version>),
//                                    yt-dlp and FFmpeg. For anyone who should install Yakala, and the
//                                    file to attach to a release next to the installer.
//   Yakala-<version>-Bilesen-Kaynaklari.zip
//                                    scripts/collect-sources.mjs (npm run sources): the sources of the
//                                    GPL, LGPL and MPL libraries inside FFmpeg, of yt-dlp's GPL parts and
//                                    of the installer's LGPL plug-ins, each checked against
//                                    scripts/sources.lock.json. It goes with the Kurulum zip.
//   yakala-update.json               the signed update file: installed Yakalas learn of the release from
//                                    it. It belongs to every release (scripts/update-manifest.mjs).
//   Yakala-<version>-Gelistirme-OZEL-YEDEK.zip
//                                    the maintainer's private backup: the whole working folder, without
//                                    what `npm ci` and the build recreate (node_modules, out, dist …),
//                                    with resources\bin (the exact engine builds) and keys\ (the
//                                    extension's private key). Never publish it or attach it to a release.
// Commit, tag the release as v<version> and run `npm run dist` first: Yakala's source archive is made
// only from a clean tree whose HEAD is that tag, and only for an installer that was built from it
// (scripts/lib/source-archive.mjs). The yt-dlp and
// FFmpeg source archives are downloaded once into .cache\third-party-src. Nothing is packed while
// package.json still has the OWNER placeholder of the source address: an installer from
// `npm run dist:local` is only for testing on the maintainer's computer.
//
// Zips are made with Windows' own tar.exe (bsdtar). It cannot rename entries, so both zips have their
// files at the top level; Explorer's "Extract All" puts them in a folder named after the zip.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { closeSync, cpSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { projectRepository } from './collect-licenses.mjs'
import { extensionVersionProblem, forbiddenEntries, gitIn, installerProblem, sourceTreeProblem } from './lib/source-archive.mjs'
import { signingProblem, updatesOff } from './update-manifest.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const version = pkg.version
const outDir = join(root, 'Paketler')
const stage = join(outDir, '.stage')
const cacheDir = join(root, '.cache', 'third-party-src')
const licensesDir = join(root, 'resources', 'licenses')
const unpacked = join(root, 'dist', 'win-unpacked')
const installerName = `Yakala-Setup-${version}.exe`
const installer = join(root, 'dist', installerName)
const TAR = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
const UA = 'Yakala-make-packages/1.0 (+https://github.com/yt-dlp/yt-dlp)'

/** Restorable or generated: left out of the development package (.claude holds tool worktrees). */
const DEV_EXCLUDE = new Set(['node_modules', 'out', 'dist', 'test-output', 'Paketler', '.cache', '.vite', '.r', '.claude'])

const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`

function fail(msg) {
  console.error(`[paket] ${msg}`)
  process.exit(1)
}

/** package.json's source address still has the OWNER placeholder (src/shared/constants.ts SOURCE_URL). */
function placeholderSource(pkg) {
  return [pkg.homepage, pkg.repository?.url ?? pkg.repository, pkg.bugs?.url ?? pkg.bugs].some((u) => /github\.com[/:]OWNER\//i.test(String(u ?? '')))
}

/* ---------------------------------------------------------------------------------- */
/* checks                                                                              */
/* ---------------------------------------------------------------------------------- */

// KURULUM.txt and the licence notes tell everyone who gets the packages where Yakala's source is.
if (placeholderSource(pkg)) {
  fail(
    'the source address in package.json still has the OWNER placeholder. Put the GitHub account in place of OWNER in package.json, src/shared/constants.ts and extension/lib/project.js, then run `npm run dist` and `npm run paket` again'
  )
}
if (process.platform !== 'win32' || !existsSync(TAR)) fail(`needs Windows' tar.exe (${TAR})`)
if (!existsSync(installer)) fail(`dist\\${installerName} not found: run \`npm run dist\` first`)
try {
  execFileSync(process.execPath, [join(root, 'scripts', 'collect-licenses.mjs'), '--check'], { cwd: root, stdio: 'inherit' })
} catch {
  fail('resources\\licenses is stale: run `npm run dist` again (it refreshes the licences)')
}
// The installer must be the build that shipped these licences (npm run dist, not dist:dir afterwards).
function filesUnder(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name), base) : [join(dir, e.name).slice(base.length + 1)]))
}
for (const f of filesUnder(licensesDir).filter((f) => f !== 'versions.json')) {
  const built = join(unpacked, 'licenses', f)
  if (!existsSync(built) || !readFileSync(built).equals(readFileSync(join(licensesDir, f)))) {
    fail(`dist\\win-unpacked\\licenses\\${f} differs from resources\\licenses: run \`npm run dist\` again`)
  }
}
const asar = join(unpacked, 'resources', 'app.asar')
if (existsSync(asar) && statSync(asar).mtimeMs > statSync(installer).mtimeMs + 60_000) {
  fail(`dist\\${installerName} is older than dist\\win-unpacked: run \`npm run dist\` again`)
}
// Yakala's own source goes in the share package: the tagged commit, from a clean tree.
const git = gitIn(root)
const stampFile = join(root, 'dist', 'build.json')
const stamp = existsSync(stampFile) ? JSON.parse(readFileSync(stampFile, 'utf8')) : undefined
const treeProblem = sourceTreeProblem(git, version) ?? installerProblem(git, stamp) ?? extensionVersionProblem(git, version) ?? signingProblem(root)
if (treeProblem) fail(treeProblem)
const repo = projectRepository(pkg)

/* ---------------------------------------------------------------------------------- */
/* GPL source archives                                                                 */
/* ---------------------------------------------------------------------------------- */

async function sha256(file) {
  const h = createHash('sha256')
  await pipeline(createReadStream(file), h)
  return h.digest('hex')
}

function isGzip(file) {
  const fd = openSync(file, 'r')
  try {
    const b = Buffer.alloc(2)
    readSync(fd, b, 0, 2, 0)
    return b[0] === 0x1f && b[1] === 0x8b
  } finally {
    closeSync(fd)
  }
}

async function download(url, dest, expectedSha) {
  if (existsSync(dest) && isGzip(dest) && (!expectedSha || (await sha256(dest)) === expectedSha)) return 'cached'
  mkdirSync(dirname(dest), { recursive: true })
  let last
  for (let attempt = 1; attempt <= 3; attempt++) {
    const tmp = `${dest}.tmp`
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(15 * 60_000) })
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`)
      await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp))
      if (!isGzip(tmp) || statSync(tmp).size < 100_000) throw new Error(`${url} did not return a .tar.gz archive`)
      if (expectedSha && (await sha256(tmp)) !== expectedSha) throw new Error(`checksum mismatch for ${url}`)
      renameSync(tmp, dest)
      return 'downloaded'
    } catch (err) {
      last = err
      rmSync(tmp, { force: true })
      if (attempt < 3) await new Promise((r) => setTimeout(r, 2000 * attempt))
    }
  }
  throw last
}

async function gplSources() {
  const v = JSON.parse(readFileSync(join(licensesDir, 'versions.json'), 'utf8'))
  const sums = await (await fetch(`https://github.com/yt-dlp/yt-dlp/releases/download/${v.ytdlp}/SHA2-256SUMS`, { headers: { 'User-Agent': UA }, redirect: 'follow' })).text()
  const ytSha = /^([0-9a-f]{64})\s+\*?yt-dlp\.tar\.gz$/m.exec(sums)?.[1]
  if (!ytSha) throw new Error(`no yt-dlp.tar.gz checksum in the ${v.ytdlp} release`)
  const list = [
    { file: `yt-dlp-${v.ytdlp}-kaynak.tar.gz`, url: `https://github.com/yt-dlp/yt-dlp/releases/download/${v.ytdlp}/yt-dlp.tar.gz`, sha: ytSha },
    // the tagged repository: also has the PyInstaller build scripts the release tarball leaves out
    { file: `yt-dlp-${v.ytdlp}-depo.tar.gz`, url: `https://codeload.github.com/yt-dlp/yt-dlp/tar.gz/refs/tags/${v.ytdlp}` },
    { file: `ffmpeg-${v.ffmpeg.describe}-kaynak.tar.gz`, url: `https://codeload.github.com/FFmpeg/FFmpeg/tar.gz/${v.ffmpeg.commit}` }
  ]
  if (v.ffmpeg.buildCommit) {
    list.push({ file: `FFmpeg-Builds-${v.ffmpeg.buildTag}-derleme-betikleri.tar.gz`, url: `https://codeload.github.com/yt-dlp/FFmpeg-Builds/tar.gz/${v.ffmpeg.buildCommit}` })
  }
  for (const s of list) {
    s.path = join(cacheDir, s.file)
    console.log(`[paket] ${s.file}: ${await download(s.url, s.path, s.sha)}`)
  }
  return list
}

/* ---------------------------------------------------------------------------------- */
/* packages                                                                            */
/* ---------------------------------------------------------------------------------- */

function zip(zipPath, groups) {
  rmSync(zipPath, { force: true })
  const args = ['-a', '-c', '-f', zipPath, '--exclude', '*.log']
  for (const { dir, entries } of groups) args.push('-C', dir, ...entries)
  execFileSync(TAR, args, { stdio: 'inherit' })
  const names = execFileSync(TAR, ['-t', '-f', zipPath], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean)
  return names
}

function textFile(path, text) {
  writeFileSync(path, '\ufeff' + text.replace(/\r?\n/g, '\r\n'))
}

const sources = await gplSources()
// The sources of the components inside FFmpeg, yt-dlp's build and the installer, in their own zip.
const componentsName = `Yakala-${version}-Bilesen-Kaynaklari`
try {
  execFileSync(process.execPath, [join(root, 'scripts', 'collect-sources.mjs')], { cwd: root, stdio: 'inherit' })
} catch {
  fail(`${componentsName}.zip could not be made: run \`npm run sources\` and read its message`)
}
const componentsZip = join(outDir, `${componentsName}.zip`)

rmSync(stage, { recursive: true, force: true })
mkdirSync(stage, { recursive: true })

// 1. Kurulum: installer + KURULUM.txt + Lisanslar + Kaynak-Kodu
const kurulumName = `Yakala-${version}-Kurulum`
const guide = readFileSync(join(root, 'scripts', 'paket', 'KURULUM.txt'), 'utf8').replaceAll('{{version}}', version).replaceAll('{{repo}}', repo)
textFile(join(stage, 'KURULUM.txt'), guide.replace('{{underline}}', '='.repeat(guide.split(/\r?\n/)[0].length)))
cpSync(licensesDir, join(stage, 'Lisanslar'), { recursive: true, filter: (src) => !src.endsWith('versions.json') })
for (const f of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
  const p = join(unpacked, f)
  if (!existsSync(p)) fail(`dist\\win-unpacked\\${f} not found: run \`npm run dist\` again`)
  cpSync(p, join(stage, 'Lisanslar', f))
}
mkdirSync(join(stage, 'Kaynak-Kodu'))
// Yakala's own source: the files of the tag the installer was built from, as `git archive` packs them.
const ownSource = `yakala-${version}-kaynak.tar.gz`
const ownArchive = join(stage, 'Kaynak-Kodu', ownSource)
const prefix = `yakala-${version}/`
git(['archive', '--format=tar.gz', `--prefix=${prefix}`, '-o', ownArchive, `v${version}`])
const ownNames = execFileSync(TAR, ['-t', '-f', ownArchive], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split(/\r?\n/).filter(Boolean)
const secret = forbiddenEntries(ownNames, prefix)
if (secret.length) {
  rmSync(ownArchive, { force: true })
  fail(`${ownSource} would publish ${secret.slice(0, 5).join(', ')}: remove them from the repository first`)
}
for (const must of ['package.json', 'package-lock.json', 'LICENSE', 'GELISTIRME.md', 'src/main/index.ts', 'extension/manifest.json', 'mcp/yakala-mcp.mjs']) {
  if (!ownNames.includes(prefix + must)) fail(`${ownSource} lacks ${must}`)
}
for (const s of sources) cpSync(s.path, join(stage, 'Kaynak-Kodu', s.file))
cpSync(join(licensesDir, 'KAYNAK-KODU.txt'), join(stage, 'Kaynak-Kodu', 'KAYNAK-KODU.txt'))

mkdirSync(outDir, { recursive: true })
const kurulumZip = join(outDir, `${kurulumName}.zip`)
const kNames = zip(kurulumZip, [
  { dir: join(root, 'dist'), entries: [installerName] },
  { dir: stage, entries: ['KURULUM.txt', 'Lisanslar', 'Kaynak-Kodu'] }
])
for (const must of [installerName, 'KURULUM.txt', 'Lisanslar/README.txt', 'Lisanslar/LICENSE.txt', 'Lisanslar/ffmpeg/COPYING.GPLv3.txt', 'Kaynak-Kodu/KAYNAK-KODU.txt', `Kaynak-Kodu/${ownSource}`]) {
  if (!kNames.includes(must)) fail(`${kurulumName}.zip lacks ${must}`)
}

// 1b. The installer on its own, byte for byte the one inside the zip
const installerCopy = join(outDir, installerName)
cpSync(installer, installerCopy)
if ((await sha256(installerCopy)) !== (await sha256(installer))) fail(`${installerName} was not copied intact`)

// 1c. What installed Yakalas update from. It is signed in a process of its own: this one has loaded packages, and
// none may run where the signing key is open. A wrong pass phrase does not undo the rest: `npm run update:sign` signs later.
const updateFile = join(outDir, 'yakala-update.json')
rmSync(updateFile, { force: true })
try {
  if (!updatesOff(root)) execFileSync(process.execPath, [join(root, 'scripts', 'update-manifest.mjs'), '--sign'], { cwd: root, stdio: 'inherit' })
} catch {
  // it has said why
}

// 2. Geliştirme: the maintainer's private backup. The project without node_modules, out, dist, test
// output, caches and logs, but with keys\ and resources\bin: its name says it must stay private.
const gelistirmeName = `Yakala-${version}-Gelistirme-OZEL-YEDEK`
const gelistirmeZip = join(outDir, `${gelistirmeName}.zip`)
const top = readdirSync(root).filter((n) => !DEV_EXCLUDE.has(n) && !/\.log$/i.test(n))
const gNames = zip(gelistirmeZip, [{ dir: root, entries: top }])
for (const must of ['package.json', 'package-lock.json', 'GELISTIRME.md', 'src/main/index.ts', 'extension/manifest.json', 'mcp/yakala-mcp.mjs', 'resources/bin/yt-dlp/yt-dlp.exe', 'resources/licenses/README.txt', 'scripts/make-packages.mjs']) {
  if (!gNames.includes(must)) fail(`${gelistirmeName}.zip lacks ${must}`)
}
const leaked = gNames.filter((n) => /^(node_modules|out|dist|test-output|Paketler|\.cache|\.r|\.claude)\//.test(n) || /\.log$/i.test(n))
if (leaked.length) fail(`${gelistirmeName}.zip contains generated files: ${leaked.slice(0, 5).join(', ')}`)

// 3. What is what
const title = `YAKALA ${version} - PAKETLER`
textFile(
  join(outDir, 'OKU-BENI.txt'),
  `${title}
${'='.repeat(title.length)}

${installerName}
  Kurulum dosyasının kendisi. Kendi bilgisayarlarına kurarken bunu çalıştırman yeterli: çift tıkla,
  kurulum bitince Yakala açılır. Yakala zaten kuruluysa üzerine kurar; ayarların ve indirme listen
  kalır. Kurulumdan sonra tarayıcı eklentisini ve yapay zekâ bağlantısını Yakala'nın içinden
  kurarsın: Ayarlar > Bağlantılar. Başkasına bunu tek başına verme, aşağıdaki iki zip'i ver.

${kurulumName}.zip
  Yakala'yı başkasına verirken bunu kullan: bu zip'i olduğu gibi ver, yanına da bileşen kaynakları
  zip'ini koy. İçinde aynı kurulum dosyası, kurulum talimatı (KURULUM.txt), lisans metinleri ve
  Yakala'nın, yt-dlp'nin ve FFmpeg'in kaynak kodu var. Yakala özgür yazılımdır (GPL-3.0-or-later);
  bu lisans, kurulum dosyasını alan herkesin kaynak koduna da ulaşabilmesini ister. Lisans ve kaynak
  kodu klasörlerini silme. GitHub'da bir sürüm (release) yayımlarken kurulum dosyasının yanına bu
  zip'i ve bileşen kaynakları zip'ini de ekle.

${componentsName}.zip
  Bileşen kaynakları: FFmpeg'in içindeki GPL, LGPL ve MPL lisanslı kütüphanelerin (x264, x265, LAME
  ve diğerleri), yt-dlp derlemesinin GPL lisanslı parçalarının ve kurulum programının LGPL lisanslı
  eklentilerinin kaynak kodu. Bu lisanslar da kurulum dosyasını alan herkesin kaynak koduna
  ulaşabilmesini ister; Kurulum zip'ini kime verirsen bunu da ver. Hangi arşivin neyin kaynağı
  olduğunu içindeki BILESEN-KAYNAKLARI.txt dosyası söyler.

yakala-update.json
  Güncelleme dosyası: kurulu Yakala'lar yeni sürümü bu dosyadan öğrenir. GitHub'daki her sürümde bu adla
  bulunmalıdır, yoksa kimse güncelleme almaz; npm run yayin onu Paketler\\Yayin klasörüne koyar. İçinde
  kurulum dosyasının özeti ve projenin imzası var. Bu dosyadan sonra kurulum dosyasını yeniden üretme:
  özeti tutmaz.

${gelistirmeName}.zip
  ÖZEL YEDEK, yalnızca senin için. Asla yayımlama: GitHub'a yükleme, bir sürüme (release) ekleme,
  kimseye verme. İçinde Yakala'nın bütün çalışma klasörü var: kaynak kodu, eklenti, testler,
  belgeler, derleme betikleri, kullanılan video motorları (resources\\bin), eklentinin gizli anahtarı
  (keys\\extension-private-key.pem) ve Yayın parolasıyla kilitli güncelleme anahtarı
  (keys\\update-release-key.pem). İlkini alan, Yakala eklentisinin kimliğiyle imzalı paket yapabilir;
  ikincisini Yayın parolasıyla birlikte alan, Yakala güncellemesi imzalayabilir. Güncelleme anahtarının
  yedeği bu zip'te yoktur; o, USB bellekte ya da bulut klasöründe durur. Herkese açık kaynak kodu GitHub
  deposunda ve Kurulum zip'indeki Kaynak-Kodu klasöründedir; bu zip onların yerine geçmez. Nasıl
  kullanılacağı içindeki GELISTIRME.md dosyasında.

Bu klasörü format atınca silinmeyecek bir yerde (başka bir disk, USB bellek ya da bulut) sakla;
özel yedeği yalnızca senin açabildiğin bir yerde tut. Yakala'daki ayarlarını ve indirme listeni de
korumak istersen %APPDATA%\\Yakala klasörünü de yedekle (KURULUM.txt, 5. bölüm).
`
)

rmSync(stage, { recursive: true, force: true })
console.log('')
console.log(`[paket] ${outDir}`)
for (const f of [installerCopy, kurulumZip, componentsZip, gelistirmeZip]) console.log(`  ${f.slice(outDir.length + 1).padEnd(42)} ${mb(statSync(f).size).padStart(10)}`)
console.log(`  ${kNames.length} + ${gNames.length} entries`)
if (existsSync(updateFile)) console.log('  yakala-update.json, signed')
else if (updatesOff(root)) console.log('  no yakala-update.json: update-keys.json says "updates": "off"')
else console.error('[paket] yakala-update.json is MISSING: it was not signed. Run `npm run update:sign` yourself in a terminal before you publish; without the file nobody gets the update')
