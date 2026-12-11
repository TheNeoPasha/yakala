// Yakala updates itself, in the real app: a development build with its own profile, port and folders
// (scripts/lib/launch-app.mjs), a release server on this computer, a throw-away key, and a stand-in for the
// installer that only writes down how it was started. Nothing is installed, and the installed Yakala, its
// data and its ports are never touched. Windows only; takes about a minute. Usage:
//   node scripts/smoke-update.mjs [--name update] [--port 48777] [--no-build]
// It shows what no test under plain Node can: Chromium's network, the shortcut, Explorer, the end of the
// app, and that the started program belongs to the desktop and not to whoever runs this script.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { buildApp, electronExe, launchApp, root, runPaths } from './lib/launch-app.mjs'
import { newKey, payloadOf, publicEntry, signPayload } from './lib/update-manifest.mjs'

const args = process.argv.slice(2)
const one = (flag, dflt) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : dflt)
const name = one('--name', 'update')
const port = Number(one('--port', '48777'))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const check = (what, ok, extra) => {
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || extra === undefined ? '' : `  ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`}`)
}
async function until(fn, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(150)) {
    const v = await fn()
    if (v) return v
  }
  return undefined
}

const paths = runPaths(name)
if (!args.includes('--no-build')) buildApp(name)
const setVersion = (version) => {
  const file = join(paths.appDir, 'package.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), version }))
}

/* ---------------- the stand-in for the installer, made by the C# compiler that every Windows has ---------------- */
const work = join(paths.base, 'w')
mkdirSync(work, { recursive: true })
writeFileSync(
  join(work, 'StandIn.cs'),
  `using System; using System.IO; using System.Threading;
static class StandIn {
  static int Main(string[] args) {
    string dir = Path.GetDirectoryName(System.Reflection.Assembly.GetExecutingAssembly().Location);
    File.WriteAllText(Path.Combine(dir, "started.txt"), string.Join(" | ", args) + "\\n" + (Environment.GetEnvironmentVariable("YAKALA_SMOKE") ?? "not a child of this script"));
    Thread.Sleep(8000);
    return 0;
  }
}`
)
const csc = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
if (!existsSync(csc)) {
  console.error(`needs ${csc}`)
  process.exit(1)
}
execFileSync(csc, ['/nologo', '/target:winexe', `/out:${join(work, 'StandIn.exe')}`, join(work, 'StandIn.cs')], { windowsHide: true })

/* ---------------- the release ---------------- */
const exe = Buffer.concat([readFileSync(join(work, 'StandIn.exe')), randomBytes(3_000_000)])
const key = newKey()
const film = randomBytes(24 * 1024 * 1024)
let slow = true
const hits = []
const server = createServer(async (q, s) => {
  hits.push({ url: q.url, headers: q.headers })
  const to = (location) => s.writeHead(302, { location }).end()
  if (q.url === '/releases/latest/download/yakala-update.json') return to('/releases/download/v9.9.9/yakala-update.json')
  if (q.url === '/releases/download/v9.9.9/yakala-update.json') return s.end(manifest)
  if (q.url === '/releases/download/v9.9.9/Yakala-Setup-9.9.9.exe') return to('/cdn/installer?token=1')
  if (q.url.startsWith('/cdn/')) return s.writeHead(200, { 'content-length': exe.length }).end(exe)
  if (q.url !== '/film.mp4') return s.writeHead(404).end()
  const range = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range ?? '')
  const from = range ? Number(range[1]) : 0
  const last = range && range[2] ? Number(range[2]) : film.length - 1
  s.writeHead(range ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', etag: '"film"', 'content-length': last - from + 1, ...(range ? { 'content-range': `bytes ${from}-${last}/${film.length}` } : {}) })
  if (q.method === 'HEAD') return s.end()
  for (let at = from; at <= last && !s.destroyed; at += 65_536) {
    s.write(film.subarray(at, Math.min(at + 65_536, last + 1)))
    if (slow) await wait(120)
  }
  s.end()
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`
const appId = /\bAPP_ID = '([^']+)'/.exec(readFileSync(new URL('../src/shared/constants.ts', import.meta.url), 'utf8'))[1]
const manifest = signPayload(
  payloadOf({
    appId,
    version: '9.9.9',
    notes: { version: '9.9.9', date: '2026-12-20', windows: '10.0.10240', tr: ['Deneme sürümü.'], en: ['A test version.'] },
    repository: base,
    installer: { size: exe.length, sha256: createHash('sha256').update(exe).digest('hex') },
    unpacked: 5_000_000
  }),
  [key]
)
const env = { YAKALA_SMOKE: 'a child of this script', YAKALA_UPDATE_TEST: JSON.stringify({ url: `${base}/releases/latest/download/yakala-update.json`, keys: [publicEntry(key, 'release')] }) }
const start = (fresh) => launchApp({ name, port, fresh, env, settings: { language: 'tr', autoUpdateEngine: false, clipboardWatch: false } })
const updates = join(paths.profile, 'updates')
const note = () => JSON.parse(readFileSync(join(paths.profile, 'update.json'), 'utf8'))

