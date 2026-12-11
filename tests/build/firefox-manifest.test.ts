/**
 * The Firefox version of the extension (scripts/build-firefox.mjs): the same files as extension/,
 * a generated manifest, zipped into an unsigned .xpi. The Chrome manifest stays exactly the
 * Chromium one (its `key` pins the extension id the app trusts). Builds into a temporary folder;
 * nothing is signed and web-ext never runs here.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import yauzl from 'yauzl'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { EXTENSION_ID, FIREFOX_ADDON_ID } from '../../src/shared/constants'

interface BuildModule {
  GECKO_ID: string
  GECKO_MIN_VERSION: string
  WEB_EXT_VERSION: string
  DATA_COLLECTION: { required: string[]; optional: string[] }
  firefoxManifest(m: unknown, o?: { updateUrl?: string | null }): Record<string, unknown>
  updateUrlOf(pkg: unknown): string | null
  chromeBackground(version: unknown): string
  listFiles(dir: string): string[]
  zipFiles(entries: Array<{ name: string; data: Buffer }>): Buffer
  buildFirefox(o?: { root?: string; out?: string }): { srcDir: string; xpi: string; manifest: Record<string, unknown>; files: string[] }
  signFirefox(o?: { root?: string; env?: Record<string, string | undefined> }): unknown
}

const ROOT = resolve(__dirname, '../..')
const EXT = join(ROOT, 'extension')
const chrome = (): Record<string, unknown> => JSON.parse(readFileSync(join(EXT, 'manifest.json'), 'utf8')) as Record<string, unknown>
let B: BuildModule

beforeAll(async () => {
  B = (await import('../../scripts/build-firefox.mjs' as string)) as BuildModule
})

/** name → content of every entry of a zip. */
function unzip(file: string): Promise<Map<string, Buffer>> {
  return new Promise((done, fail) => {
    const out = new Map<string, Buffer>()
    yauzl.open(file, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return fail(err)
      zip.on('entry', (entry: yauzl.Entry) => {
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return fail(e)
          const chunks: Buffer[] = []
          stream.on('data', (c: Buffer) => chunks.push(c))
          stream.on('end', () => {
            out.set(entry.fileName, Buffer.concat(chunks))
            zip.readEntry()
          })
        })
      })
      zip.on('end', () => done(out))
      zip.on('error', fail)
      zip.readEntry()
    })
  })
}

