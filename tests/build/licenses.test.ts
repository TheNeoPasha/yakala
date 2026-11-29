/**
 * The licence folder that ships next to Yakala.exe (resources/licenses → <install>\licenses). Yakala is
 * GPL-3.0-or-later, and so are yt-dlp's Windows build and the FFmpeg build: every copy of Yakala given
 * to someone must carry the licence texts and say where the source is; the npm packages bundled into
 * the app and the installer's NSIS plug-ins need their notices.
 *
 * resources/licenses is made by scripts/collect-licenses.mjs from engines.lock.json (the engine builds,
 * their versions, commits and addresses), scripts/sources.lock.json (the libraries inside the engines,
 * made by scripts/collect-sources.mjs from FFmpeg-Builds' scripts.d), resources/bin (npm run
 * fetch-bin) and node_modules, and every `npm run dist` makes it again; `npm run paket` refuses a stale
 * one. So these tests check what the scripts write (their templates, package and component lists),
 * and look at the folder itself only for what comes from the engines. Without resources/bin they
 * skip, as on a fresh clone.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SOURCE_URL } from '../../src/shared/constants'
// Plain JavaScript on purpose (build scripts).
// @ts-expect-error no type declarations
import { bundledPackages, componentFiles, componentsText, engineIdentity, GPL3_SHA256, INSTALLER, problems, projectLicense, projectRepository, readmeText, sourceText, wrap } from '../../scripts/collect-licenses.mjs'
// @ts-expect-error no type declarations
import * as sourcesScript from '../../scripts/collect-sources.mjs'

const root = resolve(__dirname, '..', '..')
const lic = join(root, 'resources', 'licenses')
const read = (...p: string[]): string => readFileSync(join(...p), 'utf8')
const engines = existsSync(join(root, 'resources', 'bin', 'manifest.json'))
const versions = existsSync(join(lic, 'versions.json'))
/** Text without CR and trailing blank lines: the build's own files have CRLF line ends. */
const lf = (s: string): string => s.replace(/\r\n/g, '\n').trimEnd()

interface Versions {
  ytdlp: string
  ytdlpRelease: string
  ytdlpAsset: string
  ffmpeg: { describe: string; commit: string; buildDate: string | null; buildTag: string; buildCommit: string; buildAsset: string | null }
  deno: string
}
interface Notes {
  version: string
  electron: string
  v: Versions
  repo: string
}
interface LockEngine {
  version: string
  tag?: string
  release: string
  versionLine?: string
  commit?: string
  buildTag?: string
  buildCommit?: string
  asset: { url: string }
}
interface Lock {
  engines: { 'yt-dlp': LockEngine; ffmpeg: LockEngine; deno: LockEngine }
}
interface Plugin {
  files: string[]
  licence: string
  source: string | null
}
const installer = INSTALLER as { electronBuilder: string; nsis: { version: string; bundle: string; url: string }; resources: string; binaries: string; plugins: Plugin[] }

type FileSpec = string | { path: string; comment?: boolean; as?: string }
interface Source {
  file: string
  size: number
  sha256: string
  url?: string
}
interface Component {
  id: string
  name: string
  stages?: string[]
  in?: string
  repo: string
  ref?: string
  commit?: string
  svn?: string
  path?: string
  rev?: number
  licence: string
  use: string
  configure?: string[]
  cargo?: { manifest: string; features: string[]; target: string }
  files: FileSpec[]
  copyleft: boolean
  sources?: Source[]
  crates?: Array<{ name: string; version: string; checksum: string; licence: string; files: string[]; sources?: Source[] }>
}
type Group = 'ffmpeg' | 'ytdlp' | 'installer'
interface SourcesLock {
  lockVersion: number
  ffmpeg: { buildRepo: string; buildCommit: string; build: string; compiler: string; libraries: string[]; systemLibraries: string[]; components: Component[] }
  ytdlp: { tag: string; components: Component[] }
  installer: { electronBuilder: string; components: Component[] }
}
interface Stage {
  rel: string
  name: string
  enabled: boolean
  depends: string[]
  configure: string[]
  vars: Record<string, string>
}
interface Steps {
  submodules: { recursive: boolean; paths: string[] } | null
  deps: boolean
  wraps: string[]
  crates: boolean
}
/** scripts/collect-sources.mjs, typed for these tests. */
const cs = sourcesScript as {
  BUILD: { target: string; variant: string; addins: string; ffver: number }
  STAGES: Record<string, { id: string; name: string; licence: string; use: string; files: FileSpec[]; extra?: Record<string, unknown>; submodules?: Record<string, { id: string }>; deps?: Record<string, { id: string }>; wraps?: Record<string, { id: string }> }>
  allComponents: (lock: SourcesLock) => Array<[Group, Component]>
  buildStages: (dir: string) => Stage[]
  componentsZipName: (version: string) => string
  copyleft: (licence: string) => boolean
  downloadSteps: (stage: { rel: string; download: string | null }) => Steps
  leadingComment: (text: string) => string
  libraryFlags: (flags: string[]) => string[]
  parseDeps: (text: string) => Record<string, string>
  rawFileUrl: (repo: string, commit: string, path: string) => { url: string; base64?: boolean } | null
  readSourcesLock: () => SourcesLock
  runBash: (body: string, options?: { build?: { target: string; variant: string; addins: string; ffver: number } }) => { status: number; out: string[] }
  shippedName: (f: FileSpec) => string
  sourcesLockProblems: (sources: SourcesLock, engines: unknown, electronBuilder: string) => string[]
  tarOf: (files: Array<{ path: string; data: Buffer }>, prefix: string) => Buffer
}

/** Made-up versions: the templates must not depend on a real engine build. */
const SAMPLE: Notes = {
  version: '1.2.3',
  electron: '45.2.3',
  repo: SOURCE_URL,
  v: {
    ytdlp: '2026.10.26',
    ytdlpRelease: 'https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.26',
    ytdlpAsset: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp_win.zip',
    ffmpeg: { describe: 'N-128448-g0f3d20ebf6', commit: 'a'.repeat(40), buildDate: '20261105', buildTag: 'autobuild-2026-11-05-21-11', buildCommit: 'b'.repeat(40), buildAsset: null },
    deno: 'v2.9.8'
  }
}
const readme = (n: Notes = SAMPLE): string => readmeText(n) as string
const source = (n: Notes = SAMPLE): string => sourceText(n) as string

