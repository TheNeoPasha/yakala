/**
 * The project's identity, written in several files that must agree: the app id (electron-builder.yml
 * and the AppUserModelID in src/shared/constants.ts), the copyright holder, the licence, the toolchain
 * and the one address of the source code. That address is a placeholder until the GitHub account is
 * known (https://github.com/OWNER/yakala): replacing it everywhere at once must leave no other address.
 */
import { createPublicKey } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { SHORTCUT_NAME } from '../../src/main/core/shortcuts'
import { keyId, type TrustedKey } from '../../src/main/update/manifest'
import { APP_ID, COPYRIGHT, SOURCE_PUBLISHED, SOURCE_URL } from '../../src/shared/constants'
// @ts-expect-error no type declarations
import { projectRepository } from '../../scripts/collect-licenses.mjs'
// @ts-expect-error no type declarations
import { HOME_URL } from '../../mcp/yakala-mcp.mjs'

const root = resolve(__dirname, '..', '..')
const read = (...p: string[]): string => readFileSync(join(root, ...p), 'utf8')
const pkg = JSON.parse(read('package.json')) as {
  version: string
  author: string
  license: string
  private: boolean
  homepage: string
  repository: { type: string; url: string }
  bugs: { url: string }
  engines: { node: string }
  packageManager: string
  devDependencies: Record<string, string>
}
const builder = read('electron-builder.yml')
const yaml = (key: string): string | undefined => new RegExp(`^${key}:\\s*(.+?)\\s*$`, 'm').exec(builder)?.[1].replace(/^'(.*)'$/, '$1')

describe('app id', () => {
  it('electron-builder.yml appId and APP_ID are the same id', () => {
    expect(yaml('appId')).toBe('app.yakala.desktop')
    expect(APP_ID).toBe(yaml('appId'))
  })

  it('the installer keeps the uninstall GUID of earlier installs, so they upgrade in place', () => {
    expect(builder).toMatch(/^nsis:\n(?:[ ].*\n)*?\s+guid: '7880ba91-1483-542c-8f98-1b1fda0036fe'$/m)
  })

  it('the installer names its links as core/shortcuts.ts looks for them, which gives them the app id after an upgrade', () => {
    expect(builder).toMatch(new RegExp(`^nsis:\\n(?:[ ].*\\n)*?\\s+shortcutName: ${SHORTCUT_NAME}$`, 'm'))
    expect(builder).toMatch(/^\s+createStartMenuShortcut: true$/m)
    // Straight in the Start menu's Programs folder, not in a folder of its own.
    expect(builder).not.toMatch(/^\s+menuCategory:/m)
  })
})

