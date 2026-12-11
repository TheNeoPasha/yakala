/**
 * Updates of the self-distributed Firefox add-on (scripts/build-firefox.mjs). The manifest names an
 * update_url only once package.json names the project's real GitHub repository, and signing refuses
 * without one. `npm run firefox:update` adds a signed version and its release asset to
 * resources/extension-firefox/updates.json. Stand-in projects in temporary folders: nothing is
 * signed, uploaded or fetched.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { FIREFOX_ADDON_FILE, FIREFOX_ADDON_ID, SOURCE_PUBLISHED, SOURCE_URL } from '../../src/shared/constants'

interface UpdateEntry {
  version: string
  update_link: string
  update_hash: string
  applications: { gecko: { strict_min_version?: string } }
}
interface UpdateList {
  addons: Record<string, { updates: UpdateEntry[] }>
}
interface BuildModule {
  GECKO_MIN_VERSION: string
  DATA_COLLECTION: { required: string[]; optional: string[] }
  UPDATES_FILE: string
  publishedRepository(pkg: unknown): string | null
  updateUrlOf(pkg: unknown): string | null
  chromeBackground(version: unknown): string
  firefoxManifest(m: unknown, o?: { updateUrl?: string | null }): Record<string, unknown>
  zipFiles(entries: Array<{ name: string; data: Buffer }>): Buffer
  buildFirefox(o?: { root?: string; out?: string }): { srcDir: string; manifest: Record<string, unknown> }
  signFirefox(o?: { root?: string; env?: Record<string, string | undefined> }): unknown
  addUpdate(o?: { root?: string; tag?: string }): Promise<{ version: string; link: string; file: string; added: boolean }>
}

const ROOT = resolve(__dirname, '../..')
/** A stand-in account: the project's real one is not known yet. */
const REPO = 'https://github.com/ornek/yakala'
const UPDATES = 'https://raw.githubusercontent.com/ornek/yakala/main/resources/extension-firefox/updates.json'
const STAND_IN = { type: 'git', url: `git+${REPO}.git` }
const PLACEHOLDER = { type: 'git', url: 'git+https://github.com/OWNER/yakala.git' }

let B: BuildModule
const temps: string[] = []

beforeAll(async () => {
  B = (await import('../../scripts/build-firefox.mjs' as string)) as BuildModule
})
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** extension/manifest.json, also as that of another version (which has another name for the background's file). */
function chromeManifest(version?: string): Record<string, unknown> {
  const m = JSON.parse(readFileSync(join(ROOT, 'extension', 'manifest.json'), 'utf8')) as Record<string, unknown>
  return version ? { ...m, version, background: { service_worker: B.chromeBackground(version), type: 'module' } } : m
}
const geckoOf = (m: Record<string, unknown>): Record<string, unknown> => (m['browser_specific_settings'] as { gecko: Record<string, unknown> }).gecko
const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A stand-in project folder with this package.json. */
function project(repository: unknown, version = '1.0.6'): string {
  const dir = mkdtempSync(join(tmpdir(), 'yakala-ff-update-'))
  temps.push(dir)
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'yakala', version, repository }))
  return dir
}

/** A zip shaped like a Mozilla-signed add-on (its META-INF/ files) with the generated manifest. */
function signedXpi(o: { version?: string; id?: string; updateUrl?: string | null; signed?: boolean; build?: string } = {}): Buffer {
  const manifest = B.firefoxManifest(chromeManifest(o.version ?? '1.1.0'), { updateUrl: o.updateUrl === undefined ? UPDATES : o.updateUrl })
  if (o.id) geckoOf(manifest)['id'] = o.id
  const entries = [
    { name: 'background.js', data: Buffer.from(`// ${o.build ?? 'first build'}\n`) },
    { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) }
  ]
  if (o.signed !== false) entries.push({ name: 'META-INF/cose.sig', data: Buffer.from('stand-in') }, { name: 'META-INF/mozilla.rsa', data: Buffer.from('stand-in') })
  return B.zipFiles(entries)
}

/** Puts the file where `npm run firefox:sign` leaves the signed add-on. */
function putSigned(root: string, data: Buffer): void {
  const dir = join(root, 'resources', 'extension-firefox')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, FIREFOX_ADDON_FILE), data)
}

const readList = (root: string): UpdateList => JSON.parse(readFileSync(join(root, B.UPDATES_FILE), 'utf8')) as UpdateList
const linkFor = (tag: string): string => `${REPO}/releases/download/${tag}/${FIREFOX_ADDON_FILE}`

