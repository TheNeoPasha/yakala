/**
 * YouTube's three ways (download.ts, YouTubeTransport) with the real yt-dlp and a server on this computer: ranges of a file as
 * pieces, then whole formats over one connection, then the same over IPv4. Pieces and whole formats are refused at random, and
 * the download is paused, left by a crash, loses its yt-dlp and gets other speed limits meanwhile. In the end the site gives
 * everything, and the video has to be right. What 1.0.5 left of a download goes on in the same ways.
 *
 * Nothing ever asks YouTube: where yt-dlp would read the page it gets a list of formats from here, and any other address of a
 * command line ends the test.
 *
 * YAKALA_TIMES=n: so many videos of each kind (2). YAKALA_SEED repeats the order of things (not to the millisecond).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DownloadRequest, Settings } from '../../src/shared/types'
import type { MediaTaskDeps } from '../../src/main/engine/ytdlp/download'
import type { AppEngine } from '../../src/main/engine/ytdlp/facade'
import { fakeLimiter, testLog } from './helpers/engine'
import { anyState, begin, Chance, copy, difference, end, ENGINE_TREE, fault, openLab, SEED, sizeIn, until, type Ended, type Lab, type Running, type Video } from './helpers/hands'
import { have105, paused105, sourcesOf105 } from './helpers/hands-105'
import { Happened } from './helpers/hands-moments'
import { bundledYtDlp, BUNDLED_BIN, ff, haveBinaries, tool } from './helpers/media'

/** What yt-dlp reads instead of the page, by its command line; and every yt-dlp that was started. */
const world = vi.hoisted(() => ({ page: undefined as ((args: string[]) => string) | undefined, started: [] as Array<{ pid: number | undefined; line: string; over: boolean }> }))
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>()
  const spawn = (exe: string, given: string[], o: import('node:child_process').SpawnOptions): ReturnType<typeof real.spawn> => {
    let args = given ?? []
    const at = args.findIndex((x) => /^https:\/\/www\.youtube\.com\//.test(x))
    if (at >= 0) args = [...args.slice(0, at - 1), '--load-info-json', world.page!(args)]
    if (args.some((x) => /^https?:[/]{2}/i.test(x) && !/^http:\/\/127\.0\.0\.1[:/]/.test(x))) throw new Error(`not from here: ${args.filter((x) => /^https?:[/]{2}/i.test(x)).join(' ')}; given: ${given.slice(-6).join(' | ')}`)
    // 1.0.5 has no other wait for the tests.
    args = args.map((x) => (/^(?:fragment|http):exp=/.test(x) ? x.replace(/exp=.*/, '0.1') : x))
    const p = real.spawn(exe, args, { ...o, env: { ...o?.env, HTTPS_PROXY: 'http://127.0.0.1:9' } })
    const it = { pid: p.pid, line: `${exe} ${args.join(' ')}`, over: false }
    p.once('exit', () => (it.over = true))
    world.started.push(it)
    return p
  }
  return { ...real, default: { ...real, spawn }, spawn }
})

const TIMES = Number(process.env.YAKALA_TIMES) || 2
const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 5
const SPAN = 3000
const MIB = 1 << 20
/** So large are the pieces. Those of 299 and 141 as YouTube's: by that Yakala understands what 1.0.5 left (joined.ts). */
const PIECE: Record<string, number> = { '137.mp4': 200_000, '140.m4a': 15_000, '18.mp4': 200_000, '299.mp4': 10 * MIB, '141.m4a': 10 * MIB }

