/** "Download 1:20–1:50 of this video" through the MCP bridge, against the real API server with a scripted manager. */
import { afterEach, describe, expect, it } from 'vitest'
import { startApiServer } from '../../src/main/core/api-server'
import { nullLogger } from '../../src/main/util/logger'
import { EXTENSION_ORIGINS } from '../../src/shared/constants'
import { fakeManager, fakeSettings, freePortWindow } from '../api/helpers'
// @ts-expect-error plain JavaScript
import { clipOf, clockOf, createBridge, secondsOf } from '../../mcp/yakala-mcp.mjs'

const KEY = 'c0ffee11'.repeat(8)
const clean: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const c of clean.splice(0).reverse()) await c()
})

async function boot(ping?: (answer: Record<string, unknown>) => void) {
  const manager = fakeManager()
  const port = await freePortWindow()
  const server = await startApiServer({
    manager,
    settings: fakeSettings({ apiPort: port }),
    log: nullLogger,
    appVersion: '1.0.6',
    allowedOrigins: [...EXTENSION_ORIGINS],
    localToken: KEY,
    emitIntent() {},
    onExtensionSeen() {}
  })
  clean.push(() => server.close())
  let at = server.port
  if (ping) {
    // An app between the bridge and the real one: changes what `ping` answers (an older Yakala knows no parts).
    const { createServer } = await import('node:http')
    const proxy = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        void (async () => {
          const r = await fetch(`http://127.0.0.1:${server.port}${req.url}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-yakala-client': 'mcp/test', ...(req.headers['x-yakala-token'] ? { 'x-yakala-token': String(req.headers['x-yakala-token']) } : {}) }, body: Buffer.concat(chunks) })
          const answer = (await r.json()) as Record<string, unknown>
          if (req.url === '/v1/ping') ping(answer)
          res.writeHead(r.status, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
        })()
      })
    })
    await new Promise<void>((done) => proxy.listen(0, '127.0.0.1', done))
    clean.push(() => new Promise<void>((done) => proxy.close(() => done())))
    at = (proxy.address() as { port: number }).port
  }
  const sent: any[] = []
  // Behind the proxy no key can be proven for its port: as an app from before the key.
  const bridge = createBridge({ send: (m: any) => sent.push(m), ports: [at], start: () => false, keys: () => (ping ? [] : [KEY]), pollMs: 5 })
  let id = 0
  const request = async (method: string, params?: Record<string, unknown>): Promise<any> => {
    const mine = ++id
    bridge.handle({ jsonrpc: '2.0', id: mine, method, params })
    await expect.poll(() => sent.some((m) => m.id === mine)).toBe(true)
    return sent.find((m) => m.id === mine).result
  }
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await request('tools/call', { name, arguments: args })
    return { isError: !!r.isError, text: r.content[0].text as string, data: r.isError ? undefined : JSON.parse(r.content[0].text) }
  }
  return { manager, request, call }
}

const video = (url: string) => ({
  type: 'video' as const,
  info: {
    url,
    id: 'v',
    title: 'V',
    extractor: 'X',
    site: 'x',
    duration: 754.3,
    qualities: [],
    formats: [],
    subtitles: [],
    chapters: [
      { start: 0, end: 75.5, title: 'Giriş' },
      { start: 75.5, end: 140, title: 'Kalkış' },
      { start: 140, end: 754.3, title: 'Yol' }
    ]
  }
})

describe('"download 1:20–1:50 of this video"', () => {
  it('asks Yakala for that part and answers which part it is', async () => {
    const { manager, call } = await boot()
    manager.probeImpl = async (r) => video(r.url)
    const r = await call('download', { url: 'https://x.test/v', start: '1:20', end: '1:50', wait_seconds: 0 })
    expect(manager.addCalls[0][0]).toMatchObject({ clip: { start: 80, end: 110 }, qualityId: 'compat-best' })
    expect(r.data.downloads[0].part).toBe('1:20-1:50')
  })

  it('info lists the chapters as start and end take them', async () => {
    const { manager, call } = await boot()
    manager.probeImpl = async (r) => video(r.url)
    expect((await call('info', { url: 'https://x.test/v' })).data.chapters).toEqual([
      { title: 'Giriş', start: '0:00', end: '1:15.5' },
      { title: 'Kalkış', start: '1:15.5', end: '2:20' },
      { title: 'Yol', start: '2:20', end: '12:34.3' }
    ])
    manager.probeImpl = async (r) => ({ type: 'video', info: { ...video(r.url).info, chapters: Array.from({ length: 130 }, (_x, i) => ({ start: i, end: i + 1, title: `${i}` })) } })
    const many = (await call('info', { url: 'https://x.test/w' })).data
    expect(many.chapters).toHaveLength(100)
    expect(many.chapters_note).toMatch(/first 100 of 130/)
  })

  it('says why a part cannot be had, before anything is queued', async () => {
    const { manager, call } = await boot()
    manager.probeImpl = async (r) => video(r.url)
    expect((await call('download', { url: 'https://x.test/v', start: '20:00' })).text).toMatch(/only 12:34 long: nothing begins at 20:00/)
    expect((await call('download', { url: 'https://x.test/v', start: '1:50', end: '1:20' })).text).toMatch(/"end" must be at least one second after "start"/)
    expect((await call('download', { url: 'https://x.test/v', start: 'soon' })).text).toMatch(/"start" must be a time like/)
    manager.probeImpl = async (q) => ({ type: 'file', file: { url: q.url, filename: 'v.mp4', resumable: true } })
    expect((await call('download', { url: 'https://x.test/v.mp4', start: 5 })).text).toMatch(/saved whole/)
    expect(manager.addCalls).toHaveLength(0)
    // the last second is there
    manager.probeImpl = async (r) => ({ type: 'video', info: { ...video(r.url).info, duration: 64.1 } })
    expect((await call('download', { url: 'https://x.test/v', start: '1:03.1', wait_seconds: 0 })).isError).toBe(false)
  })

  it('an older Yakala would download the whole video: it is not asked', async () => {
    const { manager, call } = await boot((answer) => {
      delete answer.features
      delete answer.proof
    })
    const r = await call('download', { url: 'https://x.test/v', start: '1:20', end: '1:50' })
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/update it to 1\.0\.6 or newer/)
    expect(manager.addCalls).toHaveLength(0)
  })
})

describe('what a language model reads leads it to the right call', () => {
  /** A page read, and what Yakala is asked for when the model does what the texts of the tools say. */
  async function model() {
    const { manager, request, call } = await boot()
    manager.probeImpl = async (r) => video(r.url)
    const { tools } = await request('tools/list')
    const said = (name: string): string => tools.find((t: { name: string }) => t.name === name).description
    const times = (name: string): string => tools.find((t: { name: string }) => t.name === 'download').inputSchema.properties[name].description
    const asked = async (args: Record<string, unknown>) => {
      const r = await call('download', { url: 'https://x.test/v', wait_seconds: 0, ...args })
      expect(r.text, JSON.stringify(args)).toContain('"downloads"')
      return manager.addCalls.at(-1)?.[0].clip
    }
    return { call, said, times, asked }
  }

  it('"1:20 to 1:50 of this video"', async () => {
    const { said, asked } = await model()
    const [, from, to, start, end] = /"([0-9:]+) to ([0-9:]+) of this video" is `start` "([0-9:]+)" with `end` "([0-9:]+)"/.exec(said('download')) as RegExpExecArray
    expect([start, end]).toEqual([from, to])
    expect(await asked({ start, end })).toEqual({ start: 80, end: 110 })
  })

  it('"the first 30 seconds"', async () => {
    const { said, asked } = await model()
    const [, seconds, end] = /"the first ([0-9]+) seconds" is `end` "([0-9:]+)" alone/.exec(said('download')) as RegExpExecArray
    expect(await asked({ end })).toEqual({ start: 0, end: Number(seconds) })
  })

  it('"the last minute": the length that info tells', async () => {
    const { said, asked, call } = await model()
    const [, field, seconds] = /call `info` first: .*"the last minute" is `start` = its `([a-z_]+)` - ([0-9]+), without `end`/.exec(said('download')) as RegExpExecArray
    const info = (await call('info', { url: 'https://x.test/v' })).data
    expect(await asked({ start: info[field] - Number(seconds) })).toEqual({ start: 694 })
    // counting from the end, as some programs take it, is told how it is done here
    expect((await call('download', { url: 'https://x.test/v', start: '-1:00' })).text).toBe('"start" must be a time like "1:20" or "1:02:03", or a number of seconds, counted from the beginning of the video.')
  })

  it('"the part about the take-off": the times that info lists, and the file is called after the chapter', async () => {
    const { said, asked, call } = await model()
    expect(said('download')).toContain('lists the chapters with their `start` and `end`')
    expect(said('info')).toContain('chapters (with the `start` and `end` that `download` takes)')
    const { chapters } = (await call('info', { url: 'https://x.test/v' })).data
    const clips = []
    for (const { start, end } of chapters) clips.push(await asked({ start, end }))
    expect(clips).toEqual([
      { start: 0, end: 75.5, chapter: 'Giriş' },
      { start: 75.5, end: 140, chapter: 'Kalkış' },
      { start: 140, end: 754.3, chapter: 'Yol' }
    ])
    // without the end of the last one, or rounded on the way
    expect(await asked({ start: '2:20' })).toEqual({ start: 140, chapter: 'Yol' })
    expect(await asked({ start: 75.8, end: 139.5 })).toEqual({ start: 75.8, end: 139.5, chapter: 'Kalkış' })
    // only a piece of one
    expect(await asked({ start: '1:15.5', end: '2:10' })).toEqual({ start: 75.5, end: 130 })
  })

  it('every time that the texts show is understood', async () => {
    const { times, asked } = await model()
    const shown = [...times('start').matchAll(/"([0-9:]+)"/g)].map((m) => m[1])
    expect(shown).toEqual(['1:20', '1:02:03', '80'])
    expect(shown.map((x) => secondsOf(x, 'start'))).toEqual([80, 3723, 80])
    expect(await asked({ start: shown[0] })).toEqual(await asked({ start: shown[2] }))
    for (const name of ['start', 'end']) expect(times(name)).toContain('counted from the beginning of the video')
  })
})

describe('times of the bridge', () => {
  it('are read as people and models write them', () => {
    expect(['1:20', '1:02:03', '80', 80, 80.5, '1:20.5', '1:20,5', '0', ' 5 '].map((x) => secondsOf(x, 'start'))).toEqual([80, 3723, 80, 80, 80.5, 80.5, 80.5, 0, 5])
    expect([undefined, null, ''].map((x) => secondsOf(x, 'start'))).toEqual([undefined, undefined, undefined])
    // as subtitles write them, and what a division leaves
    expect(['00:01:20,500', '0:00:05', 80 + 1 / 3, '80.333333'].map((x) => secondsOf(x, 'start'))).toEqual([80.5, 5, 80.333, 80.333])
    for (const bad of ['1:60', '1:60:00', '1:2:3:4', 'x', -1, true, {}, ['1:20'], '1:', NaN, Infinity, 1e21, 864_001, '1.02.03', '1.02:03']) {
      expect(() => secondsOf(bad, 'start'), String(bad)).toThrow(/"start" must be a time/)
    }
  })
  it('"1.20" is not guessed: 1:20 to a person, 1.2 s to a program', () => {
    expect(() => secondsOf('1.20', 'start')).toThrow('"start" is not clear: "1.20" could be minutes and seconds or a fraction of a second. Write "1:20" for minutes and seconds, or "0:01.2" for 1.2 seconds.')
    for (const [said, clock, fraction] of [
      [' 2,50 ', '2:50', '0:02.5'],
      ['1.5', '1:05', '0:01.5'],
      ['1,5', '1:05', '0:01.5'],
      ['80.5', '80:05', '1:20.5'],
      ['0.30', '0:30', '0:00.3']
    ]) {
      expect(() => secondsOf(said, 'end'), said).toThrow(`Write "${clock}" for minutes and seconds, or "${fraction}" for`)
      // what is proposed is understood, and means what was said about it
      expect(secondsOf(clock, 'end')).toBe(Number(clock.split(':')[0]) * 60 + Number(clock.split(':')[1]))
      expect(secondsOf(fraction, 'end')).toBe(Number(said.trim().replace(',', '.')))
    }
    // a number, three digits, a colon or more than 59 "seconds" leave no doubt
    expect([1.2, 80.25, '1.200', '1:20.25', '1.75'].map((x) => secondsOf(x, 'start'))).toEqual([1.2, 80.25, 1.2, 80.25, 1.75])
  })
  it('are written as start and end take them', () => {
    expect([0, 80, 80.5, 3723, 59.9996].map(clockOf)).toEqual(['0:00', '1:20', '1:20.5', '1:02:03', '1:00'])
    for (const s of [0, 80, 80.5, 80.25, 3723, 7200]) expect(secondsOf(clockOf(s), 'start')).toBe(s)
  })
  it('one of them is enough', () => {
    expect([{}, { start: '1:20' }, { end: 30 }, { start: 0, end: '0:30' }].map(clipOf)).toEqual([undefined, { start: 80 }, { start: 0, end: 30 }, { start: 0, end: 30 }])
    expect(clipOf({ start: '0:03.1', end: '0:04.1' })).toEqual({ start: 3.1, end: 4.1 })
  })
})
