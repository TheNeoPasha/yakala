/**
 * The cut of a part with the real ffmpeg, in the codecs and containers people get: what comes out is compared with the
 * file it was cut from packet by packet (helpers/clip-media.ts cutOf), not with what cut.ts itself thinks of it. And
 * cuts made wrong on purpose: cut.ts has to notice every one of them, because ffmpeg is not always the build it was
 * written with.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { checkSound, CutError, cutClip, faults, madeEdges } from '../../src/main/engine/ytdlp/clip/cut'
import { cutOf, ffprobeJson, makeSamples, SAMPLE_LENGTH, SAMPLES } from './helpers/clip-media'
import { ff, haveBinaries, ROOT, tool } from './helpers/media'

const BASE = join(ROOT, 'test-output', 'engine-cut')
const run = haveBinaries() ? describe.concurrent : describe.skip
const tools = { ffmpeg: tool('ffmpeg') as string, ffprobe: tool('ffprobe') as string }
type Name = (typeof SAMPLES)[number]

let sample: Awaited<ReturnType<typeof makeSamples>>
let n = 0
const folder = (): string => {
  const d = join(BASE, `c${++n}`)
  mkdirSync(d, { recursive: true })
  return d
}
/** Cuts in a folder of its own, where nothing but the part may be left. */
async function cut(input: string, start: number, end?: number): Promise<{ file: string; key: number }> {
  const dir = folder()
  const file = join(dir, `part.temp${extname(input)}`)
  const r = await cutClip({ ...tools, input, temp: file, start, end })
  if ('missing' in r) throw new Error(r.missing)
  expect(readdirSync(dir)).toEqual([`part.temp${extname(input)}`])
  expect(statSync(file).size).toBe(r.size)
  return { file, key: r.key }
}
/** From 10.5 to 16, once for all tests. */
const usual = new Map<Name, ReturnType<typeof cut>>()
const usualCut = (name: Name): ReturnType<typeof cut> => usual.get(name) ?? usual.set(name, cut(sample(name), 10.5, 16)).get(name)!

beforeAll(async () => {
  if (haveBinaries()) sample = await makeSamples(join(ROOT, 'test-output', 'engine-media'))
}, 240_000)
afterAll(() => rmSync(BASE, { recursive: true, force: true, maxRetries: 3 }))

