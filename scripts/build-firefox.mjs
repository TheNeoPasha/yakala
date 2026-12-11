/**
 * The Firefox version of the browser extension, made from extension/ (the very same files: the
 * JavaScript detects the browser at run time, only the manifest differs, and that one is generated
 * here; never edit a Firefox manifest by hand):
 *
 *   npm run firefox:build   build/firefox/src (the add-on's files) and
 *                           build/firefox/yakala-firefox-<version>.xpi (unsigned: loads in
 *                           about:debugging, or where signatures are not required)
 *   npm run firefox:sign    the same, then Mozilla signs it for self-distribution (web-ext, the
 *                           "unlisted" channel) and the signed file goes to
 *                           resources/extension-firefox/yakala-firefox.xpi, which builds ship
 *   npm run firefox:update  adds that signed file to resources/extension-firefox/updates.json as
 *                           the asset of the GitHub release v<app version> (or the tag after --)
 *
 * A self-distributed add-on finds new versions only through the update_url of the installed
 * version. The manifest gets one (updates.json on the repository's main branch) once package.json
 * names the project's real GitHub repository; signing refuses without it.
 *
 * Signing needs the owner's addons.mozilla.org API credentials in the environment, AMO_JWT_ISSUER
 * and AMO_JWT_SECRET (resources/extension-firefox/README.md). They reach web-ext through its
 * environment (WEB_EXT_API_KEY / WEB_EXT_API_SECRET), never on a command line.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'
import yauzl from 'yauzl'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Fixed for good: Mozilla signs under it, and updates, settings and pairings depend on it (FIREFOX_ADDON_ID). */
export const GECKO_ID = 'yakala@yakala-project'
/**
 * 128 brings world MAIN and match_origin_as_fallback, 140 the data collection consent, 148
 * Location.ancestorOrigins, and 153 lets content scripts set adoptedStyleSheets (the in-page UI).
 */
export const GECKO_MIN_VERSION = '153.0'
/**
 * What the add-on hands to Yakala, a program outside the browser (Mozilla counts that as collected):
 * page and video addresses and titles (browsing activity), the page's cookies and media requests
 * (website content); the browser's own downloads only when the hand-off is switched on (optional).
 */
export const DATA_COLLECTION = { required: ['browsingActivity', 'websiteContent'], optional: ['websiteActivity'] }
/** Pinned: `npx --yes web-ext@<version>` runs exactly this one (not a dependency of the project). */
export const WEB_EXT_VERSION = '10.8.0'
/** Yakala's own address without a port: Firefox match patterns with a port never match. */
const LOOPBACK = 'http://127.0.0.1/*'
/** Chrome-only keys: Firefox warns about them (it takes the id from gecko.id). */
const CHROME_ONLY = ['key', 'minimum_chrome_version']
/** Keys only the generated Firefox manifest has. */
const FIREFOX_ONLY = ['browser_specific_settings']
const REQUIRED = ['manifest_version', 'name', 'version', 'background', 'permissions', 'host_permissions', 'content_scripts', 'action']
/** The signed add-on as builds ship it (FIREFOX_ADDON_FILE in src/shared/constants.ts). */
const XPI_NAME = 'yakala-firefox.xpi'
const SIGNED_XPI = `resources/extension-firefox/${XPI_NAME}`
/** The signed versions Firefox reads through update_url. In git, never in the installer. */
export const UPDATES_FILE = 'resources/extension-firefox/updates.json'
const UPDATES_BRANCH = 'main'

const readPackage = (root) => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

/**
 * https://github.com/<account>/<name> from package.json "repository"; null while that is no GitHub
 * address or its account is still the OWNER placeholder.
 */
export function publishedRepository(pkg) {
  const repo = pkg && pkg.repository
  const url = typeof repo === 'string' ? repo : repo && typeof repo.url === 'string' ? repo.url : ''
  const m = /^(?:git\+)?https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(url)
  return m && m[1] !== 'OWNER' ? `https://github.com/${m[1]}/${m[2]}` : null
}

/** The update_url: updates.json on the repository's main branch; null without a published repository. */
export function updateUrlOf(pkg) {
  const repo = publishedRepository(pkg)
  return repo ? `${repo.replace('https://github.com/', 'https://raw.githubusercontent.com/')}/${UPDATES_BRANCH}/${UPDATES_FILE}` : null
}

/** What Chromium starts as the background: a new file name with every version (the file itself says why). */
export const chromeBackground = (version) => `background-${version}.js`

