/**
 * The real engine against a server that misbehaves at random: it breaks off, stalls, sends less than was asked for,
 * the whole file instead of a piece, or another Content-Range; it answers late or never, refuses connections, shows
 * a web page, lets the address run out that the link leads to. The download is paused, frozen as by a power cut and
 * tried again at random. Whatever a saved state claims must be in the part, and the finished file must be the server's.
 *
 * The server's habits come from the seed, so a run that failed can be repeated: YAKALA_CHAOS_SEED=<seed>.
 * For as long as you like: YAKALA_CHAOS=<minutes>.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createCipheriv } from 'node:crypto'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DownloadItem } from '../../src/shared/types'
import type { Logger } from '../../src/main/contracts'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createHttpEngineWith } from '../../src/main/engine/http'
import { listDir, makeItem, makeTempDir, recorder, removeDir, testSettings, waitFor } from './helpers'
import { serve, type Answer, type Ask } from './serve'

const KiB = 1024
const MiB = 1024 * KiB
const MINUTES = Number(process.env.YAKALA_CHAOS ?? 0)
const SEED = Number(process.env.YAKALA_CHAOS_SEED ?? 0)

let base: string
beforeAll(async () => {
  base = await makeTempDir('chaos')
})
afterAll(async () => {
  await removeDir(base)
})

/** The same numbers every time. */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const LOGIN = '<!doctype html><html><head><title>Sign in</title></head><body></body></html>'
/** Lies that an answer itself gives away. (A server that sends other bytes than it says, and as many, cannot be found out.) */
const LIES: ((start: number, end: number, total: number) => string)[] = [
  () => '',
  () => 'bytes',
  (s, e, all) => `bytes ${s + 1}-${Math.max(s + 1, e)}/${all + 1}`,
  (s, e, all) => `bytes ${Math.max(0, s - 4096)}-${e}/${all}`,
  (s, e, all) => `bytes ${s}-${e}/${all + 1}`,
  (s, e) => `bytes ${s}-${Math.max(s, e - 1)}/${Math.max(s, e - 1) + 1}`,
  (s, e) => `bytes ${s}-${e}/*`
]

/** How this server behaves, and what it does with the request at hand. */
function habits(seed: number): { decide: (q: Ask, open: number) => [string, Answer]; tells: string } {
  const r = random(seed)
  const pick = <T>(all: readonly T[], rnd = r): T => all[Math.floor(rnd() * all.length)]
  const date = { 'last-modified': 'Tue, 01 Dec 2026 10:00:00 GMT' }
  const validators = pick<Record<string, string>>([{}, {}, { etag: '"1"' }, { etag: 'W/"1"' }, date, { etag: '"1"', ...date }])
  const trouble = pick([0.1, 0.25, 0.5, 0.7])
  const most = pick([99, 99, 99, 4, 2, 1])
  const refusal = pick([503, 429, 403, 0])
  const rate = pick([undefined, 8 * MiB, 24 * MiB, 64 * MiB])
  const leads = r() < 0.3
  const tells = `trouble ${trouble}, ${most} connections, then ${refusal || 'a page'}, ${rate ? `${rate / MiB} MiB/s` : 'full speed'}, ${JSON.stringify(validators)}${leads ? ', leads elsewhere' : ''}`
  return {
    tells,
    decide: (q, open) => {
      const rnd = random(Math.imul(seed, 7919) + q.n * 104729)
      if (leads && q.path === '/film.mp4') return ['leads on', { status: 302, headers: { location: `/cdn/film.mp4?t=${q.n}` } }]
      if (open >= most) return ['one too many', refusal ? { status: refusal } : { status: 200, body: LOGIN }]
      const good: Answer = { rate, validators, delay: rnd() < 0.3 ? Math.floor(rnd() * 60) : 0 }
      // It calms down in the end: what is tested is that nothing wrong comes out, not that patience pays.
      if (q.n > 250 || rnd() >= trouble) return ['good', good]
      switch (Math.floor(rnd() * 11)) {
        case 0:
          return ['short', { ...good, short: 1 + Math.floor(rnd() * 300 * KiB) }]
        case 1:
        case 2:
          return ['breaks off', { ...good, cut: rnd() < 0.3 ? 0 : Math.floor(rnd() * MiB) }]
        case 3:
          return ['the whole file', { ...good, ranges: false }]
        case 4: {
          const lie = Math.floor(rnd() * LIES.length)
          return [`lie ${lie}`, { ...good, contentRange: LIES[lie] }]
        }
        case 5:
          return ['late', { ...good, delay: 100 + Math.floor(rnd() * 500) }]
        case 6: {
          const status = pick([400, 403, 404, 416, 429, 500, 503], rnd)
          return [`${status}`, { status }]
        }
        case 7:
          return ['a page', { status: 200, body: pick([LOGIN, 'One download at a time.', ''], rnd) }]
        case 8:
          return ['never', { hang: true }]
        case 9: {
          const start = rnd() < 0.3 ? 0 : Math.floor(rnd() * 200 * KiB)
          return ['somebody else\'s piece', { ...good, piece: [start, start + Math.floor(rnd() * 200 * KiB)] }]
        }
        default:
          return ['stalls', { ...good, stall: Math.floor(rnd() * MiB) }]
      }
    }
  }
}

