/**
 * The global speed limit and yt-dlp, end to end and offline: real yt-dlp + ffmpeg against the local
 * test server, the real limiter. yt-dlp only takes a limit on its command line, so a running video
 * download follows a new limit, or a new number of downloads sharing it, by being restarted; it
 * continues from its own partial files (ytdlp/download.ts, ShareFollower).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { MediaInfo } from '../../src/shared/types'
import type { Engine, Logger } from '../../src/main/contracts'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createEngineWith } from '../../src/main/engine/ytdlp/facade'
import { fakeHttpEngine, mediaItem, recorder, settings, type Recorder } from './helpers/engine'
import { BUNDLED_BIN, haveBinaries, makeTestMedia, mainAudio, mainVideo, probeStreams, ROOT, sleep, startServer, videoFrameHashes, type TestMedia, type TestServer } from './helpers/media'

const BASE = join(ROOT, 'test-output', 'engine-limit')
const KiB = 1024
const run = haveBinaries() ? describe : describe.skip

/** Keeps what the engine logs, to see which share every yt-dlp run was started with. */
function recordingLog(lines: string[]): Logger {
  const add = (...args: unknown[]): void => void lines.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '))
  const log: Logger = { debug: () => {}, info: add, warn: add, error: add, child: () => log }
  return log
}

const downloaded = (recs: Recorder[]): number => recs.reduce((n, r) => n + (r.last()?.downloadedBytes ?? 0), 0)

/** Bytes per second the given downloads took over `ms` (what yt-dlp reported as read). */
async function rateOver(recs: Recorder[], ms: number): Promise<number> {
  const b0 = downloaded(recs)
  const t0 = performance.now()
  await sleep(ms)
  return ((downloaded(recs) - b0) * 1000) / (performance.now() - t0)
}

