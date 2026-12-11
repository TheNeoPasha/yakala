// Collects the licence texts and notices that ship with Yakala:
// resources/licenses → <install dir>\licenses (electron-builder.yml, extraFiles).
//
//   npm run licenses                            refresh (downloads only when a pinned engine changed)
//   node scripts/collect-licenses.mjs --check   exit 1 when missing or stale; writes nothing
//
// The engines are the builds engines.lock.json pins (`npm run fetch-bin` installs exactly those into
// resources/bin): every version, commit, release and download address in the notes comes from the
// lock, and the engines' licence texts are fetched from their own repositories at the pinned tag or
// commit.
//
// Why each part is there:
//   Yakala      GPL-3.0-or-later (The Yakala Authors): LICENSE.txt is the repository's LICENSE, and
//               README.txt and KAYNAK-KODU.txt name the repository and the release tag. The address
//               comes from package.json "repository".
//   yt-dlp      resources/bin/yt-dlp, the yt-dlp project's one-folder PyInstaller build: yt-dlp.exe
//               and _internal\ with the Python runtime and libraries. yt-dlp itself is Unlicense, but
//               the build also bundles GPL code, and the project licenses it as a whole under
//               GPL-3.0-or-later: LICENSE + THIRD_PARTY_LICENSES.txt of the pinned tag. The latter
//               must be the build's own _internal/THIRD_PARTY_LICENSES.txt (line ends aside), so it
//               names exactly what the build bundles.
//   FFmpeg      the yt-dlp/FFmpeg-Builds "gpl-shared" build (--enable-gpl --enable-version3) is
//               GPL-3.0-or-later: LICENSE.md + COPYING.GPLv3 at the pinned FFmpeg commit, and the
//               configure line of the shipped build. COPYING.LGPLv2.1 too, for Electron's
//               ffmpeg.dll and the installer's nsis7z and StdUtils plug-ins (all LGPL-2.1-or-later).
//               The libraries compiled into the build (scripts/sources.lock.json, made from
//               FFmpeg-Builds' scripts.d by scripts/collect-sources.mjs): COMPONENTS.txt lists them,
//               components\<id>\ holds each one's licence and copyright files from its repository at
//               the pinned commit. The Rust crates compiled into librsvg, rav1e and the Rust standard
//               library come last in COMPONENTS.txt; components\crates\<name>-<version>\ holds each
//               one's licence and copyright files from its .crate archive (checked against the
//               Cargo.lock checksum). yt-dlp\COMPONENTS.txt and yt-dlp\components\ do the same for the
//               parts of yt-dlp's build that THIRD_PARTY_LICENSES.txt does not cover.
//   deno.exe    MIT: LICENSE.md of the pinned tag.
//   app         npm packages bundled into the app (plus the helpers Vite and rolldown inject) and
//               the Inter typeface: THIRD-PARTY-NOTICES.txt. A package without a licence file gets
//               its text from scripts/licenses-overrides/<name>.txt.
//   installer   NSIS and the NSIS plug-ins in the installer and its uninstaller (INSTALLER below),
//               named with their licences in README.txt.
// Electron's and Chromium's licences are added by electron-builder itself (LICENSE.electron.txt and
// LICENSES.chromium.html next to Yakala.exe).
//
// GPL-3.0 §6 also asks for the corresponding source: KAYNAK-KODU.txt says where it is, and
// scripts/make-packages.mjs puts the source archives (Yakala's own too) next to the installer in
// the share package. The sources of the copyleft components are in the zip `npm run sources` makes.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { componentsZipName, crateFile, dropClones, fetchComponentFile, ffmpegBuild, GROUPS, libraryFlags, lockCrates, pool, readSourcesLock, shippedName, sourcesLockProblems } from './collect-sources.mjs'
import { engineDir, manifestProblems, readLock } from './lib/engines.mjs'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const licensesDir = join(root, 'resources', 'licenses')
const binDir = join(root, 'resources', 'bin')
const UA = 'Yakala-collect-licenses/1.1 (+https://github.com/yt-dlp/yt-dlp)'

/** Files fetched from the engines' own repositories (at the pinned tags and commit). */
const ENGINE_FILES = ['yt-dlp/LICENSE.txt', 'yt-dlp/THIRD_PARTY_LICENSES.txt', 'ffmpeg/LICENSE.md', 'ffmpeg/COPYING.GPLv3.txt', 'ffmpeg/COPYING.LGPLv2.1.txt', 'deno/LICENSE.md']

/** Licence texts for npm packages that ship without a licence file: scripts/licenses-overrides/<name>.txt. */
const OVERRIDES = join(root, 'scripts', 'licenses-overrides')

/**
 * Build-tool code injected into the bundles: Vite's modulepreload polyfill and preload helper (renderer)
 * and rolldown's runtime helpers (the top of out/main/index.js).
 */
const INJECTED = ['vite', 'rolldown']

/** SHA-256 of the GPL-3.0 text in LICENSE (https://www.gnu.org/licenses/gpl-3.0.txt, LF line ends). */
export const GPL3_SHA256 = '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986'
const COPYRIGHT = 'Copyright (C) 2026 The Yakala Authors'

/**
 * NSIS and the NSIS plug-ins in the installer and its uninstaller, as 7-Zip lists them ($PLUGINSDIR
 * of dist\Yakala-Setup-<version>.exe and of the "Uninstall Yakala.exe" inside it). electron-builder
 * takes NSIS with System.dll and nsExec.dll from its nsis-3.0.4.1 bundle and the other plug-ins from
 * nsis-resources-3.4.1 (app-builder-lib/out/toolsets/windows.js: releases of
 * github.com/electron-userland/electron-builder-binaries). Each licence is the one its own files or
 * official page state: NSIS's COPYING (zlib/libpng for NSIS and its plug-ins), the header of
 * app-builder-lib/templates/nsis/include/StdUtils.nsh (LGPL-2.1-or-later), the Nsis7z page ("follows
 * 7-Zip source code license": GNU LGPL 2.1 or later), the WinShell page ("Freeware"); the
 * SpiderBanner page states none. tests/build/licenses.test.ts fails when electron-builder changes,
 * and compares the list with a built installer when 7-Zip is installed.
 */
export const INSTALLER = {
  electronBuilder: '26.18.0',
  nsis: { version: '3.04', bundle: 'nsis-3.0.4.1', url: 'https://nsis.sourceforge.io' },
  resources: 'nsis-resources-3.4.1',
  binaries: 'https://github.com/electron-userland/electron-builder-binaries',
  plugins: [
    { files: ['System.dll', 'nsExec.dll'], licence: 'part of NSIS: zlib licence', source: null },
    { files: ['nsis7z.dll'], licence: '7-Zip code: GNU LGPL-2.1-or-later', source: 'https://nsis.sourceforge.io/Nsis7z_plug-in, https://www.7-zip.org' },
    { files: ['StdUtils.dll'], licence: 'GNU LGPL-2.1-or-later', source: 'https://github.com/lordmulder/stdutils' },
    { files: ['WinShell.dll'], licence: 'freeware, as its page says', source: 'https://nsis.sourceforge.io/WinShell_plug-in' },
    { files: ['SpiderBanner.dll'], licence: 'its page states no licence', source: 'https://nsis.sourceforge.io/SpiderBanner_plug-in' }
  ]
}

