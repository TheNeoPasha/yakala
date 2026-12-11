/**
 * What ANOTHER browser extension can do to Yakala.
 *
 * An extension with access to 127.0.0.1 can rewrite the Origin header of its own requests
 * (declarativeNetRequest): it can send none, or Yakala's. 1.0.3 took "no Origin" for "a program on
 * this computer" and so let such an extension choose the folder a download is written to (think of
 * the Startup folder) and read file paths; a security review proved that against the shipped app.
 *
 * This runs a second extension (fixtures/other-extension) in a real Chromium against the real API
 * server and pins down what it gets now: at most what Yakala's own extension gets, and nothing that
 * needs the local key. Each case first proves that the browser really sent the forged header;
 * otherwise a passing test would prove nothing.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium, type BrowserContext, type Worker } from 'playwright'
import { EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { ApiServer } from '../../src/main/contracts'
import { startApiServer } from '../../src/main/core/api-server'
import { chromiumExecutable } from '../extension/harness'
import { fakeManager, fakeSettings, freePortWindow, makeItem, recordingLogger, type FakeManager, type RecordingLogger } from './helpers'

// Runs inside the other extension's service worker (Playwright serialises the callbacks).
declare const chrome: {
  declarativeNetRequest: { updateDynamicRules(o: { removeRuleIds?: number[]; addRules?: unknown[] }): Promise<void> }
}

const YAKALA = EXTENSION_ORIGINS[0]
const KEY = 'ab54a98c'.repeat(8)
const FIXTURE = resolve(__dirname, 'fixtures', 'other-extension')
const URL_1 = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'

interface Answer {
  status: number
  body: { ok?: boolean; error?: { code: string; message: string }; action?: string; items?: Array<{ id: string }> }
}
interface Probe {
  /** The Origin header a plain server received for this extension's request (null: none). */
  origin: string | null
  answers: Record<string, Answer>
}

