/**
 * Lays out exactly what a GitHub release gets, in Paketler\Yayin (npm run yayin, after npm run paket):
 *
 *   Yakala-Setup.exe                         the installer under the name that never changes, so that
 *                                            …/releases/latest/download/Yakala-Setup.exe is always the newest one
 *   yakala-update.json                       the signed file from which installed Yakalas learn of the release
 *   Yakala-Setup-<version>.exe               the installer under the name that file gives
 *   Yakala-<version>-Kurulum.zip             the share package
 *   Yakala-<version>-Bilesen-Kaynaklari.zip  the sources of the bundled components
 *   Yakala.mcpb                              the bridge for AI apps as an MCP Bundle
 *   yakala-firefox.xpi                       the signed Firefox add-on, when there is one
 *   SHA256SUMS.txt                           the SHA-256 of each of them, as `sha256sum` writes it; only this script writes it
 *
 * The whole folder is uploaded. So nothing is copied that is not on this list (the maintainer's private backup,
 * …-OZEL-YEDEK.zip, lies next to the packages), and a release that is not complete or is put together from files of
 * two versions is refused. Then there is no folder at all.
 */
import { createHash } from 'node:crypto'
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { json } from 'node:stream/consumers'
import { fileURLToPath, pathToFileURL } from 'node:url'
import yauzl from 'yauzl'
import { addressesOf, INSTALLER_ASSET, MCPB_ASSET, SUMS_ASSET } from './lib/site.mjs'
import { gitIn, sourceTreeProblem } from './lib/source-archive.mjs'
import { fileDigest, MANIFEST_FILE, signersOf } from './lib/update-manifest.mjs'
import { makeBundle } from './make-mcpb.mjs'
import { updateKeys, updatesOff } from './update-manifest.mjs'

const FIREFOX_ASSET = 'yakala-firefox.xpi'

async function sha256(stream) {
  const hash = createHash('sha256')
  for await (const chunk of stream) hash.update(chunk)
  return hash.digest('hex')
}

/** What `read` makes of one file inside a zip; undefined when the zip does not have it. */
async function inZip(file, name, read) {
  let zip
  try {
    zip = await yauzl.openPromise(file, { lazyEntries: true, autoClose: false })
    for await (const entry of zip.eachEntry()) if (entry.fileName === name) return await read(await zip.openReadStreamPromise(entry))
    return undefined
  } catch (e) {
    throw new Error(`${basename(file)} cannot be read: ${e.message}`)
  } finally {
    zip?.close()
  }
}

/** Installed Yakalas take the installer only when the signed file names exactly the one that is uploaded. */
function signedProblem(raw, { keys, version, url, installer }) {
  if (!keys.length) return 'update-keys.json has no keys: run `npm run update:key` first (GELISTIRME.md, "Güncelleme imzası")'
  let said
  try {
    if (signersOf(raw, keys).length) said = JSON.parse(Buffer.from(JSON.parse(raw.toString('utf8')).payload, 'base64').toString('utf8'))
  } catch {
    // Not a file of ours: the same answer.
  }
  if (!said) return `${MANIFEST_FILE} is not signed with a key of update-keys.json: run \`npm run update:sign\` again`
  if (said.version !== version) return `${MANIFEST_FILE} is for ${said.version}, package.json says ${version}: run \`npm run paket\` again`
  if (said.installer?.url !== url) return `${MANIFEST_FILE} leads to ${said.installer?.url}, the release will have ${url}: run \`npm run update:sign\` again`
  if (said.installer.size !== installer.size || said.installer.sha256 !== installer.sha256) {
    return `${MANIFEST_FILE} was signed for another Yakala-Setup-${version}.exe: run \`npm run update:sign\` again`
  }
  return null
}

