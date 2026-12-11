/**
 * The share packages of `npm run paket` (scripts/make-packages.mjs). The Kurulum zip carries Yakala's
 * own source (git archive of the tag v<version>, scripts/lib/source-archive.mjs) next to the yt-dlp and
 * FFmpeg sources; the Gelistirme zip is the maintainer's private backup and says so. git is faked here:
 * nothing reads this checkout's history or makes an archive.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error no type declarations
import { buildStamp, extensionVersionProblem, forbiddenEntries, installerProblem, sourceTreeProblem } from '../../scripts/lib/source-archive.mjs'

const root = resolve(__dirname, '..', '..')
const script = readFileSync(join(root, 'scripts', 'make-packages.mjs'), 'utf8')

const HEAD = '1'.repeat(40)
/** git with a fixed answer per command; an answer that is an Error makes the command fail. */
function fakeGit(answers: Record<string, string | Error>): (args: string[]) => string {
  return (args) => {
    const answer = answers[args.join(' ')]
    if (answer === undefined) throw new Error(`unexpected git ${args.join(' ')}`)
    if (answer instanceof Error) throw answer
    return answer
  }
}
const problem = (answers: Record<string, string | Error>): string | null => sourceTreeProblem(fakeGit(answers), '1.2.3') as string | null
const clean = { 'rev-parse HEAD': HEAD, 'status --porcelain': '' }

describe("Yakala's source archive: only the tagged commit, from a clean tree", () => {
  it('a clean tree whose HEAD is v<version> can be archived', () => {
    expect(problem({ ...clean, 'rev-parse --verify --quiet v1.2.3^{commit}': HEAD })).toBeNull()
  })

  it('refuses a folder that is not a git checkout', () => {
    expect(problem({ 'rev-parse HEAD': new Error('fatal: not a git repository') })).toMatch(/not a git checkout/)
  })

  it('refuses uncommitted changes and untracked files', () => {
    expect(problem({ 'rev-parse HEAD': HEAD, 'status --porcelain': ' M src/main/index.ts' })).toMatch(/uncommitted or untracked.*v1\.2\.3/)
    expect(problem({ 'rev-parse HEAD': HEAD, 'status --porcelain': '?? notlar.txt' })).toMatch(/uncommitted or untracked/)
  })

  it('refuses a release without its tag, and a HEAD that is not the tag', () => {
    expect(problem({ ...clean, 'rev-parse --verify --quiet v1.2.3^{commit}': new Error('exit 1') })).toMatch(/no tag v1\.2\.3.*git tag v1\.2\.3/)
    expect(problem({ ...clean, 'rev-parse --verify --quiet v1.2.3^{commit}': '2'.repeat(40) })).toMatch(/HEAD is not v1\.2\.3/)
  })

  it('an archive that would publish keys, run folders, engine binaries or a .pem file is refused', () => {
    const p = 'yakala-1.2.3/'
    const names = [
      p,
      `${p}package.json`,
      `${p}keys/extension-private-key.pem`,
      `${p}keys/`,
      `${p}.r/ui/p/Cookies`,
      `${p}resources/bin/yt-dlp.exe`,
      `${p}resources/icon.png`,
      `${p}docs/keys.md`,
      `${p}src/main/core/api-token.ts`,
      `${p}tests/fixtures/sahte.PEM`,
      `${p}Keys/eski.txt`
    ]
    expect(forbiddenEntries(names, p)).toEqual([
      `${p}keys/extension-private-key.pem`,
      `${p}keys/`,
      `${p}.r/ui/p/Cookies`,
      `${p}resources/bin/yt-dlp.exe`,
      `${p}tests/fixtures/sahte.PEM`,
      `${p}Keys/eski.txt`
    ])
  })

  it('make-packages checks the tree first, archives the tag and puts it in Kaynak-Kodu', () => {
    expect(script).toContain('sourceTreeProblem(git, version)')
    expect(script).toContain("git(['archive', '--format=tar.gz', `--prefix=${prefix}`, '-o', ownArchive, `v${version}`])")
    expect(script).toContain('forbiddenEntries(ownNames, prefix)')
    expect(script).toContain('`Kaynak-Kodu/${ownSource}`')
    expect(script).toContain("'Lisanslar/LICENSE.txt'")
    // The check comes before anything is downloaded or packed.
    expect(script.indexOf('sourceTreeProblem(git, version)')).toBeLessThan(script.indexOf('await gplSources()'))
  })
})

