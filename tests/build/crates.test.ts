/**
 * The Rust crates inside the FFmpeg build: librsvg and rav1e are Rust code, and so is the Rust
 * standard library they carry. scripts/collect-sources.mjs works out which crates Cargo compiles for
 * Windows from each component's Cargo.toml and Cargo.lock at the pinned commit and from each crate's
 * own Cargo.toml; scripts/sources.lock.json records them; scripts/collect-licenses.mjs ships their
 * licence files and lists them in ffmpeg\COMPONENTS.txt; the components zip carries the sources of
 * the MPL ones.
 *
 * These tests check the readers offline (TOML, Cargo.lock, version requirements, target cfgs, tar),
 * the resolver on a made-up workspace, the lock and the texts. Where resources/bin is there, the DLLs
 * must name no crate the lock leaves out; where resources/licenses is there, it must hold every
 * crate's files (as they are in the cached .crate archives).
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { SOURCE_URL } from '../../src/shared/constants'
// Plain JavaScript on purpose (build scripts).
// @ts-expect-error no type declarations
import { componentFiles, componentsText, readmeText, sourceText } from '../../scripts/collect-licenses.mjs'
// @ts-expect-error no type declarations
import * as sourcesScript from '../../scripts/collect-sources.mjs'

const root = resolve(__dirname, '..', '..')
const bin = join(root, 'resources', 'bin')
const lic = join(root, 'resources', 'licenses')
const crateCache = join(root, '.cache', 'component-src', 'ffmpeg', 'crates')
const read = (...p: string[]): string => readFileSync(join(...p), 'utf8')
const b = (s: string): Buffer => Buffer.from(s)
const HEX = (c: string): string => c.repeat(64)
const REGISTRY = 'registry+https://github.com/rust-lang/crates.io-index'

interface Source {
  file: string
  size: number
  sha256: string
  url?: string
}
interface Crate {
  name: string
  version: string
  checksum: string
  licence: string
  files: string[]
  sources?: Source[]
}
interface Component {
  id: string
  name: string
  repo: string
  ref?: string
  commit?: string
  licence: string
  use: string
  files: string[]
  copyleft: boolean
  sources?: Source[]
  cargo?: { manifest: string; features: string[]; target: string }
  crates?: Crate[]
}
interface SourcesLock {
  ffmpeg: { buildCommit: string; build: string; compiler: string; libraries: string[]; systemLibraries: string[]; components: Component[] }
  ytdlp: { tag: string; components: Component[] }
  installer: { electronBuilder: string; components: Component[] }
}
interface LockPackage {
  name: string
  version: string
  source: string | null
  checksum: string | null
  deps: LockPackage[]
}
interface Resolved {
  name: string
  version: string
  checksum: string
  licence: string | null
  files: string[]
  size: number
}
interface StageSpec {
  id: string
  crates?: { manifest: string; features: string[]; build?: string[] }
}
type CrateFiles = (pkg: LockPackage) => Promise<{ files: Map<string, Buffer>; size: number }>
/** scripts/collect-sources.mjs, typed for these tests. */
const cs = sourcesScript as {
  RUST_TARGET: { triple: string; cfg: string[] }
  STAGES: Record<string, StageSpec>
  cargoProblems: (stage: { rel: string; download: string | null; build: string | null }, known: StageSpec) => { problems: string[]; updates: string[] }
  copyleft: (licence: string) => boolean
  crateLicence: (manifest: unknown) => string | null
  crateLicenceFiles: (files: Map<string, Buffer>, manifest: unknown) => string[]
  crateUrl: (name: string, version: string) => string
  indexText: (o: { version: string; lock: unknown }) => string
  lockCrates: (lock: unknown) => Array<Crate & { in: Component[] }>
  lockSources: (lock: unknown) => Array<{ group: string; dir: string; s: Source; crate: Crate | null }>
  parseCargoLock: (text: string) => LockPackage[]
  parseToml: (text: string) => Record<string, unknown>
  readSourcesLock: (path?: string) => SourcesLock
  resolveCrates: (o: { manifestPath: string; features: string[]; readFile: (path: string) => Promise<Buffer | null>; crate?: CrateFiles }) => Promise<Resolved[]>
  rustCommits: (dir?: string) => string[]
  semverMatches: (req: string, version: string) => boolean
  tarOf: (files: Array<{ path: string; data: Buffer }>, prefix: string) => Buffer
  targetMatches: (spec: string) => boolean
  untar: (buf: Buffer) => Array<{ path: string; data: Buffer }>
}

