/**
 * The probe's info JSON (infojson.ts): kept so a download starts from it instead of extracting the
 * page again. Young only, for the same request only, deleted when it expires, is evicted, or — with
 * the browser's cookies in it — after the one download that used it; swept at start.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CookieRecord } from '../../src/shared/types'
import { createInfoJsonStore, formatIdsOf, requestFingerprint, urlExpiry, type ProbedInfo } from '../../src/main/engine/ytdlp/infojson'
import { linkKey } from '../../src/main/engine/ytdlp/playlist'
import { ROOT } from './helpers/media'

const TMP = join(ROOT, 'test-output', 'engine-unit-infojson')
afterAll(() => rmSync(TMP, { recursive: true, force: true }))
let n = 0
const fresh = (): string => {
  const d = join(TMP, `s${++n}`)
  rmSync(d, { recursive: true, force: true })
  mkdirSync(d, { recursive: true })
  return d
}

const cookie = (value: string): CookieRecord => ({ name: 'SID', value, domain: '.youtube.com', path: '/', secure: true, httpOnly: true })
const H = (...h: Array<[string, string]>): Array<[string, string]> => h
const URL1 = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const info = (patch: Partial<ProbedInfo> = {}): ProbedInfo => ({
  text: '{"id":"jNQXAC9IVRw","formats":[{"format_id":"18"}]}',
  fingerprint: 'f'.repeat(64),
  formatIds: ['18', '137', '140'],
  withCookies: false,
  ...patch
})
const files = (dir: string): string[] => readdirSync(dir).filter((f) => f.startsWith('yk-info-'))

describe('requestFingerprint: who asked, as far as it decides the formats', () => {
  const base = { proxy: '', headers: H(['User-Agent', 'UA/1']), cookies: [cookie('a')], extractorArgs: ['youtube:formats=dashy'] }
  const fp = (patch: Partial<typeof base>) => requestFingerprint({ ...base, ...patch })

  it('the same request: the same print, whatever the order or the case of the header names', () => {
    expect(fp({})).toBe(requestFingerprint({ ...base }))
    expect(fp({ headers: H(['user-agent', 'UA/1']) })).toBe(fp({}))
    expect(fp({ headers: H(['Accept', 'x'], ['User-Agent', 'UA/1']) })).toBe(fp({ headers: H(['User-Agent', 'UA/1'], ['Accept', 'x']) }))
  })

  it('other cookies (values too), headers, proxy or extractor arguments: another print', () => {
    for (const other of [
      fp({ cookies: [cookie('b')] }),
      fp({ cookies: [] }),
      fp({ headers: H(['User-Agent', 'UA/2']) }),
      fp({ headers: H(['User-Agent', 'UA/1'], ['Authorization', 'Bearer x']) }),
      fp({ proxy: 'http://127.0.0.1:8080' }),
      fp({ extractorArgs: [] })
    ])
      expect(other).not.toBe(fp({}))
  })

  it('a Referer does not count: the queue adds the original link as one after the probe rewrote it (youtu.be → watch)', () => {
    expect(fp({ headers: H(['User-Agent', 'UA/1'], ['Referer', 'https://youtu.be/jNQXAC9IVRw?si=x']) })).toBe(fp({}))
  })

  it('keeps no value: a hash', () => {
    expect(fp({})).toMatch(/^[0-9a-f]{64}$/)
    expect(fp({})).not.toContain('UA/1')
  })
})

describe('what the JSON says', () => {
  it('urlExpiry: the first expire / expires of its formats (query or path form); none → undefined', () => {
    const json = {
      formats: [
        { url: 'https://rr1.googlevideo.com/videoplayback?expire=1795891515&ei=x' },
        { url: 'https://manifest.googlevideo.com/api/manifest/hls_playlist/expire/1795891000/ei/abc' },
        { url: 'https://cdn.example/v.mp4?Expires=1795899999&Signature=s' },
        { url: 'https://cdn.example/no-expiry.mp4' },
        {}
      ]
    }
    expect(urlExpiry(json)).toBe(1795891000 * 1000)
    expect(urlExpiry({ formats: [{ url: 'https://cdn.example/a.mp4' }] })).toBeUndefined()
    expect(urlExpiry({})).toBeUndefined()
  })

  it('formatIdsOf: every id, once', () => {
    expect(formatIdsOf({ formats: [{ format_id: '18' }, { format_id: '140' }, { format_id: '18' }, { format_id: null }, {}] })).toEqual(['18', '140'])
  })

  it('linkKey: one key per link, without the fragment', () => {
    expect(linkKey(`${URL1}#t=10`)).toBe(linkKey(URL1))
    expect(linkKey('not a url')).toBeUndefined()
    expect(linkKey(undefined)).toBeUndefined()
  })
})

describe('the store', () => {
  it('a young entry is handed to a download that asks the same way, for the ids its selector names', async () => {
    const dir = fresh()
    const s = createInfoJsonStore(dir)
    await s.put([URL1, 'https://youtu.be/jNQXAC9IVRw'], info())
    expect(files(dir)).toHaveLength(1)
    const lease = s.acquire([URL1], 'f'.repeat(64), ['137', '140'])
    expect(lease).toBeTruthy()
    expect(readFileSync(lease!.path, 'utf8')).toBe(info().text)
    expect(lease!.path.startsWith(dir)).toBe(true)
    if (process.platform !== 'win32') expect(statSync(lease!.path).mode & 0o777).toBe(0o600)
    // the other link of the same probe finds the same file
    expect(s.acquire(['https://youtu.be/jNQXAC9IVRw'], 'f'.repeat(64), [])?.path).toBe(lease!.path)
    await lease!.release()
    expect(existsSync(lease!.path)).toBe(true) // no cookies in it: kept for the next download of this video
  })

  it('another request, ids it does not have, another link: nothing', async () => {
    const s = createInfoJsonStore(fresh())
    await s.put([URL1], info())
    expect(s.acquire([URL1], 'e'.repeat(64), [])).toBeUndefined()
    expect(s.acquire([URL1], 'f'.repeat(64), ['616'])).toBeUndefined()
    expect(s.acquire(['https://www.youtube.com/watch?v=other'], 'f'.repeat(64), [])).toBeUndefined()
  })

  it('too old, or its signed URLs expire soon: not handed out, and deleted', async () => {
    const dir = fresh()
    let now = 1_000_000_000_000
    const s = createInfoJsonStore(dir, { maxAgeMs: 60 * 60_000, minUrlLifeMs: 15 * 60_000, now: () => now })
    await s.put([URL1], info())
    now += 59 * 60_000
    const young = s.acquire([URL1], 'f'.repeat(64), [])
    expect(young).toBeTruthy()
    await young!.release()
    now += 2 * 60_000
    expect(s.acquire([URL1], 'f'.repeat(64), [])).toBeUndefined()
    await expect.poll(() => files(dir)).toEqual([])

    now = 1_000_000_000_000
    await s.put([URL1], info({ expiresAt: now + 20 * 60_000 }))
    const valid = s.acquire([URL1], 'f'.repeat(64), [])
    expect(valid).toBeTruthy()
    await valid!.release()
    now += 6 * 60_000 // 14 minutes left
    expect(s.acquire([URL1], 'f'.repeat(64), [])).toBeUndefined()
    await expect.poll(() => files(dir)).toEqual([])
  })

  it('with the browser’s cookies in it: one download only, deleted as soon as that download is over', async () => {
    const dir = fresh()
    const s = createInfoJsonStore(dir)
    await s.put([URL1], info({ withCookies: true }))
    const lease = s.acquire([URL1], 'f'.repeat(64), [])
    expect(lease).toBeTruthy()
    expect(files(dir)).toHaveLength(1)
    await lease!.release()
    expect(files(dir)).toEqual([])
    expect(s.acquire([URL1], 'f'.repeat(64), [])).toBeUndefined()
  })

  it('a running download keeps its file: expiry and eviction wait for it', async () => {
    const dir = fresh()
    let now = 1_000_000_000_000
    const s = createInfoJsonStore(dir, { now: () => now, maxEntries: 2 })
    await s.put([URL1], info())
    const lease = s.acquire([URL1], 'f'.repeat(64), [])!
    now += 2 * 3600_000
    await s.sweep()
    expect(existsSync(lease.path)).toBe(true) // yt-dlp may still be reading it
    await lease.release()
    expect(existsSync(lease.path)).toBe(false)

    // eviction: the oldest goes first
    now = 1_000_000_000_000
    await s.put(['https://a.example/1'], info())
    await s.put(['https://a.example/2'], info())
    await s.put(['https://a.example/3'], info())
    expect(s.size).toBe(2)
    expect(files(dir)).toHaveLength(2)
    expect(s.acquire(['https://a.example/1'], 'f'.repeat(64), [])).toBeUndefined()
    expect(s.acquire(['https://a.example/3'], 'f'.repeat(64), [])).toBeTruthy()
  })

  it('a newer probe of the same link replaces the older entry (and its file)', async () => {
    const dir = fresh()
    const s = createInfoJsonStore(dir)
    await s.put([URL1], info({ text: '{"v":1}' }))
    await s.put([URL1], info({ text: '{"v":2}' }))
    expect(files(dir)).toHaveLength(1)
    expect(readFileSync(s.acquire([URL1], 'f'.repeat(64), [])!.path, 'utf8')).toBe('{"v":2}')
  })

  it('at start the files a crash left are swept; at quit everything goes', async () => {
    const dir = fresh()
    writeFileSync(join(dir, 'yk-info-0123456789abcdef01234567.json'), '{"cookies":"SID=secret"}') // a killed session's
    writeFileSync(join(dir, 'other.json'), 'keep')
    const s = createInfoJsonStore(dir)
    await s.put([URL1], info())
    expect(await s.sweepFiles()).toBe(1)
    expect(files(dir)).toHaveLength(1) // the live one stays
    await s.dispose()
    expect(files(dir)).toEqual([])
    expect(readdirSync(dir)).toEqual(['other.json'])
  })
})
