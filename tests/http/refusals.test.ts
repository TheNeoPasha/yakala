/**
 * Links that cannot be split or resumed, and answers that are no file: one-time links, links that run out,
 * "are you human" pages, login pages. Either the right file or a true reason; never a page called film.mp4,
 * never a download that fails because an *extra* connection was refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { DownloadRequest, ErrorCode } from '../../src/shared/types'
import type { HttpEngine } from '../../src/main/contracts'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createHttpEngineWith } from '../../src/main/engine/http'
import { nullLogger } from '../../src/main/util/logger'
import { fileSha, listDir, makeItem, makeTempDir, recorder, removeDir, testSettings } from './helpers'
import { serve, type Answer, type Ask } from './serve'
import { sha256 } from './server'

const MiB = 1024 * 1024
const data = randomBytes(4 * MiB)
const SHA = sha256(data)
const LOGIN = '<!doctype html><html><head><title>Sign in</title></head><body></body></html>'
const CHECK = '<!doctype html><html><head><title>Just a moment...</title></head><body></body></html>'
const s3 = '<?xml version="1.0"?><Error><Code>AccessDenied</Code><Message>Request has expired</Message></Error>'
const ctx = { settings: testSettings({ connections: 4 }), limiter: createRateLimiter(0) }
let base: string
let engine: HttpEngine
beforeAll(async () => {
  base = await makeTempDir('refusals')
  engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [20, 50, 100], stateIntervalMs: 30, hostCapMs: 0 })
})
afterAll(async () => {
  await engine.dispose()
  await removeDir(base)
})

interface Outcome {
  sha?: string
  code?: ErrorCode
  message?: string
  asks: Ask[]
  files: string[]
}
let seq = 0
/** Downloads `path` from a server that answers as `decide` says; `pauseAt`: paused there and gone on with at once. */
async function get(decide: (q: Ask) => Answer, o: { path?: string; request?: Partial<DownloadRequest>; title?: string; pauseAt?: number } = {}): Promise<Outcome> {
  const server = await serve(data, decide)
  const dir = join(base, `d${++seq}`)
  await mkdir(dir)
  const item = makeItem(`${server.origin}${o.path ?? '/film.mp4'}`, dir, o.request, o.title ? { title: o.title } : {})
  let paused = false
  const run = async (engineState?: Record<string, unknown>): Promise<{ filePath?: string; code?: ErrorCode; message?: string }> => {
    const rec = recorder((p) => {
      if (o.pauseAt && !paused && p.downloadedBytes > o.pauseAt) {
        paused = true
        void task.pause()
      }
    })
    const task = engine.start({ ...item, engineState }, ctx, rec.cb)
    const end = await task.done.then(
      (r) => ({ filePath: r.filePath }),
      (e: { code: ErrorCode; message: string }) => ({ code: e.code, message: e.message })
    )
    return 'code' in end && end.code === 'paused' ? run(rec.lastState()) : end
  }
  const end = await run()
  const out: Outcome = { asks: server.asks, files: await listDir(dir) }
  if (end.filePath) out.sha = await fileSha(end.filePath)
  if (end.code) Object.assign(out, { code: end.code, message: end.message })
  await server.close()
  return out
}

describe('a link that gives the file once', () => {
  it.each([410, 404, 403, 401])('every further request is answered with %i: the first connection brings the whole file', async (status) => {
    const r = await get((q) => (q.n === 1 ? { rate: 6 * MiB } : { status }))
    expect(r.code).toBeUndefined()
    expect(r.sha).toBe(SHA)
    // Each of the other three connections asks once, and then nobody asks again.
    expect(r.asks).toHaveLength(4)
  })

  it('it runs out while one connection is slow: that connection brings its part, nothing is lost', async () => {
    const file = randomBytes(8 * MiB)
    const r = await get((q) => (q.t > 100 ? { status: 403 } : { data: file, rate: q.start === 0 ? 2 * MiB : 16 * MiB }))
    expect(r.sha).toBe(sha256(file))
    expect(r.asks.length, 'somebody asked for a half of the slow one').toBeGreaterThan(4)
  })

  it('the only connection breaks: the link has expired (not "not found"), the part stays', async () => {
    const r = await get((q) => (q.n === 1 ? { rate: 6 * MiB, cut: 1.5 * MiB } : { status: 410 }))
    expect(r.code).toBe('link-expired')
    expect(r.files).toEqual(['film.mp4.part'])
  })

  it('paused, and refused when it goes on', async () => {
    let served = 0
    const r = await get(() => (++served <= 4 ? { rate: 2 * MiB } : { status: 404 }), { pauseAt: MiB })
    expect(r.code).toBe('link-expired')
    expect(r.files).toEqual(['film.mp4.part'])
  })
})

