import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiAppLink, DownloadItem, DownloadStatus, ExtensionStatus } from '../../src/shared/types'
import { createMockApi, MOCK_AI_FAILURE } from '../../src/renderer/src/mock/api'
import { probeFixture } from '../../src/renderer/src/mock/fixtures'

const MB = 1024 * 1024

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 10, 6, 12, 0, 0))
})
afterEach(() => {
  vi.useRealTimers()
})

function setup(opts: Parameters<typeof createMockApi>[0] = {}) {
  const m = createMockApi({ scenario: 'empty', latencyMs: 100, clipboardDemoMs: null, ...opts })
  const statuses = new Map<string, DownloadStatus[]>()
  m.api.onItems((batch) => {
    for (const it of batch) {
      const list = statuses.get(it.id) ?? []
      if (list[list.length - 1] !== it.status) list.push(it.status)
      statuses.set(it.id, list)
    }
  })
  return { ...m, statuses }
}

describe('probe fixtures', () => {
  it('classifies URLs like the real engine would', () => {
    expect(probeFixture('https://www.youtube.com/watch?v=x').type).toBe('video')
    expect(probeFixture('https://youtu.be/x').type).toBe('video')
    const pl = probeFixture('https://www.youtube.com/watch?v=x&list=PL1')
    expect(pl.type).toBe('playlist')
    expect(pl.type === 'playlist' && pl.video?.title).toBeTruthy()
    const onlyList = probeFixture('https://www.youtube.com/playlist?list=PL1')
    expect(onlyList.type === 'playlist' && onlyList.playlist.entries).toHaveLength(12)
    expect(onlyList.type === 'playlist' && onlyList.video).toBeUndefined()
    const file = probeFixture('https://cdn.test/files/Kur%C3%BClum.exe?x=1')
    expect(file.type === 'file' && file.file.filename).toBe('Kurülum.exe')
    expect(probeFixture('https://x.test/belge.pdf').type === 'file').toBe(true)
    expect(probeFixture('https://www.netflix.com/watch/1')).toMatchObject({ type: 'error', error: { code: 'drm' } })
    expect(probeFixture('https://example.com/')).toMatchObject({ type: 'error', error: { code: 'unsupported' } })
    expect(probeFixture('notaurl')).toMatchObject({ type: 'error', error: { code: 'invalid-url' } })
    expect(probeFixture('https://vimeo.com/123').type).toBe('video')
    expect(probeFixture('https://www.youtube.com/live/abc')).toMatchObject({ type: 'error', error: { code: 'live' } })
  })

  it('offers the full YouTube ladder with exactly one recommendation', () => {
    const r = probeFixture('https://www.youtube.com/watch?v=x')
    if (r.type !== 'video') throw new Error('expected video')
    const ids = r.info.qualities.map((q) => q.id)
    expect(ids).toEqual(['best', 'h1440', 'h1080', 'h720', 'h480', 'compat-best', 'audio', 'audio-m4a', 'audio-mp3'])
    expect(r.info.qualities.filter((q) => q.recommended)).toHaveLength(1)
    expect(r.info.qualities.find((q) => q.id === 'audio-mp3')?.lossless).toBe(false)
    expect(r.info.qualities.filter((q) => q.id !== 'audio-mp3').every((q) => q.lossless)).toBe(true)
    expect(r.info.formats.length).toBeGreaterThan(15)
    expect(r.info.subtitles.some((s) => s.lang === 'tr')).toBe(true)
  })

  it.each(['https://www.youtube.com/watch?v=x', 'https://www.instagram.com/reel/x/', 'https://vimeo.com/1'])('%s: the sizes belong to the length', (url) => {
    const r = probeFixture(url)
    if (r.type !== 'video') throw new Error('expected video')
    for (const q of r.info.qualities) expect((q.filesize! * 8) / r.info.duration! / 1e6, `${q.id}, Mbit/s`).toBeLessThan(20)
  })

  it('answers probe() after the configured latency', async () => {
    const { api } = setup({ latencyMs: 1200 })
    let done = false
    const p = api.probe({ url: 'https://www.youtube.com/watch?v=x' }).then((r) => {
      done = true
      return r
    })
    await vi.advanceTimersByTimeAsync(1100)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    expect((await p).type).toBe('video')
  })
})

