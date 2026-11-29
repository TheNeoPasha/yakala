import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createHttpEngine, createHttpEngineWith } from '../../src/main/engine/http'
import { createRateLimiter } from '../../src/main/core/limiter'
import type { HttpEngine } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import { randomData, sha256, startTestServer, type TestServer } from './server'
import { startHttpProxy, startSocks5, type TestProxy } from './proxies'
import { fileSha, makeItem, makeTempDir, recorder, removeDir, testSettings } from './helpers'

const MiB = 1024 * 1024
let server: TestServer
let engine: HttpEngine
let httpProxy: TestProxy
let socks: TestProxy
let base: string
const data = randomData(5 * MiB)

beforeAll(async () => {
  server = await startTestServer()
  server.files.set('/files/via-proxy.bin', { data, contentType: 'application/zip' })
  httpProxy = await startHttpProxy()
  socks = await startSocks5()
  engine = createHttpEngine({ log: nullLogger, tempDir: '' })
  base = await makeTempDir('proxy')
})

afterAll(async () => {
  await engine.dispose()
  await httpProxy.close()
  await socks.close()
  await server.close()
  await removeDir(base)
})

async function downloadVia(proxy: string, sub: string): Promise<string> {
  const dir = join(base, sub)
  await mkdir(dir, { recursive: true })
  const task = engine.start(
    makeItem(`${server.url}/files/via-proxy.bin`, dir),
    { settings: testSettings({ connections: 4, proxy }), limiter: createRateLimiter(0) },
    recorder().cb
  )
  return (await task.done).filePath
}

describe('proxies', () => {
  it('probes and downloads through an HTTP proxy (with credentials)', async () => {
    const proxy = httpProxy.url.replace('http://', 'http://kullanici:gizli@')
    const probe = await engine.probe(`${server.url}/files/via-proxy.bin`, { proxy })
    expect(probe.file).toMatchObject({ size: data.length, resumable: true })
    const before = httpProxy.requests
    const file = await downloadVia(proxy, 'http')
    expect(await fileSha(file)).toBe(sha256(data))
    expect(httpProxy.requests - before).toBeGreaterThan(1) // several connections went through the proxy
    const expected = `Basic ${Buffer.from('kullanici:gizli').toString('base64')}`
    expect(httpProxy.authHeaders.every((h) => h === expected)).toBe(true)
  })

  it('downloads through a SOCKS5 proxy', async () => {
    const before = socks.requests
    const file = await downloadVia(socks.url, 'socks')
    expect(await fileSha(file)).toBe(sha256(data))
    expect(socks.requests - before).toBeGreaterThan(1)
  })

  it('fails clearly when the proxy is down (after the retry budget)', async () => {
    const dir = join(base, 'down')
    await mkdir(dir, { recursive: true })
    const quick = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [20, 20, 20, 20, 20, 20] })
    const task = quick.start(
      makeItem(`${server.url}/files/via-proxy.bin`, dir),
      { settings: testSettings({ proxy: 'http://127.0.0.1:1' }), limiter: createRateLimiter(0) },
      recorder().cb
    )
    await expect(task.done).rejects.toMatchObject({ code: 'network' })
    await quick.dispose()
  })
})