describe('the installer that is packed', () => {
  // Its source lies next to it, and it is signed: both must be of the same commit.
  const check = (stamp: unknown): string | null => installerProblem(fakeGit(clean), stamp) as string | null
  it('was built from this commit, with nothing changed beside it', () => {
    expect(buildStamp(fakeGit(clean), '1.2.3')).toEqual({ version: '1.2.3', commit: HEAD, clean: true })
    expect(check(buildStamp(fakeGit(clean), '1.2.3'))).toBeNull()
  })

  it('anything else is refused: an older build, one with changes, one that does not say', () => {
    expect(check({ version: '1.2.3', commit: '2'.repeat(40), clean: true })).toMatch(/built from commit 2222222, not from this one: run `npm run dist` again/)
    expect(check(buildStamp(fakeGit({ ...clean, 'status --porcelain': ' M src/main/index.ts' }), '1.2.3'))).toMatch(/changed and not committed/)
    for (const none of [undefined, {}, buildStamp(fakeGit({ 'rev-parse HEAD': new Error('fatal') }), '1.2.3')]) expect(check(none)).toMatch(/does not say which commit/)
  })
})

describe('the extension’s version', () => {
  // A browser loads the extension anew only when the app ships a higher version (extension/lib/self-update.js).
  const answers = (changed: string, then: string, now: string): Record<string, string | Error> => ({
    'describe --tags --abbrev=0 --match v* v1.2.3^': 'v1.2.2',
    'diff --name-only v1.2.2 v1.2.3 -- extension': changed,
    'show v1.2.2:extension/manifest.json': JSON.stringify({ version: then }),
    'show v1.2.3:extension/manifest.json': JSON.stringify({ version: now })
  })
  const check = (a: Record<string, string | Error>): string | null => extensionVersionProblem(fakeGit(a), '1.2.3') as string | null

  it('must be another one when a file of the extension changed since the last release', () => {
    expect(check(answers('extension/popup/popup.js', '1.2.0', '1.2.0'))).toMatch(/changed since v1\.2\.2, but .* still says 1\.2\.0/)
    expect(check(answers('extension/popup/popup.js', '1.2.0', '1.2.1'))).toBeNull()
    expect(check(answers('', '1.2.0', '1.2.0'))).toBeNull()
  })

  it('the first release has nothing to compare with', () => {
    expect(check({ 'describe --tags --abbrev=0 --match v* v1.2.3^': new Error('fatal: no names found') })).toBeNull()
  })

  it('is checked before anything is packed', () => {
    expect(script).toContain('sourceTreeProblem(git, version) ?? installerProblem(git, stamp) ?? extensionVersionProblem(git, version) ?? signingProblem(root)')
  })
})

describe('what installed Yakalas update from', () => {
  it('is signed over the installer that was copied; without the pass phrase no old file stays, and the rest is packed all the same', () => {
    const order = [
      'cpSync(installer, installerCopy)',
      'rmSync(updateFile, { force: true })',
      "try {\n  if (!updatesOff(root)) execFileSync(process.execPath, [join(root, 'scripts', 'update-manifest.mjs'), '--sign'], { cwd: root, stdio: 'inherit' })",
      '} catch {\n  // it has said why\n}',
      'const gNames = zip(gelistirmeZip'
    ]
    const at = order.map((line) => script.indexOf(line))
    for (const [i, line] of order.entries()) expect(at[i], line).toBeGreaterThan(i ? at[i - 1] : -1)
  })

  it('is signed in a process of its own: packages of node_modules run in this one', () => {
    expect(script).not.toMatch(/signRelease|loadPrivateKey/)
  })

  it('nothing is packed while something keeps it from being signed, or while the backup key is on this computer', () => {
    // signingProblem says both (tests/build/update-manifest.test.ts): the private backup takes keys\ along.
    expect(script.indexOf('signingProblem(root)')).toBeGreaterThan(-1)
    expect(script.indexOf('if (treeProblem) fail(treeProblem)')).toBeLessThan(script.indexOf('await gplSources()'))
  })

  it('the list of check sums has one writer, and that is not this script (scripts/make-release.mjs)', () => {
    expect(script).not.toContain('SHA256SUMS')
  })
})

describe('the Gelistirme zip is a private backup', () => {
  it('its name and the OKU-BENI text say it must never be published or attached to a release', () => {
    expect(script).toContain('const gelistirmeName = `Yakala-${version}-Gelistirme-OZEL-YEDEK`')
    expect(script).toContain('ÖZEL YEDEK, yalnızca senin için. Asla yayımlama: GitHub\'a yükleme, bir sürüme (release) ekleme,')
    expect(script).toContain('keys\\\\extension-private-key.pem')
    // The pass phrase of the release key has the name that the other texts give it.
    expect(script).toContain('Yayın parolasıyla kilitli güncelleme anahtarı\n  (keys\\\\update-release-key.pem)')
    expect(script).toContain('ikincisini Yayın parolasıyla birlikte alan')
  })

  it('it never packs tool worktrees or run folders', () => {
    const exclude = /const DEV_EXCLUDE = new Set\(\[([^\]]*)\]\)/.exec(script)?.[1] ?? ''
    for (const name of ['node_modules', 'out', 'dist', 'Paketler', '.r', '.claude']) expect(exclude, name).toContain(`'${name}'`)
  })
})