/* ---------------------------------------------------------------------------------- */
/* engines                                                                             */
/* ---------------------------------------------------------------------------------- */

const GITHUB = 'https://github.com'

/**
 * The engine builds as the notes describe them, all from engines.lock.json. Their sources and licence
 * texts are named by the repositories yt-dlp/yt-dlp, FFmpeg/FFmpeg, yt-dlp/FFmpeg-Builds and
 * denoland/deno, so a lock pointing anywhere else is refused.
 */
export function engineIdentity(lock) {
  const yt = lock?.engines?.['yt-dlp']
  const ff = lock?.engines?.ffmpeg
  const deno = lock?.engines?.deno
  if (!yt?.tag || !ff?.version || !ff?.commit || !deno?.tag) throw new Error('engines.lock.json lacks yt-dlp, ffmpeg or deno')
  const want = (what, got, expected) => {
    if (got !== expected) throw new Error(`engines.lock.json: ${what} is ${got}, the licence notes expect ${expected}`)
  }
  want('yt-dlp.release', yt.release, `${GITHUB}/yt-dlp/yt-dlp/releases/tag/${yt.tag}`)
  want('ffmpeg.release', ff.release, `${GITHUB}/yt-dlp/FFmpeg-Builds/releases/tag/${ff.buildTag}`)
  want('deno.release', deno.release, `${GITHUB}/denoland/deno/releases/tag/${deno.tag}`)
  if (!String(yt.asset?.url).startsWith(`${GITHUB}/yt-dlp/yt-dlp/releases/download/${yt.tag}/`)) throw new Error(`engines.lock.json: yt-dlp.asset.url is not an asset of the release ${yt.tag}`)
  // "N-128251-g6d1bfd7609": the commit must be the one the build names; the date follows it in the version line.
  const short = /-g([0-9a-f]{7,40})$/.exec(ff.version)?.[1]
  if (!short || !ff.commit.startsWith(short)) throw new Error(`engines.lock.json: ffmpeg.commit ${ff.commit} is not the commit of ${ff.version}`)
  const line = String(ff.versionLine ?? '')
  const at = line.indexOf(ff.version)
  if (at < 0) throw new Error(`engines.lock.json: ffmpeg.versionLine does not name ${ff.version}`)
  const buildDate = /^-(\d{8})\b/.exec(line.slice(at + ff.version.length))?.[1] ?? null
  return {
    ytdlp: yt.tag,
    ytdlpRelease: yt.release,
    ytdlpAsset: yt.asset.url,
    ffmpeg: { describe: ff.version, buildDate, commit: ff.commit, buildTag: ff.buildTag, buildCommit: ff.buildCommit, buildAsset: ff.asset.url },
    deno: deno.tag
  }
}

/** The tag and commit the engine licence texts are fetched at: when these change, they are fetched again. */
const textRefs = (v) => (v ? [v.ytdlp, v.ffmpeg?.commit, v.deno].join(' ') : null)

async function get(url) {
  let last
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(60_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
      return await res.text()
    } catch (err) {
      last = err
      if (attempt < 3) await new Promise((r) => setTimeout(r, 1500 * attempt))
    }
  }
  throw last
}

/** The engines' licence texts, from their own repositories at the pinned tags and FFmpeg commit. */
async function fetchEngineTexts(v) {
  const raw = (repo, ref, file) => get(`https://raw.githubusercontent.com/${repo}/${ref}/${file}`)
  const files = {
    'yt-dlp/LICENSE.txt': await raw('yt-dlp/yt-dlp', v.ytdlp, 'LICENSE'),
    'yt-dlp/THIRD_PARTY_LICENSES.txt': await raw('yt-dlp/yt-dlp', v.ytdlp, 'THIRD_PARTY_LICENSES.txt'),
    'ffmpeg/LICENSE.md': await raw('FFmpeg/FFmpeg', v.ffmpeg.commit, 'LICENSE.md'),
    'ffmpeg/COPYING.GPLv3.txt': await raw('FFmpeg/FFmpeg', v.ffmpeg.commit, 'COPYING.GPLv3'),
    // LGPL-2.1 text: Electron's ffmpeg.dll and the installer's nsis7z and StdUtils plug-ins
    'ffmpeg/COPYING.LGPLv2.1.txt': await raw('FFmpeg/FFmpeg', v.ffmpeg.commit, 'COPYING.LGPLv2.1'),
    'deno/LICENSE.md': await raw('denoland/deno', v.deno, 'LICENSE.md')
  }
  if (!/GNU GENERAL PUBLIC LICENSE[\s\S]*Version 3/.test(files['ffmpeg/COPYING.GPLv3.txt'])) throw new Error('COPYING.GPLv3 does not look like the GPL-3.0 text')
  return files
}

const lf = (s) => s.replace(/\r\n/g, '\n').trimEnd()

/**
 * yt-dlp's build carries its own list of what it bundles (Python, its libraries, OpenSSL ...) with
 * their licences: _internal/THIRD_PARTY_LICENSES.txt of the one-folder build. The copy in the notes
 * comes from the pinned tag and must be the same text. Nothing to compare for a build without one
 * (the one-file yt-dlp.exe keeps it inside the exe).
 */
function thirdPartyProblems(lock) {
  const e = lock.engines['yt-dlp']
  const rel = Object.keys(e.files).find((f) => /^(?:_internal\/)?THIRD_PARTY_LICENSES\.txt$/.test(f))
  if (!rel) return []
  const shown = `resources/bin/${e.install.layout === 'folder' ? `${e.install.dir}/` : ''}${rel}`
  const own = join(engineDir(e, binDir), ...rel.split('/'))
  if (!existsSync(own)) return [`${shown} is missing: run \`npm run fetch-bin\``]
  const notes = join(licensesDir, 'yt-dlp', 'THIRD_PARTY_LICENSES.txt')
  if (!existsSync(notes)) return [] // reported as missing with the other engine texts
  if (lf(readFileSync(notes, 'utf8')) === lf(readFileSync(own, 'utf8'))) return []
  return [`yt-dlp/THIRD_PARTY_LICENSES.txt (tag ${e.tag}) is not the build's own ${shown}`]
}

/** The configure line of the shipped FFmpeg build (which libraries are in it). */
function ffmpegBuildConfiguration(lock) {
  const exe = join(binDir, 'ffmpeg.exe')
  if (!existsSync(exe)) throw new Error('resources/bin/ffmpeg.exe not found: run `npm run fetch-bin`')
  const text = execFileSync(exe, ['-hide_banner', '-version'], { encoding: 'utf8' }).replace(/\r\n/g, '\n').trim()
  const pinned = lock.engines.ffmpeg.versionLine
  if (text.split('\n')[0] !== pinned) throw new Error(`resources/bin/ffmpeg.exe is not the FFmpeg build engines.lock.json pins (${pinned}): run \`npm run fetch-bin\``)
  return text
}

