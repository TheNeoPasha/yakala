/** POST /v1/download with mode "take": the extension offers a download the browser is running. */
import { afterEach, beforeEach, expect, test } from 'vitest'
import { EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { DownloadRequest } from '../../src/shared/types'
import type { ApiServer, TakeOutcome } from '../../src/main/contracts'
import { startApiServer } from '../../src/main/core/api-server'
import { fakeManager, fakeSettings, freePortWindow, makeItem, raw, recordingLogger, type FakeManager, type RecordingLogger } from './helpers'

const KEY = '5ca1ab1e'.repeat(8)
let server: ApiServer
let manager: FakeManager
let log: RecordingLogger
let offers: DownloadRequest[]
let answer: (req: DownloadRequest) => TakeOutcome

beforeEach(async () => {
  manager = fakeManager()
  offers = []
  manager.take = async (req) => {
    offers.push(req)
    return answer(req)
  }
  log = recordingLogger()
  server = await startApiServer({
    manager,
    settings: fakeSettings({ apiPort: await freePortWindow(), defaultQuality: 'ask' }),
    log,
    appVersion: '1.2.3',
    allowedOrigins: [...EXTENSION_ORIGINS],
    localToken: KEY,
    emitIntent: () => {
      throw new Error('no window opens for an offer')
    },
    onExtensionSeen: () => {}
  })
})
afterEach(() => server.close())

const offer = {
  url: 'https://files.example/get?id=1',
  finalUrl: 'https://cdn.example/big.zip?sig=SIGNED',
  kind: 'file',
  title: 'big.zip',
  expectedSize: 52_428_800,
  pageUrl: 'https://files.example/page',
  headers: { Referer: 'https://files.example/page', 'User-Agent': 'UA/1' },
  cookies: [{ name: 'sid', value: 'COOKIE', domain: 'files.example', path: '/', secure: true, httpOnly: true }]
}
const post = (body: unknown, headers: Record<string, string> = { Origin: EXTENSION_ORIGINS[0], 'X-Yakala-Client': 'extension/1.0.6' }): ReturnType<typeof raw> =>
  raw(server.port, { path: '/v1/download', body: JSON.stringify(body), headers: { Host: `127.0.0.1:${server.port}`, 'Content-Type': 'application/json', ...headers } })

test('taken: the download that runs; the manager gets the link, where it led, and how the browser asked', async () => {
  answer = (req) => ({ ok: true, item: makeItem(req, 'a1', 'downloading'), duplicate: false })
  const res = await post({ request: offer, mode: 'take' })
  expect(res.status).toBe(200)
  expect(res.json()).toEqual({ ok: true, action: 'taken', items: [{ id: 'a1', title: 'big.zip', status: 'downloading', duplicate: false }] })
  expect(offers).toEqual([expect.objectContaining({ url: offer.url, finalUrl: offer.finalUrl, kind: 'file', source: 'extension', expectedSize: offer.expectedSize, pageUrl: offer.pageUrl, headers: offer.headers })])
  expect(offers[0].cookies).toHaveLength(1)
  expect(manager.addCalls, 'nothing is queued').toEqual([])
  expect(log.lines.join('\n')).not.toMatch(/COOKIE|SIGNED/)
})

test('refused: only the reason', async () => {
  answer = () => ({ ok: false, error: { code: 'browser-check', message: 'a check page', detail: 'https://cdn.example/big.zip?sig=SIGNED' } })
  const res = await post({ request: offer, mode: 'take' })
  expect(res.status).toBe(200)
  expect(res.json()).toEqual({ ok: true, action: 'refused', reason: 'browser-check' })
  expect(log.lines.join('\n')).not.toMatch(/SIGNED/)
})

test('only the extension hands downloads over, and only files', async () => {
  answer = () => {
    throw new Error('not asked')
  }
  for (const headers of [{ 'X-Yakala-Client': 'tool/1' }, { 'X-Yakala-Client': 'tool/1', 'X-Yakala-Token': KEY }, { 'X-Yakala-Client': 'mcp/1.0.6', 'X-Yakala-Token': KEY }] as Record<string, string>[])
    expect((await post({ request: offer, mode: 'take' }, headers)).status, headers['X-Yakala-Client']).toBe(403)
  for (const kind of ['media', undefined]) expect((await post({ request: { ...offer, kind }, mode: 'take' })).status).toBe(400)
  expect(offers).toEqual([])
})

test('where a link led is the browser’s word only, and only for files', async () => {
  await post({ request: { ...offer, title: 'a' }, mode: 'quick' })
  await post({ request: { ...offer, kind: 'media', qualityId: 'best', title: 'b' }, mode: 'quick' })
  await post({ request: { ...offer, title: 'c', pageUrl: undefined }, mode: 'quick' }, { 'X-Yakala-Client': 'tool/1', 'X-Yakala-Token': KEY })
  expect(manager.addCalls.flat().map((r) => [r.title, r.finalUrl])).toEqual([
    ['a', offer.finalUrl],
    ['b', undefined],
    ['c', undefined]
  ])
  expect((await post({ request: { ...offer, finalUrl: 'file:///C:/x' }, mode: 'quick' })).status).toBe(400)
})
