/**
 * Is the file engine as fast as another version of it? Offline and opt-in:
 *
 *   git worktree add test-output\ab-base <commit>
 *   YAKALA_AB=test-output\ab-base npx vitest run tests/http/ab-bench.test.ts --silent=false --reporter verbose
 *   git worktree remove test-output\ab-base
 *
 * Each version is built into one file, and every run has a process of its own with the same warm-up: in a common
 * process the version that runs more often, or first, is the faster one. Each round runs the other version twice (how
 * much it differs from itself is noise) and this one once, in random order. YAKALA_AB=. compares this version with
 * itself.
 *
 * All of it takes about ten minutes and writes well over 100 GB. YAKALA_AB_ONLY=<part of a name> runs less,
 * YAKALA_AB_ROUNDS (default 15) is how often.
 */
import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { benchServer, type BenchServer } from './bench-server'
import { makeTempDir, removeDir, ROOT } from './helpers'

const OTHER = process.env.YAKALA_AB
const ROUNDS = Math.max(3, Number(process.env.YAKALA_AB_ROUNDS ?? 15))
const MiB = 1024 * 1024

/**
 * As fast as it goes, but 64 KB at a time: when the server writes 256 KB, most small files wait once or twice for a tick of
 * Windows' timer (15.6 ms) in the middle of a connection on 127.0.0.1, and how often follows the smallest shifts in time.
 */
const FAST = '?chunk=65536'

interface Scenario {
  name: string
  size: number
  files?: number
  query: string
  /** At most so many, for what writes a lot. */
  rounds?: number
}
const SCENARIOS: Scenario[] = [
  { name: 'small: 100 files of 3 MiB, one after another', size: 3 * MiB, files: 100, query: FAST },
  { name: '256 MiB, unthrottled', size: 256 * MiB, query: FAST },
  { name: '2 GiB, unthrottled', size: 2048 * MiB, query: FAST, rounds: 5 },
  { name: '32 MiB, 4 MiB/s per connection', size: 32 * MiB, query: `?rate=${4 * MiB}` },
  { name: 'far: 48 MiB, 120 ms to the headers, uneven connections', size: 48 * MiB, query: `?rate=${3 * MiB}&delay=120&uneven=1` }
].filter((s) => s.name.includes(process.env.YAKALA_AB_ONLY ?? ''))

/** One version in a process of its own: 100 small files to get warm, then those that count. Prints their time and their requests. */
const RUN = `
import { mkdir, rm } from 'node:fs/promises'
const [version, origin, dir, size, files, query] = process.argv.slice(2)
const { createHttpEngine, createRateLimiter, nullLogger, DEFAULT_SETTINGS } = await import(version)
const noop = () => {}
const engine = createHttpEngine({ log: nullLogger, tempDir: '' })
let n = 0
const download = async (size, query) => {
  const item = { id: 'i' + ++n, kind: 'file', status: 'queued', request: { url: origin + '/' + size + '/f' + n + '.bin' + query, kind: 'file', source: 'app' }, title: 'test', outputDir: dir, progress: { downloadedBytes: 0 }, createdAt: 0, updatedAt: 0 }
  const done = await engine.start(item, { settings: { ...DEFAULT_SETTINGS, downloadDir: dir, connections: 8 }, limiter: createRateLimiter(0) }, { onProgress: noop, onStatus: noop, onMeta: noop, onEngineState: noop }).done
  if (done.size !== Number(size)) throw new Error('the file has ' + done.size + ' bytes instead of ' + size)
}
const requests = async () => Number(await (await fetch(origin + '/requests')).text())
await mkdir(dir)
for (let i = 0; i < 100; i++) await download(${3 * MiB}, '${FAST}')
await requests()
const t0 = performance.now()
for (let i = 0; i < Number(files); i++) await download(size, query)
const ms = performance.now() - t0
const asked = await requests()
await engine.dispose()
await rm(dir, { recursive: true, force: true })
process.stdout.write(JSON.stringify({ ms, requests: asked }), () => process.exit())
`