describe('refused from the first request on', () => {
  it('never seen before: as ever', async () => {
    expect((await get(() => ({ status: 404 }))).code).toBe('not-found')
    expect((await get(() => ({ status: 403 }))).code).toBe('login-required')
    expect((await get(() => ({ status: 401 }))).code).toBe('login-required')
  })
  it('its size is known from when it was added: it was there, and why it is refused now is not claimed', async () => {
    // It may have run out, or the session is over.
    expect(await get(() => ({ status: 403 }), { request: { expectedSize: data.length } })).toMatchObject({ code: 'link-expired', message: 'The link no longer works (HTTP 403; it did before)' })
    expect((await get(() => ({ status: 401 }), { request: { expectedSize: data.length } })).code).toBe('login-required')
  })
  it('the answer or the link itself says that the time is over: one request', async () => {
    const words = await get(() => ({ status: 403, type: 'application/xml', body: s3 }))
    const date = await get(() => ({ status: 403 }), { path: '/film.mp4?X-Amz-Date=20200101T000000Z&X-Amz-Expires=60&X-Amz-Signature=ab' })
    expect([words.code, date.code]).toEqual(['link-expired', 'link-expired'])
    expect([words.message, date.message]).toEqual(['The link has expired (HTTP 403)', 'The link has expired (HTTP 403)'])
    expect([words.asks.length, date.asks.length]).toEqual([1, 1])
  })
})

describe('what the probe says about such a link (HttpProbeResult.refusal)', () => {
  const probe = async (answer: Answer, path = '/film.mp4') => {
    const server = await serve(data, () => answer)
    const r = await engine.probe(`${server.origin}${path}`)
    const asked = server.asks.length
    await server.close()
    return { refusal: r.refusal, status: r.status, isFile: r.isFile, asked }
  }
  it('expired, by its words or its date; a browser check, by its header or its title', async () => {
    expect(await probe({ status: 403, type: 'application/xml', body: s3 })).toEqual({ refusal: 'link-expired', status: 403, isFile: false, asked: 1 })
    expect((await probe({ status: 404 }, '/film.mp4?X-Amz-Date=20200101T000000Z&X-Amz-Expires=60')).refusal).toBe('link-expired')
    expect((await probe({ status: 403, headers: { 'cf-mitigated': 'challenge' } })).refusal).toBe('browser-check')
    expect(await probe({ status: 200, body: CHECK })).toMatchObject({ refusal: 'browser-check', status: 200, isFile: false })
  })
  it('nothing for an ordinary page, a plain refusal, or the file', async () => {
    expect((await probe({ status: 200, body: LOGIN })).refusal).toBeUndefined()
    expect((await probe({ status: 404 })).refusal).toBeUndefined()
    expect(await probe({})).toMatchObject({ refusal: undefined, status: 206, isFile: true })
  })
  it('a page that never ends does not hold it up', async () => {
    const t0 = Date.now()
    expect((await probe({ data: Buffer.alloc(2 * MiB, ' '), type: 'text/html', ranges: false, rate: 1000 })).isFile).toBe(false)
    expect(Date.now() - t0).toBeLessThan(3000)
  })
  it('a file whose server left the type at text/html is one, by its first bytes', async () => {
    // With byte ranges the first answer brought one byte only: the others are asked for, once.
    expect(await probe({ type: 'text/html' })).toMatchObject({ isFile: true, status: 206, asked: 2 })
    expect(await probe({ type: 'text/html' }, '/indir.php?id=5')).toMatchObject({ isFile: true, asked: 2 })
    expect(await probe({ type: 'text/html', ranges: false }, '/indir.php?id=5')).toMatchObject({ isFile: true, status: 200, asked: 1 })
    expect(await probe({ type: 'text/html', headers: { 'content-disposition': 'attachment; filename="film.mp4"' } }, '/indir.php?id=5')).toMatchObject({ isFile: true, asked: 1 })
  })
  it('a page stays a page: with ranges, a few words, nothing at all, an unusual beginning, or a link that ends like one', async () => {
    const pages: [Answer, string?][] = [
      [{ data: Buffer.from(LOGIN), type: 'text/html' }, '/video/5'],
      [{ data: Buffer.from(CHECK), type: 'text/html' }, '/video/5'],
      [{ status: 200, body: 'one download at a time' }],
      [{ status: 200, body: '' }],
      [{ data: Buffer.from('<app-root></app-root>'.repeat(1000)), type: 'text/html' }, '/video/5'],
      [{ type: 'text/html' }, '/film.html']
    ]
    for (const [answer, path] of pages) expect((await probe(answer, path)).isFile, JSON.stringify(answer).slice(0, 60)).toBe(false)
    expect((await probe({ data: Buffer.from(CHECK), type: 'text/html' }, '/video/5')).refusal).toBe('browser-check')
  })
  it('a link that redirects once: the second look goes where the first one ended', async () => {
    let used = 0
    const server = await serve(data, (q) => (q.path === '/get/5' ? (++used === 1 ? { status: 302, headers: { location: '/signed/film?k=1' } } : { status: 410 }) : { type: 'text/html' }))
    expect((await engine.probe(`${server.origin}/get/5`)).isFile).toBe(true)
    expect(server.asks.map((a) => `${a.path} ${a.range}`)).toEqual(['/get/5 bytes=0-0', '/signed/film bytes=0-0', '/signed/film bytes=0-4095'])
    await server.close()
  })
})