run('a part cut out of a file (real ffmpeg)', () => {
  /** Where the samples' keyframes are. */
  const keys: Partial<Record<Name, (start: number) => number>> = {
    'vfr.mp4': (s) => [0, 3.167, 6.333, 9.567, 12.7, 15.867, 19].findLast((k) => k <= s) as number,
    'slides.mp4': (s) => Math.floor(s / 5) * 5,
    'headless.mkv': (s) => Math.max(3, Math.floor(s / 3) * 3)
  }
  const parts: Array<[name: Name, start: number, end?: number]> = [
    ...SAMPLES.filter((x) => !/^a\./.test(x)).map((name): [Name, number, number] => [name, 10.5, 16]),
    // from the beginning; one second; to the end; exactly from a keyframe on
    ...([[0, 5], [12.4, 13.4], [17], [9, 12]] as Array<[number, number?]>).map(([start, end]): [Name, number, number?] => ['h264.mp4', start, end]),
    ['vp9.webm', 0.1, 1.1],
    ['hevc.mp4', 17],
    ['headless.mkv', 1, 5],
    ['late.mkv', 0, 5]
  ]

  it.each(parts)('%s from %s to %s: the picture from its keyframe, the sound from the same moment', async (name, start, end) => {
    const whole = sample(name)
    const { file, key } = await (start === 10.5 ? usualCut(name) : cut(whole, start, end))
    const { video, audio } = await cutOf(file, whole)
    const last = end ?? SAMPLE_LENGTH
    const expected = (keys[name] ?? ((s: number) => Math.floor(s / 3) * 3))(start)
    expect(key).toBeCloseTo(expected, 2)
    expect(video.key).toBe(true)
    // HEVC: a picture that is decoded after the keyframe and shown before it comes along
    expect(video.first).toBeGreaterThan(expected - 0.04)
    expect(video.zero).toBeGreaterThan(expected - 0.04)
    expect(video.zero).toBeLessThan(expected + 0.002)
    if (name !== 'slides.mp4') expect(Math.abs(video.last - last)).toBeLessThan(0.2)
    expect(video.drift).toBeLessThan(0.003)
    // The sample's sound: from 8 s on in one, over after 7 s in another.
    const heard = name === 'late.mkv' ? last > 8 : name !== 'short.mp4'
    expect(audio).toHaveLength(heard ? (name === 'two.mkv' ? 2 : 1) : 0)
    for (const a of audio) {
      expect(a.zero).toBeCloseTo(video.zero, 2)
      // A program that ignores edit lists: less than two packets off, and one picture that HEVC has before its keyframe.
      expect(Math.abs(a.zeroRaw - video.zeroRaw)).toBeLessThan(0.043 + (/^(?:hevc|hdr)/.test(name) ? 0.034 : 0))
      expect(a.first - video.zero).toBeLessThan(0.05)
      expect(Math.abs(a.last - last)).toBeLessThan(0.05)
      expect([a.hidden, a.drift < 0.003]).toEqual([0, true])
    }
  })

  it.each(['a.m4a', 'a.opus', 'a.mp3'] as const)('%s: from the asked moment on, with its cover and its tags', async (name) => {
    const whole = sample(name)
    for (const [start, end, made] of [[10.5, 16, usualCut(name)], [17, SAMPLE_LENGTH, cut(whole, 17)]] as const) {
      const { file } = await made
      const [a] = (await cutOf(file, whole)).audio
      expect([a.first, a.zero].every((t) => Math.abs(t - start) < 0.05), `${a.first} ${a.zero}`).toBe(true)
      expect(Math.abs(a.last - end)).toBeLessThan(0.05)
    }
    const { streams, format } = await ffprobeJson((await usualCut(name)).file, ['-show_streams', '-show_format'])
    expect(streams.map((s: any) => s.codec_type)).toEqual(name === 'a.opus' ? ['audio'] : ['audio', 'video'])
    if (name !== 'a.opus') expect([streams[1].disposition.attached_pic, format.tags.title]).toEqual([1, 'Ses'])
  })

  it('FLAC is written anew: the same samples, the part’s own length, the cover', async () => {
    const { file } = await usualCut('a.flac')
    const sound = (input: string, ...more: string[]): Promise<string> => ff([...more, '-i', input, '-map', '0:a', '-f', 'md5', '-'])
    expect(await sound(file)).toBe(await sound(sample('a.flac'), '-ss', '10.5', '-t', '5.5'))
    const { streams, format } = await ffprobeJson(file, ['-show_streams', '-show_format'])
    expect(Number(format.duration)).toBeCloseTo(5.5, 3)
    expect(streams.map((s: any) => s.codec_name)).toEqual(['flac', 'mjpeg'])
  })

  it('what a file says about itself stays: HDR light values, languages, which sound is the first, the cover', async () => {
    const about = async (file: string): Promise<unknown[]> =>
      (await ffprobeJson(file, ['-show_streams'])).streams.map((s: any) => [s.codec_name, s.pix_fmt, s.color_transfer, s.color_primaries, s.side_data_list?.filter((x: any) => /light|display/i.test(x.side_data_type)), s.tags?.language, s.disposition?.default, s.disposition?.attached_pic])
    for (const name of ['av1.mkv', 'two.mkv', 'cover.mkv', 'hdr.mp4'] as const) expect(await about((await usualCut(name)).file), name).toEqual(await about(sample(name)))
    const text = JSON.stringify(await about(sample('av1.mkv')))
    for (const part of ['smpte2084', '"max_luminance":"1000/1"', '"max_content":1000']) expect(text).toContain(part)
  })

  it.each(['subs.mkv', 'subs.mp4'] as const)('%s: the lines in it come when they did', async (name) => {
    const { file } = await usualCut(name)
    const lines = [...(await ff(['-i', file, '-map', '0:s', '-f', 'srt', '-'])).matchAll(/(\S+) --> (\S+)\s+(\S.*)/g)].map((m) => m.slice(1))
    // The picture starts at 9: "satır 3" is there from 9.5 to 11.
    expect(lines.map((l) => [l[0], l[2].trim()])).toEqual([['00:00:00,500', 'satır 3'], ['00:00:03,500', 'satır 4'], ['00:00:06,500', 'satır 5']])
  })

  it('chapters: the part’s own, whatever their titles have in them', async () => {
    const dir = folder()
    const titles = ['a=b; #1 \\ c', 'Yemek: "tarif"', '[CHAPTER] START=0']
    writeFileSync(join(dir, 'c.txt'), [';FFMETADATA1', ...titles.flatMap((t, i) => ['[CHAPTER]', 'TIMEBASE=1/1', `START=${i * 6}`, `END=${i === 2 ? SAMPLE_LENGTH : i * 6 + 6}`, `title=${t.replace(/[=;#\\]/g, '\\$&')}`])].join('\n'))
    const input = join(dir, 'in.mkv')
    await ff(['-i', sample('h264.mkv'), '-i', join(dir, 'c.txt'), '-map_metadata', '1', '-c', 'copy', input])
    const { chapters } = await ffprobeJson((await cut(input, 4, 16)).file, ['-show_chapters'])
    expect(chapters.map((c: any) => [Number(c.start_time), Number(c.end_time), c.tags.title])).toEqual([[0, 3, titles[0]], [3, 9, titles[1]], [9, 13, titles[2]]])
  })

  it('a path of more than 260 characters', async () => {
    const dir = `\\\\?\\${join(resolve(folder()), ...Array.from({ length: 5 }, () => 'klasör '.repeat(7).trim()))}`
    mkdirSync(dir, { recursive: true })
    const plain = dir.slice(4)
    expect(plain.length).toBeGreaterThan(260)
    copyFileSync(sample('h264.mkv'), join(dir, 'in.mkv'))
    expect(await cutClip({ ...tools, input: join(plain, 'in.mkv'), temp: join(plain, 'in.temp.mkv'), start: 10.5, end: 16 })).toMatchObject({ key: 9 })
    expect(readdirSync(dir).sort()).toEqual(['in.mkv', 'in.temp.mkv'])
  })

  it('nothing at that moment, or no video at all: an error, and nothing is left', async () => {
    const dir = folder()
    const bad = join(dir, 'x.mp4')
    writeFileSync(bad, 'this is a page, not a video')
    for (const [input, start] of [[sample('a.opus'), 30], [bad, 1]] as const) {
      await expect(cutClip({ ...tools, input, temp: join(dir, 'x.temp.mp4'), start, end: start + 5 })).rejects.toThrow(CutError)
    }
    expect(readdirSync(dir)).toEqual(['x.mp4'])
  })

  it('stopped on the way: nothing is left', async () => {
    const dir = folder()
    // at once; while the pieces are put in order; while it is cut or checked
    for (const file of [undefined, 'x.temp.temp.mp4', 'x.temp.mp4']) {
      const stop = new AbortController()
      const r = expect(cutClip({ ...tools, input: sample('h264.mp4'), temp: join(dir, 'x.temp.mp4'), start: 10.5, end: 16, raw: true, signal: stop.signal })).rejects.toThrow(CutError)
      if (file) await vi.waitUntil(() => existsSync(join(dir, file)), { interval: 1, timeout: 20_000 })
      stop.abort()
      await r
      expect(readdirSync(dir), file).toEqual([])
    }
  })

  /** As other ways of cutting, and an ffmpeg with other ideas, would make it: `0` is the right one, `1` the whole. */
  const wrong: Array<[name: Name, what: string, says: RegExp, args: string[]]> = [
    ['h264.mp4', 'sound late', /sound \(aac\): 0\.3/, ['-i', '0', '-itsoffset', '0.3', '-i', '0', '-map', '0:v', '-map', '1:a']],
    ['h264.mp4', 'sound early', /sound \(aac\): -0\./, ['-i', '0', '-ss', '0.2', '-i', '0', '-map', '0:v', '-map', '1:a']],
    ['h264.mp4', 'too short', /last picture/, ['-i', '0', '-t', '5.5', '-map', '0']],
    ['h264.mp4', 'too long', /last picture/, ['-ss', '9.01', '-i', '1', '-t', '8.2', '-map', '0']],
    ['h264.mp4', 'no picture', /picture is missing/, ['-i', '0', '-map', '0:a']],
    ['h264.mp4', 'no sound', /sound \(aac\): missing/, ['-i', '0', '-map', '0:v']],
    // ffmpeg's usual answers to "cut it here"
    ['h264.mp4', 'sought in the input', /./, ['-ss', '10.5', '-i', '1', '-t', '5.5', '-map', '0']],
    ['h264.mp4', 'sought in the output', /./, ['-i', '1', '-ss', '10.5', '-t', '5.5', '-map', '0']],
    ['vp9.webm', 'sought in the output', /keyframe|begins/, ['-i', '1', '-ss', '10.5', '-t', '5.5', '-map', '0']],
    ['hevc.mkv', 'another sound', /sound \(aac\): missing/, ['-i', '0', '-map', '0', '-c:a', 'ac3']],
    ['two.mkv', 'one sound of two', /^sound \(aac\): missing/, ['-i', '0', '-map', '0:v', '-map', '0:a:1']],
    ['a.m4a', 'too short', /^sound/, ['-i', '0', '-t', '5.2', '-map', '0:a']],
    ['a.opus', 'too long', /^sound/, ['-ss', '10.5', '-i', '1', '-t', '6', '-map', '0:a']]
  ]
  it.each(wrong)('%s cut wrong is never taken for right: %s', async (name, _what, says, args) => {
    const good = await usualCut(name)
    const right = await madeEdges(tools, good.file)
    const key = right.find((e) => e.kind === 'video')?.head?.at ?? 0
    const bad = join(folder(), `bad${extname(name)}`)
    const as = args.indexOf('-c:a')
    const files = args.map((a, i) => (args[i - 1] === '-i' ? (a === '0' ? good.file : sample(name)) : a))
    await ff([...(as < 0 ? files : files.slice(0, as)), '-c', 'copy', ...(as < 0 ? [] : files.slice(as)), bad])
    expect(faults(right, right, key)).toEqual([])
    expect(faults(right, await madeEdges(tools, bad), key).join(' / ')).toMatch(says)
  })

  it('sound that yt-dlp cut while it rewrote it', async () => {
    const right = join(folder(), 'right.opus')
    await ff(['-i', sample('a.opus'), '-ss', '10.5', '-t', '5.5', '-c', 'copy', right])
    const is = 'the sound is at 0.014 s to 5.514 s instead of 0 to'
    expect(await checkSound({ ...tools, file: right, start: 10.5, end: 16 })).toEqual({ key: 10.5, size: statSync(right).size })
    expect(await checkSound({ ...tools, file: right, start: 10.5 })).toMatchObject({ key: 10.5 })
    // longer than asked for
    await expect(checkSound({ ...tools, file: right, start: 10.5, end: 14 })).rejects.toMatchObject({ lines: [`${is} 3.5 s`] })
    // shorter: the video's sound is over, or its pieces do not have the rest
    expect(await checkSound({ ...tools, file: right, start: 10.5, end: 19 })).toMatchObject({ key: 10.5 })
    expect(await checkSound({ ...tools, file: right, start: 10.5, end: 19, holes: { more: ['audio'] } })).toEqual({ missing: `${is} 8.5 s` })
    const empty = `${right}.empty.opus`
    writeFileSync(empty, readFileSync(right).subarray(0, 100))
    await expect(checkSound({ ...tools, file: empty, start: 10.5, end: 16 })).rejects.toThrow(CutError)
  })
})