describe.skipIf(!haveBinaries()).concurrent(`YouTube's ways (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  let engine: AppEngine
  let engineFrom: (tree: string) => Promise<AppEngine>
  const files: Record<string, Buffer> = {}
  beforeAll(async () => {
    lab = await openLab('hands-youtube', { extra: (file) => (files[file] ? { type: file.endsWith('.m4a') ? 'audio/mp4' : 'video/mp4', data: files[file] } : undefined) })
    const { dir } = lab.media
    // As YouTube has them: picture and sound apart, in fragments; and one file with both.
    const apart = ['-c', 'copy', '-movflags', '+frag_keyframe+empty_moov+default_base_moof']
    await ff(['-i', join(dir, 'whole.mp4'), '-map', '0:v', ...apart, join(dir, '137.mp4')])
    await ff(['-i', join(dir, 'whole.mp4'), '-map', '0:a', ...apart, '-frag_duration', '1000000', '-f', 'mp4', join(dir, '140.m4a')])
    // Five minutes, for the larger pieces.
    const long = ['-stream_loop', '4', '-i', join(dir, 'whole.mp4')]
    await Promise.all([ff([...long, '-map', '0:v', ...apart, join(dir, '299.mp4')]), ff([...long, '-map', '0:a', ...apart, '-frag_duration', '1000000', '-f', 'mp4', join(dir, '141.m4a')])])
    for (const name of ['137.mp4', '140.m4a', '299.mp4', '141.m4a']) files[name] = readFileSync(join(dir, name))
    files['18.mp4'] = lab.media.whole
    const bins = { ytdlp: bundledYtDlp(), ffmpeg: tool('ffmpeg'), ffprobe: tool('ffprobe') }
    const deps = {
      binaries: {
        ready: async () => bins,
        current: () => bins,
        track: () => () => {},
        processEnv: () => ({ ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }),
        commonArgs: () => ({ ffmpegDir: BUNDLED_BIN, jsRuntimeArgs: [], cacheDir: join(lab.base, 'cache') })
      },
      log: testLog,
      tempDir: join(lab.base, 'tmp'),
      reserve: () => () => {},
      reserved: () => new Set(),
      planFor: async (item: { request: DownloadRequest }) => ({ ext: 'mp4', extractAudio: item.request.qualityId === 'audio-mp3' }),
      ...{ retrySleep: '0.1', joinedEveryMs: 100, lookStallMs: 5000, shareTiming: { settleMs: 50, minRunMs: 100 } }
    } as unknown as MediaTaskDeps
    engineFrom = async (tree) => {
      const { createMediaTask } = (await import(/* @vite-ignore */ join(tree, 'main', 'engine', 'ytdlp', 'download.ts').replaceAll('\\', '/'))) as typeof import('../../src/main/engine/ytdlp/download')
      return { start: (...a: Parameters<AppEngine['start']>) => createMediaTask(deps, ...a) } as unknown as AppEngine
    }
    engine = await engineFrom(ENGINE_TREE)
    world.page = (args) => {
      const id = /[?&]v=(v\d+)/.exec(args.join(' '))![1]
      const path = join(lab.base, `${id}-${args.join(' ').includes('formats=dashy') ? 'pieces' : 'whole'}.json`)
      writeFileSync(path, JSON.stringify(infoOf(id, args.join(' ').includes('formats=dashy'))))
      return path
    }
  }, 120_000)
  afterAll(async () => await lab?.close())

  function infoOf(id: string, inPieces: boolean): Record<string, unknown> {
    const format = (name: string, container: string, vcodec: string, acodec: string): Record<string, unknown> => {
      const [itag, ext] = name.split('.')
      const size = files[name].length
      const url = `${lab.root}/${id}/${name}?itag=${itag}`
      const pieces = Array.from({ length: Math.ceil(size / PIECE[name]) }, (_, i) => ({ url: `${url}&n=${i + 1}&range=${i * PIECE[name]}-${Math.min((i + 1) * PIECE[name], size) - 1}` }))
      return {
        ...{ format_id: itag, ext, container, vcodec, acodec, filesize: size, url, tbr: 100 },
        ...(vcodec === 'none' ? {} : { width: 320, height: 180, fps: 10 }),
        ...(inPieces ? { protocol: 'http_dash_segments', fragments: pieces } : { protocol: 'http', downloader_options: { http_chunk_size: 3 * PIECE[name] } })
      }
    }
    return {
      ...{ _type: 'video', id, title: 'parca', extractor: 'youtube', extractor_key: 'Youtube', duration: 60, ext: 'mp4' },
      chapters: [0, 1, 2].map((i) => ({ start_time: i * 20, end_time: (i + 1) * 20, title: `Bölüm ${i + 1}` })),
      formats: [
        ...['140.m4a', '141.m4a'].map((name) => format(name, 'm4a_dash', 'none', 'mp4a.40.2')),
        ...['137.mp4', '299.mp4'].map((name) => format(name, 'mp4_dash', 'avc1.42c00b', 'none')),
        format('18.mp4', 'mp4', 'avc1.42c00b', 'mp4a.40.2')
      ]
    }
  }

  const video = (selector: string, request: Partial<DownloadRequest>, chance?: Chance): Video => {
    const v = lab.video({ chance, request: { formatSelector: selector, ...request } })
    v.item.request.url = `https://www.youtube.com/watch?v=${v.id}`
    return v
  }

  interface Kind {
    selector: string
    settings?: Partial<Settings>
    request?: Partial<DownloadRequest>
  }
  const KINDS: Record<string, Kind> = {
    'picture and sound': { selector: '137+140/b' },
    'picture and sound, MKV': { selector: '137+140/b', settings: { container: 'mkv' } },
    'one file': { selector: '18' },
    'the sound': { selector: '140', request: { qualityId: 'audio' } },
    'the sound, MP3': { selector: '140', request: { qualityId: 'audio-mp3' } }
  }

  async function disturb(run: Running, v: Video, chance: Chance, limiter: ReturnType<typeof fakeLimiter>): Promise<{ what: string; r: Ended }> {
    const after = chance.next() * SPAN * 1.2
    let t0 = 0
    const moments: Array<[string, () => boolean]> = [
      [`${after.toFixed(0)} ms after its first bytes`, () => (t0 ||= v.asked.length || v.sent ? Date.now() : 0) > 0 && Date.now() - t0 >= after],
      [`${(after / 4).toFixed(0)} ms after it began`, () => (t0 ||= Date.now()) > 0 && Date.now() - t0 >= after / 4],
      ['while ffmpeg writes', () => readdirSync(v.dir).some((n) => /\.temp\./.test(n))],
      ['when a format has its name', () => readdirSync(v.dir).some((n) => /^parca(?:\.yakala-[\da-f]{6})?\.f[^.]+\.\w+$/.test(n))]
    ]
    const [when, is] = chance.one([moments[0], moments[0], moments[0], ...moments])
    const how = chance.one(['pause', 'pause', 'crash', 'crash', 'yt-dlp ended', 'another limit'])
    if (!(await until(run, is))) return { what: `over before "${how} ${when}"`, r: await end(run) }
    if (how === 'another limit') {
      limiter.setLimit(chance.one([0, 4e6, 8e6]))
      return { what: `${how} ${when}`, r: await end(run) }
    }
    if (how === 'yt-dlp ended') {
      const its = world.started.filter((p) => !p.over && p.line.includes('yt-dlp.exe') && p.line.includes(join('out', v.id, 'parca'))).at(-1)
      if (its?.pid) process.kill(its.pid)
      return { what: `${how} ${when}`, r: await end(run) }
    }
    await run.task.pause()
    const r = await end(run)
    if (how === 'crash' && !r.result) v.item.engineState = copy(run.states[anyState(run, chance)])
    return { what: `${how} ${when}`, r }
  }

  it.each(Object.keys(KINDS))('%s', async (name) => {
    const kind = KINDS[name]
    const undisturbed = await Promise.all([1, 8].map((connections) => end(begin(lab, video(kind.selector, kind.request ?? {}), { engine, settings: { connections, ...kind.settings } }))))
    expect(undisturbed.map((r) => r.error)).toEqual([undefined, undefined])
    const rights = undisturbed.map((r) => r.result!.filePath)
    expect(await difference(rights[0], rights[1]), 'with one connection and with several').toBeUndefined()
    const right = rights[0]
    const chance = new Chance(SEED + Object.keys(KINDS).indexOf(name) * 7919)
    const wrong: string[] = []
    const ways = new Map<string, number>()
    const happened = new Happened()
    let next = 0
    let done = 0
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        while (next++ < TIMES) {
          const v = video(kind.selector, kind.request ?? {}, chance)
          const story: string[] = []
          let last: Ended = { ms: 0 }
          let left = 1 + chance.up(4)
          for (let more = 0; !last.result && more < 12; left--, more++) {
            const connections = chance.one([1, 4, 8, 16])
            const limiter = fakeLimiter(chance.one([0, 0, 0, 6e6]))
            // YouTube refuses pieces from one on, or whole formats after some bytes, as long as this start is on.
            const refuse = left > 0 && chance.yes(0.5) ? { from: 1 + chance.up(60), file: chance.one(['137.mp4', '140.m4a', '18.mp4']), what: chance.one([403, 403, 429, 503] as const), whole: chance.yes(0.4) ? chance.up(4) : undefined } : undefined
            let wholes = 0
            v.rules.wrong = (file, piece) => (refuse && file === refuse.file && (piece ? piece >= refuse.from : refuse.whole !== undefined && wholes++ >= refuse.whole) ? refuse.what : undefined)
            if (refuse) story.push(`${refuse.file} from ${refuse.from} on: ${refuse.what}${refuse.whole === undefined ? '' : `, whole formats too after ${refuse.whole} requests`}`)
            v.rules.ms = left > 0 ? () => (SPAN / 60) * Math.min(4, connections) * (0.5 + chance.next()) : () => 10
            v.rules.speed = left > 0 ? 5e6 : undefined
            const run = begin(lab, v, { engine, settings: { connections, ...kind.settings }, limiter })
            if (left > 0) {
              const d = await disturb(run, v, chance, limiter)
              happened.note(d.what)
              story.push(`-N ${connections} ${d.what}${d.r.error ? ` (${d.r.error.code}: ${d.r.error.message})` : ''}; ${(v.item.engineState as { yt?: string } | undefined)?.yt}`)
              last = d.r
            } else {
              last = await end(run)
              if (last.error) story.push(`-N ${connections} left alone: ${last.error.code}: ${last.error.message}`)
            }
            if (last.error?.code === 'HANGS') break
          }
          done++
          const way = (v.item.engineState as { yt?: string } | undefined)?.yt ?? '?'
          ways.set(way, (ways.get(way) ?? 0) + 1)
          const say = (text: string): void => {
            wrong.push(`${v.id}: ${text}`)
            console.log(`${name} ${v.id}: ${text}\n  ${story.join('\n  ')}\n  in the folder: ${readdirSync(v.dir).join(', ')}; pieces asked for: ${v.asked.length}`)
          }
          if (!last.result) {
            say(`NOT FINISHED: ${last.error?.code}: ${last.error?.message} ${(last.error?.detail ?? '').slice(-300)}`)
            continue
          }
          const is = await fault(last, right)
          if (is) say(is)
          const others = readdirSync(v.dir).filter((n) => n !== basename(last.result!.filePath))
          if (others.length) say(`left for good: ${others.join(', ')}`)
        }
      })
    )
    console.log(`${name}: ${wrong.length} of ${done} wrong; in the end: ${[...ways].map(([w, n]) => `${n} x ${w}`).join(', ')}; ${happened} (seed ${SEED})`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 60_000)

  let old: Promise<AppEngine> | undefined
  it.skipIf(!have105()).each([
    ['in pieces', 'dashy'],
    ['as whole formats, because YouTube refused a piece', 'plain']
  ])('1.0.5 began it %s, and was paused', async (_, way) => {
    const selector = '299+141/b'
    const right = end(begin(lab, video(selector, {}), { engine }))
    const whole = files['299.mp4'].length + files['141.m4a'].length
    const chance = new Chance(SEED)
    const wrong: string[] = []
    let stopped = 0
    let next = 0
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let i = next++; i < TIMES; i = next++) {
          const v = video(selector, {}, chance)
          const connections = chance.one([1, 8, 16])
          // A later piece can be there before an earlier one.
          v.rules.ms = () => chance.next() * 1000
          v.rules.speed = 20e6
          if (way === 'plain') v.rules.wrong = (file, piece) => (file === '299.mp4' && piece > 3 ? 403 : undefined)
          const run = begin(lab, v, { engine: await (old ??= engineFrom(sourcesOf105(join(lab.base, 'v105')))), settings: { connections } })
          const goes = (): unknown => (run.states.at(-1) as { yt?: string } | undefined)?.yt
          const enough = (0.15 + 0.7 * chance.next()) * (way === 'plain' ? 20e6 : whole)
          let from: number | undefined
          const paused = await paused105(run, () => goes() === way && v.sent - (from ??= way === 'plain' ? v.sent : 0) > enough, !i)
          if (!i) expect(paused).toBe(true)
          if (!paused) continue
          stopped++
          // A piece that had only begun is not counted.
          const sizes = readdirSync(v.dir).filter((n) => !/\.part-Frag\d+\.part$/.test(n)).map((n): [string, number] => [n, (sizeIn(v.dir, n) ?? 0) / MIB])
          const there = sizes.reduce((sum, [, size]) => sum + size, 0)
          v.rules = { ms: () => 10, wrong: () => undefined }
          const sent = v.sent
          const r = await end(begin(lab, v, { engine, settings: { connections } }))
          const is = await fault(r, (await right).result!.filePath)
          const others = readdirSync(v.dir).filter((n) => n !== basename(r.result?.filePath ?? ''))
          console.log(
            `1.0.5 left ${sizes.map(([n, size]) => `${n} ${size.toFixed(1)}`).join(', ')} (${there.toFixed(1)} of ${(whole / MIB).toFixed(1)} MiB, -N ${connections}); then ${is ?? 'right'}, with ${((v.sent - sent) / MIB).toFixed(1)} MiB more; in the folder: ${readdirSync(v.dir).join(', ')}`
          )
          if (is || others.length) wrong.push(`${v.id}: ${is ?? `left for good: ${others.join(', ')}`}`)
        }
      })
    )
    console.log(`1.0.5 began it ${way}: ${wrong.length} of ${stopped} wrong (seed ${SEED})`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 60_000)
})