describe('the Firefox manifest', () => {
  it('is the Chrome one with Firefox’s background, id, minimum version and data collection', () => {
    const src = chrome()
    const ff = B.firefoxManifest(src)
    expect(ff['key']).toBeUndefined()
    expect(ff['minimum_chrome_version']).toBeUndefined()
    expect(ff['background']).toEqual({ scripts: ['background.js'], type: 'module' })
    expect(ff['host_permissions']).toEqual(['<all_urls>', 'http://127.0.0.1/*'])
    expect(ff['browser_specific_settings']).toEqual({
      gecko: {
        id: 'yakala@yakala-project',
        strict_min_version: '153.0',
        data_collection_permissions: { required: ['browsingActivity', 'websiteContent'], optional: ['websiteActivity'] }
      }
    })
    // everything else unchanged: permissions, content scripts (MAIN world), commands, locales, icons, version
    const rest = (m: Record<string, unknown>): Record<string, unknown> => {
      const copy = { ...m }
      for (const k of ['key', 'minimum_chrome_version', 'background', 'host_permissions', 'browser_specific_settings']) delete copy[k]
      return copy
    }
    expect(rest(ff)).toEqual(rest(src))
    expect(ff['version']).toMatch(/^\d+\.\d+\.\d+$/)
    expect(ff['optional_permissions']).toEqual(['downloads'])
  })

  it('the add-on id never changes and is the app’s FIREFOX_ADDON_ID; no personal data in it', () => {
    expect(B.GECKO_ID).toBe(FIREFOX_ADDON_ID)
    expect(FIREFOX_ADDON_ID).toMatch(/^[a-zA-Z0-9-._]*@[a-zA-Z0-9-._]+$/)
    expect(FIREFOX_ADDON_ID.length).toBeLessThanOrEqual(80)
    expect(B.GECKO_MIN_VERSION).toBe('153.0')
    expect(B.WEB_EXT_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('refuses a Chrome manifest that is not one: Firefox keys in it, no key, a background script list', () => {
    expect(() => B.firefoxManifest({ ...chrome(), browser_specific_settings: {} })).toThrow(/browser_specific_settings/)
    const noKey = chrome()
    delete noKey['key']
    expect(() => B.firefoxManifest(noKey)).toThrow(/key/)
    expect(() => B.firefoxManifest({ ...chrome(), background: { scripts: ['background.js'] } })).toThrow(/background/)
    // The version was raised, the background's file kept its name.
    expect(() => B.firefoxManifest({ ...chrome(), version: '99.0.0' })).toThrow(/background-99\.0\.0\.js/)
    const noContent = chrome()
    delete noContent['content_scripts']
    expect(() => B.firefoxManifest(noContent)).toThrow(/content_scripts/)
    expect(() => B.firefoxManifest(null)).toThrow()
  })
})

describe('the Chrome manifest (extension/manifest.json) stays the Chromium one', () => {
  it('keeps the key that pins the id the app trusts, its service worker and minimum Chrome version', () => {
    const m = chrome()
    expect(m['background']).toEqual({ service_worker: B.chromeBackground(m['version']), type: 'module' })
    expect(m['minimum_chrome_version']).toBe('116')
    expect(m['browser_specific_settings']).toBeUndefined()
    expect(m['host_permissions']).toEqual(['<all_urls>'])
    expect(m['version']).toMatch(/^\d+\.\d+\.\d+$/)
    // the id is the first 32 hex digits of the key's SHA-256, written with a-p
    const der = Buffer.from(String(m['key']), 'base64')
    const id = [...createHash('sha256').update(der).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('')
    expect(id).toBe(EXTENSION_ID)
  })
})

describe('npm run firefox:build', () => {
  let out: string
  let built: ReturnType<BuildModule['buildFirefox']>

  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'yakala-firefox-'))
    built = B.buildFirefox({ out })
  })
  afterAll(() => rmSync(out, { recursive: true, force: true }))

  it('copies every file of extension/ but the one that only Chromium starts, and writes the generated manifest', () => {
    expect(built.files).toEqual(B.listFiles(EXT).filter((f) => f !== B.chromeBackground(chrome()['version'])))
    // with an update_url once package.json names the real repository (tests/build/firefox-update.test.ts)
    const pkg: unknown = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    expect(JSON.parse(readFileSync(join(built.srcDir, 'manifest.json'), 'utf8'))).toEqual(B.firefoxManifest(chrome(), { updateUrl: B.updateUrlOf(pkg) }))
    for (const f of built.files.filter((n) => n !== 'manifest.json')) expect(readFileSync(join(built.srcDir, f)).equals(readFileSync(join(EXT, f))), f).toBe(true)
  })

  it('zips them into yakala-firefox-<version>.xpi with manifest.json at its root', async () => {
    expect(built.xpi).toBe(join(out, `yakala-firefox-${String(chrome()['version'])}.xpi`))
    const entries = await unzip(built.xpi)
    expect([...entries.keys()].sort()).toEqual(built.files)
    expect(JSON.parse(entries.get('manifest.json')!.toString('utf8'))).toMatchObject({ browser_specific_settings: { gecko: { id: FIREFOX_ADDON_ID } } })
    expect(entries.get('lib/api.js')!.equals(readFileSync(join(EXT, 'lib', 'api.js')))).toBe(true)
    // the same files give the same bytes
    const again = B.zipFiles(built.files.map((name) => ({ name, data: readFileSync(join(built.srcDir, name)) })))
    expect(again.equals(readFileSync(built.xpi))).toBe(true)
  })

  it('never builds into the project itself', () => {
    for (const bad of [ROOT, join(ROOT, 'extension'), join(ROOT, 'extension', 'lib'), join(ROOT, 'resources', 'x'), join(ROOT, 'src')]) {
      expect(() => B.buildFirefox({ out: bad }), bad).toThrow(/refusing/)
    }
  })

  it('signing needs the owner’s addons.mozilla.org credentials and stops before anything without them', () => {
    expect(() => B.signFirefox({ root: out, env: {} })).toThrow(/AMO_JWT_ISSUER and AMO_JWT_SECRET/)
    expect(() => B.signFirefox({ root: out, env: { AMO_JWT_ISSUER: 'user:1' } })).toThrow(/AMO_JWT_SECRET/)
  })
})

describe('packaging', () => {
  it('npm scripts build and sign; web-ext is run pinned, never a dependency', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string>; dependencies?: object; devDependencies?: object }
    expect(pkg.scripts['firefox:build']).toBe('node scripts/build-firefox.mjs')
    expect(pkg.scripts['firefox:sign']).toBe('node scripts/build-firefox.mjs --sign')
    expect(pkg.scripts['firefox:update']).toBe('node scripts/build-firefox.mjs --update')
    expect(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })).not.toContain('web-ext')
    expect(readFileSync(join(ROOT, 'scripts', 'build-firefox.mjs'), 'utf8')).toMatch(/'--channel=unlisted'/)
  })

  it('the build ships the signed add-on when there is one; the .xpi files stay out of git', () => {
    const yml = readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8')
    expect(yml).toMatch(/- from: resources\/extension-firefox\r?\n\s+to: extension-firefox\r?\n\s+filter:\r?\n\s+- '\*\.xpi'/)
    const ignore = readFileSync(join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/)
    expect(ignore).toContain('resources/extension-firefox/*.xpi')
    expect(ignore).toContain('build/firefox/')
    expect(readFileSync(join(ROOT, 'resources', 'extension-firefox', 'README.md'), 'utf8')).toMatch(/npm run firefox:sign/)
  })
})