/* ---------------------------------------------------------------------------------- */
/* libraries inside the engines (scripts/sources.lock.json)                            */
/* ---------------------------------------------------------------------------------- */

/** The folders of resources/licenses with a COMPONENTS.txt and components\: FFmpeg's libraries and yt-dlp's extra parts. */
const COMPONENT_DIRS = { ffmpeg: 'ffmpeg', ytdlp: 'yt-dlp' }

/** Where a crate's licence files go under resources/licenses\ffmpeg\components\crates\. */
const crateDir = (k) => `crates/${k.name}-${k.version}`

/**
 * Every licence file of those components, { c, f, rel } (rel under resources/licenses), and of the
 * Rust crates in the FFmpeg build, { crate, f, rel }.
 */
export function componentFiles(sources) {
  const out = []
  for (const [group, dir] of Object.entries(COMPONENT_DIRS)) {
    for (const c of sources[group].components) for (const f of c.files ?? []) out.push({ c, f, rel: `${dir}/components/${c.id}/${shippedName(f)}` })
  }
  for (const k of lockCrates(sources)) for (const f of k.files) out.push({ crate: k, f, rel: `ffmpeg/components/${crateDir(k)}/${shippedName(f)}` })
  return out
}

const RULE = '-'.repeat(100)

/** A paragraph broken into lines of at most `width` characters. */
export function wrap(text, width = 100) {
  const lines = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line)
      line = word
    } else line = line ? `${line} ${word}` : word
  }
  if (line) lines.push(line)
  return lines
}

/** How a component is in the build, as COMPONENTS.txt says it. */
function useText(group, c) {
  if (group === 'ffmpeg') return c.use === 'headers' ? 'headers only; the library itself does not ship with Yakala' : 'compiled into the FFmpeg DLLs'
  if (c.use === 'build scripts') return 'the scripts that built that PyInstaller'
  return "in yt-dlp's build"
}

/** ffmpeg\COMPONENTS.txt and yt-dlp\COMPONENTS.txt: each component with its version, licence, address and licence files. */
export function componentsText({ group, sources, v }) {
  const list =[...sources[group].components].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
  const out = []
  if (group === 'ffmpeg') {
    const f = sources.ffmpeg
    const by = `yt-dlp/FFmpeg-Builds ${v.ffmpeg.buildTag}, ${f.build}`
    const scripts = `FFmpeg-Builds ${f.buildCommit.slice(0, 12)}, scripts.d`
    const title = `FFMPEG ${v.ffmpeg.describe} - DERLEMEDEKİ KÜTÜPHANELER / LIBRARIES IN THE BUILD`
    out.push(
      title,
      '='.repeat(title.length),
      '',
      ...wrap(
        `Bu FFmpeg derlemesi (${by}) aşağıdaki kütüphanelerle derlendi. Liste, derlemenin kendi betiklerinden (${scripts}) çıkarıldı ve ffmpeg.exe -buildconf ile karşılaştırıldı; ` +
          "derleyicilerin DLL'lere kattığı kütüphaneler (GCC'nin çalışma kütüphaneleri, Rust standart kütüphanesi) derlemenin kendisinden okundu. " +
          'Rust kodu içeren kütüphanelerin (kaydında "Rust crates" satırı olanlar) içine derlenen Rust paketleri (crate) listenin sonundadır. ' +
          'Her kütüphanenin lisans ve telif hakkı dosyaları components\\<ad>\\ klasöründedir, Rust paketlerininki components\\crates\\<ad>-<sürüm>\\ klasöründe. ' +
          'GPL, LGPL ve MPL lisanslı olanların kaynak kodu Bilesen-Kaynaklari zip dosyasındadır ("Source code" satırı arşivin adını verir); ' +
          "yalnızca GCC'nin çalışma kütüphanelerininki orada değildir, çünkü lisanslarındaki istisna bunu istemez. Zip dosyasının adı ve yeri KAYNAK-KODU.txt'de yazar."
      ),
      '',
      ...wrap(
        `This FFmpeg build (${by}) is compiled with the libraries below, as the build's own scripts name them (${scripts}), checked against ffmpeg.exe -buildconf; ` +
          "the libraries the compilers add to the DLLs (GCC's runtime libraries, the Rust standard library) are read from the build itself. " +
          'The Rust crates compiled into the libraries with Rust code (those with a "Rust crates" line) are listed at the end. ' +
          "Each library's licence and copyright files are in components\\<id>\\, a crate's in components\\crates\\<name>-<version>\\. " +
          'The sources of the GPL, LGPL and MPL ones are in the Bilesen-Kaynaklari zip (their "Source code" line names the archive), ' +
          "except for GCC's runtime libraries, whose licence exception does not ask for it. KAYNAK-KODU.txt names the zip and says where it is."
      ),
      '',
      ...wrap(`Compiler: ${f.compiler}.${f.systemLibraries?.length ? ` ${f.systemLibraries.join(' ')}: part of Windows itself.` : ''}`),
      '',
      `Libraries: ${list.length}`,
      ''
    )
  } else {
    const title = `YT-DLP ${sources.ytdlp.tag} - EK BİLEŞENLER / FURTHER COMPONENTS`
    out.push(
      title,
      '='.repeat(title.length),
      '',
      ...wrap(
        "yt-dlp'nin Windows derlemesindeki bileşenlerin çoğu, lisanslarıyla birlikte THIRD_PARTY_LICENSES.txt dosyasında yazar. Bu dosya orada olmayanları ekler: " +
          "Python'un kendi içine aldığı yazılımlar, yt-dlp.exe'deki PyInstaller önyükleyicisi ve yt-dlp-ejs. Lisans dosyaları components\\<ad>\\ klasöründedir. " +
          "GPL lisanslı parçaların kaynak kodu Bilesen-Kaynaklari zip dosyasındadır; bu dosyanın adı ve yeri KAYNAK-KODU.txt'de yazar."
      ),
      '',
      ...wrap(
        "Most components of yt-dlp's Windows build are listed with their licences in THIRD_PARTY_LICENSES.txt. This file adds the ones it does not cover: " +
          'the software Python incorporates, the PyInstaller bootloader in yt-dlp.exe and yt-dlp-ejs. Their licence files are in components\\<id>\\. ' +
          'The sources of the GPL parts are in the Bilesen-Kaynaklari zip; KAYNAK-KODU.txt names it and says where it is.'
      ),
      '',
      `Components: ${list.length}`,
      ''
    )
  }
  const parent = (id) => sources[group].components.find((c) => c.id === id)?.name ?? id
  for (const c of list) {
    out.push(RULE, `${c.name}  (${c.licence})`)
    out.push(`  Version:     ${c.svn ? `revision ${c.rev}` : c.ref ? `${c.ref} (${c.commit})` : c.commit}`)
    out.push(`  Source:      ${c.svn ? `${c.svn}/${c.path}` : c.repo}`)
    if (c.in) out.push(`  Part of:     ${parent(c.in)}`)
    out.push(`  Used as:     ${useText(group, c)}`)
    if (c.configure?.length) out.push(`  Configure:   ${c.configure.join(' ')}`)
    if (c.crates) out.push(`  Rust crates: ${c.crates.length}, listed at the end`, `  Cargo:       ${c.cargo.manifest}, features ${c.cargo.features.join(' ')}`)
    c.files.forEach((f, i) => out.push(`  ${i ? ' '.repeat(11) : 'Licence:   '}  components\\${c.id}\\${shippedName(f).replace(/\//g, '\\')}`))
    for (const s of c.sources ?? []) out.push(`  Source code: Bilesen-Kaynaklari zip, ${GROUPS[group]}\\${s.file}`)
    out.push('')
  }
  if (group === 'ffmpeg') out.push(...cratesText(sources))
  return out.join('\n')
}

