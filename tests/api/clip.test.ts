/** A part of a video through the local API: checked, never answered with the whole video, told to programs. */
import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApiServer } from '../../src/main/core/api-server'
import { nullLogger } from '../../src/main/util/logger'
import { EXTENSION_ORIGINS } from '../../src/shared/constants'
import type { DownloadItem, DownloadRequest } from '../../src/shared/types'
import { fakeManager, fakeSettings, freePortWindow } from './helpers'

const KEY = 'c0ffee11'.repeat(8)
const trusted = { 'x-yakala-token': KEY }
const clean: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const c of clean.splice(0).reverse()) await c()
})

async function boot() {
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
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(`http://127.0.0.1:${server.port}/v1/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-yakala-client': 'test/1', ...headers },
      body: JSON.stringify(body)
    })
    return { status: r.status, json: (await r.json()) as Record<string, any> }
  }
  return { manager, post }
}

it('ping tells programs that parts are understood, not the extension', async () => {
  const { post } = await boot()
  expect((await post('ping', {})).json.features).toEqual(['clip'])
  expect((await post('ping', {}, { origin: EXTENSION_ORIGINS[0] })).json).not.toHaveProperty('features')
})

it('checks the range; an unusable one is an error, not the whole video', async () => {
  const { manager, post } = await boot()
  const ask = (request: object) => post('download', { request: { url: 'https://x.test/v', qualityId: 'best', ...request } }, trusted)
  for (const clip of [{ start: 9, end: 2 }, { start: 'a' }, { end: 5 }, 7, { start: -1 }]) expect((await ask({ clip })).status, JSON.stringify(clip)).toBe(400)
  expect((await ask({ kind: 'file', clip: { start: 1, end: 2 } })).status).toBe(400)
  expect(manager.addCalls).toHaveLength(0)
  // `whole` is what the window told a person: a program cannot claim it.
  expect((await ask({ clip: { start: 1, end: 5, whole: true, x: 1 } })).status).toBe(200)
  expect(manager.addCalls[0][0].clip).toEqual({ start: 1, end: 5 })
  expect((await ask({ clip: null })).status).toBe(200)
  expect(manager.addCalls[1][0]).not.toHaveProperty('clip')
})

it('a finished whole video never answers for a part, nor another part', async () => {
  const { manager, post } = await boot()
  const dir = mkdtempSync(join(tmpdir(), 'yk-clip-api-'))
  clean.push(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'v.mp4')
  writeFileSync(file, 'x')
  const done = (id: string, clip?: DownloadRequest['clip']): DownloadItem => ({
    id,
    kind: 'media',
    status: 'completed',
    request: { url: 'https://x.test/v', qualityId: 'best', source: 'api', duration: 600, ...(clip ? { clip } : {}) },
    title: 'V',
    outputDir: dir,
    filePath: file,
    duration: clip ? 30 : 600,
    progress: { downloadedBytes: 1, totalBytes: 1 },
    createdAt: 1,
    updatedAt: 1
  })
  manager.items = [done('whole'), done('part', { start: 80, end: 110, chapter: 'Giriş' }), done('tail', { start: 500 })]
  const ask = (clip?: unknown) => post('download', { request: { url: 'https://x.test/v', qualityId: 'best', outputDir: dir, clip }, mode: 'reuse' }, trusted)
  expect((await ask()).json.items[0].id).toBe('whole')
  expect((await ask({ start: 80, end: 110 })).json.items[0].id).toBe('part')
  expect((await ask({ start: 80, end: 111 })).json.action).toBe('none')
  const { items } = (await post('items', { ids: ['part', 'tail', 'whole'] }, trusted)).json
  expect(items[0]).toMatchObject({ clip: { start: 80, end: 110 }, duration: 30 })
  // "to the end" is answered with the end
  expect(items[1].clip).toEqual({ start: 500, end: 600 })
  expect(items[2]).not.toHaveProperty('clip')
})