/**
 * The Firefox manifest for extension/manifest.json; throws when that one is not what it should be.
 * `updateUrl`: where the installed add-on looks for new versions (updateUrlOf), if anywhere.
 */
export function firefoxManifest(chrome, { updateUrl = null } = {}) {
  if (!chrome || typeof chrome !== 'object' || Array.isArray(chrome)) throw new Error('extension/manifest.json: not a JSON object')
  for (const k of REQUIRED) if (!(k in chrome)) throw new Error(`extension/manifest.json: "${k}" is missing`)
  if (chrome.manifest_version !== 3) throw new Error('extension/manifest.json: manifest_version 3 expected')
  for (const k of FIREFOX_ONLY) if (k in chrome) throw new Error(`extension/manifest.json: "${k}" belongs in the generated Firefox manifest only`)
  const background = chromeBackground(chrome.version)
  if (!chrome.background || chrome.background.service_worker !== background || 'scripts' in chrome.background) {
    throw new Error(`extension/manifest.json: background must be { service_worker: "${background}" }, and the file has to be called so: with every version a new name (Chromium before 121 refuses background.scripts)`)
  }
  if (typeof chrome.key !== 'string' || !chrome.key) throw new Error('extension/manifest.json: the "key" that pins the extension id is missing')
  if (updateUrl !== null && !/^https:\/\/\S+$/.test(String(updateUrl))) throw new Error(`update_url must be an https address: ${updateUrl}`)
  const out = structuredClone(chrome)
  for (const k of CHROME_ONLY) delete out[k]
  // An event page in Firefox, the same ES module.
  out.background = { scripts: ['background.js'], type: 'module' }
  out.host_permissions = [...new Set([...(chrome.host_permissions || []), LOOPBACK])]
  const gecko = { id: GECKO_ID, strict_min_version: GECKO_MIN_VERSION }
  if (updateUrl) gecko.update_url = updateUrl
  gecko.data_collection_permissions = structuredClone(DATA_COLLECTION)
  out.browser_specific_settings = { gecko }
  return out
}

/** The files below `dir` as forward-slash paths, sorted (the same files always give the same archive). */
export function listFiles(dir, base = dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) out.push(...listFiles(p, base))
    else if (st.isFile()) out.push(relative(base, p).split(sep).join('/'))
  }
  return out.sort()
}

// 2026-01-01 00:00 as an MS-DOS date and time: fixed, so a rebuild of the same files is byte for byte the same.
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1
const DOS_TIME = 0

/** A plain zip (deflate, UTF-8 names), which is what an .xpi is. */
export function zipFiles(entries) {
  const parts = []
  const central = []
  let offset = 0
  for (const { name, data } of entries) {
    const fileName = Buffer.from(name, 'utf8')
    const packed = deflateRawSync(data, { level: 9 })
    const deflate = packed.length < data.length
    const body = deflate ? packed : data
    const crc = crc32(data) >>> 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed to extract
    local.writeUInt16LE(0x0800, 6) // UTF-8 names
    local.writeUInt16LE(deflate ? 8 : 0, 8)
    local.writeUInt16LE(DOS_TIME, 10)
    local.writeUInt16LE(DOS_DATE, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(fileName.length, 26)
    local.writeUInt16LE(0, 28)
    parts.push(local, fileName, body)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4) // version made by
    entry.writeUInt16LE(20, 6) // version needed to extract
    entry.writeUInt16LE(0x0800, 8)
    entry.writeUInt16LE(deflate ? 8 : 0, 10)
    entry.writeUInt16LE(DOS_TIME, 12)
    entry.writeUInt16LE(DOS_DATE, 14)
    entry.writeUInt32LE(crc, 16)
    entry.writeUInt32LE(body.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(fileName.length, 28)
    // extra length, comment length, disk, internal and external attributes: all 0
    entry.writeUInt32LE(offset, 42)
    central.push(entry, fileName)
    offset += local.length + fileName.length + body.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, directory, end])
}

/** The build folder is emptied first: it must be one of its own, never the project or the extension. */
function checkOutDir(root, out) {
  const r = resolve(root)
  const o = resolve(out)
  const inside = (a, b) => a === b || a.startsWith(b + sep)
  if (inside(r, o) || inside(o, resolve(r, 'extension')) || inside(o, resolve(r, 'resources')) || inside(o, resolve(r, 'src'))) {
    throw new Error(`refusing to build into ${o}`)
  }
}