describe('reading Cargo files (scripts/collect-sources.mjs)', () => {
  it('parseToml reads the TOML that Cargo.toml and Cargo.lock use', () => {
    const doc = cs.parseToml(
      [
        '# a comment',
        'title = "a \\"quoted\\" \\u00e7 \\t"  # after a value',
        "path = 'C:\\no\\escapes'",
        'long = """',
        'one',
        'two \\',
        '    three"""',
        "raw = '''",
        "first 'line'",
        "'''",
        'count = 1_000',
        'ratio = 2.5',
        'yes = true',
        'list = [',
        '  "x", # the first',
        '  "y",',
        ']',
        '',
        '[package]',
        'name = "demo"',
        'version.workspace = true',
        '',
        '[dependencies]',
        'foo = { version = "1.2", features = ["a", "b"], optional = true }',
        'lints = { level = "warn", check-cfg = [',
        "    'cfg(fuzzing)',",
        '] }',
        '',
        "[target.'cfg(windows)'.dependencies.bar]",
        'version = "0.3"',
        '',
        '[target."cfg(unix)".dependencies]',
        'baz = "1"',
        '',
        '[[package2]]',
        'name = "p1"',
        '',
        '[[package2]]',
        'name = "p2"',
        'when = 1979-05-27 07:32:00Z',
        '',
        '[package2.sub]',
        'deep = 1'
      ].join('\r\n')
    )
    expect(doc['title']).toBe('a "quoted" ç \t')
    expect(doc['path']).toBe('C:\\no\\escapes')
    expect(doc['long']).toBe('one\ntwo three')
    expect(doc['raw']).toBe("first 'line'\n")
    expect([doc['count'], doc['ratio'], doc['yes']]).toEqual([1000, 2.5, true])
    expect(doc['list']).toEqual(['x', 'y'])
    expect(doc['package']).toEqual({ name: 'demo', version: { workspace: true } })
    expect(doc['dependencies']).toEqual({ foo: { version: '1.2', features: ['a', 'b'], optional: true }, lints: { level: 'warn', 'check-cfg': ['cfg(fuzzing)'] } })
    expect(doc['target']).toEqual({ 'cfg(windows)': { dependencies: { bar: { version: '0.3' } } }, 'cfg(unix)': { dependencies: { baz: '1' } } })
    expect(doc['package2']).toEqual([{ name: 'p1' }, { name: 'p2', when: '1979-05-27 07:32:00Z', sub: { deep: 1 } }])
    expect(() => cs.parseToml('a = 1\na = 2\n')).toThrow(/set twice/)
    expect(() => cs.parseToml('a = "open\n')).toThrow(/line end in a string/)
    expect(() => cs.parseToml('a = what\n')).toThrow(/cannot read the value/)
    expect(() => cs.parseToml('[a\n')).toThrow(/\] expected/)
  })

  it('parseCargoLock finds each package’s dependencies by name, by version where two share a name', () => {
    const lock = cs.parseCargoLock(
      [
        'version = 4',
        '[[package]]',
        'name = "app"',
        'version = "0.1.0"',
        'dependencies = [',
        ' "dep 1.0.0",',
        ' "dep 2.0.0",',
        ' "only",',
        ']',
        ...[
          ['dep', '1.0.0'],
          ['dep', '2.0.0'],
          ['only', '0.5.0']
        ].flatMap(([n, v]) => ['[[package]]', `name = "${n}"`, `version = "${v}"`, `source = "${REGISTRY}"`, `checksum = "${HEX('a')}"`])
      ].join('\n')
    )
    const app = lock.find((p) => p.name === 'app')
    expect(app?.source).toBeNull()
    expect(app?.deps.map((p) => `${p.name} ${p.version}`)).toEqual(['dep 1.0.0', 'dep 2.0.0', 'only 0.5.0'])
    expect(lock.find((p) => p.name === 'only')).toMatchObject({ source: REGISTRY, checksum: HEX('a') })
    expect(() => cs.parseCargoLock('version = 4\n[[package]]\nname = "a"\nversion = "1.0.0"\ndependencies = ["missing"]\n')).toThrow(/names 0 packages/)
    expect(() => cs.parseCargoLock('version = 1\n')).toThrow(/format 3/)
  })

  it('semverMatches reads Cargo version requirements', () => {
    const cases: Array<[string, string, boolean]> = [
      ['1.2', '1.9.0', true],
      ['1.2', '2.0.0', false],
      ['1.2', '1.1.9', false],
      ['0.3', '0.3.7', true],
      ['0.3', '0.4.0', false],
      ['^0.0.3', '0.0.3', true],
      ['^0.0.3', '0.0.4', false],
      ['~1.2.3', '1.2.9', true],
      ['~1.2.3', '1.3.0', false],
      ['=0.4.1', '0.4.1', true],
      ['=0.4.1', '0.4.2', false],
      ['>=1, <3', '2.5.0', true],
      ['>=1, <3', '3.0.0', false],
      ['1.*', '1.7.0', true],
      ['1.2.*', '1.3.0', false],
      ['*', '9.9.9', true],
      ['1.0.0', '1.1.0-beta.1', false],
      ['1.1.0-beta.1', '1.1.0-beta.2', true],
      ['1.0.3', '1.0.4+wasi-0.2.12', true],
      ['0.2', '1.0.4+wasi-0.2.12', false]
    ]
    for (const [req, v, want] of cases) expect(cs.semverMatches(req, v), `${req} ${v}`).toBe(want)
  })

  it('targetMatches evaluates [target] tables for x86_64-pc-windows-gnu as rustc describes it', () => {
    expect(cs.RUST_TARGET.triple).toBe('x86_64-pc-windows-gnu')
    const cases: Array<[string, boolean]> = [
      ['cfg(windows)', true],
      ['cfg(unix)', false],
      ['cfg(all(windows, target_env = "gnu"))', true],
      ['cfg(all(windows, target_env = "msvc", not(target_vendor = "uwp")))', false],
      ['cfg(not(all(windows, target_env = "msvc")))', true],
      ['cfg(any(target_os = "macos", target_os = "windows"))', true],
      ['cfg(all(not(target_os = "macos"), not(target_os = "windows")))', false],
      ['cfg(target_arch = "wasm32")', false],
      ['cfg(target_has_atomic = "64")', true],
      ['cfg(debug_assertions)', true],
      ['cfg(fuzzing)', false],
      ['x86_64-pc-windows-gnu', true],
      ['x86_64-pc-windows-msvc', false]
    ]
    for (const [spec, want] of cases) expect(cs.targetMatches(spec), spec).toBe(want)
    expect(() => cs.targetMatches('cfg(windows')).toThrow(/cannot read/)
    expect(() => cs.targetMatches('cfg(not(windows, unix))')).toThrow(/cannot read/)
  })

  it('untar reads ustar paths, GNU long names and pax paths', () => {
    const long = `deep/${'d'.repeat(120)}/LICENSE`
    const plain = cs.untar(
      cs.tarOf(
        [
          { path: 'Cargo.toml', data: b('[package]\n') },
          { path: long, data: b('MIT') }
        ],
        'x-1.0.0'
      )
    )
    expect(plain.map((f) => [f.path, f.data.toString()])).toEqual([
      ['x-1.0.0/Cargo.toml', '[package]\n'],
      [`x-1.0.0/${long}`, 'MIT']
    ])
    // what tar writers other than tarOf emit for names longer than the header holds
    const entry = (name: string, type: string, data: Buffer): Buffer => {
      const h = Buffer.alloc(512)
      h.write(name.slice(0, 99), 0)
      h.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124)
      h.write(type, 156)
      return Buffer.concat([h, data, Buffer.alloc((512 - (data.length % 512)) % 512)])
    }
    const gnuName = `x-1.0.0/${'g'.repeat(150)}/COPYING`
    const paxPath = `x-1.0.0/${'p'.repeat(150)}/NOTICE`
    const record = ` path=${paxPath}\n`
    const pax = `${record.length + String(record.length + 2).length}${record}`
    const tar = Buffer.concat([
      entry('././@LongLink', 'L', b(`${gnuName}\0`)),
      entry('truncated', '0', b('GPL')),
      entry('PaxHeader', 'x', b(pax)),
      entry('truncated', '0', b('Apache')),
      entry('x-1.0.0/dir/', '5', b('')),
      Buffer.alloc(1024)
    ])
    expect(cs.untar(tar).map((f) => [f.path, f.data.toString()])).toEqual([
      [gnuName, 'GPL'],
      [paxPath, 'Apache']
    ])
  })

  it('a crate’s licence files are its own and those of the code it carries; without any, its Cargo.toml', () => {
    const files = new Map([
      ['Cargo.toml', b('[package]')],
      ['LICENSE-MIT', b('MIT')],
      ['LICENSE-APACHE', b('Apache')],
      ['COPYRIGHT', b('(c)')],
      ['src/lib.rs', b('')],
      ['src/license.rs', b('')],
      ['src/unicode_tables/LICENSE-UNICODE', b('Unicode')],
      ['LICENSE.png', b('png')],
      ['NOTICE', Buffer.from([0x50, 0, 0x4b])]
    ])
    expect(cs.crateLicenceFiles(files, {})).toEqual(['COPYRIGHT', 'LICENSE-APACHE', 'LICENSE-MIT', 'src/unicode_tables/LICENSE-UNICODE'])
    // only third-party licences deeper down: its Cargo.toml names its own licence and authors
    expect(cs.crateLicenceFiles(new Map([['Cargo.toml', b('x')], ['src/ciede/LICENSE', b('MIT')]]), {})).toEqual(['Cargo.toml', 'src/ciede/LICENSE'])
    expect(cs.crateLicenceFiles(new Map([['Cargo.toml', b('x')], ['src/lib.rs', b('')]]), {})).toEqual(['Cargo.toml'])
    expect(cs.crateLicenceFiles(new Map([['Cargo.toml', b('x')], ['TERMS.txt', b('t')]]), { package: { 'license-file': 'TERMS.txt' } })).toEqual(['TERMS.txt'])
    expect(cs.crateLicence({ package: { license: 'MIT/Apache-2.0' } })).toBe('MIT OR Apache-2.0')
    expect(cs.crateLicence({ package: { license: ' MPL-2.0 ' } })).toBe('MPL-2.0')
    expect(cs.crateLicence({ package: { 'license-file': 'TERMS.txt' } })).toBe('LicenseRef-file (TERMS.txt)')
    expect(cs.crateLicence({ package: {} })).toBeNull()
    expect(cs.crateUrl('cssparser', '0.37.0')).toBe('https://static.crates.io/crates/cssparser/cssparser-0.37.0.crate')
  })

  it('copyleft reads SPDX expressions with parentheses, as crates write them', () => {
    expect(cs.copyleft('MPL-2.0 AND (MIT OR Apache-2.0)')).toBe(true)
    expect(cs.copyleft('(MIT OR Apache-2.0) AND BSD-3-Clause')).toBe(false)
    expect(cs.copyleft('(MPL-2.0 OR MIT) AND Zlib')).toBe(false)
    expect(cs.copyleft('(LGPL-2.1-or-later OR MPL-2.0) AND MIT')).toBe(true)
    expect(cs.copyleft('GPL-2.0-or-later WITH Bootloader-exception')).toBe(true)
    expect(cs.copyleft('MIT or MPL-2.0')).toBe(false)
    expect(() => cs.copyleft('(MIT OR MPL-2.0')).toThrow(/cannot read the licence/)
  })
})