describe.skipIf(!chromiumExecutable())('another browser extension (Chromium E2E)', () => {
  let api: ApiServer
  let manager: FakeManager
  let log: RecordingLogger
  let seen: number
  let echo: Server
  let context: BrowserContext
  let sw: Worker
  let dir: string

  beforeAll(async () => {
    manager = fakeManager()
    log = recordingLogger()
    seen = 0
    api = await startApiServer({
      manager,
      settings: fakeSettings({ apiPort: await freePortWindow() }),
      log,
      appVersion: '1.0.4',
      allowedOrigins: [...EXTENSION_ORIGINS],
      localToken: KEY,
      emitIntent: () => {},
      onExtensionSeen: () => void seen++
    })
    // Answers with the Origin it received: the proof of what the browser really sent.
    echo = createServer((req, res) => {
      req.resume()
      req.on('end', () => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ origin: req.headers.origin ?? null })))
    })
    await new Promise<void>((done) => echo.listen(0, '127.0.0.1', done))
    dir = mkdtempSync(join(tmpdir(), 'yakala-other-ext-'))

    const executablePath = chromiumExecutable()
    const launch = (): Promise<BrowserContext> =>
      chromium.launchPersistentContext('', { executablePath, headless: true, args: [`--disable-extensions-except=${FIXTURE}`, `--load-extension=${FIXTURE}`] })
    context = await launch()
    let worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 15_000 }).catch(() => undefined))
    if (!worker) {
      // A very busy computer: once more, and longer. Never with a window: somebody may be working there.
      await context.close()
      context = await launch()
      worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 30_000 }))
    }
    sw = worker
  }, 90_000)

  afterAll(async () => {
    await context?.close().catch(() => {})
    await new Promise<void>((done) => void echo?.close(() => done()))
    await api?.close()
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  /**
   * Inside the other extension: put the header rule in place (`origin`: 'keep' its own, 'remove' it,
   * or the value to show instead), ask the echo server what arrives, then send each request to the API.
   */
  const fromOtherExtension = (origin: 'keep' | 'remove' | string, requests: Record<string, { endpoint: string; body: unknown; headers?: Record<string, string> }>): Promise<Probe> =>
    sw.evaluate(
      async (p) => {
        const RULE = 1
        const requestHeaders = p.origin === 'remove' ? [{ header: 'origin', operation: 'remove' }] : [{ header: 'origin', operation: 'set', value: p.origin }]
        await chrome.declarativeNetRequest.updateDynamicRules({
          removeRuleIds: [RULE],
          addRules: p.origin === 'keep' ? [] : [{ id: RULE, priority: 1, action: { type: 'modifyHeaders', requestHeaders }, condition: { urlFilter: '127.0.0.1', resourceTypes: ['xmlhttprequest', 'other'] } }]
        })
        await new Promise((r) => setTimeout(r, 300))
        const post = (url: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
          fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Yakala-Client': 'video-tool/2.0', ...headers }, body: JSON.stringify(body) })
        const out: { origin: string | null; answers: Record<string, { status: number; body: unknown }> } = {
          origin: ((await (await post(p.echo, {})).json()) as { origin: string | null }).origin,
          answers: {}
        }
        for (const [name, r] of Object.entries(p.requests)) {
          const res = await post(`${p.api}/v1/${r.endpoint}`, r.body, r.headers)
          out.answers[name] = { status: res.status, body: await res.json().catch(() => ({})) }
        }
        await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [RULE] })
        return out
      },
      { origin, requests, api: `http://127.0.0.1:${api.port}`, echo: `http://127.0.0.1:${(echo.address() as AddressInfo).port}/` }
    ) as Promise<Probe>

  test('as itself it is refused outright: its origin is not Yakala’s', async () => {
    const { origin, answers } = await fromOtherExtension('keep', {
      ping: { endpoint: 'ping', body: {} },
      download: { endpoint: 'download', body: { request: { url: URL_1 } } }
    })
    expect(origin).toMatch(/^chrome-extension:\/\/[a-p]{32}$/)
    expect(origin).not.toBe(YAKALA)
    for (const a of Object.values(answers)) expect(a).toEqual({ status: 403, body: { ok: false, error: { code: 'forbidden', message: 'Origin not allowed' } } })
    expect(manager.addCalls).toHaveLength(0)
  }, 60_000)

  test('with its Origin removed it is no "program on this computer": no folder of its choice, no file paths', async () => {
    manager.items = [{ ...makeItem({ url: URL_1, qualityId: 'compat-best', source: 'api' }, 'have', 'completed'), outputDir: dir, filePath: join(dir, 'Video.mp4') }]
    const before = manager.addCalls.length
    const { origin, answers } = await fromOtherExtension('remove', {
      paths: { endpoint: 'items', body: { ids: ['have'] } },
      folder: { endpoint: 'download', body: { request: { url: 'http://127.0.0.1:1/update.bat', kind: 'file', qualityId: 'file', filename: 'update.bat', outputDir: dir } } },
      guess: { endpoint: 'items', body: { ids: ['have'] }, headers: { 'X-Yakala-Token': 'f'.repeat(64) } },
      plain: { endpoint: 'download', body: { request: { url: URL_1, qualityId: 'best' } } },
      // Calling itself an AI connection (the MCP bridge) does not help without the key either.
      asAssistant: { endpoint: 'download', body: { request: { url: URL_1, qualityId: 'best' } }, headers: { 'X-Yakala-Client': 'mcp/1.1.0' } }
    })
    // The browser really sent no Origin: this is the request 1.0.3 trusted.
    expect(origin).toBeNull()
    expect(answers.paths).toEqual({ status: 403, body: { ok: false, error: { code: 'key-required', message: 'File paths need the local key (X-Yakala-Token)' } } })
    expect(answers.folder).toEqual({ status: 403, body: { ok: false, error: { code: 'key-required', message: 'Choosing the folder needs the local key (X-Yakala-Token)' } } })
    expect(answers.guess).toEqual({ status: 403, body: { ok: false, error: { code: 'invalid-key', message: 'Invalid local key' } } })
    expect(JSON.stringify(answers)).not.toContain('Video.mp4')
    // What is left is what Yakala's own extension can do as well: a download into Yakala's folder.
    expect(answers.asAssistant).toMatchObject({ status: 403, body: { ok: false, error: { code: 'key-required' } } })
    expect(answers.plain.status).toBe(200)
    expect(manager.addCalls.slice(before).map((c) => c[0])).toEqual([{ url: URL_1, qualityId: 'best', source: 'extension' }])
    manager.items = []
  }, 60_000)

  test('showing Yakala’s origin makes it the extension, with the extension’s limits: the folder is not its choice, paths stay hidden', async () => {
    manager.items = [{ ...makeItem({ url: URL_1, source: 'api' }, 'have', 'completed'), outputDir: dir, filePath: join(dir, 'Video.mp4') }]
    const before = manager.addCalls.length
    const { origin, answers } = await fromOtherExtension(YAKALA, {
      ping: { endpoint: 'ping', body: {} },
      paths: { endpoint: 'items', body: { ids: ['have'] } },
      folder: { endpoint: 'download', body: { request: { url: `${URL_1}&t=2`, outputDir: dir } } },
      // Even the right key is worth nothing from a browser: a key that shows up there has leaked.
      key: { endpoint: 'items', body: { ids: ['have'] }, headers: { 'X-Yakala-Token': KEY } }
    })
    // Nothing tells this request from one of Yakala's extension: the reason its powers are kept small.
    expect(origin).toBe(YAKALA)
    expect(answers.ping.status).toBe(200)
    expect(answers.paths).toEqual({ status: 403, body: { ok: false, error: { code: 'forbidden', message: 'File paths need the local key (X-Yakala-Token)' } } })
    expect(answers.key).toEqual({ status: 403, body: { ok: false, error: { code: 'invalid-key', message: 'Invalid local key' } } })
    expect(JSON.stringify(answers)).not.toContain('Video.mp4')
    expect(answers.folder.status).toBe(200)
    expect(manager.addCalls.slice(before).map((c) => c[0])).toEqual([{ url: `${URL_1}&t=2`, source: 'extension' }])
    // The key never reaches a log line, not even when it is refused.
    expect(JSON.stringify(log.lines)).not.toContain(KEY)
    expect(seen).toBeGreaterThan(0)
    manager.items = []
  }, 60_000)
})