describe('update_url', () => {
  it('is updates.json on the main branch of the repository in package.json, never for the OWNER placeholder', () => {
    expect(B.publishedRepository({ repository: STAND_IN })).toBe(REPO)
    expect(B.updateUrlOf({ repository: STAND_IN })).toBe(UPDATES)
    expect(B.updateUrlOf({ repository: REPO })).toBe(UPDATES)
    expect(B.updateUrlOf({ repository: { url: `${REPO}.git` } })).toBe(UPDATES)
    expect(B.publishedRepository({ repository: PLACEHOLDER })).toBeNull()
    expect(B.updateUrlOf({ repository: PLACEHOLDER })).toBeNull()
    for (const pkg of [null, {}, { repository: 'https://gitlab.com/ornek/yakala' }, { repository: { url: 'git+https://example.com/ornek/yakala.git' } }, { repository: `${REPO}/tree/main` }]) {
      expect(B.updateUrlOf(pkg), JSON.stringify(pkg)).toBeNull()
    }
  })

  it('the project’s own address decides as the app does (SOURCE_PUBLISHED)', () => {
    const pkg: unknown = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    expect(B.publishedRepository(pkg)).toBe(SOURCE_PUBLISHED ? SOURCE_URL : null)
    const raw = SOURCE_URL.replace('https://github.com/', 'https://raw.githubusercontent.com/')
    expect(B.updateUrlOf(pkg)).toBe(SOURCE_PUBLISHED ? `${raw}/main/${B.UPDATES_FILE}` : null)
  })

  it('goes into gecko next to the id; only an https address', () => {
    expect(geckoOf(B.firefoxManifest(chromeManifest(), { updateUrl: UPDATES }))).toEqual({
      id: FIREFOX_ADDON_ID,
      strict_min_version: B.GECKO_MIN_VERSION,
      update_url: UPDATES,
      data_collection_permissions: B.DATA_COLLECTION
    })
    expect(B.firefoxManifest(chromeManifest(), { updateUrl: null })).toEqual(B.firefoxManifest(chromeManifest()))
    for (const bad of ['http://example.com/updates.json', 'updates.json', 'https://']) {
      expect(() => B.firefoxManifest(chromeManifest(), { updateUrl: bad }), bad).toThrow(/https/)
    }
  })

  it('npm run firefox:build writes it once package.json names the repository', () => {
    for (const [repository, expected] of [
      [STAND_IN, UPDATES],
      [PLACEHOLDER, undefined]
    ] as const) {
      const root = project(repository)
      mkdirSync(join(root, 'extension'))
      writeFileSync(join(root, 'extension', 'manifest.json'), JSON.stringify(chromeManifest()))
      writeFileSync(join(root, 'extension', 'background.js'), '// stand-in\n')
      writeFileSync(join(root, 'extension', B.chromeBackground(chromeManifest()['version'])), "import './background.js'\n")
      const { srcDir, manifest } = B.buildFirefox({ root })
      expect(geckoOf(manifest)['update_url']).toBe(expected)
      expect(geckoOf(JSON.parse(readFileSync(join(srcDir, 'manifest.json'), 'utf8')) as Record<string, unknown>)['update_url']).toBe(expected)
    }
  })

  it('signing refuses without the real repository, before it builds or runs web-ext', () => {
    // No extension/ here: should the check be missing, the build stops before web-ext could run.
    const root = project(PLACEHOLDER)
    expect(() => B.signFirefox({ root, env: { AMO_JWT_ISSUER: 'user:0', AMO_JWT_SECRET: 'stand-in' } })).toThrow(/package\.json "repository".*update_url/)
    expect(existsSync(join(root, 'build'))).toBe(false)
  })
})