describe('resolveCrates: what Cargo compiles for Windows', () => {
  // A made-up workspace: app (built with features) and helper in the repository, crates from "crates.io".
  const repo: Record<string, string> = {
    'Cargo.toml': ['[workspace]', 'members = ["app", "helper"]', '[workspace.dependencies]', 'shared = { version = "1", default-features = false }', 'helper = { path = "helper" }'].join('\n'),
    'app/Cargo.toml': [
      '[package]',
      'name = "app"',
      'version = "0.1.0"',
      '[features]',
      'default = ["fast"]',
      'fast = ["dep:speedy", "shared/extra"]',
      'img = ["dep:pic"]',
      'colour = ["logger?/colour"]',
      '[dependencies]',
      'shared = { workspace = true, features = ["std"] }',
      'helper.workspace = true',
      'speedy = { version = "2", optional = true }',
      'pic = { version = "1", optional = true }',
      'logger = { version = "0.4", optional = true }',
      'renamed = { package = "real-name", version = "0.2" }',
      'derive = "1"',
      "[target.'cfg(unix)'.dependencies]",
      'unixonly = "1"',
      "[target.'cfg(windows)'.dependencies]",
      'winonly = "1"',
      '[build-dependencies]',
      'builder = "1"',
      '[dev-dependencies]',
      'tester = "1"'
    ].join('\n'),
    'helper/Cargo.toml': ['[package]', 'name = "helper"', 'version = "0.1.0"', '[dependencies]', 'old = "0.1"', 'new = { package = "old", version = "0.2" }'].join('\n')
  }
  const registry: Record<string, { toml: string[]; deps?: string[]; licence?: boolean }> = {
    'shared 1.4.0': { toml: ['license = "MIT"', '[features]', 'default = ["std"]', 'std = []', 'extra = ["dep:extra-dep"]', '[dependencies.extra-dep]', 'version = "1"', 'optional = true'], deps: ['extra-dep'] },
    'extra-dep 1.0.0': { toml: ['license = "MIT/Apache-2.0"'] },
    'speedy 2.1.0': { toml: ['license = "Apache-2.0"'] },
    'pic 1.0.0': { toml: ['license = "MIT"'] },
    'logger 0.4.1': { toml: ['license = "MIT"', '[features]', 'colour = []'] },
    'real-name 0.2.3': { toml: ['license = "MPL-2.0"'], licence: false },
    'derive 1.0.0': { toml: ['license = "MIT"', '[lib]', 'proc-macro = true', '[dependencies]', 'macro-dep = "1"'], deps: ['macro-dep'] },
    'macro-dep 1.0.0': { toml: ['license = "MIT"'] },
    'unixonly 1.0.0': { toml: ['license = "MIT"'] },
    'winonly 1.0.0': { toml: ['license = "MIT"'] },
    'builder 1.0.0': { toml: ['license = "MIT"'] },
    'tester 1.0.0': { toml: ['license = "MIT"'] },
    'old 0.1.5': { toml: ['license = "MIT"'] },
    'old 0.2.1': { toml: ['license = "Zlib"'] }
  }
  const lockText = (): string =>
    [
      'version = 4',
      '[[package]]',
      'name = "app"',
      'version = "0.1.0"',
      `dependencies = [${['builder', 'derive', 'helper', 'logger', 'pic', 'real-name', 'shared', 'speedy', 'tester', 'unixonly', 'winonly'].map((d) => `"${d}"`).join(', ')}]`,
      '[[package]]',
      'name = "helper"',
      'version = "0.1.0"',
      'dependencies = ["old 0.1.5", "old 0.2.1"]',
      ...Object.entries(registry).flatMap(([key, k], i) => {
        const [name, version] = key.split(' ')
        return ['[[package]]', `name = "${name}"`, `version = "${version}"`, `source = "${REGISTRY}"`, `checksum = "${HEX('0123456789abcdef'[i % 16] ?? '0')}"`, ...(k.deps ? [`dependencies = [${k.deps.map((d) => `"${d}"`).join(', ')}]`] : [])]
      })
    ].join('\n')
  const fetched: string[] = []
  const crate: CrateFiles = async (pkg) => {
    fetched.push(`${pkg.name} ${pkg.version}`)
    const k = registry[`${pkg.name} ${pkg.version}`]
    if (!k) throw new Error(`no crate ${pkg.name} ${pkg.version}`)
    const files = new Map([['Cargo.toml', b(['[package]', `name = "${pkg.name}"`, `version = "${pkg.version}"`, ...k.toml].join('\n'))]])
    if (k.licence !== false) files.set('LICENSE', b('licence text'))
    return { files, size: 100 }
  }
  const readFile = async (path: string): Promise<Buffer | null> => (path === 'Cargo.lock' ? b(lockText()) : repo[path] === undefined ? null : b(repo[path] ?? ''))

  it('follows the normal dependencies the features turn on, for Windows, and leaves out build, dev, macro and other-platform crates', async () => {
    fetched.length = 0
    const crates = await cs.resolveCrates({ manifestPath: 'app/Cargo.toml', features: ['default'], readFile, crate })
    expect(crates.map((k) => `${k.name} ${k.version}`)).toEqual(['extra-dep 1.0.0', 'old 0.1.5', 'old 0.2.1', 'real-name 0.2.3', 'shared 1.4.0', 'speedy 2.1.0', 'winonly 1.0.0'])
    expect(crates.find((k) => k.name === 'extra-dep')).toMatchObject({ licence: 'MIT OR Apache-2.0', files: ['LICENSE'], size: 100 })
    // a crate without a licence file of its own: its Cargo.toml
    expect(crates.find((k) => k.name === 'real-name')).toMatchObject({ licence: 'MPL-2.0', files: ['Cargo.toml'] })
    // the procedural macro is read (to see that it is one), but not what only it uses
    expect(fetched).toContain('derive 1.0.0')
    for (const never of ['macro-dep', 'pic', 'logger', 'unixonly', 'builder', 'tester']) expect(fetched.some((f) => f.startsWith(`${never} `)), never).toBe(false)
  })

  it('other features give other crates; a weak feature does not turn its dependency on', async () => {
    const crates = await cs.resolveCrates({ manifestPath: 'app/Cargo.toml', features: ['img', 'colour'], readFile, crate })
    const names = crates.map((k) => k.name)
    expect(names).toContain('pic')
    expect(names).not.toContain('speedy')
    expect(names).not.toContain('logger')
    // shared/extra comes only with "fast"
    expect(names).not.toContain('extra-dep')
  })

  it('refuses what it cannot place: a feature the package lacks, a dependency Cargo.lock does not have, a crate from elsewhere', async () => {
    await expect(cs.resolveCrates({ manifestPath: 'app/Cargo.toml', features: ['default', 'gone'], readFile, crate })).rejects.toThrow(/app\/Cargo\.toml has no feature gone/)
    const broken: Record<string, string> = { ...repo, 'helper/Cargo.toml': `${repo['helper/Cargo.toml'] ?? ''}\nghost = "3"` }
    const readBroken = async (path: string): Promise<Buffer | null> => (path === 'Cargo.lock' ? b(lockText()) : broken[path] === undefined ? null : b(broken[path] ?? ''))
    await expect(cs.resolveCrates({ manifestPath: 'app/Cargo.toml', features: [], readFile: readBroken, crate })).rejects.toThrow(/Cargo\.lock has 0 packages for its dependency ghost/)
    const gitLock = async (path: string): Promise<Buffer | null> => (path === 'Cargo.lock' ? b(lockText().replace(`name = "winonly"\nversion = "1.0.0"\nsource = "${REGISTRY}"`, 'name = "winonly"\nversion = "1.0.0"\nsource = "git+https://example.com/winonly#abc"')) : readFile(path))
    await expect(cs.resolveCrates({ manifestPath: 'app/Cargo.toml', features: [], readFile: gitLock, crate })).rejects.toThrow(/not from crates\.io/)
  })
})