describe('neither the file nor a refusal: nothing is saved', () => {
  it.each([
    ['416, although no range was asked for (it has no bytes, which is not an empty file)', { status: 416 } as Answer],
    ['a piece of it, whatever is asked for: a cache that mixes requests up', { piece: [1000, 1999] } as Answer]
  ])('%s', async (_what, answer) => {
    const r = await get(() => answer)
    expect(r).toMatchObject({ code: 'unknown', files: [] })
    expect(r.asks.map((a) => a.range)).toEqual(['bytes=0-', undefined])
  })
})

describe('a web page instead of the file', () => {
  const nothing = async (code: ErrorCode, answer: Answer): Promise<void> => {
    const r = await get(() => answer)
    expect(r).toMatchObject({ code, files: [] })
    expect(r.asks).toHaveLength(1)
  }
  it('a login page', () => nothing('not-a-file', { status: 200, body: LOGIN }))
  it('a check page with status 200', () => nothing('browser-check', { status: 200, body: CHECK }))
  it('a static page that answers byte ranges', () => nothing('not-a-file', { data: Buffer.from(LOGIN), type: 'text/html' }))
  it('a long one that begins with a warning of its script', () => nothing('not-a-file', { data: Buffer.from(`<br />\n<b>Warning</b>: ${'x'.repeat(20_000)}`), type: 'text/html', ranges: false }))
  it('a few words', () => nothing('not-a-file', { status: 200, body: 'You can download one file at a time.' }))
  it('nothing at all', () => nothing('not-a-file', { status: 200, body: '' }))
  it('a packed page (nobody asked for packing)', () => nothing('not-a-file', { data: gzipSync(LOGIN), type: 'text/html', ranges: false, headers: { 'content-encoding': 'gzip' } }))
  it('Cloudflare, 403', () => nothing('browser-check', { status: 403, body: CHECK, headers: { 'cf-mitigated': 'challenge' } }))
  it('Cloudflare, 503: not one retry', () => nothing('browser-check', { status: 503, headers: { 'cf-mitigated': 'challenge', 'retry-after': '1' } }))
  it('AWS WAF: a challenge has status 202', () => nothing('browser-check', { status: 202, headers: { 'x-amzn-waf-action': 'challenge' } }))
  it('under the type of the file: found when it is finished, and deleted', async () => {
    const r = await get(() => ({ data: Buffer.from(LOGIN), ranges: false }))
    expect(r).toMatchObject({ code: 'not-a-file', files: [] })
  })

  it.each([
    ['with a length', { status: 200, body: LOGIN } as Answer],
    ['of a check', { status: 200, body: CHECK } as Answer],
    ['as plain text', { status: 200, type: 'text/plain', body: 'one download at a time' } as Answer],
    ['through a redirect', { status: 302, headers: { location: '/login' } } as Answer]
  ])('only the extra connections get one (%s): the download goes on', async (_, page) => {
    const r = await get((q) => (q.path === '/login' ? { status: 200, body: LOGIN } : q.n === 1 ? { rate: 6 * MiB } : page))
    expect(r.sha).toBe(SHA)
    expect(r.files).toEqual(['film.mp4'])
  })
})