/* ---------------- 1.0.5 runs, and finds 9.9.9 ---------------- */
setVersion('1.0.5')
let { app, win } = await start(true)
let s = await win.evaluate(() => window.yakala.checkAppUpdate())
await win.locator('[data-update-banner]').getByText('Yakala 9.9.9 çıktı').waitFor({ timeout: 5000 })
await win.screenshot({ path: join(paths.shots, 'update-1-offer.png') })
check('"Güncellemeleri denetle" finds 9.9.9, and the window says so', s.installed.version === '1.0.5' && s.offer?.version === '9.9.9', s)
check('nothing was downloaded', !hits.some((h) => h.url.includes('Setup')))
check('the request is the same for everybody', hits.every((h) => h.headers['user-agent'] === 'Yakala' && h.headers['accept-language'] === '*' && !h.headers.cookie), hits[0]?.headers)

const [item] = await win.evaluate((url) => window.yakala.add([{ url, kind: 'file', qualityId: 'file', title: 'film', filename: 'film', source: 'app' }]), `${base}/film.mp4`)
const mine = () => win.evaluate((id) => window.yakala.list().then((l) => l.find((i) => i.id === id)), item.id)
check('a download runs', !!(await until(async () => ((await mine())?.progress.downloadedBytes ?? 0) > 2_000_000)))
s = await win.evaluate(() => window.yakala.startAppUpdate('idle'))
check('"İndirmeler bitince güncelle": fetched, checked, waits for the download', s.phase === 'waiting' && s.installAt === undefined && existsSync(join(updates, 'Yakala-Setup-9.9.9.exe')), s)

/* ---------------- "Şimdi güncelle", and somebody presses "Çıkış" as well ---------------- */
const ended = new Promise((r) => app.process().once('exit', r))
const clicked = Date.now()
win.evaluate(() => void window.yakala.startAppUpdate('now')).catch(() => undefined) // the window goes while this is answered
await win.locator('[data-update-installing]').waitFor({ timeout: 5000 })
await win.screenshot({ path: join(paths.shots, 'update-2-closing.png') }).catch(() => undefined)
await app.evaluate(({ app: a }) => a.quit()).catch(() => undefined)
const code = await Promise.race([ended, wait(60_000).then(() => 'still running')])
check(`Yakala closed by itself, ${((Date.now() - clicked) / 1000).toFixed(1)} s after the click`, code === 0, String(code))
const started = await until(() => existsSync(join(updates, 'started.txt')) && readFileSync(join(updates, 'started.txt'), 'utf8'))
check('the installer was started, with --updated and nothing else', started?.split('\n')[0] === '--updated', started)
check('by the desktop, not by Yakala: it knows nothing of this script’s environment', started?.split('\n')[1] === 'not a child of this script', started)
check('the note for the next start is on the disk', note().pending?.from === '1.0.5' && note().pending.to === '9.9.9' && Math.abs(Date.now() - note().pending.at) < 30_000 && note().resume?.[0] === item.id, note())
// Somebody does not want to wait and clicks on Yakala while the installer is at work: a notification, nothing else.
const again = spawn(electronExe, [paths.appDir], { cwd: root, env: { ...process.env, ...env, YAKALA_USER_DATA: paths.profile, YAKALA_APP_ROOT: root }, stdio: 'ignore' })
const clickedAgain = Date.now()
const went = await Promise.race([new Promise((r) => again.once('exit', r)), wait(6000).then(() => 'still running')])
if (went === 'still running') again.kill()
const stayed = (Date.now() - clickedAgain) / 1000
check(`a click on Yakala meanwhile: it is gone after ${stayed.toFixed(1)} s (3 at most, and what Windows needs to start it), and the note stays`, went === 0 && stayed < 4.5 && note().pending?.to === '9.9.9', String(went))
await wait(8000) // until the stand-in is over

/* ---------------- what the installer would have started ---------------- */
setVersion('9.9.9')
slow = false
;({ app, win } = await start(false))
check('9.9.9 says once that it is installed', await win.getByText('Yakala 9.9.9 kuruldu').isVisible())
await win.screenshot({ path: join(paths.shots, 'update-3-after.png') })
s = await win.evaluate(() => window.yakala.getAppUpdate())
check('nothing is on offer any more', s.installed.version === '9.9.9' && !s.offer && !s.news && !s.problem, s)
const over = await until(async () => ['completed', 'failed'].includes((await mine())?.status) && (await mine()))
check('the paused download went on by itself and is whole', over?.status === 'completed' && readFileSync(over.filePath).equals(film), over?.status)
check('…from where it was', hits.some((h) => h.url === '/film.mp4' && /^bytes=[1-9]/.test(h.headers.range ?? '')))
await app.close()

server.closeAllConnections()
server.close()
console.log(failed ? `${failed} FAILED (log: ${paths.logFile})` : `all well; screenshots in ${paths.shots}`)
process.exit(failed ? 1 : 0)
