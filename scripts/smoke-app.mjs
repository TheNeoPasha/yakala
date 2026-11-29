// Smoke test of the real app in an isolated run (see scripts/lib/launch-app.mjs). Usage:
//   node scripts/smoke-app.mjs [--name smoke] [--port 48900] [--build] [--onboarding]
//                              [--probe <url>]... [--download <url>[#qualityId]]...
// Screenshots and downloads land in .r/<name>/ (s = shots, d = downloads, p = profile).
import { join } from 'node:path'
import { launchApp, waitForItems } from './lib/launch-app.mjs'

const args = process.argv.slice(2)
const all = (flag) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]] : []))
const one = (flag, dflt) => all(flag)[0] ?? dflt

const name = one('--name', 'smoke')
const { app, win, paths, logs } = await launchApp({
  name,
  port: Number(one('--port', '48900')),
  build: args.includes('--build'),
  onboarded: !args.includes('--onboarding')
})
const shot = (file) => win.screenshot({ path: join(paths.shots, file) })
await shot('01-start.png')

console.log('engine', JSON.stringify(await win.evaluate(() => window.yakala.getEngineStatus())).slice(0, 600))

for (const probeUrl of all('--probe')) {
  const t0 = Date.now()
  const res = await win.evaluate((u) => window.yakala.probe({ url: u }), probeUrl)
  const brief =
    res.type === 'video'
      ? { type: res.type, title: res.info.title, qualities: res.info.qualities.map((q) => `${q.id}=${q.label} ${q.detail ?? ''} ${q.ext}${q.recommended ? ' *' : ''}`) }
      : res
  console.log(`probe ${probeUrl} (${Date.now() - t0} ms)`, JSON.stringify(brief).slice(0, 3000))
}

const downloads = all('--download').map((s) => {
  const [url, qualityId] = s.split('#')
  return qualityId ? { url, qualityId, source: 'app' } : { url, source: 'app' }
})
if (downloads.length) {
  const t0 = Date.now()
  const items = await win.evaluate((reqs) => window.yakala.add(reqs), downloads)
  let shotTaken = false
  const last = new Map()
  const done = await waitForItems(
    win,
    items.map((i) => i.id),
    {
      onUpdate: (mine) => {
        for (const it of mine) {
          const line = `${it.status} ${it.progress?.percent?.toFixed?.(1) ?? '-'}% ${it.qualityLabel ?? ''} ${it.qualityDetail ?? ''} ${it.title}`
          if (line !== last.get(it.id)) console.log(`item[${it.id.slice(0, 6)}]`, line)
          last.set(it.id, line)
        }
        if (!shotTaken && mine.some((x) => x.status === 'downloading')) {
          shotTaken = true
          void shot('02-downloading.png')
        }
      }
    }
  )
  for (const it of done)
    console.log('final', JSON.stringify({ status: it.status, title: it.title, filePath: it.filePath, ext: it.ext, qualityLabel: it.qualityLabel, qualityDetail: it.qualityDetail, error: it.error }))
  console.log(`downloads took ${((Date.now() - t0) / 1000).toFixed(1)} s`)
  await shot('03-after-download.png')
}

await app.close()
const errors = logs.filter((l) => /\[renderer:(error|pageerror)\]|ERROR/.test(l))
if (errors.length) console.log('errors:\n' + errors.join('\n'))
console.log('run folder:', paths.base)