const mean = (x: number[]): number => x.reduce((a, b) => a + b, 0) / x.length
const median = (x: number[]): number => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)]
const pct = (x: number): string => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)} %`

/** From the rounds' ratios (as logarithms): how much longer it takes, and between which limits that surely lies. */
function longer(logs: number[]): { by: number; least: number; most: number } {
  const m = mean(logs)
  const error = Math.sqrt(mean(logs.map((x) => (x - m) ** 2)) / (logs.length - 1))
  return { by: Math.exp(m) - 1, least: Math.exp(m - 2 * error) - 1, most: Math.exp(m + 2 * error) - 1 }
}

describe.skipIf(!OTHER)('this version against another one', () => {
  let dir: string
  let server: BenchServer

  beforeAll(async () => {
    dir = await makeTempDir('ab')
    for (const [name, root] of [['other', resolve(OTHER!)], ['this', ROOT]]) {
      const src = JSON.stringify(join(root, 'src')).slice(1, -1)
      const entry = join(dir, `${name}.ts`)
      await writeFile(
        entry,
        `export { createHttpEngine } from '${src}/main/engine/http/index.ts'
export { createRateLimiter } from '${src}/main/core/limiter.ts'
export { nullLogger } from '${src}/main/util/logger.ts'
export { DEFAULT_SETTINGS } from '${src}/shared/constants.ts'
`
      )
      await build({ configFile: false, logLevel: 'error', build: { ssr: entry, outDir: dir, emptyOutDir: false, rolldownOptions: { external: ['undici'], output: { entryFileNames: `${name}.mjs` } } } })
    }
    await writeFile(join(dir, 'run.mjs'), RUN)
    server = await benchServer(dir)
  }, 120_000)
  afterAll(async () => {
    server?.stop()
    await removeDir(dir)
  })

  let n = 0
  async function once(version: 'other' | 'this', s: Scenario): Promise<{ ms: number; requests: number }> {
    const args = [join(dir, 'run.mjs'), pathToFileURL(join(dir, `${version}.mjs`)).href, server.origin, join(dir, `d${++n}`), String(s.size), String(s.files ?? 1), s.query]
    const { stdout } = await promisify(execFile)(process.execPath, args, { windowsHide: true })
    return JSON.parse(stdout) as { ms: number; requests: number }
  }

  it.each(SCENARIOS.map((s) => [s.name, s] as const))(
    '%s',
    async (_, s) => {
      const ms: Record<string, number[]> = { other: [], again: [], this: [] }
      const requests: Record<string, number[]> = { other: [], again: [], this: [] }
      for (let i = 0; i < Math.min(ROUNDS, s.rounds ?? ROUNDS); i++) {
        const order = ['other', 'again', 'this'].map((who) => ({ who, key: Math.random() })).sort((a, b) => a.key - b.key)
        for (const { who } of order) {
          const r = await once(who === 'this' ? 'this' : 'other', s)
          ms[who].push(r.ms)
          requests[who].push(r.requests)
        }
      }
      const log = (who: string, i: number): number => Math.log(ms[who][i])
      const noise = longer(ms.other.map((_, i) => log('again', i) - log('other', i)))
      const now = longer(ms.other.map((_, i) => log('this', i) - (log('other', i) + log('again', i)) / 2))
      const show = (x: typeof now): string => `${pct(x.by)}, between ${pct(x.least)} and ${pct(x.most)}`
      console.log(
        `[ab] ${s.name}: the other version ${median(ms.other).toFixed(0)} ms, once more ${median(ms.again).toFixed(0)} ms (${show(noise)}), this one ${median(ms.this).toFixed(0)} ms (${show(now)}); requests ${median(requests.other)} → ${median(requests.this)}`
      )
      // Only what is surely slower counts: a busy computer makes noise.
      expect(now.least).toBeLessThan(0.03)
      expect(median(requests.this)).toBeLessThanOrEqual(median(requests.other) * 1.05 + 1)
    },
    1_800_000
  )
})
