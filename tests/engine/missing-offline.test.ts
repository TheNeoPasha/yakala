/**
 * A site that does not give one piece of a video, or no more of them, with the real yt-dlp and a server on this computer.
 * By itself yt-dlp leaves such a piece out and says the video is done (measured: exit code 0). What Yakala does
 * instead: src/main/engine/ytdlp/missing.ts. Every second of the test video is one piece, so what is in the finished
 * file can be told piece by piece.
 *
 * YAKALA_TIMES=30 does what depends on the moment 30 times instead of once.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { basename, join } from 'node:path'
import type { DownloadItem, DownloadRequest, MediaInfo } from '../../src/shared/types'
import type { DownloadTask, Engine, TaskResult } from '../../src/main/contracts'
import { createEngineWith } from '../../src/main/engine/ytdlp/facade'
import { fakeHttpEngine, fakeLimiter, mediaItem, recorder, settings, testLog } from './helpers/engine'
import { BUNDLED_BIN, ff, haveBinaries, ROOT, tool } from './helpers/media'

const BASE = join(ROOT, 'test-output', 'engine-missing')
const PIECES = 60
const FPS = 10
const STALL_MS = 10_000
const TIMES = Number(process.env.YAKALA_TIMES) || 1

/** What the server does instead of giving a piece: a status, an empty answer, none, or a page that says something. */
type Refusal = number | 'empty' | 'gone' | 'page' | undefined