describe('what looks like a page and is the file', () => {
  it.each([
    ['one connection', false, 1],
    ['several connections', true, 4]
  ])('a film sent as text/html, without any name: %s', async (_, ranges, asks) => {
    for (const path of ['/film.mp4', '/indir.php?id=5', '/indir/5']) {
      const r = await get(() => ({ type: 'text/html; charset=UTF-8', ranges, rate: ranges ? 8 * MiB : undefined }), { path })
      expect(r, path).toMatchObject({ sha: SHA })
      expect(r.asks, path).toHaveLength(asks)
    }
  })
  it('a long text, and a short one where text was asked for', async () => {
    const csv = Buffer.from('ad;tutar\n' + 'Çay;12,50\n'.repeat(30_000))
    expect((await get(() => ({ data: csv, type: 'text/html' }), { path: '/rapor.php' })).sha).toBe(sha256(csv))
    const srt = Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nMerhaba\n')
    expect(await get(() => ({ data: srt, type: 'text/html', ranges: false }), { path: '/altyazi.srt' })).toMatchObject({ sha: sha256(srt), files: ['altyazi.srt'] })
  })
  it('a small HTML file under the name of a sheet (many sites export tables so)', async () => {
    const table = Buffer.from('<html><body><table><tr><td>1</td></tr></table></body></html>')
    const r = await get(() => ({ data: table, type: 'application/vnd.ms-excel', ranges: false }), { path: '/rapor.xls' })
    expect(r).toMatchObject({ sha: sha256(table), files: ['rapor.xls'] })
  })
  it('a script that sends the file as text/html, with a file name', async () => {
    const r = await get(() => ({ type: 'text/html; charset=UTF-8', headers: { 'content-disposition': 'attachment; filename="film.mp4"' } }), { path: '/indir.php?id=5' })
    expect(r).toMatchObject({ sha: SHA, files: ['film.mp4'] })
  })
  it('the same without byte ranges', async () => {
    const r = await get(() => ({ type: 'text/html', ranges: false, headers: { 'content-disposition': 'attachment; filename="film.mp4"' } }), { path: '/indir.php?id=5' })
    expect(r).toMatchObject({ sha: SHA, files: ['film.mp4'] })
  })
  it('a range out of a file of our size is our file, whatever its type says', async () => {
    let served = 0
    const r = await get(() => ({ rate: 2 * MiB, type: ++served <= 4 ? 'video/mp4' : 'text/html' }), { pauseAt: MiB })
    expect(r.sha).toBe(SHA)
  })
  it('a page that was asked for', async () => {
    const r = await get(() => ({ data: Buffer.from(LOGIN), type: 'text/html' }), { path: '/rapor.html', title: 'rapor.html' })
    expect(r).toMatchObject({ sha: sha256(Buffer.from(LOGIN)), files: ['rapor.html'] })
  })
})