/** The end of ffmpeg\COMPONENTS.txt: every Rust crate compiled into the build, with its licence files. */
function cratesText(sources) {
  const crates = lockCrates(sources)
  if (!crates.length) return []
  const title = 'RUST PAKETLERİ / RUST CRATES'
  const out = [
    '='.repeat(100),
    title,
    '='.repeat(100),
    '',
    ...wrap(
      "Rust kodu içeren kütüphaneler crates.io'daki Rust paketleriyle (crate) derlenir. Aşağıdaki liste, Cargo'nun bu derlemede Windows için derlediği paketlerin hepsidir: " +
        "her kütüphanenin sabitlenen commit'teki Cargo.toml ve Cargo.lock dosyalarından, derlemenin açtığı özelliklerle ve her paketin kendi Cargo.toml dosyasıyla çıkarıldı. " +
        "Bağlayıcı kullanılmayan kodu DLL'lere almaz; bu yüzden bazı paketlerin kodu DLL'lerde hiç olmayabilir. " +
        "Yalnızca derleme sırasında çalışan paketler (derleme betikleri ve makro paketleri) DLL'lere girmez ve listede yoktur. " +
        "Her paketin lisans ve telif hakkı dosyaları, crates.io'daki .crate arşivinden alındı (arşivin SHA-256'sı Cargo.lock'ta yazanla aynı) ve components\\crates\\<ad>-<sürüm>\\ klasöründedir; " +
        'kendi lisans dosyası olmayan bir paketin klasöründe, lisansını ve yazarlarını belirten Cargo.toml dosyası vardır. ' +
        'MPL-2.0 lisanslı paketlerin kaynak kodu Bilesen-Kaynaklari zip dosyasındadır; her paketin kaynağı https://crates.io/crates/<ad>/<sürüm> adresinde de bulunur.'
    ),
    '',
    ...wrap(
      'The libraries with Rust code are built with Rust crates from crates.io. The list below is every crate Cargo compiles for Windows in this build, ' +
        "worked out from each library's Cargo.toml and Cargo.lock at the pinned commit, with the features the build turns on, and from each crate's own Cargo.toml. " +
        'The linker leaves out code nothing uses, so some crates may have no code in the DLLs at all. ' +
        'Crates that only run while building (build scripts and procedural macros) do not end up in the DLLs and are not listed. ' +
        "Each crate's licence and copyright files are in components\\crates\\<name>-<version>\\, taken from its .crate archive on crates.io, whose SHA-256 is the one Cargo.lock records; " +
        'for a crate without a licence file of its own, that folder holds its Cargo.toml, which names its licence and authors. ' +
        "The sources of the MPL-2.0 crates are in the Bilesen-Kaynaklari zip; every crate's source is also at https://crates.io/crates/<name>/<version>."
    ),
    '',
    `Crates: ${crates.length}`,
    ''
  ]
  for (const k of crates) {
    out.push(`${k.name} ${k.version}  (${k.licence})`, `  In:          ${k.in.map((c) => c.name).join(', ')}`)
    k.files.forEach((f, i) => out.push(`  ${i ? ' '.repeat(11) : 'Licence:   '}  components\\${crateDir(k).replace(/\//g, '\\')}\\${shippedName(f).replace(/\//g, '\\')}`))
    if (!k.files.some((f) => !f.includes('/') && f !== 'Cargo.toml')) out.push('  Note:        no licence file of its own; its Cargo.toml names the licence and the authors')
    for (const s of k.sources ?? []) out.push(`  Source code: Bilesen-Kaynaklari zip, ${GROUPS.ffmpeg}\\crates\\${s.file}`)
    out.push('')
  }
  return out
}

/** The components lists of resources/licenses, keyed by path. */
function componentLists(sources, v) {
  return Object.fromEntries(Object.entries(COMPONENT_DIRS).map(([group, dir]) => [`${dir}/COMPONENTS.txt`, crlf(componentsText({ group, sources, v }))]))
}

/**
 * The FFmpeg build in resources/bin must be the one the sources lock lists: every library
 * `ffmpeg -buildconf` switches on belongs to a component (or to Windows), and nothing else is listed.
 */
function buildconfProblems(sources) {
  const flags = libraryFlags(ffmpegBuild(binDir).flags)
  const claimed = new Set([...(sources.ffmpeg.systemLibraries ?? []), ...sources.ffmpeg.components.flatMap((c) => c.configure ?? [])])
  const out = []
  const unlisted = flags.filter((f) => !claimed.has(f))
  if (unlisted.length) out.push(`ffmpeg -buildconf switches on libraries scripts/sources.lock.json does not list (${unlisted.join(' ')}): run \`npm run sources -- --update\``)
  const gone = [...claimed].filter((f) => !flags.includes(f)).sort()
  if (gone.length) out.push(`scripts/sources.lock.json lists libraries ffmpeg -buildconf does not switch on (${gone.join(' ')}): run \`npm run sources -- --update\``)
  return out
}

/** Problems with the component lists and licence files ([] when they are what the sources lock gives). */
function componentProblems(sources, v) {
  const out = []
  const missing = componentFiles(sources).filter((x) => !nonEmpty(x.rel)).map((x) => x.rel)
  if (missing.length) out.push(`${missing.length} component licence files are missing (${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ', …' : ''})`)
  for (const [rel, text] of Object.entries(componentLists(sources, v))) {
    const p = join(licensesDir, rel)
    if (!existsSync(p) || readFileSync(p, 'utf8') !== text) out.push(`${rel} and its components\\ are not what scripts/sources.lock.json lists`)
  }
  return out
}

/* ---------------------------------------------------------------------------------- */
/* npm packages bundled into the app                                                   */
/* ---------------------------------------------------------------------------------- */