describe('authors, licence and publishing', () => {
  it('no person: the author is "Yakala" and the copyright holder "The Yakala Authors"', () => {
    expect(pkg.author).toBe('Yakala')
    expect(yaml('copyright')).toBe('Copyright © 2026 The Yakala Authors')
    expect(COPYRIGHT).toBe(yaml('copyright'))
  })

  it('GPL-3.0-or-later in package.json and in the lock, never published to npm', () => {
    expect(pkg.license).toBe('GPL-3.0-or-later')
    expect(pkg.private).toBe(true)
    const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, { license?: string; engines?: unknown; devDependencies?: Record<string, string> }> }
    expect(lock.packages[''].license).toBe('GPL-3.0-or-later')
    expect(lock.packages[''].engines).toEqual(pkg.engines)
    expect(lock.packages[''].devDependencies).toEqual(pkg.devDependencies)
  })

  it('a build never uploads anything: publish: null and --publish never', () => {
    expect(yaml('publish')).toBe('null')
    expect(read('scripts', 'dist.mjs')).toMatch(/'--publish', 'never'/)
  })

  it('the toolchain is pinned: Node 24.18, npm 11.16, exact devDependencies', () => {
    expect(read('.node-version').trim()).toBe('24.18.0')
    expect(pkg.engines.node).toBe('>=24.18 <25')
    expect(pkg.packageManager).toBe('npm@11.16.0')
    expect(pkg.devDependencies.playwright).toBe('1.65.0')
    for (const [name, spec] of Object.entries(pkg.devDependencies)) expect(spec, name).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe('updates (src/main/update)', () => {
  it('update-keys.json holds public Ed25519 keys under their own ids: one for releases, one as backup', () => {
    const file = read('update-keys.json')
    expect(file).not.toMatch(/PRIVATE/)
    const { keys } = JSON.parse(file) as { keys: (TrustedKey & { use: string })[] }
    for (const k of keys) {
      const spki = Buffer.from(k.publicKey, 'base64')
      expect(keyId(spki)).toBe(k.id)
      expect(createPublicKey({ key: spki, format: 'der', type: 'spki' }).asymmetricKeyType).toBe('ed25519')
    }
    // Empty until the owner has made them (`npm run update:key`); scripts/dist.mjs makes no release before that.
    if (keys.length) expect(keys.map((k) => k.use)).toEqual(['release', 'backup'])
  })

  it('release-notes.json is about this version, in both languages and short', () => {
    const notes = JSON.parse(read('release-notes.json')) as { version: string; date: string; windows: string; from?: string; tr: string[]; en: string[] }
    expect(notes.version).toBe(pkg.version)
    expect(notes.date).toMatch(/^\d{4}-\d\d-\d\d$/)
    expect(notes.windows).toMatch(/^10\.0\.\d+$/)
    expect(notes.tr).toHaveLength(notes.en.length)
    for (const list of [notes.tr, notes.en]) {
      expect(list.length).toBeGreaterThan(0)
      expect(list.length).toBeLessThanOrEqual(12)
      for (const n of list) expect(n.trim().length, n).toBeGreaterThan(0)
      for (const n of list) expect(n.length, n).toBeLessThanOrEqual(300)
    }
  })

  it('private keys stay out of the repository', () => {
    const ignored = read('.gitignore').split(/\r?\n/)
    expect(ignored.some((l) => /^\/?keys\/?$/.test(l))).toBe(true)
    expect(ignored).toContain('*.pem')
  })
})

describe('the address of the source code', () => {
  /** The extension's copy: extension/lib/project.js is a classic script, so it is read as text. */
  const extensionUrl = /\bSOURCE_URL = '([^']+)'/.exec(read('extension', 'lib', 'project.js'))?.[1]

  it('is one address in package.json, constants.ts, the extension, the MCP bridge and the licence notes', () => {
    expect(SOURCE_URL).toMatch(/^https:\/\/github\.com\/[\w.-]+\/yakala$/)
    expect(pkg.homepage).toBe(`${SOURCE_URL}#readme`)
    expect(pkg.repository).toEqual({ type: 'git', url: `git+${SOURCE_URL}.git` })
    expect(pkg.bugs.url).toBe(`${SOURCE_URL}/issues`)
    expect(extensionUrl).toBe(SOURCE_URL)
    expect(HOME_URL).toBe(SOURCE_URL)
    // README.txt, KAYNAK-KODU.txt and KURULUM.txt take it from package.json.
    expect(projectRepository(pkg)).toBe(SOURCE_URL)
  })

  it('no file names another GitHub account for Yakala', () => {
    const files = [
      'package.json',
      'src/shared/constants.ts',
      'extension/lib/project.js',
      'scripts/collect-licenses.mjs',
      'scripts/make-packages.mjs',
      'scripts/paket/KURULUM.txt',
      'README.md',
      'README.en.md',
      'GELISTIRME.md',
      'CONTRIBUTING.md',
      'SECURITY.md',
      'docs/specs/site.md',
      'mcp/yakala-mcp.mjs',
      'site/page.mjs',
      'site/text/tr.mjs',
      'site/text/en.mjs',
      '.github/ISSUE_TEMPLATE/config.yml',
      '.github/workflows/site.yml'
    ]
    for (const f of files) {
      for (const m of read(f).matchAll(/https:\/\/github\.com\/([\w.-]+)\/yakala\b/gi)) expect(m[0], f).toBe(SOURCE_URL)
    }
  })

  it('links to the source stay hidden while the address is the placeholder', () => {
    const placeholder = /^https:\/\/github\.com\/OWNER\//.test(SOURCE_URL)
    expect(SOURCE_PUBLISHED).toBe(!placeholder)
    // The extension's copy decides the same way: run lib/project.js as the popup does, with either address.
    const script = read('extension', 'lib', 'project.js')
    const project = (url: string): { LICENSE: string; SOURCE_URL: string; sourcePublished: boolean } => {
      const sandbox: { YakalaProject?: { LICENSE: string; SOURCE_URL: string; sourcePublished: boolean } } = {}
      runInNewContext(script.replace(`'${SOURCE_URL}'`, `'${url}'`), sandbox)
      return sandbox.YakalaProject!
    }
    expect(project('https://github.com/OWNER/yakala')).toEqual({ LICENSE: 'GPL-3.0-or-later', SOURCE_URL: 'https://github.com/OWNER/yakala', sourcePublished: false })
    expect(project('https://github.com/ornek/yakala')).toEqual({ LICENSE: 'GPL-3.0-or-later', SOURCE_URL: 'https://github.com/ornek/yakala', sourcePublished: true })
  })
})