/** extension/ → <out>/src with the Firefox manifest, and <out>/yakala-firefox-<version>.xpi (unsigned). */
export function buildFirefox({ root = ROOT, out = join(root, 'build', 'firefox') } = {}) {
  checkOutDir(root, out)
  const extDir = join(root, 'extension')
  const manifest = firefoxManifest(JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8')), { updateUrl: updateUrlOf(readPackage(root)) })
  const srcDir = join(out, 'src')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(srcDir, { recursive: true })
  cpSync(extDir, srcDir, { recursive: true })
  rmSync(join(srcDir, chromeBackground(manifest.version)))
  writeFileSync(join(srcDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  const files = listFiles(srcDir)
  const xpi = join(out, `yakala-firefox-${manifest.version}.xpi`)
  writeFileSync(xpi, zipFiles(files.map((name) => ({ name, data: readFileSync(join(srcDir, name)) }))))
  return { srcDir, xpi, manifest, files }
}

/**
 * web-ext through npm's own npx (no shell, so paths with spaces stay whole); a plain `npx` when this
 * does not run under npm.
 */
function webExt(args, env) {
  const npmCli = env.npm_execpath
  const npxCli = npmCli ? join(dirname(npmCli), 'npx-cli.js') : ''
  const full = ['--yes', `web-ext@${WEB_EXT_VERSION}`, ...args]
  if (npxCli && existsSync(npxCli)) return spawnSync(process.execPath, [npxCli, ...full], { stdio: 'inherit', env })
  const quote = (a) => (/^[\w@./:=\\-]+$/.test(a) ? a : `"${a}"`)
  return spawnSync(['npx', ...full].map(quote).join(' '), { stdio: 'inherit', env, shell: true })
}

/** The newest .xpi web-ext left in `dir`. */
function newestXpi(dir) {
  const xpis = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.xpi')).map((n) => join(dir, n)) : []
  xpis.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return xpis[0]
}

/** Builds, has Mozilla sign it (unlisted) and puts the signed file where builds ship it from. */
export function signFirefox({ root = ROOT, env = process.env } = {}) {
  const issuer = env.AMO_JWT_ISSUER
  const secret = env.AMO_JWT_SECRET
  if (!issuer || !secret) {
    throw new Error('Signing needs the addons.mozilla.org API credentials in AMO_JWT_ISSUER and AMO_JWT_SECRET (see resources/extension-firefox/README.md).')
  }
  // Firefox keeps using the update_url of the installed version: one signed without it never updates.
  if (!updateUrlOf(readPackage(root))) {
    throw new Error('Signing needs the project\'s GitHub address in package.json "repository" (not the OWNER placeholder): the signed add-on looks for updates only at the update_url it carries (see resources/extension-firefox/README.md).')
  }
  const out = join(root, 'build', 'firefox')
  const { srcDir, manifest } = buildFirefox({ root, out })
  const signedDir = join(out, 'signed')
  mkdirSync(signedDir, { recursive: true })
  const r = webExt(['sign', '--channel=unlisted', `--source-dir=${srcDir}`, `--artifacts-dir=${signedDir}`], {
    ...env,
    WEB_EXT_API_KEY: issuer,
    WEB_EXT_API_SECRET: secret
  })
  if (r.error) throw r.error
  if (r.status !== 0) throw new Error(`web-ext sign ended with exit code ${r.status}`)
  const signed = newestXpi(signedDir)
  if (!signed) throw new Error(`web-ext left no signed .xpi in ${signedDir}`)
  // A signed add-on carries Mozilla's signature files.
  if (!readFileSync(signed).includes(Buffer.from('META-INF/'))) throw new Error(`${signed} has no signature (META-INF)`)
  const target = join(root, SIGNED_XPI)
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(signed, target)
  return { signed: target, version: manifest.version }
}

/** The entry names of an .xpi in memory and its manifest.json (null when it has none). */
function readXpi(buffer) {
  return new Promise((done, fail) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return fail(err || new Error('not a zip file'))
      const names = []
      let manifest = null
      zip.on('error', fail)
      zip.on('end', () => done({ names, manifest }))
      zip.on('entry', (entry) => {
        names.push(entry.fileName)
        if (entry.fileName !== 'manifest.json') return zip.readEntry()
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return fail(e || new Error('manifest.json cannot be read'))
          const chunks = []
          stream.on('data', (c) => chunks.push(c))
          stream.on('error', fail)
          stream.on('end', () => {
            try {
              manifest = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''))
            } catch {
              return fail(new Error('manifest.json is not JSON'))
            }
            zip.readEntry()
          })
        })
      })
      zip.readEntry()
    })
  })
}