const SPECIFIERS = [
  /\bfrom\s*['"]([^'"\n]+)['"]/g,
  /\bimport\s*['"]([^'"\n]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /@(?:import|plugin)\s+['"]([^'"\n]+)['"]/g
]
// `import type { A } from 'x'`, `import type A from 'x'`, `export type { A } from 'x'` — erased at build
// time. (Not `export type A = …`: that is a type alias, and must not swallow a later import.)
const TYPE_ONLY = /\b(?:import|export)\s+type\s+(?:\{[^}]*\}|\*\s+as\s+\w+|\w+)\s+from\s*['"][^'"\n]+['"]/g
const BUILTINS = new Set(builtinModules)

/** Package names imported anywhere under src (the code electron-vite bundles into the app). */
export function importedPackages(srcDir = join(root, 'src')) {
  const names = new Set()
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (/\.(m?[jt]sx?|css)$/.test(e.name)) {
        const text = readFileSync(p, 'utf8').replace(TYPE_ONLY, '')
        for (const re of SPECIFIERS) {
          for (const m of text.matchAll(re)) {
            const spec = m[1]
            if (/^(\.|\/|node:|@shared\b|virtual:|~)/.test(spec) || spec === 'electron') continue
            const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]
            if (!BUILTINS.has(name)) names.add(name)
          }
        }
      }
    }
  }
  walk(srcDir)
  return [...names].sort()
}

function findPackageDir(name, fromDir) {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', ...name.split('/'))
    if (existsSync(join(candidate, 'package.json'))) return candidate
    if (dirname(dir) === dir) return null
  }
}

function licenseOf(meta) {
  const l = meta.license ?? meta.licenses
  if (typeof l === 'string') return l
  if (Array.isArray(l)) return l.map((x) => x?.type ?? x).join(' OR ')
  return l?.type ?? 'see package'
}

function homepageOf(meta) {
  const repo = typeof meta.repository === 'string' ? meta.repository : meta.repository?.url
  const url = repo ?? meta.homepage ?? ''
  if (/^[\w.-]+\/[\w.-]+$/.test(url)) return `https://github.com/${url}` // npm shorthand "user/repo"
  return url
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^github:/, 'https://github.com/')
    .replace(/^git@github\.com:/, 'https://github.com/')
    .replace(/\.git$/, '')
}

function licenseText(dir) {
  const files = readdirSync(dir).filter((f) => statSync(join(dir, f)).isFile())
  const pick =
    files.find((f) => /^licen[cs]e(\.(md|txt|markdown))?$/i.test(f)) ??
    files.find((f) => /^licen[cs]e[-._]/i.test(f)) ??
    files.find((f) => /^copying/i.test(f))
  return pick ? readFileSync(join(dir, pick), 'utf8').replace(/\r\n/g, '\n').trim() : null
}

function overrideText(name) {
  const p = join(OVERRIDES, `${name.replace('/', '__')}.txt`)
  return existsSync(p) ? readFileSync(p, 'utf8').replace(/\r\n/g, '\n').trim() : null
}

function packageInfo(dir, fallbackName) {
  const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const name = meta.name ?? fallbackName
  return { meta, info: { name, version: meta.version ?? '?', license: licenseOf(meta), url: homepageOf(meta), text: licenseText(dir) ?? overrideText(name) } }
}

/**
 * Every npm package that ends up in the app: the ones src imports (bundled by electron-vite) and
 * package.json "dependencies" (copied into app.asar), with all of their dependencies.
 */
export function bundledPackages() {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  // A name the import scan picks up but that is not installed is a false hit (text in a string or a
  // comment): the build itself fails on a real unresolved import. Dependencies must be installed.
  const queue = [
    ...importedPackages().map((name) => ({ name, from: root, required: false })),
    ...Object.keys(pkg.dependencies ?? {}).map((name) => ({ name, from: root, required: true }))
  ]
  const found = new Map()
  const missing = []
  while (queue.length) {
    // No filtering by name (@types/* included): electron-builder copies the whole tree of
    // "dependencies" into app.asar, installed optional dependencies too.
    const { name, from, required } = queue.shift()
    const dir = findPackageDir(name, from)
    if (!dir) {
      if (required) missing.push(name)
      continue
    }
    if (found.has(dir)) continue
    const { meta, info } = packageInfo(dir, name)
    found.set(dir, info)
    const optional = new Set(Object.keys(meta.optionalDependencies ?? {}))
    for (const dep of Object.keys(meta.dependencies ?? {})) queue.push({ name: dep, from: dir, required: !optional.has(dep) })
    for (const dep of optional) queue.push({ name: dep, from: dir, required: false })
  }
  if (missing.length) throw new Error(`not installed: ${[...new Set(missing)].join(', ')} (run npm ci)`)
  // Only the injected helper ships, not the bundler's own dependencies: no recursion.
  for (const name of INJECTED) {
    const dir = findPackageDir(name, root)
    if (dir && !found.has(dir)) found.set(dir, packageInfo(dir, name).info)
  }
  const unique = new Map()
  for (const p of found.values()) unique.set(`${p.name}@${p.version}`, p)
  return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

export function noticesText(packages) {
  const out = [
    'Yakala - third-party notices',
    '='.repeat(28),
    '',
    'Yakala bundles the open-source packages below (from npm) and the Inter typeface. Each one is',
    'distributed under its own licence, reproduced here as it ships with the package. Yakala itself',
    'is GPL-3.0-or-later (..\\LICENSE.txt). Generated by scripts/collect-licenses.mjs.',
    '',
    `Packages: ${packages.length}`,
    ''
  ]
  for (const p of packages) {
    out.push(RULE, `${p.name} ${p.version}  (${p.license})${p.url ? `  ${p.url}` : ''}`, RULE, '')
    out.push(p.text ?? `Licence: ${p.license}. The package ships no licence file; its text is in the project's repository${p.url ? ` (${p.url})` : ''}.`, '')
  }
  return out.join('\n')
}

/* ---------------------------------------------------------------------------------- */
/* overview files                                                                      */
/* ---------------------------------------------------------------------------------- */

const crlf = (s) => '﻿' + s.replace(/\r?\n/g, '\r\n')

/**
 * Where Yakala's own source is: package.json "repository" as https://github.com/<account>/<name>
 * (src/shared/constants.ts SOURCE_URL is the same address; tests/build/project.test.ts checks it).
 */
export function projectRepository(pkg) {
  const url = homepageOf({ repository: pkg?.repository })
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url)) {
    throw new Error('package.json "repository" must be https://github.com/<account>/<name>: the licence notes say where the source is')
  }
  return url
}

/** The repository's LICENSE as it ships (LICENSE.txt). It must be the GPL-3.0 text. */
export function projectLicense() {
  const text = readFileSync(join(root, 'LICENSE'), 'utf8').replace(/\r\n/g, '\n')
  if (createHash('sha256').update(text).digest('hex') !== GPL3_SHA256) throw new Error('LICENSE is not the GPL-3.0 text (https://www.gnu.org/licenses/gpl-3.0.txt)')
  return text
}