describe('npm run firefox:update', () => {
  it('adds the signed version: its release asset, SHA-256 and minimum Firefox version', async () => {
    const root = project(STAND_IN, '1.0.6')
    const xpi = signedXpi({ version: '1.1.0' })
    putSigned(root, xpi)
    expect(await B.addUpdate({ root })).toEqual({ version: '1.1.0', link: linkFor('v1.0.6'), file: join(root, B.UPDATES_FILE), added: true })
    expect(readList(root)).toEqual({
      addons: {
        [FIREFOX_ADDON_ID]: {
          updates: [{ version: '1.1.0', update_link: linkFor('v1.0.6'), update_hash: `sha256:${sha256(xpi)}`, applications: { gecko: { strict_min_version: B.GECKO_MIN_VERSION } } }]
        }
      }
    })
  })

  it('the same file again changes nothing; another file under a listed version is refused', async () => {
    const root = project(STAND_IN, '1.0.6')
    putSigned(root, signedXpi({ version: '1.1.0' }))
    await B.addUpdate({ root })
    const before = readFileSync(join(root, B.UPDATES_FILE), 'utf8')
    expect(await B.addUpdate({ root, tag: 'v1.0.7' })).toMatchObject({ version: '1.1.0', link: linkFor('v1.0.6'), added: false })
    putSigned(root, signedXpi({ version: '1.1.0', build: 'rebuilt' }))
    await expect(B.addUpdate({ root })).rejects.toThrow(/already lists 1\.1\.0/)
    expect(readFileSync(join(root, B.UPDATES_FILE), 'utf8')).toBe(before)
  })

  it('a newer version goes after the earlier ones, under the tag given; the rest of the list stays', async () => {
    const root = project(STAND_IN, '1.0.6')
    mkdirSync(join(root, 'resources', 'extension-firefox'), { recursive: true })
    const old = { version: '1.0.9', update_link: linkFor('v1.0.4') }
    writeFileSync(join(root, B.UPDATES_FILE), JSON.stringify({ addons: { [FIREFOX_ADDON_ID]: { updates: [old] }, 'other@example': { updates: [] } } }))
    const next = signedXpi({ version: '1.1.1', build: 'second build' })
    putSigned(root, next)
    expect(await B.addUpdate({ root, tag: 'v1.0.7' })).toMatchObject({ version: '1.1.1', link: linkFor('v1.0.7'), added: true })
    const list = readList(root)
    expect(list.addons['other@example']).toEqual({ updates: [] })
    expect(list.addons[FIREFOX_ADDON_ID]!.updates).toEqual([
      old,
      { version: '1.1.1', update_link: linkFor('v1.0.7'), update_hash: `sha256:${sha256(next)}`, applications: { gecko: { strict_min_version: B.GECKO_MIN_VERSION } } }
    ])
  })

  it('refuses what Firefox could not use, and then writes nothing', async () => {
    const refusals: Array<{ what: string; repository?: unknown; xpi?: Buffer | null; tag?: string; list?: string; error: RegExp }> = [
      { what: 'the OWNER placeholder', repository: PLACEHOLDER, error: /OWNER/ },
      { what: 'no signed file yet', xpi: null, error: /firefox:sign/ },
      { what: 'an unsigned file', xpi: signedXpi({ signed: false }), error: /no signature/ },
      { what: 'another add-on', xpi: signedXpi({ id: 'other@example' }), error: new RegExp(escapeRe(FIREFOX_ADDON_ID)) },
      { what: 'a file without update_url', xpi: signedXpi({ updateUrl: null }), error: /no address/ },
      { what: 'a file with another update_url', xpi: signedXpi({ updateUrl: 'https://example.com/updates.json' }), error: /example\.com/ },
      { what: 'a tag that is no tag', tag: 'v1.0.6/../x', error: /not a release tag/ },
      { what: 'a list that is no update list', list: '{"updates":[]}\n', error: /"addons"/ }
    ]
    for (const r of refusals) {
      const root = project(r.repository ?? STAND_IN)
      if (r.xpi !== null) putSigned(root, r.xpi ?? signedXpi())
      if (r.list) writeFileSync(join(root, B.UPDATES_FILE), r.list)
      await expect(B.addUpdate({ root, tag: r.tag }), r.what).rejects.toThrow(r.error)
      if (r.list) expect(readFileSync(join(root, B.UPDATES_FILE), 'utf8'), r.what).toBe(r.list)
      else expect(existsSync(join(root, B.UPDATES_FILE)), r.what).toBe(false)
    }
  })
})

describe('resources/extension-firefox', () => {
  const file = join(ROOT, 'resources', 'extension-firefox', 'updates.json')

  it('README.md walks through the update steps; the list stays in git', () => {
    const readme = readFileSync(join(ROOT, 'resources', 'extension-firefox', 'README.md'), 'utf8')
    for (const s of ['npm run firefox:sign', 'npm run firefox:update', 'update_url', 'https://raw.githubusercontent.com/<hesap>/<depo>/main/resources/extension-firefox/updates.json', `https://github.com/<hesap>/<depo>/releases/download/v<sürüm>/${FIREFOX_ADDON_FILE}`]) {
      expect(readme).toContain(s)
    }
    const ignore = readFileSync(join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/)
    for (const line of ['resources/extension-firefox/', 'resources/extension-firefox/*', '*.json']) expect(ignore).not.toContain(line)
  })

  it.skipIf(!existsSync(file))('updates.json, once there, lists only this add-on, each version once, linked to the project’s releases', () => {
    const list = JSON.parse(readFileSync(file, 'utf8')) as UpdateList
    expect(Object.keys(list.addons)).toEqual([FIREFOX_ADDON_ID])
    const updates = list.addons[FIREFOX_ADDON_ID]!.updates
    expect(new Set(updates.map((u) => u.version)).size).toBe(updates.length)
    for (const u of updates) {
      expect(u.version).toMatch(/^\d+(\.\d+){0,3}$/)
      expect(u.update_link).toMatch(new RegExp(`^${escapeRe(SOURCE_URL)}/releases/download/[\\w.+-]+/${escapeRe(FIREFOX_ADDON_FILE)}$`))
      expect(u.update_hash).toMatch(/^sha256:[0-9a-f]{64}$/)
    }
  })
})
