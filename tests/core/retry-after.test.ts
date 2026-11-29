/**
 * Automatic retries respect the server's Retry-After: retrying a 10-minute ban after 5 s and
 * 20 s only knocks on the door again (and keeps the item "queued" for no reason).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { EngineError } from '../../src/main/contracts'
import { makeHarness, makeTempDir, removeDir, sleep, waitFor, type Harness } from './fakes'

let base: string
const open: Harness[] = []

beforeAll(async () => {
  base = await makeTempDir('retry-after')
})

afterEach(async () => {
  for (const h of open.splice(0)) await h.manager.dispose()
})

afterAll(async () => {
  await removeDir(base)
})

async function harness(autoRetryDelaysMs = [30, 60]): Promise<Harness> {
  const dir = join(base, randomBytes(3).toString('hex'))
  await mkdir(dir, { recursive: true })
  const h = await makeHarness(dir, { tuning: { autoRetryDelaysMs } })
  open.push(h)
  return h
}

const req = { url: 'https://upload.example.org/a.webm', kind: 'file' as const, source: 'app' as const }

describe('automatic retries and Retry-After', () => {
  it('a long server-requested wait fails the item at once, keeping its resume state', async () => {
    const h = await harness()
    const [item] = await h.manager.add([req])
    await waitFor(() => h.engine.tasks.length === 1)
    const t = h.engine.tasks[0]
    t.cb.onEngineState({ partPath: 'x.part' })
    t.failWith(new EngineError('rate-limited', 'The server asks to wait 10 min before the next try (HTTP 429)', undefined, 600_000))
    await waitFor(() => h.manager.get(item.id)?.status === 'failed')
    await sleep(120)
    expect(h.engine.tasks).toHaveLength(1)
    expect(h.events.failed).toEqual([item.id])
    expect(h.manager.get(item.id)).toMatchObject({ error: { code: 'rate-limited', message: expect.stringContaining('10 min') }, engineState: { partPath: 'x.part' } })
    // The user's retry later resumes from the kept state.
    await h.manager.retry([item.id])
    await waitFor(() => h.engine.tasks.length === 2)
    expect(h.engine.tasks[1].item.engineState).toEqual({ partPath: 'x.part' })
  })

  it('a server-requested wait within the retry horizon is honoured by the automatic retry', async () => {
    const h = await harness([30, 400])
    await h.manager.add([req])
    await waitFor(() => h.engine.tasks.length === 1)
    const t0 = Date.now()
    h.engine.tasks[0].failWith(new EngineError('rate-limited', 'slow down', undefined, 250))
    await waitFor(() => h.engine.tasks.length === 2, 3000)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(240)
  })

  it('errors without Retry-After keep the usual backoff', async () => {
    const h = await harness()
    await h.manager.add([req])
    await waitFor(() => h.engine.tasks.length === 1)
    h.engine.tasks[0].fail('network')
    await waitFor(() => h.engine.tasks.length === 2, 3000)
    h.engine.tasks[1].fail('network')
    await waitFor(() => h.engine.tasks.length === 3, 3000)
  })
})