describe('Rust stages in FFmpeg-Builds (cargoProblems)', () => {
  const rav1e = cs.STAGES['50-rav1e'] as StageSpec
  const librsvg = cs.STAGES['50-librsvg/99-librsvg'] as StageSpec

  it('STAGES knows the Rust stages with their Cargo.toml and features', () => {
    expect(librsvg.crates).toEqual({ manifest: 'librsvg-c/Cargo.toml', features: ['default', 'avif', 'capi'], build: ['-Davif=enabled', '-Dpixbuf=disabled'] })
    expect(rav1e.crates).toMatchObject({ manifest: 'Cargo.toml', features: ['default', 'capi'] })
    expect(Object.values(cs.STAGES).filter((s) => s.crates).map((s) => s.id)).toEqual(['librsvg', 'rav1e'])
  })

  it('a stage that builds with Cargo must be one STAGES knows, with the build STAGES was checked against', () => {
    const run = (build: string, known: StageSpec = rav1e): ReturnType<typeof cs.cargoProblems> => cs.cargoProblems({ rel: 'scripts.d/50-x.sh', download: null, build }, known)
    expect(run('    cargo update cc\n    cargo cinstall -v "${myconf[@]}"\n')).toEqual({ problems: [], updates: ['cc'] })
    expect(run('    cargo cinstall -v --features=foo "${myconf[@]}"\n').problems.join('\n')).toMatch(/no longer says .*\n.*passes Cargo features/)
    expect(run('    cargo update\n    cargo cinstall -v "${myconf[@]}"\n').problems).toEqual([expect.stringMatching(/for every crate/)])
    expect(run('    -Davif=enabled\n    -Dpixbuf=enabled\n', librsvg).problems).toEqual([expect.stringMatching(/no longer says -Dpixbuf=disabled/)])
    expect(cs.cargoProblems({ rel: 'scripts.d/50-new.sh', download: "    echo 'cargo vendor --versioned-dirs'", build: null }, { id: 'new' }).problems).toEqual([expect.stringMatching(/builds Rust code with Cargo/)])
    expect(cs.cargoProblems({ rel: 'scripts.d/50-new.sh', download: null, build: '    export CARGO_NET_OFFLINE=true' }, { id: 'new' }).problems).toHaveLength(1)
    expect(cs.cargoProblems({ rel: 'scripts.d/50-x264.sh', download: null, build: '    make -j$(nproc)' }, { id: 'x264' })).toEqual({ problems: [], updates: [] })
  })
})

