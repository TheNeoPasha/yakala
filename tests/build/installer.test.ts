/**
 * What goes into the installer (electron-builder.yml), asked of electron-builder's own functions: everything the app
 * runs, and nothing of the site, its pictures or the MCP bundle, which are built next to it. Nothing is packed here;
 * the functions copy small stand-ins and the app's real packages into a temporary folder.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = resolve(__dirname, '..', '..')
const builder = createRequire(join(root, 'node_modules', 'app-builder-lib', 'package.json'))
const { getConfig, validateConfiguration } = builder('./out/util/config/config')
const { copyFiles, getFileMatchers, getMainFileMatchers, getNodeModuleFileMatcher } = builder('./out/fileMatcher')
const { computeFileSets, computeNodeModuleFileSets, copyAppFiles } = builder('./out/util/appFileCopier')
const { Platform } = builder('./out/core')
const { PM } = builder('./out/node-module-collector')
const { TmpDir } = builder('temp-file')

const tmp = mkdtempSync(join(tmpdir(), 'yakala-kurulum-'))
const temporary = new TmpDir('yakala-kurulum')
afterAll(async () => {
  await temporary.cleanup()
  rmSync(tmp, { recursive: true, force: true })
})

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).replaceAll('\\', '/'))
    .sort()

/**
 * The steps of electron-builder that copy files, for the project in `dir` with our configuration. `to` is the folder
 * of Yakala.exe; what becomes app.asar stays a folder, resources\app. `pm`: how it finds the packages. Its usual way
 * asks npm, which does not see through a node_modules that is a link, as in a second checkout.
 */
async function steps(dir: string, to: string, pm: string = PM.TRAVERSAL) {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const config = await getConfig(dir, join(root, 'electron-builder.yml'), null)
  const info = {
    projectDir: dir,
    appDir: dir,
    buildResourcesDir: config.directories.buildResources,
    config,
    debugLogger: { isEnabled: false },
    cancellationToken: { cancelled: false },
    tempDirManager: temporary,
    appInfo: {},
    originalMetadata: pkg,
    nodePackageName: pkg.name,
    getWorkspaceRoot: async () => dir,
    getPackageManager: async () => pm
  }
  const packager = { info, config, platform: Platform.WINDOWS }
  const app = join(to, 'resources', 'app')
  const outDir = join(dir, config.directories.output)
  const same = (text: string): string => text
  const copy = async (sets: unknown[]): Promise<void> => {
    for (const set of sets) await copyAppFiles(set, info, null)
  }
  const copyExtra = (name: string, where: string): Promise<void> =>
    copyFiles(getFileMatchers(config, name, where, { macroExpander: same, customBuildOptions: config.win, globalOutDir: outDir, defaultSrc: dir }))
  return {
    config,
    own: async () => copy(await computeFileSets(getMainFileMatchers(dir, app, same, config.win, packager, outDir, false), null, packager, false)),
    packages: async () => copy(await computeNodeModuleFileSets(packager, getNodeModuleFileMatcher(dir, app, same, config.win, info))),
    extra: async () => {
      await copyExtra('extraResources', join(to, 'resources'))
      await copyExtra('extraFiles', to)
    }
  }
}

