// Builds the app and the Windows installer (dist/Yakala-Setup-<version>.exe).
//   node scripts/dist.mjs           → NSIS installer for a release (npm run dist)
//   node scripts/dist.mjs --local   → NSIS installer to test on this computer (npm run dist:local)
//   node scripts/dist.mjs --dir     → unpacked app only (dist/win-unpacked)
//
// A release names the address of its source code: the uninstall entry links to it and the licence
// notes give it. So a release is refused while package.json still has the OWNER placeholder of that
// address. A local test build may have it; its uninstall entry then carries no address at all.
//
// NSIS (makensis) cannot open files past Windows' 260-character MAX_PATH. When the project lives
// deep in the file system, electron-builder is started through the 8.3 short path of the project
// root, so its NSIS templates (node_modules/app-builder-lib/templates/…) get short paths too.
//
// dist/build.json says which commit the installer was built from: npm run paket packs it only with the
// source of that commit, and signs no other one.
import { execFileSync, execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildStamp, gitIn } from './lib/source-archive.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const unpackedOnly = process.argv.includes('--dir')
const local = process.argv.includes('--local')

/** package.json's source address still has the OWNER placeholder (src/shared/constants.ts SOURCE_URL). */
function placeholderSource(pkg) {
  return [pkg.homepage, pkg.repository?.url ?? pkg.repository, pkg.bugs?.url ?? pkg.bugs].some((u) => /github\.com[/:]OWNER\//i.test(String(u ?? '')))
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const placeholder = placeholderSource(pkg)
if (placeholder && !local && !unpackedOnly) {
  console.error(
    '[dist] the source address in package.json still has the OWNER placeholder, and a release must say where its source is. ' +
      'Put the GitHub account in place of OWNER in package.json, src/shared/constants.ts and extension/lib/project.js (tests/build/project.test.ts checks that they agree). ' +
      'To make an installer only for testing on this computer, run `npm run dist:local`.'
  )
  process.exit(1)
}

/** An installer without an update key can never update itself: everyone who installs it is stuck with it. A fork may want that ({"updates": "off"}). */
function noUpdateKey() {
  try {
    const u = JSON.parse(readFileSync(join(root, 'update-keys.json'), 'utf8'))
    return u.updates !== 'off' && !(Array.isArray(u.keys) && u.keys.length)
  } catch {
    return true
  }
}
if (noUpdateKey() && !local && !unpackedOnly) {
  console.error(
    '[dist] update-keys.json has no key, so this installer could never update itself. Make the keys once with `npm run update:key` ' +
      '(GELISTIRME.md, "Güncelleme imzası"), or write "updates": "off" into update-keys.json if that is what you want.'
  )
  process.exit(1)
}

// The installer bundles exactly the engines in engines.lock.json: check every file (no network).
try {
  execFileSync(process.execPath, [join(root, 'scripts', 'fetch-binaries.mjs'), '--verify'], { cwd: root, stdio: 'inherit' })
} catch {
  console.error('[dist] resources/bin does not match engines.lock.json: run `npm run fetch-bin` first (the installer bundles yt-dlp, ffmpeg and deno).')
  process.exit(1)
}

function shortPath(p) {
  if (process.platform !== 'win32' || p.length < 120) return p
  try {
    const out = execSync(`for %I in ("${p}") do @echo %~sI`, { encoding: 'utf8', shell: 'cmd.exe' }).trim()
    return out && out.length < p.length && existsSync(out) ? out : p
  } catch {
    return p
  }
}

// The installer ships the licence texts of the bundled engines and npm packages (GPL-3.0 §4/§6 for
// yt-dlp's Windows build and FFmpeg). Refreshes resources/licenses; downloads only when an engine changed.
console.log('[dist] licences…')
execFileSync(process.execPath, [join(root, 'scripts', 'collect-licenses.mjs')], { cwd: root, stdio: 'inherit' })

const stampFile = join(root, 'dist', 'build.json')
const stamp = () => JSON.stringify(buildStamp(gitIn(root), pkg.version))
rmSync(stampFile, { force: true })
const before = stamp()

console.log('[dist] building main, preload and renderer…')
execFileSync(process.execPath, [join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build'], { cwd: root, stdio: 'inherit' })

const dir = shortPath(root)
if (dir !== root) console.log(`[dist] long project path; packaging via ${dir}`)
// --publish never: a build never uploads anything, even with GH_TOKEN set in CI (publish: null too).
const args = [...(unpackedOnly ? ['--win', '--dir'] : ['--win', 'nsis']), '--publish', 'never']
// The uninstall entry's links (HelpLink, URLInfoAbout, URLUpdateInfo, Readme) come from package.json's
// homepage: a local test build with the placeholder leaves them out.
if (local && placeholder && !unpackedOnly) args.push('-c.extraMetadata.homepage=null')
execFileSync(process.execPath, [join(dir, 'node_modules', 'electron-builder', 'cli.js'), ...args, '--projectDir', dir], { cwd: dir, stdio: 'inherit' })
if (!unpackedOnly && !local) {
  mkdirSync(dirname(stampFile), { recursive: true })
  if (stamp() === before) writeFileSync(stampFile, `${before}\n`)
  else console.warn('[dist] the checkout changed during the build: `npm run paket` will ask for another one')
}
console.log(unpackedOnly ? '[dist] done: dist/win-unpacked' : local ? '[dist] done: dist/Yakala-Setup-*.exe, for testing on this computer only' : '[dist] done: dist/Yakala-Setup-*.exe')
