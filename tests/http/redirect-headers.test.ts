/**
 * Which request header may go where when a link redirects to another host: the site gets everything that was
 * meant for it, the host it leads to what a browser would send. On the first request, on the extra connections
 * (which go straight to that host) and after a resume.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { IncomingHttpHeaders } from 'node:http'
import type { CookieRecord } from '../../src/shared/types'
import type { HttpEngine } from '../../src/main/contracts'
import { createRateLimiter } from '../../src/main/core/limiter'
import { createHttpEngineWith } from '../../src/main/engine/http'
import { buildBaseHeaders, headersFor } from '../../src/main/engine/http/headers'
import { nullLogger } from '../../src/main/util/logger'
import { fileSha, makeItem, makeTempDir, recorder, removeDir, testSettings } from './helpers'
import { serve } from './serve'
import { sha256 } from './server'

const MiB = 1024 * 1024
const data = randomBytes(6 * MiB)
const cookies: CookieRecord[] = [{ name: 'sid', value: 'JAR', domain: 'localhost', path: '/', hostOnly: true, secure: false, httpOnly: true }]
const ctx = { settings: testSettings({ connections: 4 }), limiter: createRateLimiter(0), cookies }
let base: string
let engine: HttpEngine
beforeAll(async () => {
  base = await makeTempDir('redirect-headers')
  engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [20], stateIntervalMs: 30, hostCapMs: 0 })
})
afterAll(async () => {
  await engine.dispose()
  await removeDir(base)
})

/** What of the things that were meant for the first host only arrived. */
const secrets = (h: IncomingHttpHeaders): string[] =>
  [h.authorization && 'authorization', h['x-api-key'] && 'x-api-key', h.cookie && `cookie ${h.cookie}`, h.referer && `referer ${h.referer}`].filter((x): x is string => !!x)

describe('a link that redirects', () => {
  it('to another host: no Authorization, no own header, no cookie, only the origin of the page', async () => {
    // "localhost" and "127.0.0.1" are two hosts to a browser and to us.
    const cdn = await serve(data, () => ({ rate: 4 * MiB }))
    const site = await serve(data, () => ({ status: 302, headers: { location: cdn.url } }))
    const link = site.url.replace('127.0.0.1', 'localhost')
    const page = `${new URL(link).origin}/izle?oturum=GIZLI`
    const request = { headers: { Authorization: 'Bearer SECRET', 'X-Api-Key': 'SECRET', Cookie: 'typed=SECRET', Referer: page }, pageUrl: page }
    const dir = join(base, 'cross')
    await mkdir(dir)
    const item = makeItem(link, dir, request)
    let paused = false
    const rec = recorder((p) => {
      if (!paused && p.downloadedBytes > 2 * MiB) {
        paused = true
        void task.pause()
      }
    })
    const task = engine.start(item, ctx, rec.cb)
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    const r = await engine.start({ ...item, engineState: rec.lastState() }, ctx, recorder().cb).done
    expect(await fileSha(r.filePath)).toBe(sha256(data))
    for (const a of site.asks) expect(secrets(a.headers)).toEqual(['authorization', 'x-api-key', 'cookie sid=JAR', `referer ${page}`])
    expect(cdn.asks.length).toBeGreaterThan(4)
    for (const a of cdn.asks) expect(secrets(a.headers)).toEqual([`referer ${new URL(link).origin}/`])
    await cdn.close()
    await site.close()
  })

  it('on the same host: everything goes along, on every connection', async () => {
    const site = await serve(data, (q) => (q.path === '/get' ? { status: 302, headers: { location: '/film.mp4' } } : { rate: 8 * MiB }))
    const origin = site.origin.replace('127.0.0.1', 'localhost')
    const dir = join(base, 'same')
    await mkdir(dir)
    const r = await engine.start(makeItem(`${origin}/get`, dir, { headers: { Authorization: 'Bearer x', Referer: `${origin}/izle?a=1` } }), ctx, recorder().cb).done
    expect(await fileSha(r.filePath)).toBe(sha256(data))
    for (const a of site.asks) expect(secrets(a.headers)).toEqual(['authorization', 'cookie sid=JAR', `referer ${origin}/izle?a=1`])
    await site.close()
  })
})

describe('headersFor', () => {
  const given = buildBaseHeaders({ Authorization: 'Bearer x', 'X-Custom': '1', 'User-Agent': 'UA/1', Accept: '*/*', Origin: 'https://site.example', Referer: 'https://site.example/izle?t=1' })
  const to = (url: string, from = 'https://site.example/get') => headersFor(new URL(url), new URL(from), given)

  it('the same origin: the very same headers', () => {
    expect(to('https://site.example/other')).toBe(given)
  })
  it('another host, another port, another scheme: what a browser sends', () => {
    for (const url of ['https://cdn.example/a', 'https://site.example:8443/a']) {
      expect(to(url)).toMatchObject({ 'user-agent': 'UA/1', accept: '*/*', origin: 'https://site.example', referer: 'https://site.example/' })
      expect(to(url)).not.toHaveProperty('authorization')
      expect(to(url)).not.toHaveProperty('x-custom')
    }
    expect(to('http://site.example/a'), 'https → http: no Referer at all').not.toHaveProperty('referer')
  })
  it('the host the page is on keeps the whole address', () => {
    expect(headersFor(new URL('https://site.example/back'), new URL('https://mid.example/'), given).referer).toBe('https://site.example/izle?t=1')
  })
})