describe('licences shipped with the installer', () => {
  it('electron-builder copies resources/licenses next to Yakala.exe, dist refreshes it first and paket refuses a stale one', () => {
    expect(read(root, 'electron-builder.yml')).toMatch(/extraFiles:\s*\n\s*- from: resources\/licenses\s*\n\s*to: licenses\b/)
    const dist = read(root, 'scripts', 'dist.mjs')
    const collect = dist.indexOf("'collect-licenses.mjs'")
    const builder = dist.indexOf("'electron-builder', 'cli.js'")
    expect(collect).toBeGreaterThan(-1)
    expect(builder).toBeGreaterThan(collect)
    expect(read(root, 'scripts', 'make-packages.mjs')).toContain("'collect-licenses.mjs'), '--check'")
  })

  it.skipIf(!engines)('match engines.lock.json, and resources/bin is that build', () => {
    // What a `npm run dist` would not repair offline: the engines' own licence texts and versions.
    expect(problems({ generated: false })).toEqual([])
  })

  it.skipIf(!engines || !versions)('carry the GPL text and point to the exact yt-dlp and FFmpeg sources', () => {
    const v = JSON.parse(read(lic, 'versions.json')) as Versions
    expect(read(lic, 'ffmpeg', 'COPYING.GPLv3.txt')).toMatch(/GNU GENERAL PUBLIC LICENSE\s+Version 3/)
    expect(read(lic, 'ffmpeg', 'COPYING.LGPLv2.1.txt')).toMatch(/GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1/)
    expect(read(lic, 'yt-dlp', 'THIRD_PARTY_LICENSES.txt')).toMatch(/GPL-3\.0-or-later/)
    expect(read(lic, 'ffmpeg', 'BUILD-CONFIGURATION.txt')).toContain('--enable-gpl')
    const notes = { ...SAMPLE, v }
    const src = source(notes)
    expect(src).toContain(`https://github.com/yt-dlp/yt-dlp/releases/download/${v.ytdlp}/yt-dlp.tar.gz`)
    expect(src).toContain(`https://codeload.github.com/yt-dlp/yt-dlp/tar.gz/refs/tags/${v.ytdlp}`)
    expect(src).toContain(`https://github.com/yt-dlp/yt-dlp/releases/download/${v.ytdlp}/yt-dlp_win.zip`)
    expect(src).toContain(`https://github.com/FFmpeg/FFmpeg/tree/${v.ffmpeg.commit}`)
    expect(src).toContain(`https://github.com/yt-dlp/FFmpeg-Builds/tree/${v.ffmpeg.buildCommit}`)
    expect(src).toContain('SCRIPT_REPO')
    // The Windows build has no GNU Readline (Linux builds only); mutagen is its GPL code.
    expect(src).not.toContain('Readline')
    const text = readme(notes)
    expect(text).toContain(v.ffmpeg.describe)
    expect(text).toContain('Independent JPEG Group')
    expect(text).toContain('The FreeType Project')
    expect(text).toContain('nsis7z.dll')
  })

  it('list every npm package the app imports at run time, what electron-builder copies into app.asar and what the bundler injects', () => {
    const packages = bundledPackages() as Array<{ name: string; version: string; text: string | null }>
    const names = new Set(packages.map((p) => p.name))
    const bundled = ['react', 'react-dom', 'zustand', 'motion', 'lucide-react', 'clsx', 'tailwind-merge', 'tailwindcss', '@fontsource-variable/inter', '@radix-ui/react-dialog', 'react-remove-scroll-bar']
    // package.json "dependencies" and their tree (all in app.asar); Vite's and rolldown's helpers
    const pkg = JSON.parse(read(root, 'package.json')) as { dependencies: Record<string, string> }
    for (const name of [...bundled, ...Object.keys(pkg.dependencies), 'yauzl', 'pend', 'undici', 'vite', 'rolldown']) expect(names, name).toContain(name)
    // Every entry carries its licence text (react-remove-scroll-bar ships none: scripts/licenses-overrides).
    expect(packages.filter((p) => !p.text).map((p) => p.name)).toEqual([])
  })

  it('the install guide in the share package names the installer of this version, the licence and the source', () => {
    const guide = read(root, 'scripts', 'paket', 'KURULUM.txt')
    expect(guide.split(/\r?\n/).slice(0, 2)).toEqual(['YAKALA {{version}} - KURULUM', '{{underline}}'])
    expect(guide).toContain('Yakala-Setup-{{version}}.exe')
    expect(guide).toContain('"Lisanslar"')
    expect(guide).toContain('"Kaynak-Kodu"')
    expect(guide).toContain('GPL-3.0-or-later')
    expect(guide).toContain('LICENSE.txt')
    expect(guide).toContain('yakala-{{version}}-kaynak.tar.gz')
    expect(guide).toContain('{{repo}}')
    expect(read(root, 'scripts', 'make-packages.mjs')).toContain(".replaceAll('{{repo}}', repo)")
    // Section 6, as make-packages.mjs renders it: the components zip, what it holds, and that it
    // goes along with the Kurulum zip, a USB stick included.
    const rendered = guide.replaceAll('{{version}}', '1.2.3').replaceAll('{{repo}}', SOURCE_URL)
    const six = rendered.slice(rendered.indexOf('6. LİSANSLAR VE KAYNAK KODU')).replace(/\s+/g, ' ')
    expect(six).toContain(`ayrı bir zip dosyasındadır: ${cs.componentsZipName('1.2.3')}.`)
    expect(six).toContain("İçinde FFmpeg'e bağlanan GPL, LGPL ve MPL lisanslı kütüphanelerin (x264, x265, LAME ve diğerleri), yt-dlp derlemesinin GPL lisanslı parçalarının ve kurulum programının LGPL lisanslı eklentilerinin kaynak kodu vardır.")
    expect(six).toContain(`kurulum dosyasının yanında da bulunur: ${SOURCE_URL}/releases/tag/v1.2.3`)
    expect(six).toContain(`bu zip'i (Yakala-1.2.3-Kurulum.zip) olduğu gibi ver ve yanına ${cs.componentsZipName('1.2.3')} dosyasını da koy. USB bellekle ya da başka bir yolla verirken de ikisini birlikte ver.`)
    expect(six).not.toMatch(/bu zip'i olduğu gibi ver;/)
    for (const line of rendered.split(/\r?\n/)) if (!/https?:\/\//.test(line)) expect([...line].length, line).toBeLessThanOrEqual(100)
  })
})

describe('the engines in the notes are the builds engines.lock.json pins', () => {
  const lock = JSON.parse(read(root, 'engines.lock.json')) as Lock
  const e = lock.engines

  it('versions, commits and addresses come from the lock; nothing is looked up on the GitHub API', () => {
    const v = engineIdentity(lock) as Versions
    expect(v).toEqual({
      ytdlp: e['yt-dlp'].tag,
      ytdlpRelease: e['yt-dlp'].release,
      ytdlpAsset: e['yt-dlp'].asset.url,
      ffmpeg: {
        describe: e.ffmpeg.version,
        buildDate: expect.stringMatching(/^\d{8}$/),
        commit: e.ffmpeg.commit,
        buildTag: e.ffmpeg.buildTag,
        buildCommit: e.ffmpeg.buildCommit,
        buildAsset: e.ffmpeg.asset.url
      },
      deno: e.deno.tag
    })
    expect(e.ffmpeg.versionLine).toContain(`${v.ffmpeg.describe}-${v.ffmpeg.buildDate} `)
    // The licence texts come from raw.githubusercontent.com at those tags and that commit, nothing else.
    const script = read(root, 'scripts', 'collect-licenses.mjs')
    expect(script).not.toContain('api.github.com')
    expect(script).toContain("raw('yt-dlp/yt-dlp', v.ytdlp, 'THIRD_PARTY_LICENSES.txt')")
    expect(script).toContain("raw('FFmpeg/FFmpeg', v.ffmpeg.commit, 'COPYING.GPLv3')")
    expect(script).toContain("raw('denoland/deno', v.deno, 'LICENSE.md')")
  })

  it('a lock naming other repositories, or a commit that is not the build’s, is refused', () => {
    const refused = (change: (l: Lock) => void): (() => unknown) => {
      const l = structuredClone(lock)
      change(l)
      return () => engineIdentity(l)
    }
    expect(refused((l) => void (l.engines['yt-dlp'].release = `https://github.com/ornek/yt-dlp/releases/tag/${e['yt-dlp'].tag}`))).toThrow(/yt-dlp\.release/)
    expect(refused((l) => void (l.engines['yt-dlp'].asset.url = 'https://example.com/yt-dlp_win.zip'))).toThrow(/yt-dlp\.asset\.url/)
    expect(refused((l) => void (l.engines.ffmpeg.commit = 'f'.repeat(40)))).toThrow(/ffmpeg\.commit/)
    expect(refused((l) => void (l.engines.ffmpeg.release = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/tag/latest'))).toThrow(/ffmpeg\.release/)
    expect(refused((l) => void (l.engines.deno.release = 'https://github.com/ornek/deno/releases/tag/v2.9.8'))).toThrow(/deno\.release/)
    expect(engineIdentity(structuredClone(lock))).toEqual(engineIdentity(lock))
  })

  it.skipIf(!versions)('versions.json is what the lock says', () => {
    expect(JSON.parse(read(lic, 'versions.json'))).toEqual(engineIdentity(lock))
  })
})

describe("yt-dlp's one-folder build in the notes", () => {
  const internal = join(root, 'resources', 'bin', 'yt-dlp', '_internal')
  const own = join(internal, 'THIRD_PARTY_LICENSES.txt')

  it.skipIf(!existsSync(own) || !versions)('the build’s own THIRD_PARTY_LICENSES.txt is in the notes: the Python runtime and every library it bundles', () => {
    const notes = read(lic, 'yt-dlp', 'THIRD_PARTY_LICENSES.txt')
    expect(lf(notes)).toBe(lf(readFileSync(own, 'utf8')))
    // The licence files of the Python packages in _internal (*.dist-info/licenses) are in it too.
    const dists = readdirSync(internal).filter((n) => n.endsWith('.dist-info') && existsSync(join(internal, n, 'licenses')))
    expect(dists.length).toBeGreaterThan(0)
    for (const d of dists) {
      for (const f of readdirSync(join(internal, d, 'licenses'))) expect(lf(notes), `${d}/licenses/${f}`).toContain(lf(read(internal, d, 'licenses', f)))
    }
    for (const part of ['Python | PSF-2.0', 'Microsoft Distributable Code', 'OpenSSL 3.0+ | Apache-2.0', 'SQLite', 'libffi', 'curl-impersonate', 'curl_cffi', 'certifi', 'websockets', 'mutagen | GPL-2.0-or-later', 'PyCryptodome']) {
      expect(notes).toContain(part)
    }
  })

  it('README.txt and KAYNAK-KODU.txt describe the folder resources\\bin\\yt-dlp and where its updates go', () => {
    const text = readme()
    expect(text).toContain("yt-dlp'nin dosyaları resources\\bin\\yt-dlp klasöründedir: yt-dlp.exe ve _internal\nklasörü (Python çalışma ortamı")
    expect(text).toContain("yt-dlp's files are in resources\\bin\\yt-dlp: yt-dlp.exe and the _internal\nfolder (the Python runtime")
    expect(text).toContain('"Otomatik\ngüncelle" açıksa')
    expect(text).toContain('When "Update automatically" is on in\nSettings')
    expect(text).toContain('%APPDATA%\\Yakala\\bin\\yt-dlp-<sürüm> klasörüne')
    expect(text).toContain('%APPDATA%\\Yakala\\bin\\yt-dlp-<version>')
    expect(text).toMatch(/^yt-dlp \(yt-dlp\\yt-dlp\.exe, +2026\.10\.26 +Unlicense; the build as a +yt-dlp\\\n {2}yt-dlp\\_internal\\\) +whole GPL-3\.0-or-later \(1\)$/m)
    // The bundled runtime and libraries are named; the full list is the build's own file.
    expect(text).toContain('resources\\bin\\yt-dlp\\_internal\\THIRD_PARTY_LICENSES.txt')
    for (const name of ['Python', 'Microsoft Distributable Code', 'OpenSSL', 'curl-impersonate', 'certifi', 'websockets', 'mutagen', 'PyCryptodome']) expect(text).toContain(name)
    const src = source()
    expect(src).toContain('yt-dlp 2026.10.26  (resources\\bin\\yt-dlp: yt-dlp.exe and _internal\\)')
    expect(src).toContain(`Release:       ${SAMPLE.v.ytdlpRelease}`)
    expect(src).toContain(`Binary:        ${SAMPLE.v.ytdlpAsset}`)
    expect(src).toContain("Yakala, yt-dlp'nin Windows derlemesi ve FFmpeg, GNU GPL sürüm 3 ya da sonrası ile dağıtılır.")
    expect(src).toContain("Yakala, yt-dlp's Windows build and FFmpeg are distributed under the GNU GPL version 3 or later,")
    // No one-file yt-dlp.exe any more, nor a copy in %APPDATA% that runs instead of the bundled one.
    for (const t of [text, src]) {
      expect(t).not.toContain('resources\\bin\\yt-dlp.exe')
      expect(t).not.toMatch(/the exe as a|kopyasından çalışır|yt-dlp\.exe ve FFmpeg/)
    }
  })
})

describe("the installer's NSIS parts", () => {
  const plugins = installer.plugins.flatMap((p) => p.files).sort()

  it('README.txt names NSIS and each plug-in of the installer with its licence and source', () => {
    const text = readme()
    const lines = text.split('\n')
    expect(text).toMatch(/^Kurulum programı \/ the +NSIS 3\.04 and NSIS plug-ins +zlib, LGPL-2\.1\+ and +-\n {2}installer +others \(3\)$/m)
    expect(text).toContain(`made with NSIS ${installer.nsis.version} (zlib licence,\n    ${installer.nsis.url}).`)
    expect(text).toContain(`its ${installer.nsis.bundle} and ${installer.resources} bundles\n    (${installer.binaries}):`)
    for (const p of installer.plugins) {
      const at = lines.findIndex((l) => l.startsWith(`      ${p.files.join(', ')} `))
      expect(at, p.files.join(', ')).toBeGreaterThan(-1)
      expect(lines[at].endsWith(`  ${p.licence}`), lines[at]).toBe(true)
      if (p.source) expect(lines[at + 1].trim()).toBe(p.source)
    }
    expect(plugins).toEqual(['SpiderBanner.dll', 'StdUtils.dll', 'System.dll', 'WinShell.dll', 'nsExec.dll', 'nsis7z.dll'].sort())
    // The licences as their own files or pages state them; none is guessed.
    const licence = (file: string): string | undefined => installer.plugins.find((p) => p.files.includes(file))?.licence
    expect(licence('StdUtils.dll')).toBe('GNU LGPL-2.1-or-later')
    expect(licence('nsis7z.dll')).toBe('7-Zip code: GNU LGPL-2.1-or-later')
    expect(licence('WinShell.dll')).toBe('freeware, as its page says')
    expect(licence('SpiderBanner.dll')).toBe('its page states no licence')
    // The LGPL-2.1 text ships for the LGPL parts.
    expect(text).toMatch(/LGPL-2\.1 ffmpeg\\COPYING\.LGPLv2\.1\.txt \(the licence of Electron's ffmpeg\.dll, nsis7z\.dll and\s+StdUtils\.dll\)/)
  })

  it('electron-builder still packs the NSIS build and the plug-ins the notes were checked against', () => {
    const hint =
      'electron-builder changed: list the plug-ins of a new installer and of its "Uninstall Yakala.exe" again (7z l), check their licences and update INSTALLER in scripts/collect-licenses.mjs'
    expect((JSON.parse(read(root, 'node_modules', 'app-builder-lib', 'package.json')) as { version: string }).version, hint).toBe(installer.electronBuilder)
    const toolsets = read(root, 'node_modules', 'app-builder-lib', 'out', 'toolsets', 'windows.js')
    expect(toolsets, hint).toContain(`("${installer.nsis.bundle}", "${installer.nsis.bundle}.7z",`)
    expect(toolsets, hint).toContain(`("${installer.resources}", "${installer.resources}.7z",`)
    // A one-click per-user installer from electron-builder's own templates and NSIS bundles: another
    // kind of installer, a custom NSIS script or other NSIS binaries would carry other plug-ins.
    const yml = read(root, 'electron-builder.yml')
    for (const option of ['oneClick: true', 'perMachine: false', 'allowElevation: false']) expect(yml).toMatch(new RegExp(`^\\s+${option}$`, 'm'))
    expect(yml).not.toMatch(/^\s*(toolsets|customNsisBinary|customNsisResources|include|script):/m)
    // StdUtils's licence and address, as the plug-in's own header in electron-builder states them.
    const stdutils = read(root, 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'include', 'StdUtils.nsh').replace(/\s*#\s*/g, ' ')
    expect(stdutils).toContain('GNU Lesser General Public License as published by the Free Software Foundation; either version 2.1 of the License, or (at your option) any later version')
    expect(stdutils).toContain(installer.plugins.find((p) => p.files.includes('StdUtils.dll'))?.source ?? '-')
  })

  const sevenZip = join(process.env['ProgramFiles'] ?? 'C:\\Program Files', '7-Zip', '7z.exe')
  const built = join(root, 'dist', `Yakala-Setup-${(JSON.parse(read(root, 'package.json')) as { version: string }).version}.exe`)

  it.skipIf(process.platform !== 'win32' || !existsSync(sevenZip) || !existsSync(built))('are the plug-ins 7-Zip finds in the built installer and in its uninstaller', () => {
    const list = (archive: string): string[] =>
      execFileSync(sevenZip, ['l', '-ba', '-slt', archive], { encoding: 'utf8', windowsHide: true })
        .split(/\r?\n/)
        .filter((l) => l.startsWith('Path = '))
        .map((l) => l.slice('Path = '.length))
    const entries = list(built)
    const uninstaller = entries.find((p) => /^\$R0\\Uninstall [^\\]+\.exe$/.test(p))
    expect(uninstaller).toBeDefined()
    const dir = mkdtempSync(join(tmpdir(), 'yakala-licenses-'))
    try {
      execFileSync(sevenZip, ['e', '-y', `-o${dir}`, built, uninstaller ?? ''], { stdio: 'ignore', windowsHide: true })
      const found = [...entries, ...list(join(dir, basename(uninstaller ?? '')))]
        .filter((p) => /^\$PLUGINSDIR\\[^\\]+\.dll$/i.test(p))
        .map((p) => p.slice('$PLUGINSDIR\\'.length))
      expect([...new Set(found)].sort()).toEqual(plugins)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("Yakala's own licence in the notes", () => {
  it('LICENSE is the GPL-3.0 text, shipped as LICENSE.txt, and the extension carries the same text', () => {
    const license = readFileSync(join(root, 'LICENSE'))
    expect(license.length).toBe(35_149)
    expect(createHash('sha256').update(license).digest('hex')).toBe(GPL3_SHA256)
    expect(license.includes(0x0d)).toBe(false)
    expect(license.toString('utf8').split('\n').at(-2)).toBe('<https://www.gnu.org/licenses/why-not-lgpl.html>.')
    expect(projectLicense()).toBe(license.toString('utf8'))
    expect(readFileSync(join(root, 'extension', 'LICENSE')).equals(license)).toBe(true)
    // The extension's icon paths come from Lucide (ISC) and Feather (MIT): their notice travels with it.
    const notice = read(root, 'extension', 'THIRD-PARTY-NOTICES.txt')
    expect(notice).toBe(read(root, 'node_modules', 'lucide-react', 'LICENSE'))
    expect(notice).toContain('ISC License')
    expect(notice).toContain('Cole Bemis')
  })

  it('README.txt: Yakala first, by The Yakala Authors, GPL-3.0-or-later without warranty, in both languages', () => {
    const text = readme()
    const lines = text.split('\n')
    expect(lines.slice(3, 5)).toEqual(['Yakala 1.2.3', 'Copyright (C) 2026 The Yakala Authors'])
    expect(text).toContain('GNU Genel Kamu Lisansı')
    expect(text).toContain('HİÇBİR GARANTİ')
    expect(text).toContain('GNU General\nPublic License as published by the Free Software Foundation, either version 3')
    expect(text).toContain('WITHOUT ANY WARRANTY')
    expect(text).toContain('LICENSE.txt')
    expect(text).toContain('KAYNAK-KODU.txt')
    expect(text).toContain(SOURCE_URL)
    // The component table starts with Yakala itself.
    const table = lines.findIndex((l) => l.startsWith('-----'))
    expect(lines[table + 1]).toMatch(/^Yakala \(resources\\app\.asar, +1\.2\.3 +GPL-3\.0-or-later +LICENSE\.txt$/)
    // Third-party rights: Yakala's own licence does not limit them (no "Yakala's terms").
    expect(text).toContain("Yakala'nın\nkendi lisansı bu lisansların sana verdiği hakları kısıtlamaz")
    expect(text).toContain("Yakala's own licence does not limit the rights these licences give you")
    expect(text).not.toMatch(/Yakala's terms|Yakala'ya\s+ait hiçbir koşul/)
    // The only copyright holder named for Yakala is the project (the FreeType line is FFmpeg's notice).
    expect(lines.filter((l) => /^(Yakala ©|Copyright)/i.test(l))).toEqual(['Copyright (C) 2026 The Yakala Authors'])
  })

  it("KAYNAK-KODU.txt: Yakala's own source first, at the release tag, also inside the share package", () => {
    const text = source()
    expect(text.split('\n')[0]).toBe('YAKALA 1.2.3 - KAYNAK KODU / SOURCE CODE')
    const own = text.indexOf('Yakala 1.2.3  (resources\\app.asar, resources\\extension, resources\\mcp)')
    expect(own).toBeGreaterThan(-1)
    expect(own).toBeLessThan(text.indexOf('yt-dlp 2026.10.26  (resources\\bin\\yt-dlp: yt-dlp.exe and _internal\\)'))
    expect(text).toContain(`Source:        ${SOURCE_URL}/tree/v1.2.3`)
    expect(text).toContain(`Archive:       ${SOURCE_URL}/archive/refs/tags/v1.2.3.tar.gz`)
    expect(text).toContain('Kaynak-Kodu\\yakala-1.2.3-kaynak.tar.gz in Yakala-1.2.3-Kurulum.zip')
    expect(text).toContain('GELISTIRME.md')
    expect(text).toContain('package-lock.json')
    expect(text).toContain('https://github.com/electron/electron/tree/v45.2.3')
    expect(text).toContain('GPL-3.0-or-later, Copyright (C) 2026 The Yakala Authors')
  })

  it('the repository address comes from package.json and must be a GitHub repository', () => {
    const pkg = JSON.parse(read(root, 'package.json'))
    expect(projectRepository(pkg)).toBe(SOURCE_URL)
    expect(projectRepository({ repository: 'https://github.com/ornek/yakala' })).toBe('https://github.com/ornek/yakala')
    expect(() => projectRepository({})).toThrow(/repository/)
    expect(() => projectRepository({ repository: { url: 'https://example.com/yakala' } })).toThrow(/repository/)
  })
})

describe('the libraries inside the engines (scripts/sources.lock.json)', () => {
  const sources = cs.readSourcesLock()
  const lock = JSON.parse(read(root, 'engines.lock.json')) as Lock
  const find = (group: Group, id: string): Component | undefined => sources[group].components.find((c) => c.id === id)

  it('describe the FFmpeg build, the yt-dlp release and the installer this checkout ships; a lock for another build is refused', () => {
    expect(cs.sourcesLockProblems(sources, lock, installer.electronBuilder)).toEqual([])
    expect(sources.ffmpeg.buildRepo).toBe('https://github.com/yt-dlp/FFmpeg-Builds')
    expect(sources.ffmpeg.build).toBe(`${cs.BUILD.target}-${cs.BUILD.variant}`)
    expect(sources.ffmpeg.build).toBe('win64-gpl-shared')
    const other = structuredClone(sources)
    other.ffmpeg.buildCommit = 'f'.repeat(40)
    other.ytdlp.tag = '2020.01.01'
    const why = cs.sourcesLockProblems(other, lock, installer.electronBuilder)
    expect(why).toHaveLength(2)
    for (const w of why) expect(w).toContain('npm run sources -- --update')
    expect(cs.sourcesLockProblems(sources, lock, '99.0.0')[0]).toMatch(/electron-builder/)
  })

  it('every library the build switches on belongs to a component (or to Windows), and nothing else is listed', () => {
    const claimed = [...new Set([...sources.ffmpeg.systemLibraries, ...sources.ffmpeg.components.flatMap((c) => c.configure ?? [])])].sort()
    expect(claimed).toEqual(sources.ffmpeg.libraries)
    expect(sources.ffmpeg.systemLibraries).toEqual(['--enable-schannel'])
    for (const flag of ['--enable-libx264', '--enable-libx265', '--enable-libxvid', '--enable-libdav1d', '--enable-libvpx', '--enable-libaom', '--enable-libopus', '--enable-libass', '--enable-libsrt', '--enable-libzmq']) {
      expect(claimed, flag).toContain(flag)
    }
  })

  it.skipIf(!versions)('the list is the shipped build: its configure line switches on exactly those libraries', () => {
    const line = /^configuration: (.+)$/m.exec(read(lic, 'ffmpeg', 'BUILD-CONFIGURATION.txt'))?.[1] ?? ''
    expect(cs.libraryFlags(line.split(/\s+/))).toEqual(sources.ffmpeg.libraries)
  })

  it('each component names its exact commit, tag or revision, its licence, its address and its licence files', () => {
    const ids = new Set<string>()
    for (const [group, c] of cs.allComponents(sources)) {
      expect(ids.has(`${group}/${c.id}`), c.id).toBe(false)
      ids.add(`${group}/${c.id}`)
      const pinned = c.svn ? Number.isInteger(c.rev) : /^[0-9a-f]{40}$/.test(c.commit ?? '') || (c.sources ?? []).every((s) => Boolean(s.url))
      expect(pinned, c.id).toBe(true)
      expect(c.licence.length, c.id).toBeGreaterThan(2)
      expect(c.repo, c.id).toMatch(/^https:\/\//)
      expect(['linked', 'headers', 'build scripts', 'installer plug-in'], c.id).toContain(c.use)
      if (group !== 'installer') expect(c.files.length, c.id).toBeGreaterThan(0)
      if (c.in) expect(find(group, c.in), `${c.id} is part of ${c.in}`).toBeDefined()
    }
    // 119 libraries in this build: every stage of scripts.d, what their downloads add, and the compiler's runtime
    expect(sources.ffmpeg.components.length).toBeGreaterThan(100)
  })

  it('the GPL, LGPL and MPL components carry their source with its size and SHA-256, the others none', () => {
    for (const [, c] of cs.allComponents(sources)) {
      // the GCC runtime library exception asks for no source; the PyInstaller build scripts go with PyInstaller
      const wanted = c.id === 'gcc-runtime' ? false : c.id === 'pyinstaller-builds' ? true : cs.copyleft(c.licence)
      expect(c.copyleft, c.id).toBe(wanted)
      expect((c.sources ?? []).length > 0, c.id).toBe(c.copyleft)
      for (const s of c.sources ?? []) {
        expect(s.file, c.id).toMatch(/^[\w.+-]+$/)
        expect(s.size, c.id).toBeGreaterThan(0)
        expect(s.sha256, c.id).toMatch(/^[0-9a-f]{64}$/)
        if (s.url) expect(s.url, c.id).toMatch(/^https:\/\//)
      }
    }
  })

  it('names the libraries the review found missing, with the licences their own files state', () => {
    const licence = (id: string): string | undefined => find('ffmpeg', id)?.licence
    expect(licence('dav1d')).toBe('BSD-2-Clause')
    expect(licence('libvpx')).toBe('BSD-3-Clause')
    expect(licence('libaom')).toBe('BSD-2-Clause')
    for (const id of ['opus', 'libvorbis', 'libtheora', 'libogg', 'libwebp']) expect(licence(id), id).toBe('BSD-3-Clause')
    expect(licence('openh264')).toBe('BSD-2-Clause')
    expect(licence('harfbuzz')).toBe('MIT-Modern-Variant')
    expect(licence('libass')).toBe('ISC')
    expect(licence('srt')).toBe('MPL-2.0')
    expect(licence('libzmq')).toBe('MPL-2.0')
    expect(find('ffmpeg', 'libvpx')?.files).toEqual(['LICENSE', 'PATENTS'])
    expect(find('ffmpeg', 'libaom')?.files).toEqual(['LICENSE', 'PATENTS'])
    // their sources, and those of the other copyleft libraries linked into FFmpeg
    for (const id of ['x264', 'x265', 'xvid', 'vidstab', 'rubberband', 'frei0r', 'fftw3', 'lame', 'davs2', 'xavs2', 'libdvdread', 'libdvdnav', 'libbluray', 'libplacebo', 'glib', 'cairo', 'pango', 'librsvg', 'srt', 'libzmq']) {
      expect(find('ffmpeg', id)?.sources?.length, id).toBeGreaterThan(0)
    }
    // Subversion sources are pinned by revision
    expect(find('ffmpeg', 'lame')).toMatchObject({ svn: 'https://svn.code.sf.net/p/lame/svn', path: 'trunk/lame' })
    expect(find('ffmpeg', 'xvid')).toMatchObject({ svn: 'https://svn.xvid.org', path: 'trunk/xvidcore' })
    // yt-dlp's GPL parts, and the installer's LGPL plug-ins
    expect(find('ytdlp', 'mutagen')?.sources?.length).toBe(1)
    expect(find('ytdlp', 'pyinstaller')?.sources?.length).toBe(1)
    expect(find('installer', 'nsis7z')?.sources?.map((s) => s.file)).toEqual(['Nsis7z_19.00.7z', '7z1900-src.7z'])
    expect(find('installer', 'stdutils')?.sources?.length).toBe(1)
  })

  it('the installer plug-ins whose sources go out are the LGPL ones the notes name', () => {
    expect(installer.plugins.filter((p) => /LGPL/.test(p.licence)).flatMap((p) => p.files)).toEqual(['nsis7z.dll', 'StdUtils.dll'])
    expect(sources.installer.electronBuilder).toBe(installer.electronBuilder)
    expect(sources.installer.components.map((c) => /\((\w+\.dll)\)$/.exec(c.name)?.[1])).toEqual(['nsis7z.dll', 'StdUtils.dll'])
  })

  it.skipIf(!engines || !versions)('the notes hold every licence file, with the copyright notices the binaries must carry', () => {
    const files = componentFiles(sources) as Array<{ rel: string }>
    expect(files.length).toBeGreaterThan(130)
    for (const f of files) expect(existsSync(join(lic, f.rel)), f.rel).toBe(true)
    const all = files.map((f) => read(lic, f.rel)).join('\n')
    for (const holder of ['VideoLAN', 'WebM Project', 'Alliance for Open Media', 'Xiph', 'Cisco', 'libass contributors', 'HarfBuzz', 'Mozilla Public License', 'PyInstaller Development Team', 'HACL* Contributors']) {
      expect(all, holder).toContain(holder)
    }
    // the lists, as collect-licenses.mjs writes them (problems() compares the whole text)
    const v = JSON.parse(read(lic, 'versions.json')) as Versions
    for (const [group, dir] of [['ffmpeg', 'ffmpeg'], ['ytdlp', 'yt-dlp']] as const) {
      expect(lf(read(lic, dir, 'COMPONENTS.txt')).replace(/^\uFEFF/, '')).toBe(lf(componentsText({ group, sources, v }) as string))
    }
  })

  it('the lists keep their lines short (addresses aside) and name each library with its licence files', () => {
    const v = (versions ? JSON.parse(read(lic, 'versions.json')) : SAMPLE.v) as Versions
    for (const group of ['ffmpeg', 'ytdlp'] as const) {
      const text = componentsText({ group, sources, v }) as string
      for (const line of text.split('\n')) if (!/https?:\/\//.test(line)) expect([...line].length, line).toBeLessThanOrEqual(100)
      for (const c of sources[group].components) {
        expect(text, c.id).toContain(`${c.name}  (${c.licence})`)
        for (const f of c.files) expect(text, c.id).toContain(`components\\${c.id}\\${cs.shippedName(f).replace(/\//g, '\\')}`)
      }
    }
  })
})

describe('COMPONENTS.txt, KAYNAK-KODU.txt and README.txt name the components and their sources', () => {
  const commit = (c: string): string => c.repeat(40)
  const component = (fields: Partial<Component> & Pick<Component, 'id' | 'name' | 'licence'>): Component => ({ repo: 'https://github.com/ornek/x.git', commit: commit('a'), use: 'linked', files: ['COPYING'], copyleft: false, ...fields })
  const SOURCES: SourcesLock = {
    lockVersion: 1,
    ffmpeg: {
      buildRepo: 'https://github.com/yt-dlp/FFmpeg-Builds',
      buildCommit: commit('b'),
      build: 'win64-gpl-shared',
      compiler: 'gcc 16.2.0',
      libraries: ['--enable-libx264', '--enable-schannel'],
      systemLibraries: ['--enable-schannel'],
      components: [
        component({ id: 'x264', name: 'x264', licence: 'GPL-2.0-or-later', repo: 'https://code.videolan.org/videolan/x264.git', configure: ['--enable-libx264'], copyleft: true, sources: [{ file: 'x264-aaaaaaaaaaaa.tar.gz', size: 1, sha256: 'c'.repeat(64) }] }),
        component({ id: 'amf', name: 'AMD AMF', licence: 'MIT', use: 'headers', files: ['LICENSE.txt'] }),
        component({ id: 'highway', name: 'Highway (in libjxl)', licence: 'Apache-2.0 OR BSD-3-Clause', in: 'libjxl', files: ['LICENSE', 'LICENSE-BSD3'] }),
        component({ id: 'libjxl', name: 'libjxl', licence: 'BSD-3-Clause', files: ['LICENSE', 'PATENTS'] }),
        { id: 'lame', name: 'LAME', repo: 'https://svn.code.sf.net/p/lame/svn/trunk/lame', svn: 'https://svn.code.sf.net/p/lame/svn', path: 'trunk/lame', rev: 7113, licence: 'LGPL-2.0-or-later', use: 'linked', files: ['COPYING'], copyleft: true, sources: [{ file: 'lame-r7113.tar.gz', size: 1, sha256: 'd'.repeat(64) }] }
      ]
    },
    ytdlp: { tag: '2026.10.26', components: [component({ id: 'mutagen', name: 'mutagen 1.48.1', licence: 'GPL-2.0-or-later', ref: 'release-1.48.1', copyleft: true, sources: [{ file: 'mutagen-aaaaaaaaaaaa.tar.gz', size: 1, sha256: 'e'.repeat(64) }] })] },
    installer: { electronBuilder: '26.18.0', components: [] }
  }

  it('ffmpeg\\COMPONENTS.txt: each library with its version, address, use, licence files and the archive of its source', () => {
    const text = componentsText({ group: 'ffmpeg', sources: SOURCES, v: SAMPLE.v }) as string
    expect(text.split('\n')[0]).toBe('FFMPEG N-128448-g0f3d20ebf6 - DERLEMEDEKİ KÜTÜPHANELER / LIBRARIES IN THE BUILD')
    expect(text).toContain('Bu FFmpeg derlemesi (yt-dlp/FFmpeg-Builds autobuild-2026-11-05-21-11, win64-gpl-shared) aşağıdaki')
    expect(text).toContain('Libraries: 5')
    expect(text).toContain('--enable-schannel: part of Windows itself.')
    const entry = (name: string): string => text.split('-'.repeat(100)).find((e) => e.startsWith(`\n${name}  (`)) ?? ''
    expect(entry('x264').trim()).toBe(
      [
        'x264  (GPL-2.0-or-later)',
        `  Version:     ${commit('a')}`,
        '  Source:      https://code.videolan.org/videolan/x264.git',
        '  Used as:     compiled into the FFmpeg DLLs',
        '  Configure:   --enable-libx264',
        '  Licence:     components\\x264\\COPYING.txt',
        '  Source code: Bilesen-Kaynaklari zip, ffmpeg\\x264-aaaaaaaaaaaa.tar.gz'
      ].join('\n')
    )
    expect(entry('AMD AMF')).toContain('  Used as:     headers only; the library itself does not ship with Yakala')
    expect(entry('AMD AMF')).not.toContain('Source code:')
    expect(entry('Highway (in libjxl)')).toContain('  Part of:     libjxl\n')
    expect(entry('Highway (in libjxl)')).toContain('  Licence:     components\\highway\\LICENSE.txt\n               components\\highway\\LICENSE-BSD3.txt\n')
    expect(entry('LAME')).toContain('  Version:     revision 7113\n  Source:      https://svn.code.sf.net/p/lame/svn/trunk/lame\n')
    // alphabetical, whatever the case
    expect(text.indexOf('\nAMD AMF  (')).toBeLessThan(text.indexOf('\nHighway (in libjxl)  ('))
  })

  it('yt-dlp\\COMPONENTS.txt: what THIRD_PARTY_LICENSES.txt leaves out, in both languages', () => {
    const text = componentsText({ group: 'ytdlp', sources: SOURCES, v: SAMPLE.v }) as string
    expect(text.split('\n')[0]).toBe('YT-DLP 2026.10.26 - EK BİLEŞENLER / FURTHER COMPONENTS')
    const flat = text.replace(/\s+/g, ' ')
    expect(flat).toContain("Python'un kendi içine aldığı yazılımlar, yt-dlp.exe'deki PyInstaller önyükleyicisi ve yt-dlp-ejs")
    expect(flat).toContain('the software Python incorporates, the PyInstaller bootloader in yt-dlp.exe and yt-dlp-ejs')
    expect(text).toContain(`  Version:     release-1.48.1 (${commit('a')})`)
    expect(text).toContain("  Used as:     in yt-dlp's build")
    expect(text).toContain('  Source code: Bilesen-Kaynaklari zip, yt-dlp\\mutagen-aaaaaaaaaaaa.tar.gz')
  })

  it('KAYNAK-KODU.txt points to the components zip on the release page, for FFmpeg, yt-dlp and the installer', () => {
    const text = source()
    const zip = cs.componentsZipName('1.2.3')
    expect(zip).toBe('Yakala-1.2.3-Bilesen-Kaynaklari.zip')
    expect(text).toContain("FFmpeg'e bağlanan GPL, LGPL ve MPL lisanslı kütüphanelerin (içlerindeki Rust paketleri dahil),\nyt-dlp derlemesinin GPL lisanslı parçalarının ve kurulum programının LGPL lisanslı eklentilerinin\n")
    expect(text).toContain(`kaynak kodu ${zip} dosyasındadır; yalnızca GCC'nin çalışma\n`)
    expect(text).toContain(`Bu dosya Yakala'nın\nsürüm sayfasında, kurulum dosyasının yanındadır: ${SOURCE_URL}/releases/tag/v1.2.3\n`)
    expect(text).toContain(`the GPL parts of yt-dlp's build and of the installer's LGPL plug-ins are in\n${zip}; only GCC's runtime libraries are left out`)
    expect(text).toContain(`The zip is next to the installer on Yakala's release page:\n${SOURCE_URL}/releases/tag/v1.2.3\n`)
    expect(text).toContain('ffmpeg\\COMPONENTS.txt lists every library compiled into this build')
    for (const folder of ['ffmpeg', 'yt-dlp', 'kurulum']) expect(text).toContain(`(folder ${folder}\\)`)
    expect(text).toContain('mutagen and the PyInstaller bootloader in yt-dlp.exe')
    expect(text).toContain('Nsis7z 19.00 with the 7-Zip 19.00 source it is built from and StdUtils 1.14')
    // yt-dlp's own "on request" offer is not what the notes rely on any more
    expect(text).not.toContain('maintainers@yt-dlp.org')
    for (const line of text.split('\n')) if (!/https?:\/\//.test(line)) expect([...line].length, line).toBeLessThanOrEqual(100)
  })

  it('README.txt sends to ffmpeg\\COMPONENTS.txt and the components folders', () => {
    const text = readme()
    expect(text).toMatch(/^FFmpeg \(ffmpeg\.exe, +N-128448-g0f3d20ebf6 +GPL-3\.0-or-later \(4\) +ffmpeg\\$/m)
    expect(text).toContain('(4) The FFmpeg build is compiled with the libraries listed in ffmpeg\\COMPONENTS.txt')
    expect(text).toContain("their licence and copyright files are in ffmpeg\\components\\. yt-dlp\\COMPONENTS.txt")
    expect(text).toContain('the texts of the libraries inside FFmpeg and yt-dlp: ffmpeg\\components\\,\n  yt-dlp\\components\\')
  })

  it('wrap() breaks a paragraph at word ends, at most 100 characters a line', () => {
    const words = Array.from({ length: 60 }, (_, i) => `kelime${i}`).join(' ')
    const lines = wrap(words) as string[]
    expect(lines.join(' ')).toBe(words)
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(100)
    expect(wrap('a b', 2)).toEqual(['a', 'b'])
  })

  it('npm run sources runs scripts/collect-sources.mjs', () => {
    const pkg = JSON.parse(read(root, 'package.json')) as { scripts: Record<string, string> }
    expect(pkg.scripts.sources).toBe('node scripts/collect-sources.mjs')
  })
})

describe("reading FFmpeg-Builds' scripts.d (scripts/collect-sources.mjs)", () => {
  const run = (body: string, build = cs.BUILD): { status: number; out: string[] } => cs.runBash(body, { build })

  it('ffbuild_enabled and ffbuild_configure come out as bash says for win64 gpl-shared, FFmpeg master', () => {
    expect(run('    [[ $VARIANT == lgpl* ]] && return -1\n    return 0\n').status).toBe(0)
    expect(run('    [[ $TARGET == linux* ]] || return -1\n    return 0\n').status).toBe(-1)
    expect(run('    [[ $TARGET == linux* ]] || return 1\n    return 0\n').status).toBe(1)
    expect(run('    [[ $TARGET != linux* ]] && return -1\n    return 0\n').status).toBe(-1)
    expect(run('    [[ $TARGET == winarm64 ]] && (( $(ffbuild_ffver) <= 801 )) && return -1\n    (( $(ffbuild_ffver) >= 404 )) || return -1\n    return 0\n').status).toBe(0)
    expect(run('    [[ $ADDINS_STR == *4.4* && $TARGET == win* ]] && return -1\n    return 0\n').status).toBe(0)
    expect(run('    [[ $ADDINS_STR == *4.4* && $TARGET == win* ]] && return -1\n    return 0\n', { ...cs.BUILD, addins: '4.4', ffver: 404 }).status).toBe(-1)
    expect(run('    (( $(ffbuild_ffver) <= 900 )) && return -1\n    return 0\n').status).toBe(0)
    expect(run('    [[ $TARGET == win* ]]\n').status).toBe(0)
    expect(run('    [[ $TARGET == win* ]]\n', { ...cs.BUILD, target: 'linux64' }).status).toBe(1)
    expect(run('    return -1\n').status).toBe(-1)
    expect(run('    [[ $TARGET == win* ]] && return 0\n    echo --enable-openssl\n').out).toEqual([])
    expect(run('    (( $(ffbuild_ffver) > 600 )) || return 0\n    echo --enable-libharfbuzz\n').out).toEqual(['--enable-libharfbuzz'])
    expect(run('    echo --enable-ffnvcodec --enable-cuda-llvm\n').out).toEqual(['--enable-ffnvcodec', '--enable-cuda-llvm'])
  })

  it('refuses bash it cannot read instead of guessing', () => {
    expect(() => run('    if [[ $TARGET == win* ]]; then return 0; fi\n')).toThrow(/cannot read/)
    expect(() => run('    echo $SOMETHING\n')).toThrow(/cannot read echo/)
    expect(() => run('    [[ $OTHER == x ]] && return -1\n')).toThrow(/cannot read \[\[/)
    expect(() => run('    (( $(nproc) > 2 )) || return -1\n')).toThrow(/cannot read \(\(/)
  })

  it('walks zz-final through ffbuild_depends, folders included, and leaves disabled stages out', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yakala-scripts-'))
    const put = (rel: string, text: string): void => {
      mkdirSync(dirname(join(dir, rel)), { recursive: true })
      writeFileSync(join(dir, rel), text)
    }
    const fn = (name: string, body: string): string => `${name}() {\n${body}\n}\n`
    try {
      put('scripts.d/zz-final.sh', `SCRIPT_SKIP="1"\n\n${fn('ffbuild_depends', '    echo alpha\n    echo group\n    echo off')}${fn('ffbuild_enabled', '    return 0')}`)
      put('scripts.d/15-base.sh', `SCRIPT_SKIP="1"\n\n${fn('ffbuild_depends', '    return 0')}`)
      put(
        'scripts.d/50-alpha.sh',
        `SCRIPT_REPO="https://github.com/ornek/alpha.git"\nSCRIPT_COMMIT="${commit()}"\n\n` +
          fn('ffbuild_enabled', '    [[ $VARIANT == lgpl* ]] && return -1\n    (( $(ffbuild_ffver) >= 404 )) || return -1\n    return 0') +
          fn('ffbuild_depends', '    echo base\n    echo beta') +
          fn('ffbuild_configure', '    echo --enable-libalpha')
      )
      put('scripts.d/25-beta.sh', 'SCRIPT_REPO="https://github.com/ornek/beta.git"\n')
      put('scripts.d/45-group/10-one.sh', 'SCRIPT_REPO="https://github.com/ornek/one.git"\n')
      put('scripts.d/45-group/20-two.sh', fn('ffbuild_enabled', '    [[ $TARGET == linux* ]] || return -1\n    return 0'))
      put('scripts.d/50-off.sh', fn('ffbuild_enabled', '    [[ $TARGET != linux* ]] && return -1\n    return 0') + fn('ffbuild_depends', '    echo missing'))
      const stages = cs.buildStages(dir)
      expect(stages.map((s) => s.name)).toEqual(['15-base', '25-beta', '50-alpha', '45-group/10-one', 'zz-final'])
      const alpha = stages.find((s) => s.name === '50-alpha')
      expect(alpha?.vars).toEqual({ REPO: 'https://github.com/ornek/alpha.git', COMMIT: commit() })
      expect(alpha?.configure).toEqual(['--enable-libalpha'])
      expect(stages.find((s) => s.name === '25-beta')?.depends).toEqual(['base'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    function commit(): string {
      return '0123456789abcdef0123456789abcdef01234567'
    }
  })

  it('reads what a download step adds (submodules, DEPS, meson wraps, cargo) and refuses a step it does not know', () => {
    const steps = (lines: string[]): Steps => cs.downloadSteps({ rel: 'scripts.d/50-x.sh', download: lines.map((l) => `    ${l}`).join('\n') + '\n' })
    expect(steps(['default_dl .', 'echo "git submodule update --init --recursive --depth 1 --recommend-shallow third_party/highway"']).submodules).toEqual({ recursive: true, paths: ['third_party/highway'] })
    expect(steps(['default_dl .', 'echo "git submodule update --init --recursive --depth=1"']).submodules).toEqual({ recursive: true, paths: [] })
    expect(steps(['default_dl .', 'echo "./utils/git-sync-deps || exit $?"']).deps).toBe(true)
    expect(steps(['echo "meson subprojects download proxy-libintl"']).wraps).toEqual(['proxy-libintl'])
    expect(steps(['default_dl .', `echo 'mkdir .cargo && CARGO_HOME="$(mktemp -d)" cargo vendor --versioned-dirs > .cargo/config.toml'`]).crates).toBe(true)
    expect(steps(['echo "retry-tool sh -c \\"rm -rf lame && svn checkout \'${SCRIPT_REPO}@${SCRIPT_REV}\' lame\\" && cd lame"', 'echo "autoreconf -i"'])).toEqual({ submodules: null, deps: false, wraps: [], crates: false })
    expect(() => steps(['echo "curl -L https://example.com/x.tar.gz | tar xz"'])).toThrow(/unknown download step/)
    expect(() => steps(['wget https://example.com/x.tar.gz'])).toThrow(/cannot read/)
  })

  it('every stage in STAGES names an id, a licence it was checked under and its licence files', () => {
    const entries = Object.values(cs.STAGES).flatMap((s) => [s, ...Object.values(s.extra ?? {}).filter(Boolean), ...Object.values(s.submodules ?? {}), ...Object.values(s.deps ?? {}), ...Object.values(s.wraps ?? {})]) as Array<{ id: string; licence?: string; files?: FileSpec[] }>
    for (const e of entries) {
      expect(e.id).toMatch(/^[a-z0-9][a-z0-9.+-]*$/)
      expect(e.licence, e.id).toBeTruthy()
      expect(e.files?.length, e.id).toBeGreaterThan(0)
    }
  })

  it('small helpers: copyleft, shaderc DEPS, licence comments, file addresses and names', () => {
    expect(cs.copyleft('GPL-2.0-or-later')).toBe(true)
    expect(cs.copyleft('LGPL-2.1-only OR MPL-1.1')).toBe(true)
    expect(cs.copyleft('MIT AND LGPL-2.1-or-later')).toBe(true)
    expect(cs.copyleft('MPL-2.0')).toBe(true)
    expect(cs.copyleft('Apache-2.0 OR GPL-2.0-or-later')).toBe(false)
    expect(cs.copyleft('FTL OR GPL-2.0-or-later')).toBe(false)
    expect(cs.copyleft('BSD-3-Clause')).toBe(false)
    const sha = '73b25650df6dc4545966674531e6b7cc8f5d2407'
    const deps = `vars = {\n  'khronos_git': 'https://github.com/KhronosGroup',\n  'glslang_revision': '${sha}',\n}\ndeps = {\n  'third_party/glslang': Var('khronos_git') + '/glslang.git@' +\n      Var('glslang_revision'),\n}\n`
    expect(cs.parseDeps(deps)).toEqual({ 'third_party/glslang': `https://github.com/KhronosGroup/glslang.git@${sha}` })
    expect(cs.leadingComment('/*\n * MIT\n */\n#include <x.h>\n')).toBe('/*\n * MIT\n */\n')
    expect(cs.leadingComment('// GPL\n// exception\n\nint x;\n')).toBe('// GPL\n// exception\n')
    expect(() => cs.leadingComment('int x;\n')).toThrow(/no licence comment/)
    const c = 'a'.repeat(40)
    expect(cs.rawFileUrl('https://github.com/xiph/opus.git', c, 'COPYING')).toEqual({ url: `https://raw.githubusercontent.com/xiph/opus/${c}/COPYING` })
    expect(cs.rawFileUrl('https://code.videolan.org/videolan/x264.git', c, 'COPYING')).toEqual({ url: `https://code.videolan.org/videolan/x264/-/raw/${c}/COPYING` })
    expect(cs.rawFileUrl('https://chromium.googlesource.com/webm/libvpx', c, 'PATENTS')).toEqual({ url: `https://chromium.googlesource.com/webm/libvpx/+/${c}/PATENTS?format=TEXT`, base64: true })
    expect(cs.rawFileUrl('https://git.code.sf.net/p/soxr/code', c, 'LICENCE')).toEqual({ url: `https://sourceforge.net/p/soxr/code/ci/${c}/tree/LICENCE?format=raw` })
    expect(cs.rawFileUrl('https://git.savannah.gnu.org/git/libiconv.git', c, 'COPYING.LIB')).toBeNull()
    expect(cs.shippedName('COPYING')).toBe('COPYING.txt')
    expect(cs.shippedName('COPYING.LIB')).toBe('COPYING.LIB.txt')
    expect(cs.shippedName('LICENSE.md')).toBe('LICENSE.md')
    expect(cs.shippedName({ path: 'include/x.h', comment: true, as: 'x.h-licence.txt' })).toBe('x.h-licence.txt')
  })

  it('tarOf: the same files give the same bytes, in a ustar layout tar.exe reads', () => {
    const files = [
      { path: 'b.txt', data: Buffer.from('2') },
      { path: 'src/a.c', data: Buffer.from('hello') }
    ]
    const tar = cs.tarOf(files, 'x-r1')
    expect(cs.tarOf([...files].reverse(), 'x-r1').equals(tar)).toBe(true)
    expect(tar.length).toBe(512 + 512 + 512 + 512 + 1024)
    expect(tar.subarray(0, 8).toString()).toBe('x-r1/b.t')
    expect(tar.subarray(257, 263).toString()).toBe('ustar\0')
    const header = Buffer.from(tar.subarray(0, 512))
    const stored = parseInt(header.subarray(148, 154).toString(), 8)
    header.fill(' ', 148, 156)
    expect(header.reduce((n, b) => n + b, 0)).toBe(stored)
    const tarExe = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe')
    if (process.platform === 'win32' && existsSync(tarExe)) {
      const dir = mkdtempSync(join(tmpdir(), 'yakala-tar-'))
      try {
        writeFileSync(join(dir, 'x.tar'), tar)
        expect(execFileSync(tarExe, ['-tf', join(dir, 'x.tar')], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean)).toEqual(['x-r1/b.txt', 'x-r1/src/a.c'])
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  })
})