/** @returns {Promise<{ dir: string, files: string[] }>} */
export async function makeRelease({ root, pkg, git = gitIn(root) }) {
  const { version } = pkg
  const packages = join(root, 'Paketler')
  const dir = join(packages, 'Yayin')
  const discard = () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  const refuse = (problem) => {
    if (problem) throw new Error(problem)
  }
  // Before anything is looked at: when this release is refused, the folder of the last one must not be there to be uploaded.
  discard()

  // The packages were made from the tag, the bundle is made from this folder: both must be the same files.
  refuse(sourceTreeProblem(git, version))

  const installerName = `Yakala-Setup-${version}.exe`
  const installerFile = join(packages, installerName)
  const share = `Yakala-${version}-Kurulum.zip`
  const components = `Yakala-${version}-Bilesen-Kaynaklari.zip`
  const addon = join(root, 'resources', 'extension-firefox', FIREFOX_ASSET)
  // A fork may say that its Yakala does not update itself ({"updates": "off"}).
  const updates = !updatesOff(root)
  /** The names in the release, and what each file is a copy of. */
  const copies = new Map([
    [INSTALLER_ASSET, installerFile],
    [share, join(packages, share)],
    [components, join(packages, components)],
    ...(updates ? [[installerName, installerFile], [MANIFEST_FILE, join(packages, MANIFEST_FILE)]] : []),
    ...(existsSync(addon) ? [[FIREFOX_ASSET, addon]] : [])
  ])
  for (const from of copies.values()) {
    if (!existsSync(from)) refuse(`${relative(root, from)} not found: run \`npm run ${from.endsWith(MANIFEST_FILE) ? 'update:sign' : 'paket'}\` first`)
  }

  const installer = await fileDigest(installerFile)
  if (updates) {
    const url = `${addressesOf(pkg).repo}/releases/download/v${version}/${installerName}`
    refuse(signedProblem(readFileSync(copies.get(MANIFEST_FILE)), { keys: updateKeys(root), version, url, installer }))
  }
  if ((await inZip(copies.get(share), installerName, sha256)) !== installer.sha256) refuse(`${share} has another ${installerName} than Paketler: run \`npm run paket\` again`)
  if (copies.has(FIREFOX_ASSET)) {
    const signed = (await inZip(addon, 'manifest.json', json))?.version
    const now = JSON.parse(readFileSync(join(root, 'extension', 'manifest.json'), 'utf8')).version
    if (signed !== now) refuse(`${FIREFOX_ASSET} is version ${signed}, extension/manifest.json says ${now}: run \`npm run firefox:sign\`, then \`npm run dist\` and \`npm run paket\` again`)
  }

  try {
    mkdirSync(dir, { recursive: true })
    // Copies, not second names of the same files: the next `npm run paket` writes into its own, and these must stay what the list says.
    for (const [name, from] of copies) copyFileSync(from, join(dir, name), constants.COPYFILE_FICLONE)
    writeFileSync(join(dir, MCPB_ASSET), makeBundle(pkg))
    const files = [...copies.keys(), MCPB_ASSET].sort()
    const lines = []
    for (const name of files) lines.push(`${(await fileDigest(join(dir, name))).sha256}  ${name}\n`)
    if (!lines.includes(`${installer.sha256}  ${INSTALLER_ASSET}\n`)) refuse(`${INSTALLER_ASSET} was not copied intact`)
    writeFileSync(join(dir, SUMS_ASSET), lines.join(''))
    return { dir, files: [...files, SUMS_ASSET] }
  } catch (e) {
    discard()
    throw e
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  try {
    const { dir, files } = await makeRelease({ root, pkg })
    console.log(`[yayin] ${dir}`)
    for (const f of files) console.log(`  ${f}`)
    console.log(`[yayin] upload all of them to a draft release v${pkg.version}, then publish it (GELISTIRME.md, "Yeni sürüm çıkarmak")`)
  } catch (e) {
    console.error(`[yayin] ${e instanceof Error ? e.message : String(e)}`)
    process.exit(1)
  }
}
