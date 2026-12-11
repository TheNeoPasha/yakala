/**
 * Makes Yakala's bridge as one file, and its entry for the official MCP registry (docs/specs/site.md §7):
 *
 *   Yakala.mcpb   an MCP Bundle: the bridge in a file that AI apps such as Claude Desktop install with one click.
 *                 It belongs to the release, next to the installer (scripts/make-release.mjs makes it there).
 *   server.json   the registry's entry. It names the bundle of this very release and its SHA-256, so it is made
 *                 from the release's tag and never committed. Nothing is submitted before the bundle was tried in
 *                 a real AI app: what the registry has once can neither be changed nor taken back.
 *
 *   npm run mcpb               → both in out/mcpb/
 *
 * The same files give the same bundle, byte for byte: fixed dates, fixed order (zipFiles in build-firefox.mjs).
 * Formats: manifest 0.3 (github.com/modelcontextprotocol/mcpb, MANIFEST.md) and server.json 2025-12-11
 * (static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json).
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BRIDGE_VERSION, createBridge } from '../mcp/yakala-mcp.mjs'
import { zipFiles } from './build-firefox.mjs'
import { addressesOf, MCPB_ASSET } from './lib/site.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** GitHub's number for the repository: the registry uses it to notice a repository that was deleted and made anew. */
const REPOSITORY_ID = { 'https://github.com/TheNeoPasha/yakala': '1476561537' }

/**
 * The bundle's texts. English is the manifest's own language; Turkish goes into mcpb-resources/tr-TR.json. Like the
 * bridge (HOME_URL) they name the repository, which is there for sure: a bundle stays installed for years.
 */
const TEXT = {
  en: {
    description: 'Download videos with the Yakala app on this Windows computer.',
    long: (repo) =>
      'Connects your AI app to **Yakala**, a free, open-source video downloader for Windows. Ask it to download a video: Yakala saves it as the site has it, without compressing it again, and your AI app gets the path of the finished file.\n\n' +
      `**Yakala has to be installed on this computer.** Get it at ${repo} . Without it the tools only say where to find it.\n\n` +
      'If you connected this app in Yakala already (Settings › Connections › AI apps), you do not need this bundle: it would be the same connection twice.\n\n' +
      'Only download content you have the right to use. DRM-protected services are not supported.',
    tools: {
      download: 'Downloads the whole video or a part of it, or only the audio, from one web page and returns the path of the file.',
      status: 'Progress and result of the downloads asked for through this connection.',
      info: 'Title, length, chapters and available qualities of a page, without downloading.'
    }
  },
  tr: {
    description: 'Videoları bu Windows bilgisayarındaki Yakala ile indirir.',
    long: (repo) =>
      'Yapay zekâ uygulamanı, Windows için ücretsiz ve açık kaynak bir video indirici olan **Yakala**’ya bağlar. Uygulamandan bir video indirmesini iste. Yakala videoyu sitedeki hâliyle, yeniden sıkıştırmadan kaydeder ve biten dosyanın yolunu uygulamana verir.\n\n' +
      `**Yakala’nın bu bilgisayarda kurulu olması gerekir.** Buradan indirebilirsin: ${repo} . Yakala yoksa araçlar yalnızca onu nereden indireceğini söyler.\n\n` +
      'Bu uygulamayı Yakala’da bağladıysan (Ayarlar › Bağlantılar › Yapay zekâ bağlantısı) bu pakete ihtiyacın yok. Aynı bağlantı iki kez kurulmuş olur.\n\n' +
      'Yalnızca kullanma hakkın olan içeriği indir. DRM korumalı servisler desteklenmez.',
    tools: {
      download: 'Bir sayfadaki videonun tamamını ya da bir kısmını, istersen yalnızca sesini indirir ve dosyanın yolunu verir.',
      status: 'Bu bağlantıyla istenen indirmelerin durumu ve sonucu.',
      info: 'İndirmeden sayfadaki videonun başlığı, süresi, bölümleri ve kaliteleri.'
    }
  }
}

/** The bridge's own list of tools, asked the way a client asks. */
function bridgeTools() {
  let tools
  createBridge({ send: (m) => (tools = m.result.tools) }).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  return tools
}