/**
 * Adds the signed add-on (resources/extension-firefox/yakala-firefox.xpi) to updates.json, linked
 * as the asset of the GitHub release `tag` (default v<package.json version>), with its SHA-256 and
 * minimum Firefox version. Version, id and update_url come from the signed file itself. The same
 * file again changes nothing; another file under a listed version is refused.
 */
export async function addUpdate({ root = ROOT, tag } = {}) {
  const pkg = readPackage(root)
  const repo = publishedRepository(pkg)
  if (!repo) throw new Error('package.json "repository" is not the project\'s GitHub address yet (OWNER): there is no release to link to.')
  const release = tag === undefined ? `v${pkg.version}` : tag
  if (typeof release !== 'string' || !/^[\w.+-]+$/.test(release)) throw new Error(`not a release tag: ${release}`)
  const file = join(root, SIGNED_XPI)
  if (!existsSync(file)) throw new Error(`${SIGNED_XPI} is missing: sign the add-on first (npm run firefox:sign)`)
  const data = readFileSync(file)
  const { names, manifest } = await readXpi(data)
  if (!names.some((n) => n.startsWith('META-INF/'))) throw new Error(`${SIGNED_XPI} has no signature (META-INF): sign it with npm run firefox:sign`)
  const gecko = manifest && manifest.browser_specific_settings && manifest.browser_specific_settings.gecko
  if (!gecko || gecko.id !== GECKO_ID) throw new Error(`${SIGNED_XPI} is not the add-on ${GECKO_ID}`)
  const expected = updateUrlOf(pkg)
  if (gecko.update_url !== expected) {
    throw new Error(`${SIGNED_XPI} looks for updates at ${gecko.update_url || 'no address'}, not at ${expected}: sign it again (npm run firefox:sign)`)
  }
  const version = manifest.version
  if (typeof version !== 'string' || !/^\d+(\.\d+){0,3}$/.test(version)) throw new Error(`${SIGNED_XPI}: no usable version`)
  const entry = {
    version,
    update_link: `${repo}/releases/download/${release}/${XPI_NAME}`,
    update_hash: `sha256:${createHash('sha256').update(data).digest('hex')}`,
    applications: { gecko: { strict_min_version: gecko.strict_min_version } }
  }
  const listFile = join(root, UPDATES_FILE)
  const list = existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8').replace(/^\uFEFF/, '')) : { addons: {} }
  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v)
  if (!isObject(list) || !isObject(list.addons)) throw new Error(`${UPDATES_FILE}: no "addons" object`)
  const own = list.addons[GECKO_ID] || (list.addons[GECKO_ID] = { updates: [] })
  if (!isObject(own) || !Array.isArray(own.updates)) throw new Error(`${UPDATES_FILE}: "updates" of ${GECKO_ID} is not a list`)
  const listed = own.updates.find((u) => isObject(u) && u.version === version)
  if (listed) {
    if (listed.update_hash === entry.update_hash) return { version, link: listed.update_link, file: listFile, added: false }
    throw new Error(`${UPDATES_FILE} already lists ${version} with another file: raise the version in extension/manifest.json and sign again`)
  }
  own.updates.push(entry)
  mkdirSync(dirname(listFile), { recursive: true })
  writeFileSync(listFile, `${JSON.stringify(list, null, 2)}\n`)
  return { version, link: entry.update_link, file: listFile, added: true }
}

const isMain = !!process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url
if (isMain) {
  try {
    const args = process.argv.slice(2)
    if (args.includes('--sign')) {
      const { signed, version } = signFirefox()
      console.log(`Signed Firefox add-on ${version}: ${relative(ROOT, signed)}`)
    } else if (args.includes('--update')) {
      const { version, link, added } = await addUpdate({ tag: args.find((a) => !a.startsWith('--')) })
      if (added) console.log(`Firefox add-on ${version} added to ${UPDATES_FILE}: ${link}\nCommit it to the ${UPDATES_BRANCH} branch once that release has ${XPI_NAME}.`)
      else console.log(`${UPDATES_FILE} already lists Firefox add-on ${version}: ${link}`)
    } else {
      const { xpi, srcDir, manifest } = buildFirefox()
      console.log(`Firefox add-on ${manifest.version}: ${relative(ROOT, srcDir)} and ${relative(ROOT, xpi)} (unsigned)`)
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e))
    process.exit(1)
  }
}