describe('the Rust crates in scripts/sources.lock.json', () => {
  const sources = cs.readSourcesLock()
  const find = (id: string): Component | undefined => sources.ffmpeg.components.find((c) => c.id === id)
  const crates = cs.lockCrates(sources)

  it('librsvg, rav1e and the Rust standard library carry their crates, as STAGES describes their builds', () => {
    expect(sources.ffmpeg.components.filter((c) => c.crates).map((c) => c.id)).toEqual(['librsvg', 'rav1e', 'rust-std'])
    for (const spec of Object.values(cs.STAGES).filter((s) => s.crates)) {
      expect(find(spec.id)?.cargo, spec.id).toEqual({ manifest: spec.crates?.manifest, features: spec.crates?.features, target: 'x86_64-pc-windows-gnu' })
    }
    const std = find('rust-std')
    expect(std).toMatchObject({ repo: 'https://github.com/rust-lang/rust', licence: 'MIT OR Apache-2.0', use: 'linked', files: ['COPYRIGHT', 'LICENSE-APACHE', 'LICENSE-MIT'], copyleft: false })
    expect(std?.cargo).toEqual({ manifest: 'library/std/Cargo.toml', features: ['backtrace', 'panic-unwind'], target: 'x86_64-pc-windows-gnu' })
    expect(std?.commit).toMatch(/^[0-9a-f]{40}$/)
    // the crates of the review: cssparser, selectors, dtoa-short (librsvg's CSS) and mp4parse (AVIF)
    expect(crates.length).toBeGreaterThan(150)
    for (const name of ['cssparser', 'selectors', 'dtoa-short', 'mp4parse', 'encoding_rs', 'glib', 'url', 'rayon', 'gimli']) expect(crates.some((k) => k.name === name), name).toBe(true)
  })

  it('each crate has its version, Cargo.lock checksum, licence and licence files; the MPL ones their .crate as source', () => {
    for (const k of crates) {
      const at = `${k.name} ${k.version}`
      expect(k.version, at).toMatch(/^\d+\.\d+\.\d+/)
      expect(k.checksum, at).toMatch(/^[0-9a-f]{64}$/)
      expect(k.licence.length, at).toBeGreaterThan(2)
      expect(k.files.length, at).toBeGreaterThan(0)
      expect((k.sources ?? []).length > 0, at).toBe(cs.copyleft(k.licence))
      for (const s of k.sources ?? []) expect(s, at).toEqual({ url: cs.crateUrl(k.name, k.version), file: `${k.name}-${k.version}.crate`, size: expect.any(Number), sha256: k.checksum })
    }
    const mpl = crates.filter((k) => cs.copyleft(k.licence)).map((k) => k.name)
    expect(mpl).toEqual(expect.arrayContaining(['cssparser', 'cssparser-color', 'dtoa-short', 'mp4parse', 'selectors']))
    // the components zip carries them in ffmpeg\crates\
    const zipped = cs.lockSources(sources).filter((x) => x.crate)
    expect(zipped.map((x) => `${x.dir}/${x.s.file}`).sort()).toEqual(crates.filter((k) => k.sources).map((k) => `ffmpeg/crates/${k.name}-${k.version}.crate`).sort())
  })

  it('readSourcesLock refuses a crate without its source, a source that is not its .crate, or a bad licence file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'yakala-crates-'))
    try {
      const refused = (change: (lock: SourcesLock) => void): (() => unknown) => {
        const lock = JSON.parse(read(root, 'scripts', 'sources.lock.json')) as SourcesLock
        change(lock)
        const path = join(dir, 'sources.lock.json')
        writeFileSync(path, JSON.stringify(lock))
        return () => cs.readSourcesLock(path)
      }
      const crate = (lock: SourcesLock, name: string): Crate => {
        const k = lock.ffmpeg.components.flatMap((c) => c.crates ?? []).find((x) => x.name === name)
        if (!k) throw new Error(name)
        return k
      }
      expect(refused(() => undefined)).not.toThrow()
      expect(refused((l) => void delete crate(l, 'cssparser').sources)).toThrow(/needs its source/)
      expect(refused((l) => void ((crate(l, 'cssparser').sources ?? [])[0]!.sha256 = HEX('f')))).toThrow(/Cargo\.lock checksum/)
      expect(refused((l) => void ((crate(l, 'cssparser').sources ?? [])[0]!.url = 'https://example.com/cssparser-0.37.0.crate'))).toThrow(/static\.crates\.io/)
      expect(refused((l) => void (crate(l, 'url').sources = [{ url: 'https://example.com/x', file: 'x.crate', size: 1, sha256: HEX('a') }]))).toThrow(/carries no source/)
      expect(refused((l) => void (crate(l, 'url').files = ['../escape']))).toThrow(/bad licence files/)
      expect(refused((l) => void (crate(l, 'url').checksum = 'abc'))).toThrow(/checksum and licence are required/)
      expect(refused((l) => void delete l.ffmpeg.components.find((c) => c.id === 'rav1e')!.cargo)).toThrow(/cargo needs its manifest/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  const dlls = existsSync(bin) ? readdirSync(bin).filter((f) => /^av\w*-\d+\.dll$/i.test(f)) : []

  it.skipIf(!dlls.length)('the FFmpeg DLLs name no crate the lock leaves out, and the Rust release is the one the lock names', () => {
    // panic and debug paths: <vendor dir, cargo registry or the standard library's deps>/<name>-<version>/
    const re = /(?:[/\\]vendor|[/\\]registry[/\\]src[/\\][^/\\]+|[/\\]rust[/\\]deps)[/\\]([A-Za-z][A-Za-z0-9_-]*)-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)[/\\]/g
    const named = new Set<string>()
    for (const f of dlls) for (const m of readFileSync(join(bin, f)).toString('latin1').matchAll(re)) named.add(`${m[1]}-${m[2]}`)
    expect(named.size).toBeGreaterThan(50)
    const listed = new Set(crates.map((k) => `${k.name}-${k.version}`))
    expect([...named].filter((k) => !listed.has(k)).sort()).toEqual([])
    expect(cs.rustCommits(bin)).toEqual([find('rust-std')?.commit])
  })

  const versions = existsSync(join(lic, 'versions.json'))

  it.skipIf(!versions)('resources/licenses holds every crate’s licence files, as its .crate has them, and COMPONENTS.txt lists every crate', () => {
    const files = (componentFiles(sources) as Array<{ crate?: Crate; f: string; rel: string }>).filter((x) => x.crate)
    expect(files.length).toBeGreaterThan(crates.length)
    for (const x of files) expect(existsSync(join(lic, x.rel)), x.rel).toBe(true)
    // where the .crate archive is cached, the shipped file is the one in it
    for (const k of crates) {
      const archive = join(crateCache, `${k.name}-${k.version}.crate`)
      if (!existsSync(archive)) continue
      const data = readFileSync(archive)
      expect(createHash('sha256').update(data).digest('hex'), k.name).toBe(k.checksum)
      const inside = new Map(cs.untar(gunzipSync(data)).map((f) => [f.path.slice(`${k.name}-${k.version}/`.length), f.data]))
      for (const x of files.filter((y) => y.crate?.name === k.name && y.crate.version === k.version)) {
        expect(readFileSync(join(lic, x.rel)).equals(inside.get(x.f) ?? Buffer.alloc(0)), x.rel).toBe(true)
      }
    }
    const text = read(lic, 'ffmpeg', 'COMPONENTS.txt')
    expect(text).toContain(`Crates: ${crates.length}`)
    for (const k of crates) expect(text, k.name).toContain(`\r\n${k.name} ${k.version}  (${k.licence})\r\n`)
  })
})

describe('the texts name the crates and say exactly what the zip holds', () => {
  const commit = (c: string): string => c.repeat(40)
  const crate = (name: string, licence: string, files: string[], mpl = false): Crate => ({
    name,
    version: '1.0.0',
    checksum: HEX('c'),
    licence,
    files,
    ...(mpl ? { sources: [{ url: cs.crateUrl(name, '1.0.0'), file: `${name}-1.0.0.crate`, size: 10, sha256: HEX('c') }] } : {})
  })
  const shared = crate('shared-dep', 'MIT OR Apache-2.0', ['LICENSE-APACHE', 'LICENSE-MIT'])
  const SOURCES = {
    lockVersion: 1,
    ffmpeg: {
      buildRepo: 'https://github.com/yt-dlp/FFmpeg-Builds',
      buildCommit: commit('b'),
      build: 'win64-gpl-shared',
      compiler: 'gcc 16.2.0',
      libraries: ['--enable-librsvg'],
      systemLibraries: [],
      components: [
        {
          id: 'librsvg', name: 'librsvg', repo: 'https://github.com/GNOME/librsvg.git', commit: commit('a'), licence: 'LGPL-2.1-or-later', use: 'linked', configure: ['--enable-librsvg'], files: ['COPYING.LIB'], copyleft: true,
          sources: [{ file: 'librsvg-aaaaaaaaaaaa.tar.gz', size: 1, sha256: HEX('d') }],
          cargo: { manifest: 'librsvg-c/Cargo.toml', features: ['avif', 'capi'], target: 'x86_64-pc-windows-gnu' },
          crates: [crate('cssparser', 'MPL-2.0', ['LICENSE'], true), crate('selectors', 'MPL-2.0', ['Cargo.toml'], true), shared]
        },
        {
          id: 'rust-std', name: 'Rust standard library (in librsvg and rav1e)', repo: 'https://github.com/rust-lang/rust', ref: '1.99.1', commit: commit('e'), licence: 'MIT OR Apache-2.0', use: 'linked', files: ['COPYRIGHT'], copyleft: false,
          cargo: { manifest: 'library/std/Cargo.toml', features: ['backtrace', 'panic-unwind'], target: 'x86_64-pc-windows-gnu' },
          crates: [shared, crate('gimli', 'MIT OR Apache-2.0', ['LICENSE-MIT', 'src/third/LICENSE'])]
        }
      ]
    },
    ytdlp: { tag: '2026.10.26', components: [] },
    installer: { electronBuilder: '26.18.0', components: [] }
  }
  const v = {
    ytdlp: '2026.10.26',
    ytdlpRelease: 'https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.26',
    ytdlpAsset: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp_win.zip',
    ffmpeg: { describe: 'N-128448-g0f3d20ebf6', commit: commit('a'), buildDate: '20261105', buildTag: 'autobuild-2026-11-05-21-11', buildCommit: commit('b'), buildAsset: null },
    deno: 'v2.9.8'
  }

  it('ffmpeg\\COMPONENTS.txt ends with every crate once, where it is used, its licence files and the archive of the MPL ones', () => {
    const text = componentsText({ group: 'ffmpeg', sources: SOURCES, v }) as string
    for (const line of text.split('\n')) if (!/https?:\/\//.test(line)) expect([...line].length, line).toBeLessThanOrEqual(100)
    const flat = text.replace(/\s+/g, ' ')
    expect(flat).toContain('Rust paketleri (crate) listenin sonundadır')
    expect(flat).toContain('The Rust crates compiled into the libraries with Rust code (those with a "Rust crates" line) are listed at the end.')
    expect(flat).toContain("except for GCC's runtime libraries, whose licence exception does not ask for it")
    expect(text).toContain('  Rust crates: 3, listed at the end\n  Cargo:       librsvg-c/Cargo.toml, features avif capi\n')
    const crates = text.slice(text.indexOf('RUST PAKETLERİ / RUST CRATES'))
    expect(crates).toContain('Crates: 4\n')
    expect(crates.replace(/\s+/g, ' ')).toContain('Crates that only run while building (build scripts and procedural macros) do not end up in the DLLs and are not listed.')
    expect(crates).toContain(
      [
        'cssparser 1.0.0  (MPL-2.0)',
        '  In:          librsvg',
        '  Licence:     components\\crates\\cssparser-1.0.0\\LICENSE.txt',
        '  Source code: Bilesen-Kaynaklari zip, ffmpeg\\crates\\cssparser-1.0.0.crate',
        ''
      ].join('\n')
    )
    expect(crates).toContain('selectors 1.0.0  (MPL-2.0)\n  In:          librsvg\n  Licence:     components\\crates\\selectors-1.0.0\\Cargo.toml.txt\n  Note:        no licence file of its own')
    // a crate in two components is listed once, with both
    expect(crates.split('\nshared-dep 1.0.0  (').length).toBe(2)
    expect(crates).toContain('shared-dep 1.0.0  (MIT OR Apache-2.0)\n  In:          librsvg, Rust standard library (in librsvg and rav1e)\n')
    expect(crates).toContain('  Licence:     components\\crates\\gimli-1.0.0\\LICENSE-MIT.txt\n               components\\crates\\gimli-1.0.0\\src\\third\\LICENSE.txt\n\n')
    // its files under components\crates\<name>-<version>\, each once
    const rels = (componentFiles(SOURCES) as Array<{ rel: string }>).map((x) => x.rel).filter((r) => r.includes('/crates/'))
    expect(rels).toEqual([
      'ffmpeg/components/crates/cssparser-1.0.0/LICENSE.txt',
      'ffmpeg/components/crates/gimli-1.0.0/LICENSE-MIT.txt',
      'ffmpeg/components/crates/gimli-1.0.0/src/third/LICENSE.txt',
      'ffmpeg/components/crates/selectors-1.0.0/Cargo.toml.txt',
      'ffmpeg/components/crates/shared-dep-1.0.0/LICENSE-APACHE.txt',
      'ffmpeg/components/crates/shared-dep-1.0.0/LICENSE-MIT.txt'
    ])
  })

  const notes = { version: '1.2.3', electron: '45.2.3', v, repo: SOURCE_URL }

  it('KAYNAK-KODU.txt and README.txt name the crates, and the one exception to the zip', () => {
    const src = sourceText(notes) as string
    const flat = src.replace(/\s+/g, ' ')
    expect(flat).toContain("FFmpeg'e bağlanan GPL, LGPL ve MPL lisanslı kütüphanelerin (içlerindeki Rust paketleri dahil)")
    expect(flat).toContain("yalnızca GCC'nin çalışma kütüphanelerininki orada değildir, çünkü lisanslarındaki istisna bunu istemez.")
    expect(flat).toContain('The sources of the GPL, LGPL and MPL libraries linked into FFmpeg (their Rust crates included)')
    expect(flat).toContain("only GCC's runtime libraries are left out, as their licence exception does not ask for their source.")
    expect(flat).toContain('and at its end every Rust crate compiled in, with its exact version and licence.')
    expect(flat).not.toContain('Every library linked into this build')
    const readme = (readmeText(notes) as string).replace(/\s+/g, ' ')
    expect(readme).toContain('The list in ffmpeg\\COMPONENTS.txt ends with the Rust crates compiled into the FFmpeg build; their licence and copyright files are in ffmpeg\\components\\crates\\.')
  })

  it('BILESEN-KAYNAKLARI.txt says what the zip holds and what it does not, lists the crate archives and asks to pass it on with the Kurulum zip', () => {
    const text = cs.indexText({ version: '1.2.3', lock: SOURCES })
    const flat = text.replace(/\s+/g, ' ')
    expect(flat).not.toMatch(/kurulumuyla gelen GPL|components that ship with Yakala/)
    expect(flat).toContain("FFmpeg'in kütüphanelerindeki MPL lisanslı Rust paketleri (ffmpeg\\crates\\)")
    expect(flat).toContain("the MPL Rust crates in FFmpeg's libraries (ffmpeg\\crates\\)")
    expect(flat).toContain("Electron'un ffmpeg.dll dosyasının ve yt-dlp'nin içindeki öteki bileşenlerin kaynak kodu bu zip'te yoktur")
    expect(flat).toContain("The sources of Electron's ffmpeg.dll and of yt-dlp's other components are not in this zip")
    expect(flat).toContain("Yakala'yı başka birine verirken bu zip'i Yakala-1.2.3-Kurulum.zip ile birlikte ver; USB bellekle verirken de ikisini birlikte ver.")
    expect(flat).toContain('give this zip together with Yakala-1.2.3-Kurulum.zip, also when you hand them over on a USB stick.')
    expect(text).toContain('cssparser 1.0.0  (MPL-2.0), a Rust crate in librsvg\n  ffmpeg\\crates\\cssparser-1.0.0.crate\n  from: https://static.crates.io/crates/cssparser/cssparser-1.0.0.crate\n')
    expect(text).not.toContain('shared-dep')
    for (const line of text.split('\n')) if (!/https?:\/\//.test(line)) expect([...line].length, line).toBeLessThanOrEqual(100)
  })
})