describe('download simulation', () => {
  it('moves a media download through queued → downloading (video, audio) → merging → processing → completed', async () => {
    const { api, statuses } = setup()
    const [item] = await api.add([{ url: 'https://www.youtube.com/watch?v=a', kind: 'media', qualityId: 'h1080', title: 'Ç', expectedSize: 40 * MB, source: 'app' }])
    expect(item.status).toBe('queued')
    const stages = new Set<string>()
    api.onItems((b) => b.forEach((i) => i.id === item.id && i.progress.stage && stages.add(i.progress.stage)))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(statuses.get(item.id)).toEqual(['queued', 'downloading', 'merging', 'processing', 'completed'])
    expect(stages.has('video') && stages.has('audio')).toBe(true)
    const final = (await api.list()).find((i) => i.id === item.id)!
    expect(final.progress.percent).toBe(100)
    expect(final.filePath).toMatch(/\\Ç\.mkv$/)
    expect(final.completedAt).toBeTypeOf('number')
  })

  it('reports speed, eta and 2-part progress while downloading', async () => {
    const { api } = setup()
    await api.add([{ url: 'https://www.youtube.com/watch?v=b', kind: 'media', qualityId: 'best', expectedSize: 400 * MB, source: 'app' }])
    let last: DownloadItem | undefined
    api.onItems((b) => (last = b[b.length - 1]))
    await vi.advanceTimersByTimeAsync(3000)
    expect(last?.status).toBe('downloading')
    expect(last?.progress.speed).toBeGreaterThan(5 * MB)
    expect(last?.progress.eta).toBeGreaterThan(0)
    expect(last?.progress.partCount).toBe(2)
    expect(last?.progress.partIndex).toBe(1)
    expect(last?.progress.percent).toBeGreaterThan(0)
  })

  it('probes requests without kind, then queues them with real metadata', async () => {
    const { api, statuses } = setup()
    const [item] = await api.add([{ url: 'https://www.youtube.com/watch?v=c', source: 'extension' }])
    expect(item.status).toBe('probing')
    await vi.advanceTimersByTimeAsync(2000)
    const now = (await api.list()).find((i) => i.id === item.id)!
    expect(now.title).toContain('Kapadokya')
    expect(now.qualityLabel).toBe('4K60')
    expect(statuses.get(item.id)?.slice(0, 3)).toEqual(['probing', 'queued', 'downloading'])
  })

  it('expands a playlist placeholder into one item per available entry', async () => {
    const { api } = setup()
    const removed: string[] = []
    api.onItemsRemoved((ids) => removed.push(...ids))
    const [ph] = await api.add([{ url: 'https://www.youtube.com/playlist?list=PL1', source: 'app' }])
    await vi.advanceTimersByTimeAsync(1800)
    expect(removed).toContain(ph.id)
    const list = await api.list()
    expect(list.filter((i) => i.request.playlist?.id === 'PLsaklicennetler')).toHaveLength(11)
  })

  it('fails probing items with the engine error', async () => {
    const { api } = setup()
    const [item] = await api.add([{ url: 'https://www.netflix.com/watch/1', source: 'app' }])
    await vi.advanceTimersByTimeAsync(1800)
    const it = (await api.list()).find((i) => i.id === item.id)!
    expect(it.status).toBe('failed')
    expect(it.error?.code).toBe('drm')
  })

  it('respects maxConcurrent and starts queued items oldest first', async () => {
    const { api } = setup({ settings: { maxConcurrent: 1 } })
    const created = await api.add([
      { url: 'https://x.test/1', kind: 'file', qualityId: 'file', title: 'a.zip', expectedSize: 30 * MB, source: 'app' },
      { url: 'https://x.test/2', kind: 'file', qualityId: 'file', title: 'b.zip', expectedSize: 30 * MB, source: 'app' }
    ])
    await vi.advanceTimersByTimeAsync(500)
    let list = await api.list()
    expect(list.find((i) => i.id === created[0].id)?.status).toBe('downloading')
    expect(list.find((i) => i.id === created[1].id)?.status).toBe('queued')
    await vi.advanceTimersByTimeAsync(5000)
    list = await api.list()
    expect(list.find((i) => i.id === created[0].id)?.status).toBe('completed')
    expect(list.find((i) => i.id === created[1].id)?.status).not.toBe('queued')
  })

  it('applies the global speed limit', async () => {
    const { api } = setup({ settings: { speedLimitKBps: 1024 } })
    const [item] = await api.add([{ url: 'https://x.test/big.zip', kind: 'file', qualityId: 'file', title: 'big.zip', expectedSize: 500 * MB, source: 'app' }])
    await vi.advanceTimersByTimeAsync(10_250)
    const it = (await api.list()).find((i) => i.id === item.id)!
    // ~1 MiB/s for ~10 s
    expect(it.progress.downloadedBytes).toBeGreaterThan(7 * MB)
    expect(it.progress.downloadedBytes).toBeLessThan(11 * MB)
  })

  it('pauses, resumes, cancels and retries', async () => {
    const { api } = setup()
    const [item] = await api.add([{ url: 'https://x.test/p.zip', kind: 'file', qualityId: 'file', title: 'p.zip', expectedSize: 900 * MB, source: 'app' }])
    await vi.advanceTimersByTimeAsync(1000)
    await api.pause([item.id])
    let it = (await api.list()).find((i) => i.id === item.id)!
    expect(it.status).toBe('paused')
    const kept = it.progress.downloadedBytes
    expect(kept).toBeGreaterThan(0)
    await vi.advanceTimersByTimeAsync(2000)
    it = (await api.list()).find((i) => i.id === item.id)!
    expect(it.progress.downloadedBytes).toBe(kept)
    await api.resume([item.id])
    await vi.advanceTimersByTimeAsync(1000)
    it = (await api.list()).find((i) => i.id === item.id)!
    expect(it.status).toBe('downloading')
    expect(it.progress.downloadedBytes).toBeGreaterThan(kept)
    await api.cancel([item.id])
    it = (await api.list()).find((i) => i.id === item.id)!
    expect(it.status).toBe('canceled')
    await api.retry([item.id])
    it = (await api.list()).find((i) => i.id === item.id)!
    expect(it.status).toBe('queued')
  })

  it('returns the existing item for duplicate active requests', async () => {
    const { api } = setup()
    const req = { url: 'https://www.youtube.com/watch?v=d', kind: 'media' as const, qualityId: 'best', source: 'app' as const }
    const [a] = await api.add([req])
    const [b] = await api.add([req])
    expect(b.id).toBe(a.id)
    expect(await api.list()).toHaveLength(1)
  })

  it('removes items and clears finished ones', async () => {
    const { api } = setup({ scenario: 'demo' })
    const removed: string[] = []
    api.onItemsRemoved((ids) => removed.push(...ids))
    const before = await api.list()
    const finished = before.filter((i) => ['completed', 'failed', 'canceled'].includes(i.status))
    expect(finished.length).toBeGreaterThan(3)
    await api.clearFinished()
    expect(removed.sort()).toEqual(finished.map((i) => i.id).sort())
    const after = await api.list()
    expect(after.every((i) => !['completed', 'failed', 'canceled'].includes(i.status))).toBe(true)
    await api.remove([after[0].id])
    expect(await api.list()).toHaveLength(after.length - 1)
  })

  it('seeds a demo list covering every state, and DRM retries fail again', async () => {
    const { api } = setup({ scenario: 'demo' })
    const list = await api.list()
    const states = new Set(list.map((i) => i.status))
    for (const s of ['downloading', 'merging', 'queued', 'paused', 'completed', 'failed'] as const) expect(states.has(s)).toBe(true)
    expect(list.some((i) => i.fileMissing)).toBe(true)
    expect(list.filter((i) => i.missingPieces).map((i) => [i.id, i.status, i.fileMissing])).toEqual([['demo-gaps', 'completed', undefined]])
    expect(list.some((i) => i.error?.code === 'drm')).toBe(true)
    expect(list.some((i) => i.error?.code === 'login-required')).toBe(true)
    expect(list.some((i) => i.kind === 'file')).toBe(true)
    await api.retry(['demo-drm'])
    await vi.advanceTimersByTimeAsync(30_000)
    const drm = (await api.list()).find((i) => i.id === 'demo-drm')!
    expect(drm.status).toBe('failed')
    expect(await api.openFile('demo-missing')).toBe(false)
    expect(await api.openFile('demo-done')).toBe(true)
    expect(await api.openFile('demo-gaps')).toBe(true)
  })

  it('never exposes cookies back to the UI', async () => {
    const { api } = setup()
    const [item] = await api.add([
      {
        url: 'https://www.youtube.com/watch?v=e',
        kind: 'media',
        qualityId: 'best',
        source: 'extension',
        cookies: [{ name: 'SID', value: 'secret', domain: '.youtube.com', path: '/', secure: true, httpOnly: true }]
      }
    ])
    expect(item.request.cookies).toBeUndefined()
    expect(JSON.stringify(await api.list())).not.toContain('secret')
  })
})