/** One line of README.txt's component table: four columns, as wide as its header. */
const row = (component = '', version = '', licence = '', folder = '') => `${component.padEnd(27)}  ${version.padEnd(31)}  ${licence.padEnd(26)}  ${folder}`.trimEnd()

/** README.txt: Yakala's own licence notice, then every component it bundles. */
export function readmeText({ version, electron, v, repo }) {
  const f = v.ffmpeg
  const built = f.buildDate ? `(${f.buildDate.slice(0, 4)}-${f.buildDate.slice(4, 6)}-${f.buildDate.slice(6)})` : ''
  const title = `YAKALA ${version} - LİSANSLAR / LICENCES`
  const table = [
    row('Bileşen / Component', 'Sürüm / Version', 'Lisans / Licence', 'Klasör / Folder'),
    row('-'.repeat(27), '-'.repeat(31), '-'.repeat(26), '-'.repeat(15)),
    row('Yakala (resources\\app.asar,', version, 'GPL-3.0-or-later', 'LICENSE.txt'),
    row('  resources\\extension,'),
    row('  resources\\mcp)'),
    row('yt-dlp (yt-dlp\\yt-dlp.exe,', v.ytdlp, 'Unlicense; the build as a', 'yt-dlp\\'),
    row('  yt-dlp\\_internal\\)', '', 'whole GPL-3.0-or-later (1)'),
    row('FFmpeg (ffmpeg.exe,', f.describe, 'GPL-3.0-or-later (4)', 'ffmpeg\\'),
    row('  ffprobe.exe, *.dll)', built),
    row('deno (deno.exe)', v.deno, 'MIT', 'deno\\'),
    row('Electron, Chromium', `Electron ${electron}`, 'MIT, BSD and others (2)', 'LICENSE.electron.txt,'),
    row('', '', '', 'LICENSES.chromium.html'),
    row('', '', '', '(Yakala.exe yanında /'),
    row('', '', '', 'next to Yakala.exe)'),
    row('npm paketleri, Inter yazı', 'app\\THIRD-PARTY-NOTICES.txt', 'MIT, ISC, BSD, OFL-1.1 ...', 'app\\'),
    row('  tipi / npm packages, Inter'),
    row('Kurulum programı / the', `NSIS ${INSTALLER.nsis.version} and NSIS plug-ins`, 'zlib, LGPL-2.1+ and', '-'),
    row('  installer', '', 'others (3)')
  ].join('\n')
  const plugins = INSTALLER.plugins
    .flatMap((p) => [`      ${p.files.join(', ').padEnd(24)}${p.licence}`, ...(p.source ? [`      ${''.padEnd(24)}${p.source}`] : [])])
    .join('\n')
  return `${title}
${'='.repeat(title.length)}

Yakala ${version}
${COPYRIGHT}

Yakala özgür yazılımdır: Özgür Yazılım Vakfı'nın yayımladığı GNU Genel Kamu Lisansı'nın 3. sürümü
ya da (dilersen) daha sonraki herhangi bir sürümü (GPL-3.0-or-later) altında yeniden dağıtabilir ve
değiştirebilirsin. Yakala yararlı olması umuduyla, ancak HİÇBİR GARANTİ olmadan dağıtılır;
SATILABİLİRLİK ya da BELİRLİ BİR AMACA UYGUNLUK garantisi bile verilmez. Ayrıntılar lisansın tam
metnindedir: LICENSE.txt. Yakala'nın kaynak kodunun nerede olduğu KAYNAK-KODU.txt dosyasında yazar.

Yakala is free software: you can redistribute it and/or modify it under the terms of the GNU General
Public License as published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version (GPL-3.0-or-later). Yakala is distributed in the hope that it
will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or
FITNESS FOR A PARTICULAR PURPOSE. See the full licence text in LICENSE.txt for details.
KAYNAK-KODU.txt says where Yakala's source code is.

Yakala aşağıdaki açık kaynak bileşenleri de içerir. Her biri kendi lisansıyla dağıtılır; Yakala'nın
kendi lisansı bu lisansların sana verdiği hakları kısıtlamaz. yt-dlp, FFmpeg ve deno, Yakala'nın
kurulum klasöründeki resources\\bin içinden çalışır; onları düzenleyebilir ya da başka sürümleriyle
değiştirebilirsin. yt-dlp'nin dosyaları resources\\bin\\yt-dlp klasöründedir: yt-dlp.exe ve _internal
klasörü (Python çalışma ortamı ve yt-dlp'nin kullandığı kütüphaneler). Ayarlar'daki "Otomatik
güncelle" açıksa Yakala, yt-dlp'nin yeni bir sürümü çıkmış mı diye günde bir kez bakar; çıkmışsa onu
%APPDATA%\\Yakala\\bin\\yt-dlp-<sürüm> klasörüne indirir ve artık onu kullanır.

Yakala also includes the open-source components below. Each one is distributed under its own
licence, and Yakala's own licence does not limit the rights these licences give you. yt-dlp,
FFmpeg and deno run from resources\\bin in Yakala's install folder; you may modify them or replace
them with other versions. yt-dlp's files are in resources\\bin\\yt-dlp: yt-dlp.exe and the _internal
folder (the Python runtime and the libraries yt-dlp uses). When "Update automatically" is on in
Settings, Yakala checks once a day for a new yt-dlp release; if there is one, it downloads it to
%APPDATA%\\Yakala\\bin\\yt-dlp-<version> and uses it from then on.

Sürümler bu kurulumla gelenlerdir. / Versions are the ones shipped with this installer.

${table}

(1) yt-dlp itself is Unlicense. Its Windows build, yt-dlp.exe with the Python runtime and libraries
    in _internal\\, also bundles GPL-licensed code (mutagen, GPL-2.0-or-later), and the yt-dlp
    project licenses the build as a whole under GPL-3.0-or-later. yt-dlp\\THIRD_PARTY_LICENSES.txt
    is the build's own list of everything it bundles, each with its licence text (the same text as
    resources\\bin\\yt-dlp\\_internal\\THIRD_PARTY_LICENSES.txt): Python, Microsoft Distributable Code,
    OpenSSL, SQLite, libffi, curl-impersonate and curl_cffi, certifi, websockets, mutagen,
    PyCryptodome and others.
(2) Electron's ffmpeg.dll is Chromium's FFmpeg build, under the GNU LGPL-2.1-or-later (its notice is
    in LICENSES.chromium.html). Source: chromium/third_party/ffmpeg
    (https://chromium.googlesource.com/chromium/third_party/ffmpeg) at the Chromium revision pinned
    in https://github.com/electron/electron/blob/v${electron}/DEPS
(3) The installer and its uninstaller are made with NSIS ${INSTALLER.nsis.version} (zlib licence,
    ${INSTALLER.nsis.url}). Their NSIS plug-ins are the copies electron-builder takes from
    its ${INSTALLER.nsis.bundle} and ${INSTALLER.resources} bundles
    (${INSTALLER.binaries}):
${plugins}
(4) The FFmpeg build is compiled with the libraries listed in ffmpeg\\COMPONENTS.txt (x264, x265,
    dav1d, libvpx, libaom, Opus, HarfBuzz and others), each with its version, licence and source
    address; their licence and copyright files are in ffmpeg\\components\\. yt-dlp\\COMPONENTS.txt
    and yt-dlp\\components\\ add the parts of yt-dlp's build that THIRD_PARTY_LICENSES.txt does not
    cover (the software Python incorporates, the PyInstaller bootloader, yt-dlp-ejs). The list in
    ffmpeg\\COMPONENTS.txt ends with the Rust crates compiled into the FFmpeg build; their licence
    and copyright files are in ffmpeg\\components\\crates\\.

Lisans metinleri / Licence texts: GPL-3.0 LICENSE.txt (FFmpeg's copy: ffmpeg\\COPYING.GPLv3.txt),
  LGPL-2.1 ffmpeg\\COPYING.LGPLv2.1.txt (the licence of Electron's ffmpeg.dll, nsis7z.dll and
  StdUtils.dll); the texts of the libraries inside FFmpeg and yt-dlp: ffmpeg\\components\\,
  yt-dlp\\components\\

Ek bildirimler / Additional notices (FFmpeg build):
  This software is based in part on the work of the Independent JPEG Group.
  Portions of this software are copyright © ${(f.buildDate ?? '2026').slice(0, 4)} The FreeType Project (www.freetype.org).
  All rights reserved.

Kaynak kodu / Source code: KAYNAK-KODU.txt (Yakala: ${repo})
`
}