describe.skipIf(!haveBinaries())('a piece that the site does not give (real yt-dlp)', () => {
  let engine: Engine
  let server: Server
  let root = ''
  /** The pieces that were asked for, in this order (yt-dlp's numbers: from 1). */
  let asked: string[] = []
  /** The pieces that were given. */
  let given: string[] = []
  /** Is a piece refused? By its number, for the picture ("v"), the sound ("a"), both in one ("m", "e"), the subtitles ("s"). */
  let refuse: (kind: string, piece: number) => Refusal = () => undefined
  /** The server takes no connection any more once it has been asked for this piece. */
  let goneAt = 0
  let gone = false
  let pieceMs = 15
  const sockets = new Set<Socket>()
  const S = settings({ embedThumbnail: false, embedMetadata: false, connections: 8 })

  const src = join(BASE, 'src')
  beforeAll(async () => {
    rmSync(BASE, { recursive: true, force: true })
    mkdirSync(src, { recursive: true })
    const hls = (name: string): string[] => ['-f', 'hls', '-hls_time', '1', '-hls_playlist_type', 'vod', '-hls_segment_filename', join(src, `${name}%02d.ts`), join(src, `${name}.m3u8`)]
    const picture = ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', String(FPS), '-keyint_min', String(FPS), '-sc_threshold', '0', '-bf', '0']
    const video = ['-f', 'lavfi', '-i', `testsrc2=size=160x90:rate=${FPS}`]
    const audio = ['-f', 'lavfi', '-i', 'sine=440:sample_rate=48000']
    writeFileSync(join(src, 'key.bin'), Buffer.from('0123456789abcdef', 'latin1'))
    writeFileSync(join(src, 'key.txt'), `key.bin\n${join(src, 'key.bin')}\n`)
    await ff(['-v', 'error', ...video, '-t', String(PIECES), ...picture, ...hls('v')])
    await ff(['-v', 'error', ...audio, '-t', String(PIECES), '-c:a', 'aac', ...hls('a')])
    // Picture and sound in one, open and encrypted (AES-128).
    await ff(['-v', 'error', ...video, ...audio, '-t', String(PIECES), ...picture, '-c:a', 'aac', ...hls('m')])
    await ff(['-v', 'error', ...video, ...audio, '-t', String(PIECES), ...picture, '-c:a', 'aac', '-hls_key_info_file', join(src, 'key.txt'), ...hls('e')])
    writeFileSync(
      join(src, 'master.m3u8'),
      '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="x",DEFAULT=YES,URI="a.m3u8"\n' +
        '#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=160x90,CODECS="avc1.42c00b,mp4a.40.2",AUDIO="a"\nv.m3u8\n'
    )
    // The same with subtitles: a line for every two seconds, six of them in a piece.
    const at = (s: number): string => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.000`
    const lines = (from: number): string => Array.from({ length: 6 }, (_, i) => `${at(from + i * 2)} --> ${at(from + i * 2 + 1)}\nsaniye ${from + i * 2}\n`).join('\n')
    for (let i = 0; i < 5; i++) writeFileSync(join(src, `s0${i}.vtt`), `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n\n${lines(i * 12)}`)
    writeFileSync(join(src, 's.m3u8'), `#EXTM3U\n#EXT-X-TARGETDURATION:12\n#EXT-X-PLAYLIST-TYPE:VOD\n${[0, 1, 2, 3, 4].map((i) => `#EXTINF:12,\ns0${i}.vtt`).join('\n')}\n#EXT-X-ENDLIST\n`)
    writeFileSync(
      join(src, 'subs.m3u8'),
      readFileSync(join(src, 'master.m3u8'), 'utf8')
        .replace('#EXT-X-STREAM-INF', '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",LANGUAGE="tr",NAME="Türkçe",URI="s.m3u8"\n#EXT-X-STREAM-INF')
        .replace('AUDIO="a"\n', 'AUDIO="a",SUBTITLES="s"\n')
    )
    server = createServer((q, r) => {
      const name = basename(new URL(q.url!, 'http://x').pathname)
      const piece = /^([avmes])(\d+)\.(?:ts|vtt)$/.exec(name)
      let data: Buffer
      try {
        data = readFileSync(join(src, name))
      } catch {
        return void r.writeHead(404).end()
      }
      if (!piece) return void r.writeHead(200, { 'content-type': name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'application/octet-stream', 'content-length': data.length }).end(data)
      const n = Number(piece[2]) + 1
      asked.push(piece[1] + n)
      if (gone || (goneAt && n >= goneAt)) {
        gone = true
        return void q.socket.destroy()
      }
      const no = refuse(piece[1], n)
      if (no === 'gone') return void q.socket.destroy()
      if (no === 'empty') return void r.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': 0 }).end()
      if (no === 'page') return void r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><p>Bulunamadı</p>')
      if (no) return void r.writeHead(no, { 'content-type': 'text/plain' }).end('no')
      setTimeout(() => {
        given.push(piece[1] + n)
        r.writeHead(200, { 'content-type': 'video/mp2t', 'content-length': data.length }).end(data)
      }, pieceMs)
    })
    server.on('connection', (s) => {
      sockets.add(s)
      s.on('close', () => sockets.delete(s))
      s.on('error', () => {})
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    engine = createEngineWith(
      { userDataDir: join(BASE, 'userdata'), bundledBinDir: BUNDLED_BIN, tempDir: join(BASE, 'tmp'), log: testLog },
      { httpEngine: fakeHttpEngine(), retrySleep: '0.1', joinedEveryMs: 100, lookStallMs: STALL_MS }
    )
    expect((await engine.init(() => {})).state).toBe('ready')
  }, 120_000)
  afterAll(async () => {
    await engine?.dispose()
    for (const s of sockets) s.destroy()
    server?.close()
    rmSync(BASE, { recursive: true, force: true, maxRetries: 5 })
  })
  beforeEach(() => {
    asked = []
    given = []
    refuse = () => undefined
    goneAt = 0
    gone = false
    pieceMs = 15
  })

  const times = (piece: string): number => asked.filter((x) => x === piece).length
  const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i)
  const all = range(1, PIECES)
  const without = (...missing: number[]): number[] => all.filter((n) => !missing.includes(n))
  /**
   * The pieces that did not come just once, and how often: "12:3", "13:2". The one after a missing one is asked for again on purpose:
   * in the look, to see that the site gives us something now, and after it, to see that yt-dlp goes on in the right place. Others
   * were on their way when a run was over; never all of them: then the video has begun anew for nothing.
   */
  const notOnce = (kind: string, but: number[], of = asked): string[] =>
    without(...but)
      .map((piece) => [piece, of.filter((x) => x === `${kind}${piece}`).length])
      .filter(([, n]) => n !== 1)
      .map((x) => x.join(':'))

  /** Which seconds of picture and sound the finished file has. */
  function secondsOf(file: string): { video: number[]; audio: number[] } {
    const of = (stream: string, least: number): number[] => {
      const out = execFileSync(tool('ffprobe')!, ['-v', 'error', '-select_streams', stream, '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file], { encoding: 'utf8' })
      const at = out.split(/\r?\n/).map(Number.parseFloat).filter(Number.isFinite)
      const start = Math.min(...at)
      return all.filter((s) => at.filter((t) => t - start >= s - 1 - 0.011 && t - start < s - 0.011).length >= least)
    }
    return { video: of('v:0', FPS), audio: of('a:0', 40) }
  }

  let n = 0
  /** `list`: the playlist. Each of them is probed anew: the addresses that the probe read are used once. */
  async function item(list = 'master', more: Partial<DownloadRequest> = {}): Promise<{ item: DownloadItem; dir: string }> {
    const url = `${root}/${list}.m3u8`
    const r = await engine.probe({ url }, S)
    if (r.type !== 'video') throw new Error(JSON.stringify(r))
    const info: MediaInfo = r.info
    const dir = join(BASE, 'out', `d${++n}`)
    mkdirSync(dir, { recursive: true })
    return { dir, item: mediaItem({ url, qualityId: 'best', formatSelector: info.qualities[0].formatSelector, title: 'parca', ...more }, dir, { title: 'parca' }) }
  }
  /** One start of the item, as the queue does it; its state goes on into the next one. */
  async function start(it: DownloadItem, limit = 0, during?: (task: DownloadTask) => void): Promise<TaskResult> {
    const cb = recorder()
    try {
      const task = engine.start(it, { settings: S, limiter: fakeLimiter(limit) }, cb)
      during?.(task)
      return await task.done
    } finally {
      it.engineState = cb.engineState && (JSON.parse(JSON.stringify(cb.engineState)) as Record<string, unknown>)
    }
  }
  const until = async (is: () => boolean): Promise<void> => {
    while (!is()) await new Promise((r) => setTimeout(r, 5))
  }

  it('one piece is not there: the video goes on after it, and the result says so', async () => {
    refuse = (kind, piece) => (kind === 'v' && piece === 12 ? 404 : undefined)
    const { item: it, dir } = await item()
    const r = await start(it)
    expect(r.missingPieces).toBe(1)
    expect(secondsOf(r.filePath)).toEqual({ video: without(12), audio: all })
    expect(readdirSync(dir)).toEqual([basename(r.filePath)])
    // Ten retries, then a look with two, and the same once more.
    expect(times('v12')).toBe(17)
    expect(notOnce('v', [12])).toEqual(['13:3'])
  }, 120_000)

  it('two pieces of the sound and the last of the picture, refused as some servers refuse what they do not have (403)', async () => {
    refuse = (kind, piece) => ((kind === 'a' && (piece === 5 || piece === 6)) || (kind === 'v' && piece === PIECES) ? 403 : undefined)
    const { item: it } = await item()
    const r = await start(it)
    expect(r.missingPieces).toBe(3)
    const has = secondsOf(r.filePath)
    expect(has.video).toEqual(without(PIECES))
    // A packet of sound may belong to both neighbours.
    expect(has.audio).not.toContain(5)
    expect(has.audio).toContain(8)
    expect(has.audio.length).toBeGreaterThanOrEqual(PIECES - 4)
  }, 120_000)

  it('more pieces in a row than there are connections', async () => {
    refuse = (kind, piece) => (kind === 'v' && piece >= 10 && piece <= 21 ? 404 : undefined)
    const { item: it } = await item()
    const r = await start(it)
    expect(r.missingPieces).toBe(12)
    expect(secondsOf(r.filePath).video).toEqual(without(...range(10, 21)))
    const again = notOnce('v', range(10, 21))
    expect(again.length, again.join()).toBeLessThan(4)
  }, 120_000)

  it('paused after them: the sound still belongs to the picture', async () => {
    refuse = (kind, piece) => (kind === 'v' && piece >= 10 && piece <= 21 ? 404 : undefined)
    const { item: it } = await item()
    pieceMs = 120
    await expect(start(it, 0, (task) => void until(() => given.includes('v26')).then(() => task.pause()))).rejects.toMatchObject({ code: 'paused' })
    const r = await start(it)
    expect(r.missingPieces).toBe(12)
    expect(secondsOf(r.filePath)).toEqual({ video: without(...range(10, 21)), audio: all })
  }, 120_000)

  it('the one after it does not come either, but for another reason: only the one that the site refuses is left out', async () => {
    let gone = 0
    refuse = (kind, piece) => (kind !== 'v' ? undefined : piece === 12 ? 404 : piece === 13 && ++gone <= 13 ? 'gone' : undefined)
    const { item: it } = await item()
    const r = await start(it)
    // All of them and more: so the look was without it too.
    expect(gone).toBeGreaterThan(13)
    expect(r.missingPieces).toBe(1)
    expect(secondsOf(r.filePath).video).toEqual(without(12))
  }, 120_000)

  it('the last ones: a few may be missing, more are a site that refuses the rest', async () => {
    refuse = (kind, piece) => (kind === 'v' && piece >= PIECES - 1 ? 404 : undefined)
    const { item: it } = await item()
    const r = await start(it)
    expect(r.missingPieces).toBe(2)
    expect(secondsOf(r.filePath).video).toEqual(without(PIECES - 1, PIECES))

    refuse = (kind, piece) => (kind === 'v' && piece >= PIECES - 7 ? 404 : undefined)
    const { item: other, dir } = await item()
    await expect(start(other)).rejects.toMatchObject({ code: 'pieces-refused', message: expect.stringContaining('HTTP 404') })
    expect(readdirSync(dir)).not.toContain('parca.mp4')
    expect(readdirSync(dir)).not.toContain('parca.f500.mp4')
    refuse = () => undefined
    const whole = await start(other)
    expect(whole.missingPieces).toBeUndefined()
    expect(secondsOf(whole.filePath)).toEqual({ video: all, audio: all })
  }, 240_000)

  it('picture and sound in one file, open and encrypted', async () => {
    for (const list of ['m', 'e']) {
      refuse = (_kind, piece) => (piece === 12 || piece === 30 || piece === 31 ? 404 : undefined)
      const { item: it, dir } = await item(list)
      const r = await start(it)
      expect(r.missingPieces, list).toBe(3)
      expect(secondsOf(r.filePath).video, list).toEqual(without(12, 30, 31))
      expect(readdirSync(dir), list).toEqual([basename(r.filePath)])
      expect(notOnce(list, [12, 30, 31]), list).toEqual(['13:3', '32:2'])
    }
  }, 240_000)

  it('so many in a row that ffmpeg would close the gap: what comes after them stays at its time, as the subtitles do', async () => {
    for (const list of ['m', 'master']) {
      refuse = (kind, piece) => (kind !== 'a' && piece >= 12 && piece <= 24 ? 404 : undefined)
      const { item: it } = await item(list)
      const r = await start(it)
      expect(r.missingPieces, list).toBe(13)
      expect(secondsOf(r.filePath), list).toEqual({ video: without(...range(12, 24)), audio: list === 'm' ? expect.arrayContaining([11, 26, 60]) : all })
    }
  }, 240_000)

  // yt-dlp writes an earlier piece in its place then, and finishes the file.
  it.each([['picture and sound apart', 'master', 'v'], ['in one file', 'm', 'm'], ['encrypted', 'e', 'e']])('an empty answer counts as a piece that is not there (%s)', async (_, list, kind) => {
    for (let i = 0; i < TIMES; i++) {
      asked = []
      refuse = (k, piece) => (k === kind && (piece === 12 || piece === 40) ? 'empty' : undefined)
      // So that some of it is known, and its pieces are gone, when it happens.
      pieceMs = i % 2 ? 15 : 80
      const { item: it, dir } = await item(list)
      const r = await start(it)
      expect(r.missingPieces).toBe(2)
      expect(secondsOf(r.filePath).video).toEqual(without(12, 40))
      expect(readdirSync(dir)).toEqual([basename(r.filePath)])
      const again = notOnce(kind, [12, 40])
      expect(again.length, again.join()).toBeLessThan(10)
      expect(times(`${kind}12`)).toBeLessThan(5)
    }
  }, 60_000 + 60_000 * TIMES)

  it('with a speed limit, where one connection does it all', async () => {
    refuse = (kind, piece) => (kind === 'v' && piece === 12 ? 404 : undefined)
    const { item: it } = await item()
    const r = await start(it, 20 * 1024 * 1024)
    expect(r.missingPieces).toBe(1)
    expect(secondsOf(r.filePath).video).toEqual(without(12))
  }, 120_000)

  it('the site refuses everything from one piece on: an error, no short video; when it gives them again the rest comes and nothing is missing', async () => {
    for (const limit of [0, 20 * 1024 * 1024]) {
      asked = []
      refuse = (kind, piece) => (kind === 'v' && piece >= 12 ? 403 : undefined)
      const { item: it, dir } = await item()
      await expect(start(it, limit), String(limit)).rejects.toMatchObject({ code: 'pieces-refused', message: expect.stringContaining('HTTP 403') })
      // (The sound is whole, in a file of its own.)
      expect(readdirSync(dir)).not.toContain('parca.mp4')
      expect(it.engineState).toMatchObject({ refused: { [`${(it.engineState as { work: string }).work}.f500.mp4`]: { piece: 12, times: 1 } } })
      // The person tries again: still refused, and still nothing is left out.
      await expect(start(it, limit)).rejects.toMatchObject({ code: 'pieces-refused' })
      refuse = () => undefined
      const r = await start(it, limit)
      expect(r.missingPieces).toBeUndefined()
      expect(secondsOf(r.filePath)).toEqual({ video: all, audio: all })
      for (const piece of all.slice(0, 11)) expect(times(`v${piece}`), `v${piece}`).toBe(1)
    }
  }, 240_000)

  it('it stops giving us anything while a piece is asked for again: that one is not left out either', async () => {
    let blocked = false
    refuse = (kind, piece) => {
      if (kind !== 'v') return undefined
      if (piece === 12) blocked ||= given.includes('v25')
      return blocked || piece === 12 ? 403 : undefined
    }
    const { item: it } = await item()
    await expect(start(it)).rejects.toMatchObject({ code: 'pieces-refused' })
    expect(given.filter((x) => x.startsWith('v')).length).toBeGreaterThan(20)
    refuse = () => undefined
    const r = await start(it)
    expect(r.missingPieces).toBeUndefined()
    expect(secondsOf(r.filePath)).toEqual({ video: all, audio: all })
    expect(notOnce('v', [], given)).toEqual(['13:2'])
  }, 120_000)

  it('refused at first, and there with the new addresses', async () => {
    let no = 0
    refuse = (kind, piece) => (kind === 'v' && piece === 12 && ++no <= 11 ? 404 : undefined)
    const { item: it } = await item()
    const r = await start(it)
    expect(r.missingPieces).toBeUndefined()
    expect(secondsOf(r.filePath)).toEqual({ video: all, audio: all })
  }, 120_000)

  it('it refuses everything for a while, and gives it again in the middle of a look: nothing is missing', async () => {
    for (const limit of [0, 20 * 1024 * 1024]) {
      asked = []
      let open = false
      refuse = (kind, piece) => {
        if (kind !== 'v' || piece < 12) return undefined
        // Two more have been asked for in vain by then.
        open ||= piece === 14 && times('v12') > 11 && times('v14') > (limit ? 0 : 11)
        return open ? undefined : 403
      }
      const { item: it } = await item()
      const r = await start(it, limit)
      expect(r.missingPieces, String(limit)).toBeUndefined()
      expect(secondsOf(r.filePath), String(limit)).toEqual({ video: all, audio: all })
    }
  }, 240_000)

  it('paused in the middle of a look, and begun again', async () => {
    refuse = (kind, piece) => (kind === 'v' && piece === 12 ? 404 : undefined)
    const { item: it } = await item()
    pieceMs = 150
    const paused = start(it, 0, (task) => void until(() => times('v12') >= 12).then(() => task.pause()))
    await expect(paused).rejects.toMatchObject({ code: 'paused' })
    expect(times('v12')).toBeLessThan(15)
    const r = await start(it)
    expect(r.missingPieces).toBe(1)
    expect(secondsOf(r.filePath)).toEqual({ video: without(12), audio: all })
  }, 120_000)

  it('an error of the site’s own for one piece: the queue tries again twice, then the piece counts as missing', async () => {
    refuse = (kind, piece) => (kind === 'v' && piece === 12 ? 500 : undefined)
    const { item: it } = await item()
    // (The first start asks twice: from what the probe read, then from the page.)
    await expect(start(it)).rejects.toMatchObject({ code: 'network' })
    const r = await start(it)
    expect(r.missingPieces).toBe(1)
    expect(secondsOf(r.filePath).video).toEqual(without(12))
  }, 120_000)

  it('the last ones do not come, and everything else has been there for some time: that they are the last ones is known all the same', async () => {
    refuse = (kind, piece) => (kind === 'v' && piece === PIECES ? 500 : undefined)
    const { item: it } = await item()
    await expect(start(it)).rejects.toMatchObject({ code: 'network' })
    const r = await start(it)
    expect(r.missingPieces).toBe(1)
    expect(secondsOf(r.filePath)).toEqual({ video: without(PIECES), audio: all })

    asked = []
    refuse = (kind, piece) => (kind === 'v' && piece > PIECES - 2 ? 404 : undefined)
    const { item: other } = await item()
    await expect(start(other, 0, (task) => void until(() => times(`v${PIECES - 1}`) >= 12).then(() => task.pause()))).rejects.toMatchObject({ code: 'paused' })
    const rest = await start(other)
    expect(rest.missingPieces).toBe(2)
    expect(secondsOf(rest.filePath)).toEqual({ video: without(PIECES - 1, PIECES), audio: all })
  }, 240_000)

  it('the connection is gone in the middle: an error, and the next try has the whole video', async () => {
    for (const limit of [0, 20 * 1024 * 1024]) {
      gone = false
      goneAt = 12
      const { item: it, dir } = await item()
      await expect(start(it, limit), String(limit)).rejects.toMatchObject({ code: 'network' })
      expect(readdirSync(dir)).not.toContain('parca.mp4')
      gone = false
      goneAt = 0
      const r = await start(it, limit)
      expect(r.missingPieces).toBeUndefined()
      expect(secondsOf(r.filePath)).toEqual({ video: all, audio: all })
    }
  }, 240_000)

  const linesOf = (text: string): number[] => [...text.matchAll(/saniye (\d+)/g)].map((m) => Number(m[1]))
  it.each([['beside the video', false], ['in it', true]])('a piece of the subtitles is not there, %s: that is no reason to call the video a failure', async (_, embed) => {
    refuse = (kind, piece) => (kind === 's' && piece === 3 ? 404 : undefined)
    // As the settings have "pt-br" for a site's "pt-BR": yt-dlp takes a language in any case.
    const { item: it, dir } = await item('subs', { subtitles: { enabled: true, langs: ['TR'], auto: false, embed } })
    const r = await start(it)
    expect(r.missingPieces).toBeUndefined()
    expect(secondsOf(r.filePath)).toEqual({ video: all, audio: all })
    expect(readdirSync(dir)).toEqual(embed ? ['parca.mp4'] : ['parca.mp4', 'parca.tr.srt'])
    // The lines of the other pieces, each once.
    const text = embed ? execFileSync(tool('ffmpeg')!, ['-v', 'error', '-i', r.filePath, '-map', '0:s:0', '-f', 'srt', '-'], { encoding: 'utf8' }) : readFileSync(join(dir, 'parca.tr.srt'), 'utf8')
    expect(linesOf(text)).toEqual(range(0, 29).map((i) => i * 2).filter((s) => s < 24 || s >= 36))
    // (The video may have begun when the run that met it was ended.)
    for (const piece of all) expect(times(`v${piece}`), `v${piece}`).toBeLessThan(3)
  }, 120_000)

  it('a piece of the subtitles is not there, and only a part of the video is wanted', async () => {
    refuse = (kind, piece) => (kind === 's' && piece === 3 ? 404 : undefined)
    const { item: it, dir } = await item('subs', { subtitles: { enabled: true, langs: ['tr'], auto: false, embed: false }, clip: { start: 20, end: 40 }, duration: PIECES })
    const r = await start(it)
    const name = basename(r.filePath, '.mp4')
    expect(readdirSync(dir).sort()).toEqual([`${name}.mp4`, `${name}.tr.srt`])
    expect(linesOf(readFileSync(join(dir, `${name}.tr.srt`), 'utf8'))).toEqual([20, 22, 36, 38])
    expect(secondsOf(r.filePath).video).toHaveLength(20)
  }, 120_000)

  it('the site gives none of the subtitles: they are not asked for without end, and the video comes', async () => {
    refuse = (kind) => (kind === 's' ? 404 : undefined)
    const { item: it, dir } = await item('subs', { subtitles: { enabled: true, langs: ['tr'], auto: false, embed: true } })
    const r = await start(it)
    expect(secondsOf(r.filePath)).toEqual({ video: all, audio: all })
    expect(readdirSync(dir)).toEqual(['parca.mp4'])
    // 11 times each by several connections, 3 times each by one that goes on without them, and that is it.
    expect(asked.filter((x) => x.startsWith('s')).length).toBeLessThanOrEqual(5 * 14)
  }, 120_000)

  // yt-dlp reads them (the video's it only puts together), and ends at one that is none.
  it('a page comes instead of a piece of the subtitles: the video comes without them', async () => {
    refuse = (kind, piece) => (kind === 's' && piece === 3 ? 'page' : undefined)
    const { item: it, dir } = await item('subs', { subtitles: { enabled: true, langs: ['tr'], auto: false, embed: false } })
    const r = await start(it)
    expect(r.missingPieces).toBeUndefined()
    expect(secondsOf(r.filePath)).toEqual({ video: all, audio: all })
    expect(readdirSync(dir)).toEqual(['parca.mp4'])
  }, 120_000)

  it('the first piece is never left out', async () => {
    refuse = (kind, piece) => (kind === 'v' && piece === 1 ? 404 : undefined)
    const { item: it, dir } = await item()
    await expect(start(it)).rejects.toMatchObject({ code: 'pieces-refused' })
    expect(readdirSync(dir)).not.toContain('parca.mp4')
    // From what the probe read, and from the page.
    expect(times('v1')).toBe(22)
  }, 120_000)

  it('what is told is what the site said: nothing comes at all, only the sound does not, "too many requests" in the middle', async () => {
    const why = async (no: typeof refuse): Promise<string> => {
      asked = []
      refuse = no
      return start((await item()).item).then(
        () => 'finished',
        (e: { code: string }) => e.code
      )
    }
    expect(await why(() => 403)).toBe('login-required')
    expect(await why(() => 404)).toBe('not-found')
    expect(await why(() => 'empty')).toBe('network')
    expect(await why((kind) => (kind === 'a' ? 403 : undefined))).toBe('pieces-refused')
    expect(await why((_kind, piece) => (piece > 12 ? 'empty' : undefined))).toBe('pieces-refused')
    // It refuses them, and says only in the look that it is about us.
    expect(await why((kind, piece) => (kind !== 'v' || piece < 12 ? undefined : times('v12') > 11 ? 429 : 404))).toBe('rate-limited')
    expect(await why((kind, piece) => (kind !== 'v' || piece < 12 ? undefined : times('v12') > 11 ? 401 : 404))).toBe('login-required')
  }, 240_000)
})