describe('the address a link led to (DownloadRequest.finalUrl)', () => {
  /** /get redirects to /signed?n=…, as often as `uses` and each address for `life` ms. */
  const site = (o: { uses?: number; life?: number } = {}) => {
    let uses = 0
    const born = new Map<string, number>()
    return (q: Ask): Answer => {
      if (q.path === '/get/film.mp4') {
        if (++uses > (o.uses ?? Infinity)) return { status: 410 }
        born.set(String(uses), Date.now())
        return { status: 302, headers: { location: `/signed/film.mp4?n=${uses}` } }
      }
      return Date.now() - (born.get(q.query.get('n')!) ?? 0) > (o.life ?? Infinity) ? { status: 403 } : { rate: 4 * MiB }
    }
  }

  it('is asked first: a link that the probe used up still gives the file', async () => {
    const server = await serve(data, site({ uses: 1 }))
    const file = (await engine.probe(`${server.origin}/get/film.mp4`)).file!
    expect(file.finalUrl).toBe(`${server.origin}/signed/film.mp4?n=1`)
    const dir = join(base, 'used')
    await mkdir(dir)
    const r = await engine.start(makeItem(file.url, dir, { finalUrl: file.finalUrl }), ctx, recorder().cb).done
    expect(await fileSha(r.filePath)).toBe(SHA)
    expect(server.asks.filter((a) => a.path.startsWith('/get'))).toHaveLength(1)
    await server.close()
  })
  it('has run out while the download waited: the link itself is asked, at once', async () => {
    const server = await serve(data, site({ life: 100 }))
    const file = (await engine.probe(`${server.origin}/get/film.mp4`)).file!
    await new Promise((r) => setTimeout(r, 150))
    server.asks.length = 0
    const dir = join(base, 'waited')
    await mkdir(dir)
    const r = await engine.start(makeItem(file.url, dir, { finalUrl: file.finalUrl }), ctx, recorder().cb).done
    expect(await fileSha(r.filePath)).toBe(SHA)
    expect(server.asks.slice(0, 3).map((a) => `${a.path.split('/')[1]}${a.query.get('n') ?? ''}`)).toEqual(['signed1', 'get', 'signed2'])
    await server.close()
  })

  it('refuses, or answers with a page: the link itself', async () => {
    for (const answer of [{ status: 403 }, { status: 200, body: LOGIN }] as Answer[]) {
      const decide = site()
      const server = await serve(data, (q) => (q.query.get('n') === '0' ? answer : decide(q)))
      const dir = join(base, `refuses${answer.status}`)
      await mkdir(dir)
      const r = await engine.start(makeItem(`${server.origin}/get/film.mp4`, dir, { finalUrl: `${server.origin}/signed/film.mp4?n=0` }), ctx, recorder().cb).done
      expect(await fileSha(r.filePath)).toBe(SHA)
      expect(server.asks.slice(0, 3).map((a) => a.path.split('/')[1])).toEqual(['signed', 'get', 'signed'])
      await server.close()
    }
  })
  it('a resume asks the link, and the saved state keeps no signed address', async () => {
    const decide = site({ life: 400 })
    const server = await serve(data, decide)
    const dir = join(base, 'resume')
    await mkdir(dir)
    const rec = recorder((p) => {
      if (p.downloadedBytes > MiB) void task.pause()
    })
    const item = makeItem(`${server.origin}/get/film.mp4`, dir)
    const task = engine.start(item, ctx, rec.cb)
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    expect(rec.lastState()!.finalUrl).toBe(`${server.origin}/signed/film.mp4`)
    await new Promise((r) => setTimeout(r, 450))
    server.asks.length = 0
    const r = await engine.start({ ...item, engineState: rec.lastState() }, ctx, recorder().cb).done
    expect(await fileSha(r.filePath)).toBe(SHA)
    expect(server.asks[0].path).toBe('/get/film.mp4')
    await server.close()
  })
  it('a 429 there is waited out, not answered with a second knock at the link', async () => {
    let n = 0
    const decide = site()
    const server = await serve(data, (q) => {
      n++
      if (n === 1) return { status: 429 }
      return q.query.get('n') === '0' ? {} : decide(q)
    })
    const dir = join(base, 'limit')
    await mkdir(dir)
    const r = await engine.start(makeItem(`${server.origin}/get/film.mp4`, dir, { finalUrl: `${server.origin}/signed/film.mp4?n=0` }), ctx, recorder().cb).done
    expect(await fileSha(r.filePath)).toBe(SHA)
    expect(server.asks.slice(0, 2).map((a) => a.path.split('/')[1])).toEqual(['signed', 'signed'])
    await server.close()
  })
})