/** KAYNAK-KODU.txt: where the source of every GPL part is, Yakala's own first. */
export function sourceText({ version, electron, v, repo }) {
  const f = v.ffmpeg
  const tag = `v${version}`
  const built = f.buildDate ? `, built ${f.buildDate.slice(0, 4)}-${f.buildDate.slice(4, 6)}-${f.buildDate.slice(6)}` : ''
  const binary = f.buildAsset ? `\n  Binary:        ${f.buildAsset}` : ''
  const title = `YAKALA ${version} - KAYNAK KODU / SOURCE CODE`
  const zip = componentsZipName(version)
  const release = `${repo}/releases/tag/${tag}`
  return `${title}
${'='.repeat(title.length)}

Yakala, yt-dlp'nin Windows derlemesi ve FFmpeg, GNU GPL sürüm 3 ya da sonrası ile dağıtılır. Bu
lisans, bu programları alan herkese tam kaynak kodlarına ulaşma hakkı verir. Kaynak kodu aşağıdaki
adreslerdedir. Yakala'nın paylaşım paketinde (Yakala-${version}-Kurulum.zip) aynı arşivler
"Kaynak-Kodu" klasöründe de vardır.

FFmpeg'e bağlanan GPL, LGPL ve MPL lisanslı kütüphanelerin (içlerindeki Rust paketleri dahil),
yt-dlp derlemesinin GPL lisanslı parçalarının ve kurulum programının LGPL lisanslı eklentilerinin
kaynak kodu ${zip} dosyasındadır; yalnızca GCC'nin çalışma
kütüphanelerininki orada değildir, çünkü lisanslarındaki istisna bunu istemez. Bu dosya Yakala'nın
sürüm sayfasında, kurulum dosyasının yanındadır: ${release}

Yakala, yt-dlp's Windows build and FFmpeg are distributed under the GNU GPL version 3 or later,
which gives everyone who receives them the right to their complete source code. It is at the
addresses below. Yakala's share package (Yakala-${version}-Kurulum.zip) also contains the same
archives in its "Kaynak-Kodu" folder.

The sources of the GPL, LGPL and MPL libraries linked into FFmpeg (their Rust crates included), of
the GPL parts of yt-dlp's build and of the installer's LGPL plug-ins are in
${zip}; only GCC's runtime libraries are left out, as their licence
exception does not ask for their source. The zip is next to the installer on Yakala's release page:
${release}

Sürümler bu kurulumla gelenlerdir. / Versions are the ones shipped with this installer.

Yakala ${version}  (resources\\app.asar, resources\\extension, resources\\mcp)
  Licence:       GPL-3.0-or-later, ${COPYRIGHT} (LICENSE.txt)
  Source:        ${repo}/tree/${tag}
  Archive:       ${repo}/archive/refs/tags/${tag}.tar.gz
                 (also Kaynak-Kodu\\yakala-${version}-kaynak.tar.gz in Yakala-${version}-Kurulum.zip)
  Build:         GELISTIRME.md in the source says how to build the installer from it (npm ci,
                 npm run fetch-bin, npm run dist). The npm packages are the exact versions and
                 integrity hashes in package-lock.json, from https://registry.npmjs.org.
  Electron:      Yakala.exe is Electron ${electron} (MIT) under another name:
                 https://github.com/electron/electron/tree/v${electron}

yt-dlp ${v.ytdlp}  (resources\\bin\\yt-dlp: yt-dlp.exe and _internal\\)
  Source:        https://github.com/yt-dlp/yt-dlp/releases/download/${v.ytdlp}/yt-dlp.tar.gz
  Repository:    https://codeload.github.com/yt-dlp/yt-dlp/tar.gz/refs/tags/${v.ytdlp}
                 (also holds the PyInstaller build scripts: bundle/pyinstaller.py and
                 .github/workflows/build.yml)
  Release:       ${v.ytdlpRelease}
  Binary:        ${v.ytdlpAsset}
  The folder is the yt-dlp project's own one-folder PyInstaller build of this source: yt-dlp.exe,
  and in _internal\\ the Python runtime and libraries. The components bundled in it (Python,
  mutagen, OpenSSL, curl-impersonate and others) are listed with their projects in
  yt-dlp\\THIRD_PARTY_LICENSES.txt and yt-dlp\\COMPONENTS.txt.
  GPL parts:     mutagen and the PyInstaller bootloader in yt-dlp.exe. Their sources, at the
                 versions of this build, are in ${zip}
                 (folder yt-dlp\\); the other components' sources are at their projects.

FFmpeg ${f.describe}${built}  (resources\\bin\\ffmpeg.exe, ffprobe.exe, *.dll)
  Source:        https://github.com/FFmpeg/FFmpeg/tree/${f.commit}
                 https://codeload.github.com/FFmpeg/FFmpeg/tar.gz/${f.commit}
  Build scripts: https://github.com/yt-dlp/FFmpeg-Builds/tree/${f.buildCommit}
                 (release ${f.buildTag})
                 Its scripts.d\\*.sh files are the build steps (x264, x265, libvpx, dav1d ...):
                 each names the source repository and exact version of what it builds
                 (SCRIPT_REPO with SCRIPT_COMMIT or SCRIPT_REV) and downloads it when run.${binary}
  Libraries:     ffmpeg\\COMPONENTS.txt lists every library compiled into this build with its
                 exact commit, tag or revision, its licence and its source address, and at its
                 end every Rust crate compiled in, with its exact version and licence. The
                 sources of the GPL, LGPL and MPL ones (x264, x265, Xvid, LAME, libplacebo, GLib,
                 the cssparser crate ...) are in ${zip}
                 (folder ffmpeg\\); the licence exception of GCC's runtime libraries does not ask
                 for theirs.
  Configure line of this build: ffmpeg\\BUILD-CONFIGURATION.txt

Kurulum programı / Installer  (Yakala-Setup-${version}.exe and its uninstaller)
  nsis7z.dll and StdUtils.dll are under the GNU LGPL-2.1-or-later (README.txt, (3)). Their sources,
  Nsis7z 19.00 with the 7-Zip 19.00 source it is built from and StdUtils 1.14, are in
  ${zip} (folder kurulum\\).
`
}

