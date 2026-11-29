// Smoke test of the PACKAGED app (dist/win-unpacked/Yakala.exe) in an isolated profile:
// checks the engine finds its bundled binaries under resources/bin, probes and downloads a video.
//   npx electron-builder --win --dir && node scripts/smoke-packaged.mjs [--download <url>[#quality]]
import { _electron as electron } from 'playwright'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { root, waitForItems, ffprobe } from './lib/launch-app.mjs'

const args = process.argv.slice(2)
const dl = args[args.indexOf('--download') + 1] && args.includes('--download') ? args[args.indexOf('--download') + 1] : 'https://www.youtube.com/watch?v=jNQXAC9IVRw#compat-best'
const base = join(root, '.r', 'pkg')
const profile = join(base, 'p')
const downloads = join(base, 'd')
const shots = join(base, 's')
rmSync(base, { recursive: true, force: true })
for (const d of [profile, downloads, shots]) mkdirSync(d, { recursive: true })
writeFileSync(join(profile, 'settings.json'), JSON.stringify({ downloadDir: downloads, apiPort: 48950, onboarded: true }))

const t0 = Date.now()
const app = await electron.launch({
  executablePath: join(root, 'dist', 'win-unpacked', 'Yakala.exe'),
  env: { ...process.env, YAKALA_USER_DATA: profile }
})
const win = await app.firstWindow()
await win.waitForLoadState('domcontentloaded')
await win.waitForFunction(() => !!window.yakala, null, { timeout: 20_000 })
console.log(`window ready in ${Date.now() - t0} ms`)
await win.waitForTimeout(1500)
const info = await win.evaluate(() => window.yakala.getAppInfo())
console.log('appInfo', JSON.stringify({ version: info.version, isPackaged: info.isPackaged, apiPort: info.apiPort, extensionPath: info.extensionPath }))
let engine = await win.evaluate(() => window.yakala.getEngineStatus())
for (let i = 0; i < 30 && engine.state !== 'ready' && engine.state !== 'error'; i++) {
  await win.waitForTimeout(1000)
  engine = await win.evaluate(() => window.yakala.getEngineStatus())
}
console.log('engine', engine.state, JSON.stringify(engine.components.map((c) => `${c.name}:${c.ok ? c.version : 'MISSING'}:${c.source}`)), JSON.stringify(engine.jsRuntime))
await win.screenshot({ path: join(shots, '01-packaged.png') })

const [url, qualityId] = dl.split('#')
const items = await win.evaluate((r) => window.yakala.add([r]), qualityId ? { url, qualityId, source: 'app' } : { url, source: 'app' })
const [it] = await waitForItems(win, [items[0].id], { timeoutMs: 5 * 60_000 })
console.log('result', JSON.stringify({ status: it.status, filePath: it.filePath, qualityLabel: it.qualityLabel, qualityDetail: it.qualityDetail, error: it.error }))
if (it.filePath) {
  const p = ffprobe(it.filePath)
  console.log('streams', JSON.stringify(p.streams.map((s) => `${s.codec_type}:${s.codec_name}${s.width ? ` ${s.width}x${s.height}` : ''}${s.disposition?.attached_pic ? ' (attached_pic)' : ''}`)))
}
await win.screenshot({ path: join(shots, '02-packaged-done.png') })
await app.close()
