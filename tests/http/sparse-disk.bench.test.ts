/**
 * What do sparse .part files (src/main/engine/http/sparse.ts) do to a real disk, above all to a hard disk?
 * Offline and opt-in; about a quarter of an hour on a hard disk:
 *
 *   YAKALA_DISK=D:\Olcum npx vitest run tests/http/sparse-disk.bench.test.ts --silent=false --reporter verbose
 *
 * YAKALA_DISK names an empty folder on the disk to measure. The same file is downloaded with eight connections as an
 * ordinary .part and as a sparse one, at full speed and at about 12 MiB/s (a line of 100 Mbit/s). Printed for each run:
 * the time, what was written to the disk meanwhile (an ordinary file: also the zeros up to the far pieces), in how many
 * pieces the finished file lies there, and how long it takes to read it once from front to back, from the disk and not
 * from what Windows keeps of it in memory. The disk is counted as a whole: leave the computer alone while it runs
 * (the first line says how busy the disk is without it).
 * YAKALA_DISK_MIB (default 2048) and YAKALA_DISK_ROUNDS (default 2) change the size and the number of rounds. It works
 * whatever SPARSE_PARTS says, and deletes what it made.
 */
import { execFileSync } from 'node:child_process'
import { mkdir, open, readdir, rm, writeFile } from 'node:fs/promises'
import { join, parse, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createHttpEngineWith } from '../../src/main/engine/http'
import { markSparse } from '../../src/main/engine/http/sparse'
import { nullLogger } from '../../src/main/util/logger'
import { system32 } from '../../src/main/util/system32'
import { benchServer, type BenchServer } from './bench-server'
import { makeItem, makeTempDir, recorder, removeDir, testSettings } from './helpers'

const MiB = 1024 * 1024
const FOLDER = process.env.YAKALA_DISK ? resolve(process.env.YAKALA_DISK) : ''
const SIZE = Math.max(64, Number(process.env.YAKALA_DISK_MIB ?? 2048)) * MiB
const ROUNDS = Math.max(1, Number(process.env.YAKALA_DISK_ROUNDS ?? 2))
const CONNECTIONS = 8
/** FILE_FLAG_NO_BUFFERING, as libuv knows it. Opening a file like this empties what Windows keeps of it in memory. */
const NO_BUFFERING = 0x02000000

/** What every program together has read from and written to the drive since Windows started. */
function drive(): { read: number; written: number } {
  const ask = `$d = Get-CimInstance Win32_PerfRawData_PerfDisk_LogicalDisk -Filter "Name='${parse(FOLDER).root.slice(0, 2)}'"; "$($d.DiskReadBytesPersec) $($d.DiskWriteBytesPersec)"`
  const out = execFileSync(system32(join('WindowsPowerShell', 'v1.0', 'powershell.exe')), ['-NoProfile', '-NonInteractive', '-Command', ask], { encoding: 'utf8', windowsHide: true })
  const [read, written] = out.trim().split(' ').map(Number)
  if (!written) throw new Error('Windows has no numbers for this drive')
  return { read, written }
}

/**
 * In how many pieces the file lies on the disk; undefined where Windows does not say it (some drives answer "not supported").
 * fsutil names each run of clusters: the place in the file, how many, the place on the disk.
 */
function pieces(path: string): number | undefined {
  let out: string
  try {
    out = execFileSync(system32('fsutil.exe'), ['file', 'queryextents', path], { encoding: 'utf8', windowsHide: true, maxBuffer: 256 * MiB, stdio: 'pipe' })
  } catch {
    return undefined
  }
  let count = 0
  let next = -1
  for (const [, clusters, at] of out.matchAll(/0x[0-9a-f]+.*?(0x[0-9a-f]+).*?(0x[0-9a-f]+)/gi)) {
    if (Number(at) !== next) count++
    next = Number(at) + Number(clusters)
  }
  return count
}