/* ---------------------------------------------------------------------------------- */
/* main                                                                                */
/* ---------------------------------------------------------------------------------- */

/** Everything that is generated locally, keyed by path under resources/licenses. */
function localFiles(v, lock) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const electron = JSON.parse(readFileSync(join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version
  const repo = projectRepository(pkg)
  return {
    'README.txt': crlf(readmeText({ version: pkg.version, electron, v, repo })),
    'KAYNAK-KODU.txt': crlf(sourceText({ version: pkg.version, electron, v, repo })),
    'LICENSE.txt': projectLicense(),
    'ffmpeg/BUILD-CONFIGURATION.txt': ffmpegBuildConfiguration(lock) + '\n',
    'app/THIRD-PARTY-NOTICES.txt': noticesText(bundledPackages()) + '\n'
  }
}

function readVersions() {
  try {
    return JSON.parse(readFileSync(join(licensesDir, 'versions.json'), 'utf8'))
  } catch {
    return null
  }
}

const nonEmpty = (rel) => existsSync(join(licensesDir, rel)) && statSync(join(licensesDir, rel)).size > 0

/**
 * Problems with resources/licenses, or [] when it describes engines.lock.json (with resources/bin
 * being that build) and node_modules. `generated: false` leaves out the files made from this checkout
 * (README.txt, KAYNAK-KODU.txt, LICENSE.txt, BUILD-CONFIGURATION.txt, the npm notices): every
 * `npm run dist` rewrites them, and `npm run paket` checks them all.
 */
export function problems({ generated = true } = {}) {
  const out = []
  let license = true
  try {
    projectLicense()
  } catch (e) {
    license = false
    out.push(e.message)
  }
  const lock = readLock()
  const id = engineIdentity(lock)
  const v = readVersions()
  const current = JSON.stringify(v) === JSON.stringify(id)
  if (!current) out.push(`versions.json does not match engines.lock.json (yt-dlp ${id.ytdlp}, FFmpeg ${id.ffmpeg.describe}, deno ${id.deno})`)
  for (const rel of ENGINE_FILES) if (!nonEmpty(rel)) out.push(`${rel} is missing`)
  out.push(...thirdPartyProblems(lock))
  let sources = null
  try {
    sources = readSourcesLock()
  } catch (e) {
    out.push(e.message)
  }
  const stale = sources ? sourcesLockProblems(sources, lock, INSTALLER.electronBuilder) : []
  out.push(...stale)
  if (sources && !stale.length) out.push(...componentProblems(sources, id))
  const bin = manifestProblems(lock, binDir).map((p) => `resources/bin/${p} (run \`npm run fetch-bin\`)`)
  out.push(...bin)
  if (sources && !stale.length && !bin.length) out.push(...buildconfProblems(sources))
  if (current && !bin.length && generated && license) {
    for (const [rel, text] of Object.entries(localFiles(id, lock))) {
      const p = join(licensesDir, rel)
      if (!existsSync(p) || readFileSync(p, 'utf8') !== text) out.push(`${rel} is out of date`)
    }
  }
  return out
}

async function main() {
  if (process.argv.includes('--check')) {
    const p = problems()
    if (p.length) {
      console.error(`[licenses] resources/licenses is stale:\n  - ${p.join('\n  - ')}\nRun \`npm run licenses\`.`)
      process.exit(1)
    }
    console.log('[licenses] up to date')
    return
  }
  const lock = readLock()
  const id = engineIdentity(lock)
  const v = readVersions()
  // The libraries inside the engines: the sources lock must describe exactly these builds.
  const sources = readSourcesLock()
  const stale = sourcesLockProblems(sources, lock, INSTALLER.electronBuilder)
  if (stale.length) throw new Error(stale.join('; '))
  const write = (rel, text) => {
    const p = join(licensesDir, rel)
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, text)
  }
  // A copy that differs from the build's own third-party list is fetched again too: only when the
  // pinned tag's file itself differs from the build's does that stay an error.
  if (textRefs(v) !== textRefs(id) || !ENGINE_FILES.every(nonEmpty) || thirdPartyProblems(lock).length) {
    console.log(`[licenses] fetching licence texts for yt-dlp ${id.ytdlp}, FFmpeg ${id.ffmpeg.describe}, deno ${id.deno}…`)
    for (const [rel, text] of Object.entries(await fetchEngineTexts(id))) write(rel, text.endsWith('\n') ? text : text + '\n')
  }
  if (JSON.stringify(v) !== JSON.stringify(id)) write('versions.json', JSON.stringify(id, null, 2) + '\n')
  const own = thirdPartyProblems(lock)
  if (own.length) throw new Error(own.join('; '))
  const local = localFiles(id, lock)
  const conf = buildconfProblems(sources)
  if (conf.length) throw new Error(conf.join('; '))
  // Each component's licence files, fetched again whenever the list (and so a commit) changed.
  const files = componentFiles(sources)
  if (componentProblems(sources, id).length) {
    console.log(
      `[licenses] fetching the licence files of ${sources.ffmpeg.components.length} FFmpeg libraries, ${lockCrates(sources).length} Rust crates and ${sources.ytdlp.components.length} yt-dlp parts…`
    )
    for (const dir of Object.values(COMPONENT_DIRS)) rmSync(join(licensesDir, dir, 'components'), { recursive: true, force: true })
    let data
    try {
      data = await pool(files, 8, (x) => (x.crate ? crateFile(x.crate, x.f) : fetchComponentFile(x.c, x.f)))
    } finally {
      await dropClones()
    }
    files.forEach((x, i) => write(x.rel, data[i]))
    for (const [rel, text] of Object.entries(componentLists(sources, id))) write(rel, text)
  }
  for (const [rel, text] of Object.entries(local)) write(rel, text)
  const count = (local['app/THIRD-PARTY-NOTICES.txt'].match(/^Packages: (\d+)$/m) ?? [])[1]
  console.log(`[licenses] resources/licenses ready (yt-dlp ${id.ytdlp}, FFmpeg ${id.ffmpeg.describe} with ${sources.ffmpeg.components.length} libraries, deno ${id.deno}, ${count} npm packages)`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`[licenses] ${err.message}`)
    process.exit(1)
  })
}