/** Every byte that a state calls there is there. */
async function checkClaims(state: Record<string, unknown>, part: string, data: Buffer): Promise<void> {
  if (state.resumable !== true) return
  const have = await readFile(part)
  const size = Number(state.size)
  const open = state.segments as { start: number; end: number; pos: number }[]
  let pos = 0
  let claimed = 0
  for (const s of [...open, { start: size, end: size, pos: size }]) {
    claimed += s.pos - pos
    if (!have.subarray(pos, Math.min(s.pos, data.length)).equals(data.subarray(pos, s.pos))) throw new Error(`the state claims ${pos}-${s.pos}, which is not there`)
    pos = s.end + 1
  }
  if (claimed !== state.downloaded) throw new Error(`the state claims ${String(state.downloaded)} bytes, its pieces ${claimed}`)
}

/** One file, however many tries it takes. Returns how many that were, and how many requests. */
async function round(seed: number): Promise<{ starts: number; asks: number }> {
  const r = random(seed ^ 0x5bd1e995)
  const size = Math.floor(r() < 0.1 ? r() * 300 * KiB : 300 * KiB + r() * 6 * MiB)
  const data = createCipheriv('aes-128-ctr', Buffer.alloc(16, seed & 255), Buffer.alloc(16, 7)).update(Buffer.alloc(size))
  const { decide, tells } = habits(seed)
  const t0 = Date.now()
  const trace = [`seed ${seed}: ${size} bytes, ${tells}`]
  const note = (text: string): void => void trace.push(`${String(Date.now() - t0).padStart(6)} ${text}`)
  const log: Logger = { debug: note, info: note, warn: note, error: note, child: () => log }
  const server = await serve(data, (q) => {
    const [what, a] = decide(q, server.open())
    note(`   #${q.n} ${q.path} ${q.range ?? 'all'}: ${what}`)
    return a
  })
  const engine = createHttpEngineWith(
    { log, tempDir: '' },
    {
      retryDelaysMs: [5, 10, 20, 40],
      stateIntervalMs: 10,
      hostCapMs: r() < 0.5 ? 0 : 200,
      overlapBytes: 16 * KiB,
      minPieceBytes: 32 * KiB,
      multiThreshold: 128 * KiB,
      unitBytes: 64 * KiB,
      sparseMinBytes: r() < 0.1 ? MiB : Infinity,
      headersTimeoutMs: 400,
      bodyTimeoutMs: 250
    }
  )
  let dir = join(base, `s${seed}`)
  await mkdir(dir)
  let item: DownloadItem = makeItem(server.url, dir)
  try {
    for (let starts = 1; ; starts++) {
      if (starts > 200) throw new Error('never finished')
      const ctx = { settings: testSettings({ connections: 1 + Math.floor(r() * 12) }), limiter: createRateLimiter(r() < 0.2 ? 20 * MiB : 0) }
      note(`start ${starts} with ${ctx.settings.connections}, ${String((item.engineState as { downloaded?: number } | undefined)?.downloaded ?? 'nothing')} there`)
      const rec = recorder()
      const task = engine.start(item, ctx, rec.cb)
      // In the first starts it is let alone less often than later on.
      const stop = r() < 8 / (starts + 8) ? r() * r() * 400 : undefined
      const freeze = r() < 0.4
      let end: string | undefined
      const over = task.done.then(
        () => (end = 'done'),
        (e: { code: string; message: string }) => (end = `${e.code} (${e.message})`)
      )
      await Promise.race([over, ...(stop === undefined ? [] : [new Promise((f) => setTimeout(f, stop))])])
      let state = rec.lastState() ?? (item.engineState as Record<string, unknown> | undefined)
      if (end === undefined && freeze && state) {
        // The computer stops here: what was handed out by now, and the part as it is now.
        note('frozen')
        const next = join(base, `s${seed}-${starts}`)
        const known = rec.states.length
        await mkdir(next)
        const copied = await copyFile(String(state.partPath), join(next, 'film.mp4.part')).then(
          () => true,
          () => false
        )
        // Copying takes a moment, in which it may have taken its claims back to start over: then that came first.
        state = rec.states.slice(known).find((s) => s.resumable !== true) ?? state
        await task.cancel()
        // (It may have ended by itself in between.)
        if ((await over).startsWith('canceled')) expect(await listDir(dir)).toEqual([])
        dir = next
        state = copied ? { ...state, partPath: join(next, 'film.mp4.part'), finalPath: join(next, 'film.mp4') } : undefined
        item = { ...item, outputDir: next, engineState: state }
        end = 'frozen'
      } else {
        if (end === undefined) {
          note('pause')
          await task.pause()
        }
        state = rec.lastState() ?? state
        item = { ...item, engineState: state }
      }
      await over
      note(`→ ${end}`)
      if (end === 'done') break
      if (state) await checkClaims(state, String(state.partPath), data)
      if (starts === 200) throw new Error('never finished')
    }
    expect(await listDir(dir)).toEqual(['film.mp4'])
    if (!(await readFile(join(dir, 'film.mp4'))).equals(data)) throw new Error('the finished file is not the one on the server')
    await waitFor(() => server.open() === 0, 2000).catch(() => Promise.reject(new Error('an answer was left open')))
    return { starts: trace.filter((l) => / start \d/.test(l)).length, asks: server.asks.length }
  } catch (e) {
    throw new Error(`${e instanceof Error ? e.message : String(e)}\n${trace.join('\n')}`)
  } finally {
    await engine.dispose()
    await server.close()
    await removeDir(dir)
  }
}

describe('a server that misbehaves at random, and a download that is paused at random', () => {
  it.each(SEED ? [SEED] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])('seed %i: the file is the one on the server', async (seed) => {
    await round(seed)
  })

  it.runIf(MINUTES > 0)(
    `… for ${MINUTES} minutes`,
    async () => {
      const until = Date.now() + MINUTES * 60_000
      let seed = SEED || Date.now() % 1_000_000_000
      const sum = { files: 0, starts: 0, asks: 0 }
      const lane = async (): Promise<void> => {
        while (Date.now() < until) {
          const { starts, asks } = await round(seed++)
          sum.files++
          sum.starts += starts
          sum.asks += asks
        }
      }
      await Promise.all(Array.from({ length: 4 }, lane))
      console.log(`[chaos] ${sum.files} files in ${MINUTES} minutes, ${sum.starts} starts, ${sum.asks} requests`)
    },
    MINUTES * 60_000 + 120_000
  )
})