/** @returns {object} manifest.json of the bundle */
export function bundleManifest(pkg) {
  const { repo } = addressesOf(pkg)
  return {
    manifest_version: '0.3',
    name: 'yakala',
    display_name: 'Yakala',
    version: pkg.version,
    description: TEXT.en.description,
    long_description: TEXT.en.long(repo),
    author: { name: 'The Yakala Authors', url: repo },
    repository: { type: 'git', url: `${repo}.git` },
    homepage: repo,
    documentation: `${repo}/blob/main/README.en.md#ai-apps-mcp`,
    support: `${repo}/issues`,
    icon: 'icon.png',
    server: { type: 'node', entry_point: 'server/index.mjs', mcp_config: { command: 'node', args: ['${__dirname}/server/index.mjs'], env: {} } },
    tools: bridgeTools().map(({ name }) => ({ name, description: TEXT.en.tools[name] })),
    keywords: ['video', 'download', 'downloader', 'audio', 'yt-dlp', 'windows'],
    license: 'GPL-3.0-or-later',
    localization: { resources: 'mcpb-resources/${locale}.json', default_locale: 'en-US' },
    compatibility: { platforms: ['win32'], runtimes: { node: '>=20.0.0' } }
  }
}

/** @returns {Buffer} Yakala.mcpb */
export function makeBundle(pkg) {
  const { repo } = addressesOf(pkg)
  const json = (o) => Buffer.from(`${JSON.stringify(o, null, 2)}\n`)
  const manifest = bundleManifest(pkg)
  const turkish = {
    description: TEXT.tr.description,
    long_description: TEXT.tr.long(repo),
    tools: manifest.tools.map(({ name }) => ({ name, description: TEXT.tr.tools[name] }))
  }
  return zipFiles([
    { name: 'manifest.json', data: json(manifest) },
    { name: 'icon.png', data: readFileSync(join(root, 'resources', 'icon.png')) },
    { name: 'LICENSE', data: readFileSync(join(root, 'LICENSE')) },
    { name: 'mcpb-resources/tr-TR.json', data: json(turkish) },
    { name: 'server/index.mjs', data: readFileSync(join(root, 'mcpb', 'server', 'index.mjs')) },
    { name: 'server/yakala-mcp.mjs', data: readFileSync(join(root, 'mcp', 'yakala-mcp.mjs')) }
  ])
}

/** @returns {object} server.json for the registry, for the bundle `bytes` of the release v<version> */
export function registryEntry(pkg, bytes) {
  const { repo, account, name, site, mcpName } = addressesOf(pkg)
  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json',
    // GitHub's spelling of the account, letter for letter: the registry compares it with the signed-in user's.
    name: mcpName,
    title: 'Yakala',
    // At most 100 characters.
    description: 'Download videos with the free Yakala app for Windows (must be installed). Returns the file path.',
    repository: { url: repo, source: 'github', ...(REPOSITORY_ID[repo] ? { id: REPOSITORY_ID[repo] } : {}), subfolder: 'mcp' },
    // The site: the entry is submitted after the release, when the site is up (docs/specs/site.md §7).
    websiteUrl: `${site}en/`,
    icons: [{ src: `https://raw.githubusercontent.com/${account}/${name}/v${pkg.version}/resources/icon.png`, mimeType: 'image/png', sizes: ['512x512'] }],
    version: pkg.version,
    packages: [
      {
        registryType: 'mcpb',
        identifier: `${repo}/releases/download/v${pkg.version}/${MCPB_ASSET}`,
        version: pkg.version,
        fileSha256: createHash('sha256').update(bytes).digest('hex'),
        transport: { type: 'stdio' }
      }
    ],
    _meta: { 'io.modelcontextprotocol.registry/publisher-provided': { bridgeVersion: BRIDGE_VERSION } }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const out = join(root, 'out', 'mcpb')
  mkdirSync(out, { recursive: true })
  const bytes = makeBundle(pkg)
  writeFileSync(join(out, MCPB_ASSET), bytes)
  writeFileSync(join(out, 'server.json'), `${JSON.stringify(registryEntry(pkg, bytes), null, 2)}\n`)
  console.log(`[mcpb] out\\mcpb: ${MCPB_ASSET} (${Math.round(bytes.length / 1024)} KB, bridge ${BRIDGE_VERSION}) and server.json for v${pkg.version}`)
}