describe('settings, engine, extension, clipboard', () => {
  it('validates and broadcasts settings', async () => {
    const { api } = setup()
    const seen: number[] = []
    api.onSettings((s) => seen.push(s.maxConcurrent))
    const s = await api.updateSettings({ maxConcurrent: 50, connections: 0, subtitles: { enabled: true, langs: ['tr'], embed: false, auto: true } })
    expect(s.maxConcurrent).toBe(10)
    expect(s.connections).toBe(1)
    expect(s.subtitles).toEqual({ enabled: true, langs: ['tr'], embed: false, auto: true })
    expect(seen).toEqual([10])
    expect((await api.getSettings()).maxConcurrent).toBe(10)
  })

  it('updates the engine with progress and a new yt-dlp version', async () => {
    const { api } = setup()
    const states: string[] = []
    api.onEngineStatus((e) => states.push(e.state))
    const p = api.updateEngine()
    await vi.advanceTimersByTimeAsync(5000)
    const res = await p
    expect(res.state).toBe('ready')
    expect(res.components.find((c) => c.name === 'yt-dlp')?.version).toBe('2026.11.04')
    expect(states.filter((s) => s === 'updating').length).toBeGreaterThan(5)
    expect(states[states.length - 1]).toBe('ready')
  })

  it('connects the extension a few seconds after the guide starts polling', async () => {
    const { api } = setup()
    const seen: ExtensionStatus[] = []
    api.onExtensionStatus((s) => seen.push(s))
    expect((await api.getExtensionStatus()).connected).toBe(false)
    expect((await api.getExtensionStatus()).connected).toBe(false)
    await vi.advanceTimersByTimeAsync(3000)
    expect(seen.at(-1)?.connected).toBe(true)
    expect(seen.at(-1)?.browser).toBe('Chrome')
  })

  it('emits one clipboard hit when enabled', async () => {
    const { api } = setup({ clipboardDemoMs: 4000 })
    const hits: string[] = []
    api.onClipboard((h) => hits.push(h.url))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(hits).toHaveLength(1)
  })

  it('AI connection: the demo apps, not connected by default; connect and disconnect take a moment and switch the state', async () => {
    const { api, control } = setup()
    const first = await api.getAiLinks()
    expect(first.available).toBe(true)
    // A neutral demo user: no real name in what the preview shows.
    expect(first.target).toEqual({ exe: 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\Yakala.exe', script: 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\resources\\mcp\\yakala-mcp.mjs' })
    expect(first.apps.map((a) => [a.id, a.state])).toEqual([
      ['claude-code', 'not-connected'],
      ['claude-desktop', 'not-connected'],
      ['codex', 'not-connected'],
      ['cursor', 'not-connected'],
      ['vscode', 'not-connected']
    ])
    const claudeCode = first.apps[0]
    expect(claudeCode.command).toMatch(/^claude mcp add --scope user yakala -e ELECTRON_RUN_AS_NODE=1 "--" ".+\\Yakala\.exe" ".+\\resources\\mcp\\yakala-mcp\.mjs"$/)
    expect(claudeCode.cliPath).toMatch(/claude\.exe$/)
    let answer: AiAppLink | undefined
    const pending = api.connectAi('cursor').then((s) => (answer = s))
    await vi.advanceTimersByTimeAsync(300)
    expect(answer).toBeUndefined()
    await vi.advanceTimersByTimeAsync(600)
    await pending
    expect(answer).toMatchObject({ id: 'cursor', state: 'connected' })
    expect(answer?.error).toBeUndefined()
    expect((await api.getAiLinks()).apps.find((a) => a.id === 'cursor')?.state).toBe('connected')
    const off = api.disconnectAi('cursor')
    await vi.advanceTimersByTimeAsync(1000)
    expect(await off).toMatchObject({ id: 'cursor', state: 'not-connected' })
    // Changed outside the app (the copied command ran in a terminal): seen on the next read.
    control.setAi('other')
    // Another install has the name: like the real one, Claude Code's command removes its entry first.
    expect((await api.getAiLinks()).apps[0]).toMatchObject({ state: 'other-install', replaces: true, command: `claude mcp remove yakala -s user\r\n${claudeCode.command}` })
    const here = api.connectAi('claude-code')
    await vi.advanceTimersByTimeAsync(1000)
    const moved = await here
    expect(moved).toMatchObject({ state: 'connected', command: claudeCode.command })
    expect(moved.replaces).toBeUndefined()
    // Removing another install's entry needs a yes.
    const refused = api.disconnectAi('cursor')
    await vi.advanceTimersByTimeAsync(1000)
    expect(await refused).toMatchObject({ state: 'other-install', errorCode: 'foreign-entry' })
    const confirmed = api.disconnectAi('cursor', { confirmed: true })
    await vi.advanceTimersByTimeAsync(1000)
    expect(await confirmed).toMatchObject({ state: 'not-connected' })
  })

  it('AI connection: every mode of the URL parameter, and the failures', async () => {
    const modes = {
      none: [['claude-code', 'not-connected']],
      connected: [['claude-code', 'connected']],
      other: [['claude-code', 'other-install']],
      nocli: [['claude-code', 'no-cli']],
      fail: [['claude-code', 'not-connected']],
      failconnected: [['claude-code', 'connected']],
      unreadable: [['cursor', 'unreadable']],
      restart: [['cursor', 'restart']],
      running: [['claude-desktop', 'not-connected']]
    } as const
    for (const [mode, expected] of Object.entries(modes)) {
      const { api } = setup({ ai: mode as keyof typeof modes })
      const links = await api.getAiLinks()
      for (const [id, state] of expected) expect(links.apps.find((a) => a.id === id)?.state, mode).toBe(state)
    }
    const { api: empty } = setup({ ai: 'empty' })
    expect(await empty.getAiLinks()).toMatchObject({ available: true, apps: [] })
    const { api: dev } = setup({ ai: 'unavailable' })
    expect(await dev.getAiLinks()).toEqual({ available: false, target: null, apps: [] })
    const answer = async (opts: Parameters<typeof setup>[0], action: 'connectAi' | 'disconnectAi', id: AiAppLink['id'] = 'claude-code'): Promise<AiAppLink> => {
      const { api } = setup(opts)
      const p = api[action](id)
      await vi.advanceTimersByTimeAsync(1000)
      return p
    }
    // fail: the app's program's own words, and the state stays.
    expect(await answer({ ai: 'fail' }, 'connectAi')).toMatchObject({ state: 'not-connected', error: MOCK_AI_FAILURE })
    expect((await answer({ ai: 'fail' }, 'connectAi')).errorCode).toBeUndefined()
    expect(await answer({ ai: 'fail' }, 'disconnectAi')).toMatchObject({ error: MOCK_AI_FAILURE })
    // failconnected: connected, and removing it fails the same way (so does connecting again).
    expect(await answer({ ai: 'failconnected' }, 'disconnectAi')).toMatchObject({ state: 'connected', error: MOCK_AI_FAILURE })
    expect((await answer({ ai: 'failconnected' }, 'disconnectAi')).errorCode).toBeUndefined()
    expect(await answer({ ai: 'failconnected' }, 'connectAi')).toMatchObject({ state: 'connected', error: MOCK_AI_FAILURE })
    // The app's own reasons, the same the main process gives.
    expect(await answer({ ai: 'nocli' }, 'connectAi')).toMatchObject({ state: 'no-cli', errorCode: 'no-cli' })
    expect((await answer({ ai: 'nocli' }, 'connectAi')).cliPath).toBeUndefined()
    expect(await answer({ ai: 'unavailable' }, 'connectAi')).toMatchObject({ errorCode: 'unavailable' })
    expect(await answer({ ai: 'unavailable' }, 'disconnectAi')).toMatchObject({ errorCode: 'unavailable' })
    expect(await answer({ ai: 'unreadable' }, 'connectAi', 'cursor')).toMatchObject({ state: 'unreadable', errorCode: 'unreadable' })
    expect(await answer({ ai: 'running' }, 'connectAi', 'claude-desktop')).toMatchObject({ state: 'not-connected', errorCode: 'app-running' })
    expect(await answer({ ai: 'empty' }, 'connectAi', 'cursor')).toMatchObject({ errorCode: 'not-found' })
    expect(await answer({ ai: 'connected', aiLatencyMs: 10 }, 'disconnectAi')).toEqual({
      id: 'claude-code',
      state: 'not-connected',
      file: expect.any(String),
      command: expect.any(String),
      cliPath: expect.any(String)
    })
  })

  it('stops emitting after unsubscribe and dispose', async () => {
    const { api, control } = setup({ scenario: 'demo' })
    let n = 0
    const off = api.onItems(() => n++)
    await vi.advanceTimersByTimeAsync(600)
    expect(n).toBeGreaterThan(0)
    off()
    const at = n
    await vi.advanceTimersByTimeAsync(600)
    expect(n).toBe(at)
    control.dispose()
  })
})