async function until(cond: () => boolean, ms: number, what: string): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out: ${what}`)
    await sleep(50)
  }
}

run('speed limit for yt-dlp downloads (offline, real yt-dlp)', () => {
  let media: TestMedia
  let server: TestServer
  let engine: Engine
  let info: MediaInfo
  const lines: string[] = []
  const S = settings({ embedThumbnail: false })

  beforeAll(async () => {
    mkdirSync(BASE, { recursive: true })
    media = await makeTestMedia(join(ROOT, 'test-output', 'engine-media'))
    server = await startServer(media.dir)
    engine = createEngineWith(
      { userDataDir: join(BASE, 'userdata'), bundledBinDir: BUNDLED_BIN, tempDir: join(BASE, 'tmp'), log: recordingLog(lines) },
      { httpEngine: fakeHttpEngine() }
    )
    expect((await engine.init(() => {})).state).toBe('ready')
    const r = await engine.probe({ url: server.url + media.dashH264 }, S)
    if (r.type !== 'video') throw new Error(`expected video, got ${JSON.stringify(r).slice(0, 300)}`)
    info = r.info
  }, 180_000)

  afterAll(async () => {
    await engine?.dispose()
    await server?.close()
    rmSync(BASE, { recursive: true, force: true })
  })

  const fresh = (name: string): string => {
    const d = join(BASE, 'out', name)
    rmSync(d, { recursive: true, force: true })
    mkdirSync(d, { recursive: true })
    return d
  }

  /** Lines "start <id>: … limit N B/s" / "restart <id>: …" of one item. */
  const runsOf = (id: string): string[] => lines.filter((l) => l.startsWith(`start ${id}:`) || l.startsWith(`restart ${id}:`))

  it('three videos started together get a third of the limit each, from their first run; together they stay within 10 %; one left alone gets all of it', async () => {
    const limit = 150 * KiB
    const limiter = createRateLimiter(limit)
    const dir = fresh('three')
    const recs = [recorder(), recorder(), recorder()]
    // Started in one go, as the manager's queue does.
    const items = recs.map((_, i) =>
      mediaItem({ url: info.url, qualityId: 'best', formatSelector: info.qualities[0].formatSelector, filename: `üç ${i}` }, dir, { title: `üç ${i}` })
    )
    const tasks = items.map((item, i) => engine.start(item, { settings: S, limiter }, recs[i]))
    try {
      await until(() => recs.every((r) => (r.last()?.downloadedBytes ?? 0) > 0), 60_000, 'all three downloading')
      for (const item of items) expect(runsOf(item.id)[0]).toMatch(new RegExp(`limit ${Math.floor(limit / 3)} B/s$`))
      const served = server.bytesSent
      const t0 = performance.now()
      const together = await rateOver(recs, 4000)
      const fromServer = ((server.bytesSent - served) * 1000) / (performance.now() - t0)
      console.log(`[limit] three together: ${Math.round(together / KiB)} KiB/s read (${Math.round(fromServer / KiB)} KiB/s served) for a limit of ${limit / KiB} KiB/s`)
      expect(together).toBeLessThan(limit * 1.1)
      expect(together).toBeGreaterThan(limit * 0.5)

      // Two of them end: the one left gets the whole limit, by one restart.
      await Promise.all([tasks[0].cancel(), tasks[1].cancel()])
      await until(() => runsOf(items[2].id).length === 3, 15_000, 'a new run with the whole limit')
      expect(runsOf(items[2].id)[1]).toMatch(new RegExp(`^restart .* is now ${limit} B/s`))
      expect(runsOf(items[2].id)[2]).toMatch(new RegExp(`limit ${limit} B/s$`))
      await sleep(2500) // yt-dlp starting again
      // Measured over 4 s windows until one reaches the lower bound: while the whole suite runs, yt-dlp may
      // take longer to start again, and its start then falls inside the first window (seen: 78 KiB/s).
      let alone = 0
      const settleBy = Date.now() + 20_000
      while (Date.now() < settleBy) {
        alone = await rateOver([recs[2]], 4000)
        if (alone > limit * 0.6) break
      }
      console.log(`[limit] alone: ${Math.round(alone / KiB)} KiB/s for a limit of ${limit / KiB} KiB/s`)
      expect(alone).toBeLessThan(limit * 1.1)
      expect(alone).toBeGreaterThan(limit * 0.6)
    } finally {
      await Promise.all(tasks.map((t) => t.cancel()))
    }
  }, 180_000)

  it('a limit set, changed and removed while a video downloads reaches it within seconds, without a pause; the file is still bit-exact', async () => {
    const limiter = createRateLimiter(300 * KiB)
    const dir = fresh('change')
    const rec = recorder()
    const item = mediaItem({ url: info.url, qualityId: 'best', formatSelector: info.qualities[0].formatSelector, title: 'değişen sınır' }, dir)
    const task = engine.start(item, { settings: S, limiter }, rec)
    await until(() => (rec.last()?.downloadedBytes ?? 0) > 100 * KiB, 60_000, 'downloading')

    let changedAt = Date.now()
    limiter.setLimit(60 * KiB)
    await until(() => runsOf(item.id).length === 2, 12_000, 'restart for the lower limit')
    const lowered = Date.now() - changedAt
    expect(runsOf(item.id)[1]).toMatch(/^restart .* is now 61440 B\/s/)
    await until(() => runsOf(item.id).length === 3, 10_000, 'the next run')
    await sleep(2000) // yt-dlp starting again
    // Measured over 3 s windows until one keeps to the limit: when the whole test suite runs at once,
    // yt-dlp may take longer to start again and its first fragment can land inside the first window.
    let slow = Infinity
    const settleBy = Date.now() + 20_000
    while (Date.now() < settleBy) {
      slow = await rateOver([rec], 3000)
      if (slow < 60 * KiB * 1.1) break
    }
    console.log(`[limit] after 300 → 60 KiB/s: ${Math.round(slow / KiB)} KiB/s`)
    expect(slow).toBeLessThan(60 * KiB * 1.1)

    changedAt = Date.now()
    limiter.setLimit(0)
    await until(() => runsOf(item.id).length === 4, 12_000, 'restart without a limit')
    const removed = Date.now() - changedAt
    console.log(`[limit] restarted ${lowered} ms after the lower limit, ${removed} ms after it was removed`)
    expect(lowered).toBeLessThan(6000)
    expect(removed).toBeLessThan(6000)
    const res = await task.done
    expect(runsOf(item.id).filter((l) => l.startsWith('restart'))).toHaveLength(2)
    expect(runsOf(item.id).at(-1)).not.toMatch(/limit/)
    // The task never ended in between (the manager saw no pause) and its progress never started over:
    // at most the fragment that was being read is read again.
    const percents = rec.progress.map((p) => p.percent ?? 0)
    console.log(`[limit] percent after each update: ${percents.map((p) => Math.round(p)).join(' ')}`)
    let peak = 0
    for (const p of percents) {
      expect(peak - p).toBeLessThan(20)
      peak = Math.max(peak, p)
    }
    const p = await probeStreams(res.filePath)
    expect([mainVideo(p)?.codec_name, mainAudio(p)?.codec_name]).toEqual(['h264', 'aac'])
    expect(await videoFrameHashes(res.filePath)).toEqual(await videoFrameHashes(media.h264))
    expect(readdirSync(dir)).toEqual([res.filePath.split(/[\\/]/).pop()])
  }, 180_000)
})
