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
import { forbiddenEntries, sourceTreeProblem } from '../../scripts/lib/source-archive.mjs'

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

describe('the Gelistirme zip is a private backup', () => {
  it('its name and the OKU-BENI text say it must never be published or attached to a release', () => {
    expect(script).toContain('const gelistirmeName = `Yakala-${version}-Gelistirme-OZEL-YEDEK`')
    expect(script).toContain('ÖZEL YEDEK, yalnızca senin için. Asla yayımlama: GitHub\'a yükleme, bir sürüme (release) ekleme,')
    expect(script).toContain('keys\\\\extension-private-key.pem')
  })

  it('it never packs tool worktrees or run folders', () => {
    const exclude = /const DEV_EXCLUDE = new Set\(\[([^\]]*)\]\)/.exec(script)?.[1] ?? ''
    for (const name of ['node_modules', 'out', 'dist', 'Paketler', '.r', '.claude']) expect(exclude, name).toContain(`'${name}'`)
  })
})