/** Reads the file once, as a player or a copy does. */
async function readOnce(path: string): Promise<number> {
  await (await open(path, NO_BUFFERING)).close()
  const before = drive().read
  const fh = await open(path)
  const buf = Buffer.allocUnsafe(MiB)
  const t0 = performance.now()
  while ((await fh.read(buf, 0, MiB, null)).bytesRead > 0);
  const seconds = (performance.now() - t0) / 1000
  await fh.close()
  expect(drive().read - before, 'read from memory, not from the disk: the time says nothing').toBeGreaterThan(SIZE * 0.95)
  return seconds
}

describe.skipIf(!FOLDER || process.platform !== 'win32')('ordinary and sparse .part files on a real disk', () => {
  let temp: string
  let server: BenchServer

  beforeAll(async () => {
    expect(await readdir(FOLDER), 'YAKALA_DISK must name an empty folder').toEqual([])
    const probe = join(FOLDER, 'probe')
    await writeFile(probe, '')
    const works = await markSparse(probe)
    await rm(probe)
    expect(works, 'this disk has no sparse files').toBe(true)
    temp = await makeTempDir('disk')
    server = await benchServer(temp)
    const before = drive()
    await new Promise((r) => setTimeout(r, 10_000))
    const now = drive()
    const perSecond = (a: number, b: number): string => `${((b - a) / 10 / MiB).toFixed(1)} MiB/s`
    console.log(`[disk] at rest: ${perSecond(before.read, now.read)} read, ${perSecond(before.written, now.written)} written. Near zero, or the numbers say little.`)
  }, 60_000)
  afterAll(async () => {
    server?.stop()
    if (temp) await removeDir(temp)
  })

  /** Seconds, GiB written, pieces (NaN: not known), seconds to read it once. */
  async function once(kind: 'ordinary' | 'sparse', rate: number): Promise<number[]> {
    const dir = join(FOLDER, kind)
    await mkdir(dir)
    const engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { sparseMinBytes: kind === 'sparse' ? 1 : Infinity })
    try {
      const url = `${server.origin}/${SIZE}/film.bin${rate ? `?rate=${rate / CONNECTIONS}` : ''}`
      const before = drive().written
      const t0 = performance.now()
      const done = await engine.start(makeItem(url, dir), { settings: testSettings({ connections: CONNECTIONS }), limiter: createRateLimiter(0) }, recorder().cb).done
      const seconds = (performance.now() - t0) / 1000
      expect(done.size).toBe(SIZE)
      return [seconds, (drive().written - before) / 2 ** 30, pieces(done.filePath) ?? NaN, await readOnce(done.filePath)]
    } finally {
      await engine.dispose()
      await removeDir(dir)
    }
  }

  it.each([
    ['full speed', 0],
    ['12 MiB/s', 12 * MiB]
  ])(
    '%s',
    async (speed, rate) => {
      const runs: Record<'ordinary' | 'sparse', number[][]> = { ordinary: [], sparse: [] }
      const show = (what: string, [s, written, parts, read]: number[]): void =>
        console.log(`[disk] ${speed}, ${what}: ${s.toFixed(1)} s, ${written.toFixed(2)} GiB written, pieces on the disk: ${parts ? Math.round(parts) : 'not known'}, read once in ${read.toFixed(2)} s`)
      for (let i = 0; i < ROUNDS; i++)
        for (const kind of i % 2 ? (['sparse', 'ordinary'] as const) : (['ordinary', 'sparse'] as const)) {
          const run = await once(kind, rate)
          runs[kind].push(run)
          show(`${kind}, round ${i + 1}`, run)
        }
      for (const kind of ['ordinary', 'sparse'] as const) show(`${kind}, mean of ${ROUNDS}`, runs[kind][0].map((_, i) => runs[kind].reduce((sum, r) => sum + r[i], 0) / ROUNDS))
    },
    7_200_000
  )
})
