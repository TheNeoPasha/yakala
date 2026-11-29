// Isolated launcher for the real Yakala app (Playwright's Electron driver).
//
// Every run name gets its own build, profile, download folder, screenshots and API port, so
// several people/agents can build and run the app at the same time without touching the shared
// out/ folder, the user's Downloads folder, ports 47821–47830 or the yakala:// registration.
//
//   import { buildApp, launchApp } from './lib/launch-app.mjs'
//   buildApp('ui')                                  // → .r/ui/a/o
//   const { app, win, paths, logs } = await launchApp({ name: 'ui', port: 48300 })
//   await win.screenshot({ path: join(paths.shots, 'x.png') })
//   await app.close()
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const electronExe = join(root, 'node_modules', 'electron', 'dist', 'electron.exe')

// Paths are kept deliberately short (<root>/.r/<name>/a/o/renderer/assets/…): a checkout can live
// deep in the file system, and Chromium refuses file:// loads beyond Windows' 260-character MAX_PATH.
export function runPaths(name) {
  if (!/^[a-z0-9][a-z0-9-]{0,9}$/i.test(name)) throw new Error(`bad run name (max 10 chars, a-z 0-9 -): ${name}`)
  const base = join(root, '.r', name)
  return {
    base,
    appDir: join(base, 'a'),
    outDir: join(base, 'a', 'o'),
    profile: join(base, 'p'),
    downloads: join(base, 'd'),
    shots: join(base, 's'),
    logFile: join(base, 'p', 'logs', 'yakala.log')
  }
}

/** Builds main/preload/renderer into .r/<name>/a/o (never the shared out/). */
export function buildApp(name, { quiet = true } = {}) {
  const p = runPaths(name)
  mkdirSync(p.appDir, { recursive: true })
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  writeFileSync(
    join(p.appDir, 'package.json'),
    JSON.stringify({ name: pkg.name, productName: pkg.productName, version: pkg.version, main: './o/main/index.js' }, null, 2)
  )
  execFileSync(process.execPath, [join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build', '--outDir', p.outDir], {
    cwd: root,
    stdio: quiet ? 'pipe' : 'inherit'
  })
  return p
}

/**
 * Launches the app built for `name`.
 * - fresh (default true): wipes the profile first (settings, downloads.json, logs).
 * - port: local API port for this run (keep runs on different ports; never 47821–47830 unless
 *   you are deliberately testing the browser extension against the real app).
 * - settings: extra settings written before launch (merged over downloadDir/apiPort/onboarded).
 * - onboarded (default true): false shows the first-run onboarding.
 */
export async function launchApp({ name, port = 48100, fresh = true, onboarded = true, settings = {}, env = {}, build = false } = {}) {
  const p = runPaths(name)
  if (build || !existsSync(join(p.outDir, 'main', 'index.js'))) buildApp(name)
  if (fresh) rmSync(p.profile, { recursive: true, force: true })
  for (const d of [p.profile, p.downloads, p.shots]) mkdirSync(d, { recursive: true })
  const settingsFile = join(p.profile, 'settings.json')
  if (fresh || !existsSync(settingsFile)) {
    writeFileSync(settingsFile, JSON.stringify({ downloadDir: p.downloads, apiPort: port, onboarded, ...settings }, null, 2))
  }
  const logs = []
  const app = await electron.launch({
    executablePath: electronExe,
    args: [p.appDir],
    cwd: root,
    env: { ...process.env, YAKALA_USER_DATA: p.profile, YAKALA_APP_ROOT: root, ELECTRON_ENABLE_LOGGING: '1', ...env }
  })
  app.process().stdout?.on('data', (d) => logs.push(`[main] ${d}`))
  app.process().stderr?.on('data', (d) => logs.push(`[main:err] ${d}`))
  const win = await app.firstWindow()
  win.on('console', (m) => logs.push(`[renderer:${m.type()}] ${m.text()}`))
  win.on('pageerror', (e) => logs.push(`[renderer:pageerror] ${e.message}`))
  await win.waitForLoadState('domcontentloaded')
  // The main process replays state ~700 ms after load; wait until the UI has it.
  await win.waitForFunction(() => !!window.yakala, null, { timeout: 15_000 })
  await win.waitForTimeout(1200)
  return { app, win, paths: p, logs }
}

/** Polls window.yakala.list() until every id is final (completed/failed/canceled) or the timeout hits. */
export async function waitForItems(win, ids, { timeoutMs = 10 * 60_000, onUpdate } = {}) {
  const want = new Set(ids)
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const list = await win.evaluate(() => window.yakala.list())
    const mine = list.filter((x) => want.has(x.id))
    onUpdate?.(mine)
    if (mine.length === want.size && mine.every((x) => ['completed', 'failed', 'canceled'].includes(x.status))) return mine
    if (Date.now() > deadline) throw new Error(`timeout waiting for ${[...want].join(', ')}`)
    await win.waitForTimeout(1000)
  }
}

/** ffprobe summary of a media file (streams + format), using the bundled ffprobe. */
export function ffprobe(file) {
  const out = execFileSync(join(root, 'resources', 'bin', 'ffprobe.exe'), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], {
    encoding: 'utf8'
  })
  return JSON.parse(out)
}