describe('the installer', () => {
  /** Where each file of the project lies next to Yakala.exe. */
  const TAKEN: Record<string, string> = {
    'package.json': 'resources/app/package.json',
    'out/main/index.js': 'resources/app/out/main/index.js',
    'out/main/chunks/part.js': 'resources/app/out/main/chunks/part.js',
    'out/preload/index.js': 'resources/app/out/preload/index.js',
    'out/renderer/index.html': 'resources/app/out/renderer/index.html',
    'out/renderer/assets/inter.woff2': 'resources/app/out/renderer/assets/inter.woff2',
    'node_modules/needed/package.json': 'resources/app/node_modules/needed/package.json',
    'node_modules/needed/index.js': 'resources/app/node_modules/needed/index.js',
    'mcp/yakala-mcp.mjs': 'resources/mcp/yakala-mcp.mjs',
    'extension/manifest.json': 'resources/extension/manifest.json',
    'extension/_locales/tr/messages.json': 'resources/extension/_locales/tr/messages.json',
    'resources/extension-firefox/yakala-firefox.xpi': 'resources/extension-firefox/yakala-firefox.xpi',
    'resources/bin/yt-dlp.exe': 'resources/bin/yt-dlp.exe',
    'resources/plugins/yakala/yt_dlp_plugins/postprocessor/yakala.py': 'resources/plugins/yakala/yt_dlp_plugins/postprocessor/yakala.py',
    'resources/icon.png': 'resources/icon.png',
    'resources/tray.png': 'resources/tray.png',
    'resources/tray@2x.png': 'resources/tray@2x.png',
    'resources/licenses/NOTICES.txt': 'licenses/NOTICES.txt'
  }
  const LEFT = [
    // what npm run web, site, site:pictures and mcpb build, and whatever comes next
    'out/web/index.html',
    'out/site/index.html',
    'out/site/demo/assets/demo.js',
    'out/site/img/film-tr.webp',
    'out/pictures/index.html',
    'out/mcpb/Yakala.mcpb',
    'out/mcpb/server.json',
    'out/new/index.js',
    'out/main/index.js.map',
    'out/renderer/assets/index.js.map',
    // the sources
    'src/main/index.ts',
    'site/page.mjs',
    'site/og-tr.png',
    'site/img/pencere-tr-dark.webp',
    'mcpb/server/index.mjs',
    'scripts/build-site.mjs',
    'tests/build/installer.test.ts',
    'docs/ARCHITECTURE.md',
    'README.md',
    'update-keys.json',
    'package-lock.json',
    'electron-builder.yml',
    '.github/workflows/site.yml',
    'build/icon.png',
    'resources/licenses/versions.json',
    'resources/extension-firefox/README.md',
    'resources/plugins/yakala/yt_dlp_plugins/postprocessor/__pycache__/yakala.cpython-314.pyc',
    'node_modules/needed/index.js.map',
    'node_modules/only-to-build/package.json',
    'node_modules/only-to-build/index.js',
    // what is private, and what other commands leave
    'keys/update-release-key.pem',
    'Paketler/Yayin/Yakala-Setup.exe',
    'dist/Yakala-Setup-9.9.9.exe',
    'dist/win-unpacked/Yakala.exe',
    'test-output/site-build/index.html'
  ]
  const project = join(tmp, 'project')
  const put = (file: string, text: string): void => {
    mkdirSync(dirname(join(project, file)), { recursive: true })
    writeFileSync(join(project, file), text)
  }

  beforeAll(() => {
    for (const file of [...Object.keys(TAKEN), ...LEFT]) put(file, file)
    put('package.json', JSON.stringify({ name: 'yakala', version: '9.9.9', dependencies: { needed: '1.0.0' }, devDependencies: { 'only-to-build': '1.0.0' } }))
    for (const name of ['needed', 'only-to-build']) put(`node_modules/${name}/package.json`, JSON.stringify({ name, version: '1.0.0' }))
  })

  it('has what the app runs, and nothing else', async () => {
    const to = join(tmp, 'installed')
    const { own, packages, extra } = await steps(project, to)
    await own()
    await packages()
    await extra()
    expect(files(to)).toEqual(Object.values(TAKEN).sort())
  })

  it('has every package that the app does not carry in its own code, whole enough to be loaded', async () => {
    const to = join(tmp, 'packages')
    await (await steps(root, to)).packages()
    const app = join(to, 'resources', 'app')
    const names = Object.keys((JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: object }).dependencies)
    expect(names.length).toBeGreaterThan(0)
    // As out/main/index.js does it, from a folder that has nothing but these files.
    writeFileSync(join(app, 'load.cjs'), `console.log(${JSON.stringify(names)}.map((n) => [n, Object.keys(require(n)).length > 0].join(' ')).join('\\n'))`)
    const said = execFileSync(process.execPath, [join(app, 'load.cjs')], { encoding: 'utf8', windowsHide: true, env: { ...process.env, NODE_PATH: '' } })
    expect(said.trim().split('\n')).toEqual(names.map((n) => `${n} true`))
  })

  it('is not made when one of them is missing', async () => {
    put('package.json', JSON.stringify({ name: 'yakala', version: '9.9.9', dependencies: { needed: '1.0.0', gone: '1.0.0' } }))
    const { packages } = await steps(project, join(tmp, 'never'), PM.NPM)
    await expect(packages()).rejects.toThrow(/could not be resolved[\s\S]*- gone@/)
  })

  it('has a configuration that electron-builder understands', async () => {
    const { config } = await steps(root, join(tmp, 'never'))
    await validateConfiguration(config, { isEnabled: false })
  })
})
