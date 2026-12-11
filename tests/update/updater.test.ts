/**
 * Yakala's own updates from the first look to the next version (src/main/update/updater.ts), on a pretended
 * computer with a clock of its own and a release server on this one. No program is started anywhere.
 */
import { randomBytes } from 'node:crypto'
import { closeSync, constants, mkdirSync, openSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CHECK_EVERY_MS, checkDue, COUNTDOWN_MS, RETRY_MS, SESSION_END_MS, START_GAP_MS } from '../../src/main/update/updater'
import type { AppUpdateStatus } from '../../src/shared/app-update'
import { isNewerVersion } from '../../src/shared/version'
import { Computer, HOUR, newSigner, releaseServer, T0, type ReleaseServer } from './helpers'

const signer = newSigner()
const stranger = newSigner()
let server: ReleaseServer
const computers: Computer[] = []
const computer = (): Computer => {
  const c = new Computer(server, [signer.trusted])
  computers.push(c)
  return c
}
const EXE = 'Yakala-Setup-1.0.7.exe'
/** Windows only: opened like this, nobody else may read the file (FILE_SHARE none). */
const EXCLUSIVE = 0x10000000

beforeAll(async () => {
  server = await releaseServer(signer)
})
afterAll(() => server.close())
beforeEach(() => {
  server.publish('1.0.7')
  server.hits.length = 0
  server.slow = 0
})
afterEach(() => {
  for (const c of computers.splice(0)) c.off()
})

describe('when it looks', () => {
  const due = (t: Parameters<typeof checkDue>[0], o: { first?: boolean; jitter?: number } = {}): boolean => checkDue(t, T0, { first: o.first ?? false, jitter: o.jitter ?? 0 })

  it('at a start, unless it has looked in the last hour', () => {
    expect(due({}, { first: true })).toBe(true)
    expect(due({ lastCheck: T0 - START_GAP_MS }, { first: true })).toBe(true)
    expect(due({ lastCheck: T0 - START_GAP_MS + 1 }, { first: true })).toBe(false)
  })

  it('then once a day, not every computer at the same time', () => {
    expect(due({ lastCheck: T0 - CHECK_EVERY_MS })).toBe(true)
    expect(due({ lastCheck: T0 - CHECK_EVERY_MS + 1 })).toBe(false)
    expect(due({ lastCheck: T0 - CHECK_EVERY_MS }, { jitter: 0.5 })).toBe(false)
  })

  it('after failures less and less often: 15 min, 1 h, 3 h, 6 h, 6 h', () => {
    for (const [failures, ms] of [[1, RETRY_MS[0]], [2, RETRY_MS[1]], [3, RETRY_MS[2]], [4, RETRY_MS[3]], [9, RETRY_MS[3]]]) {
      expect(due({ failures, lastTry: T0 - ms * 0.8 }), String(failures)).toBe(true)
      expect(due({ failures, lastTry: T0 - ms * 0.8 + 1000 }), String(failures)).toBe(false)
    }
  })

  it('a clock that was set back does not stop it', () => {
    expect(due({ lastCheck: T0 + 10 * HOUR })).toBe(true)
    expect(due({ lastCheck: T0 + 10 * HOUR }, { first: true })).toBe(true)
  })

  it('versions are compared number by number', () => {
    expect(isNewerVersion('1.0.10', '1.0.9')).toBe(true)
    expect(isNewerVersion('1.0.6', '1.0.6')).toBe(false)
    expect(isNewerVersion('1.0.5', '1.0.6')).toBe(false)
    expect(isNewerVersion('10.0.22000', '10.0.19045')).toBe(true)
    for (const odd of ['', 'x', '1.0.6-beta', undefined]) expect(isNewerVersion(odd, '1.0.5')).toBe(false)
  })
})

describe('the usual way', () => {
  it('looks 45 s after the start, offers, and fetches nothing by itself', async () => {
    const c = computer().boot()
    expect(server.hits).toEqual([])
    await c.pass(60_000)
    expect(c.status).toMatchObject({ phase: 'idle', offer: { version: '1.0.7', notes: { tr: ['1.0.7 yeni'] }, page: 'https://example.org/releases/tag/v1.0.7' } })
    expect(c.status.quiet).toBeUndefined()
    await c.pass(50 * HOUR)
    expect(server.hits.some((h) => h.includes('Setup'))).toBe(false)
    expect(c.files()).toEqual([])
  })

  it('"Güncelle": fetches, checks, counts down, closes, starts the installer, leaves', async () => {
    const c = computer().boot()
    await c.update('idle')
    expect(c.phases).toEqual(['idle', 'downloading', 'verifying', 'waiting'])
    expect(c.status.installAt).toBe(c.time + COUNTDOWN_MS)
    expect(c.files()).toEqual([EXE])
    expect(c.did).toEqual([])
    await c.pass(COUNTDOWN_MS)
    expect(c.did).toEqual(['link', 'shut down', 'open the link', 'exit'])
    expect(c.disk.pending).toEqual({ from: '1.0.6', to: '1.0.7', hidden: false, at: c.time })
  })

  it('the next version says so once, and cleans up', async () => {
    const c = computer().boot()
    await c.update('now')
    c.version = '1.0.7'
    c.boot()
    expect(c.status.news).toEqual({ from: '1.0.6' })
    expect(c.status.offer).toBeUndefined()
    expect(c.yakala.startHidden).toBe(false)
    await c.pass(60_000)
    await expect.poll(() => c.files()).toEqual([])
    c.yakala.hide('news')
    c.boot()
    expect(c.status.news).toBeUndefined()
  })
})

describe('downloads that run, and a window that is not there', () => {
  it('waits for them without a countdown; a new one stops the countdown', async () => {
    const c = computer().boot()
    c.running = ['d1', 'd2']
    await c.update('idle')
    expect(c.status).toMatchObject({ phase: 'waiting' })
    await c.pass(5 * HOUR)
    expect(c.status.installAt).toBeUndefined()
    c.running = []
    c.yakala.downloadsChanged()
    expect(c.status.installAt).toBe(c.time + COUNTDOWN_MS)
    c.running = ['d3']
    c.yakala.downloadsChanged()
    await c.pass(COUNTDOWN_MS * 2)
    expect(c.status.phase).toBe('waiting')
    expect(c.status.installAt).toBeUndefined()
    expect(c.did).toEqual([])
  })

  it('one that began in the last moment, and nobody has said so yet: it waits for it too', async () => {
    const c = computer().boot()
    await c.update('idle')
    c.running = ['d1']
    await c.pass(COUNTDOWN_MS)
    expect(c.status.phase).toBe('waiting')
    expect(c.status.installAt).toBeUndefined()
    expect(c.did).toEqual([])
  })

  it('"Sonra" while it waits: the offer is back, the file stays and is not fetched again', async () => {
    const c = computer().boot()
    c.running = ['d1']
    await c.update('idle')
    c.yakala.stop()
    expect(c.status).toMatchObject({ phase: 'idle', offer: { version: '1.0.7' } })
    expect(c.files()).toEqual([EXE])
    server.hits.length = 0
    await c.update('now')
    expect(server.hits).toEqual([])
    expect(c.did.at(-1)).toBe('exit')
  })

  it('"Şimdi güncelle": what ran is remembered and goes on, hidden stays hidden', async () => {
    const c = computer().boot()
    c.running = ['d3']
    c.win = { visible: false, focused: false }
    await c.pass(60_000)
    c.did = []
    await c.update('now')
    expect(c.did).toEqual(['link', 'tell installing 1.0.7', 'shut down', 'open the link', 'exit'])
    expect(c.disk).toMatchObject({ resume: ['d3'], pending: { hidden: true } })
    c.version = '1.0.7'
    c.byInstaller = true
    c.boot()
    expect(c.yakala.startHidden).toBe(true)
    await c.yakala.listLoaded()
    expect(c.did).toEqual(['resume d3', 'tell installed 1.0.7'])
    c.boot()
    await c.yakala.listLoaded()
    expect(c.did).not.toContain('resume d3')
  })

  it('minimized is in the taskbar, not in the tray: Windows says what happens, and afterwards the window is there again', async () => {
    const c = computer().boot()
    await c.pass(60_000)
    c.win = { visible: false, focused: false, minimized: true }
    await c.update('now')
    expect(c.did).toEqual(['link', 'tell installing 1.0.7', 'shut down', 'open the link', 'exit'])
    c.version = '1.0.7'
    c.byInstaller = true
    c.boot()
    expect(c.yakala.startHidden).toBe(false)
    await c.yakala.listLoaded()
    expect(c.did).toEqual([])
  })

  it('updated in the tray: Windows says it, and the window when it comes up, not before that to nobody', async () => {
    const c = computer().boot()
    c.win = { visible: false, focused: false }
    await c.update('now')
    c.version = '1.0.7'
    c.byInstaller = true
    const news: Array<AppUpdateStatus['news']> = []
    c.boot({ onStatus: (s) => void news.push(s.news) })
    // The page of the window that nobody sees asks before the list is loaded.
    expect(c.status.news).toBeUndefined()
    c.yakala.windowShown()
    await c.yakala.listLoaded()
    expect(c.did).toEqual(['tell installed 1.0.7'])
    c.win = { visible: true, focused: true }
    c.yakala.windowShown()
    c.yakala.hide('news')
    c.yakala.windowShown()
    expect(news).toEqual([undefined, { from: '1.0.6' }, undefined, undefined])
  })

  it('the new version opened by a person shows its window, also when the old one was hidden', async () => {
    const c = computer().boot()
    c.win = { visible: false, focused: false }
    await c.update('now')
    c.version = '1.0.7'
    c.boot()
    expect(c.yakala.startHidden).toBe(false)
    await c.yakala.listLoaded()
    expect(c.did).toEqual([])
    c.win = { visible: true, focused: true }
    expect(c.status.news).toEqual({ from: '1.0.6' })
  })

  it('what was paused stays noted until the list is loaded, and is asked to go on once', async () => {
    const c = computer().boot()
    c.running = ['d1', 'd2']
    await c.update('now')
    c.version = '1.0.7'
    c.boot() // …and it ends before its list is loaded
    expect(c.disk.resume).toEqual(['d1', 'd2'])
    c.boot()
    let noted: unknown
    await c.boot({ resume: async () => void (noted = c.disk.resume) }).yakala.listLoaded()
    // Gone before the first of them starts: one that ends Yakala must not do so at every start.
    expect(noted).toBeUndefined()
    expect(c.disk.resume).toBeUndefined()
  })

  it('pressed again before the list is loaded: nothing paused earlier is forgotten', async () => {
    const c = computer()
    c.disk = { resume: ['d1', 'd2'] }
    c.running = ['d2', 'd3']
    c.boot()
    await c.update('now')
    expect(c.disk.resume).toEqual(['d1', 'd2', 'd3'])
  })

  it('one Windows notification for a version, and none in front of the person', async () => {
    const c = computer().boot()
    c.win = { visible: false, focused: false }
    await c.pass(80 * HOUR)
    expect(c.did).toEqual(['tell offer 1.0.7'])
    c.boot()
    await c.pass(80 * HOUR)
    expect(c.did).toEqual([])
    const there = computer().boot()
    await there.pass(60_000)
    expect(there.did).toEqual([])
  })
})

describe('the installer does not start, or does not finish', () => {
  it('Windows does not start it: Yakala comes back, says so once, and the downloads go on', async () => {
    const c = computer().boot()
    c.running = ['d1']
    c.starts = false
    await c.update('now')
    expect(c.did).toEqual(['link', 'shut down', 'open the link', 'relaunch'])
    expect(c.disk.pending).toBeUndefined() // or the next start would make way for an installer that is not there
    c.boot()
    await c.yakala.listLoaded()
    expect(c.status).toMatchObject({ phase: 'idle', offer: { version: '1.0.7' }, problem: { code: 'start-failed', during: 'update' } })
    expect(c.status.news).toBeUndefined()
    expect(c.did).toEqual(['resume d1'])
    c.boot()
    expect(c.status.problem).toBeUndefined()
  })

  it('it starts late after all: then this is the new version, and nothing went wrong', async () => {
    const c = computer().boot()
    c.starts = false
    await c.update('now')
    c.version = '1.0.7'
    c.boot()
    expect(c.status.problem).toBeUndefined()
    expect(c.status.news).toEqual({ from: '1.0.6' })
  })

  it('it ran, but this is still the old version', async () => {
    const c = computer().boot()
    c.running = ['d1']
    await c.update('now')
    c.boot()
    await c.yakala.listLoaded()
    expect(c.status).toMatchObject({ problem: { code: 'install-failed', during: 'update' }, offer: { version: '1.0.7' } })
    expect(c.status.news).toBeUndefined()
    expect(c.yakala.startHidden).toBe(false)
    expect(c.did).toEqual(['resume d1'])
  })

  it('the note for the next start cannot be saved: Yakala does not even close, and does not save it later', async () => {
    const c = computer().boot()
    c.running = ['d1']
    await c.pass(60_000)
    c.canSave = false
    await c.update('now')
    expect(c.status).toMatchObject({ phase: 'idle', problem: { code: 'cannot-write' } })
    expect(c.did).not.toContain('shut down')
    c.canSave = true
    c.yakala.hide('offer')
    expect(c.disk.later).toMatchObject({ version: '1.0.7' })
    expect(c.disk.pending).toBeUndefined()
    expect(c.disk.resume).toBeUndefined()
  })
})

describe('something goes wrong before Yakala closes', () => {
  const broken = (): never => {
    throw new Error('x')
  }
  const ways: Array<[string, (c: Computer) => Parameters<Computer['boot']>[0]]> = [
    ['the shortcut cannot be made', () => ({ installer: { prepare: broken, open: () => undefined, running: async () => true } })],
    ['the window cannot be asked', (c) => ({ window: () => (c.yakala.closing ? broken() : c.win) })],
    ['the list cannot be read', () => ({ runningIds: broken })],
    ['the question for the free space fails', (c) => ({ missingSpace: async () => (c.yakala.closing ? broken() : { missing: 0, needs: 1 }) })],
    [
      'the notification fails',
      (c) => {
        c.win = { visible: false, focused: false }
        return { tell: (what) => void (what === 'installing' && broken()) }
      }
    ]
  ]
  for (const [what, deps] of ways) {
    it(`${what}: Yakala stays open, says it, and can be quit`, async () => {
      const c = computer()
      c.running = ['d1']
      c.boot(deps(c))
      await c.update('idle')
      expect(c.status.phase).toBe('waiting')
      await c.yakala.start('now')
      expect(c.status).toMatchObject({ phase: 'idle', problem: { code: 'start-failed', during: 'update' }, offer: { version: '1.0.7' } })
      expect(c.yakala.closing).toBe(false)
      expect(c.did).not.toContain('shut down')
      expect(c.disk.pending).toBeUndefined()
      expect(c.files()).toEqual([EXE])
    })
  }
})

describe('from here on Yakala ends, whatever happens', () => {
  const ways: Array<[string, Parameters<Computer['boot']>[0]]> = [
    ['closing fails', { shutDown: () => Promise.reject(new Error('x')) }],
    [
      'Explorer cannot be started',
      {
        installer: {
          prepare: () => 'the link',
          open: () => {
            throw new Error('x')
          },
          running: async () => true
        }
      }
    ],
    ['it cannot be seen whether the installer runs', { installer: { prepare: () => 'the link', open: () => undefined, running: () => Promise.reject(new Error('x')) } }]
  ]
  for (const [what, deps] of ways) {
    it(`${what}: Yakala opens again and says it`, async () => {
      const c = computer()
      c.running = ['d1']
      c.boot(deps)
      await c.update('now')
      expect(c.did.at(-1)).toBe('relaunch')
      expect(c.did).not.toContain('exit')
      c.boot()
      await c.yakala.listLoaded()
      expect(c.status.problem).toEqual({ code: 'start-failed', during: 'update' })
      expect(c.did).toEqual(['resume d1'])
    })
  }

  it('it says so as long as nobody else may end it', async () => {
    const c = computer()
    const seen: boolean[] = []
    c.boot({ shutDown: async () => void seen.push(c.yakala.closing) })
    c.running = ['d1']
    seen.push(c.yakala.closing)
    await c.update('idle')
    seen.push(c.yakala.closing)
    await c.update('now')
    expect(seen).toEqual([false, false, true])
  })

  it('quitting calls off what has not come that far, and nothing begins any more', async () => {
    const c = computer().boot()
    await c.update('idle')
    expect(c.status.phase).toBe('waiting')
    c.yakala.dispose()
    c.yakala.downloadsChanged() // the downloads end because Yakala does
    await c.pass(COUNTDOWN_MS * 2)
    await c.yakala.start('now')
    expect(c.did).toEqual([])
    expect(c.disk.pending).toBeUndefined()
  })
})

describe('Windows signs out or shuts down', () => {
  it('while it downloads: it stops, and the part stays', async () => {
    const c = computer().boot()
    await c.pass(60_000)
    server.slow = 500
    const going = c.yakala.start('now')
    await expect.poll(() => c.files().length).toBe(1)
    c.yakala.sessionEnds()
    await going
    expect(c.status).toMatchObject({ phase: 'idle', offer: { version: '1.0.7' } })
    expect(c.status.problem).toBeUndefined()
    expect(c.did).toEqual([])
  })

  it('while it waits for the downloads: they end with the session, and no countdown begins', async () => {
    const c = computer().boot()
    c.running = ['d1']
    await c.update('idle')
    c.yakala.sessionEnds()
    c.running = []
    c.yakala.downloadsChanged()
    await c.pass(COUNTDOWN_MS * 2)
    expect(c.status.phase).toBe('idle')
    expect(c.did).toEqual([])
  })

  it('in the moment the file and the drive are looked at once more: Yakala does not close for an installer any more', async () => {
    for (const during of ['the file', 'the drive']) {
      const c = computer()
      c.boot({
        missingSpace: async () => {
          if (during === 'the drive' && c.yakala.closing) c.yakala.sessionEnds()
          return { missing: 0, needs: 1 }
        }
      })
      c.running = ['d1']
      await c.update('idle')
      const going = c.yakala.start('now')
      expect(c.yakala.closing, during).toBe(true)
      if (during === 'the file') c.yakala.sessionEnds()
      await going
      expect(c.status.phase, during).toBe('idle')
      expect(c.status.problem, during).toBeUndefined()
      expect(c.did, during).toEqual([])
      expect(c.disk.pending, during).toBeUndefined()
    }
  })

  it('while Yakala closes: no installer is started, and the next start has nothing to say but goes on with the downloads', async () => {
    const c = computer()
    c.running = ['d1']
    c.boot({
      shutDown: async () => {
        c.did.push('shut down')
        c.yakala.sessionEnds()
        // This may be the last thing this process does: what counts is on the disk.
        expect(c.disk).toMatchObject({ resume: ['d1'] })
        expect(c.disk.pending).toBeUndefined()
      }
    })
    await c.pass(60_000)
    void c.yakala.start('now')
    await expect.poll(() => c.due(SESSION_END_MS)).toBe(true)
    expect(c.did).toEqual(['link', 'shut down'])
    // …the sign-out was called off: Yakala has stopped, so it opens again.
    await c.pass(SESSION_END_MS)
    expect(c.did).toEqual(['link', 'shut down', 'relaunch'])
    c.boot()
    await c.yakala.listLoaded()
    expect(c.status.problem).toBeUndefined()
    expect(c.did).toEqual(['resume d1'])
  })

  it('when the installer is at work already: it says so to Windows itself, and Yakala leaves as always', async () => {
    const c = computer()
    c.boot({
      installer: {
        prepare: () => 'the link',
        open: () => undefined,
        running: async () => {
          c.yakala.sessionEnds()
          return true
        }
      }
    })
    await c.update('now')
    expect(c.did).toEqual(['shut down', 'exit'])
    expect(c.disk.pending).toMatchObject({ to: '1.0.7' })
  })

  it('when there is no update, or none can be: nothing', () => {
    const c = computer().boot()
    c.yakala.sessionEnds()
    expect(c.status.phase).toBe('idle')
    const off = computer().boot({ off: 'not-installed' })
    off.yakala.sessionEnds()
    expect(off.status.phase).toBe('off')
    expect(off.disk).toEqual({})
  })
})

describe('the file is checked again when it counts', () => {
  const swap = (c: Computer): void => writeFileSync(join(c.dir, 'updates', EXE), randomBytes(50_000))

  it('swapped while it waited: found out before anything closes, and deleted', async () => {
    const c = computer().boot()
    c.running = ['d1']
    await c.update('idle')
    swap(c)
    await c.update('now')
    expect(c.status).toMatchObject({ phase: 'idle', problem: { code: 'mismatch', during: 'update' } })
    expect(c.did).toEqual([])
    expect(c.files()).toEqual([])
  })

  it('what a power cut left of it is damaged: while all of it comes once more, it is said to come, and can be stopped', async () => {
    const c = computer()
    const seen: AppUpdateStatus[] = []
    // Every report of progress reaches the window: the clock is 300 ms later at each look.
    c.boot({ now: () => (c.time += 300), onStatus: (s) => void seen.push(s) })
    await c.pass(60_000)
    const { sha256 } = (JSON.parse(Buffer.from((JSON.parse(server.manifest!.toString()) as { payload: string }).payload, 'base64').toString()) as { installer: { sha256: string } }).installer
    mkdirSync(join(c.dir, 'updates'), { recursive: true })
    writeFileSync(join(c.dir, 'updates', `${EXE}.part-${sha256.slice(0, 12)}`), Buffer.alloc(40_000))
    server.hits.length = 0
    void c.yakala.start('idle')
    await c.settled()
    expect(server.hits).toHaveLength(2)
    expect([...new Set(seen.filter((s) => s.progress).map((s) => s.phase))]).toEqual(['downloading'])
    expect(c.status).toMatchObject({ phase: 'waiting', offer: { version: '1.0.7' } })
  })

  it('swapped after the wait was called off: fetched again without a word', async () => {
    const c = computer().boot()
    c.running = ['d1']
    await c.update('idle')
    c.yakala.stop()
    swap(c)
    await c.update('now')
    expect(c.status.problem).toBeUndefined()
    expect(c.did).toEqual(['link', 'shut down', 'open the link', 'exit'])
  })

  it('swapped while Yakala closed: never opened, and said at the next start', async () => {
    const c = computer()
    c.boot({
      shutDown: async () => {
        c.did.push('shut down')
        swap(c)
      }
    })
    await c.update('now')
    expect(c.did).toEqual(['link', 'shut down', 'relaunch'])
    c.boot()
    expect(c.status.problem).toEqual({ code: 'mismatch', during: 'update' })
  })

  it('taken away by a virus scanner', async () => {
    const c = computer().boot()
    c.running = ['d1']
    await c.update('idle')
    rmSync(join(c.dir, 'updates', EXE))
    await c.update('now')
    expect(c.status.problem?.code).toBe('gone')
    expect(c.did).not.toContain('shut down')
  })

  it.runIf(process.platform === 'win32')('held by a virus scanner: not called a forgery, not deleted, and fine the next time', async () => {
    const c = computer().boot()
    c.running = ['d1']
    await c.update('idle')
    const held = openSync(join(c.dir, 'updates', EXE), constants.O_RDONLY | EXCLUSIVE)
    await c.update('now')
    closeSync(held)
    expect(c.status.problem?.code).toBe('gone')
    expect(c.did).toEqual([])
    expect(c.files()).toEqual([EXE])
    server.hits.length = 0
    await c.update('now')
    expect(c.did.at(-1)).toBe('exit')
    expect(server.hits).toEqual([])
  })

  it('the updates folder cannot be made: that is what it says, also without a network', async () => {
    const c = computer().boot()
    await c.pass(60_000)
    writeFileSync(join(c.dir, 'updates'), 'a file is in the way')
    for (const online of [true, false]) {
      c.online = online
      await c.update('idle')
      expect(c.status.problem).toEqual({ code: 'cannot-write', during: 'update' })
    }
  })

  it('the network is gone in the middle: offline, not "GitHub does not answer"', async () => {
    const c = computer().boot()
    await c.pass(60_000)
    c.online = false
    await server.close()
    void c.yakala.start('idle')
    await expect.poll(() => c.status.problem).toEqual({ code: 'offline', during: 'update' })
    server = await releaseServer(signer)
  })

  it('the server has another installer than the signed one', async () => {
    server.publish('1.0.7', { serve: randomBytes(50_000) })
    const c = computer().boot()
    await c.update('now')
    expect(c.status).toMatchObject({ phase: 'idle', problem: { code: 'mismatch' } })
    expect(c.files()).toEqual([])
    expect(c.did).toEqual([])
  })

  it('"İptal" while it downloads is no problem, and the part stays', async () => {
    const c = computer().boot()
    await c.pass(60_000)
    server.slow = 500
    const going = c.yakala.start('idle')
    await expect.poll(() => c.status.phase).toBe('downloading')
    await expect.poll(() => c.files().length).toBe(1)
    c.yakala.stop()
    await going
    expect(c.status.phase).toBe('idle')
    expect(c.status.problem).toBeUndefined()
    expect(c.files()[0]).toMatch(/^Yakala-Setup-1\.0\.7\.exe\.part-[0-9a-f]{12}$/)
  })

  it('…also while it looks at an installer that is there already: Yakala does not close', async () => {
    const c = computer().boot()
    c.running = ['d1']
    await c.update('idle')
    c.yakala.stop()
    const going = c.yakala.start('now')
    c.yakala.stop()
    await going
    expect(c.status.phase).toBe('idle')
    expect(c.status.problem).toBeUndefined()
    expect(c.did).toEqual([])
    expect(c.files()).toEqual([EXE])
  })
})

describe('room on the drive', () => {
  const full = { phase: 'idle', problem: { code: 'disk-full', during: 'update', needs: 300_000 }, offer: { version: '1.0.7' } }

  it('none: said before anything is fetched', async () => {
    const c = computer().boot()
    await c.pass(60_000)
    c.missing = 5
    server.hits.length = 0
    await c.update('idle')
    expect(c.status).toMatchObject(full)
    expect(server.hits).toEqual([])
  })

  it('the downloads it waited for have filled the drive: said before anything closes, and the installer stays for the next time', async () => {
    const c = computer().boot()
    c.running = ['d1']
    await c.update('idle')
    c.missing = 5
    c.running = []
    c.yakala.downloadsChanged()
    await c.pass(COUNTDOWN_MS)
    expect(c.status).toMatchObject(full)
    expect(c.yakala.closing).toBe(false)
    expect(c.did).toEqual([])
    expect(c.disk.pending).toBeUndefined()
    expect(c.files()).toEqual([EXE])
    // Pressed again without making room: not after another countdown.
    await c.update('idle')
    expect(c.status).toMatchObject(full)
    // With room it goes on where it was.
    c.missing = 0
    server.hits.length = 0
    await c.update('now')
    expect(c.did).toEqual(['link', 'shut down', 'open the link', 'exit'])
    expect(server.hits).toEqual([])
  })

  it('what is there of the installer needs no room a second time', async () => {
    const c = computer()
    const asked: number[] = []
    c.boot({
      missingSpace: async ({ size, have }) => {
        asked.push(size - have)
        return { missing: 0, needs: 1 }
      }
    })
    const there = (): number => c.files().reduce((sum, f) => sum + statSync(join(c.dir, 'updates', f)).size, 0)
    await c.pass(60_000)
    server.slow = 500
    const going = c.yakala.start('idle')
    await expect.poll(there).toBeGreaterThan(0)
    c.yakala.stop()
    await going
    expect(asked).toEqual([50_000])
    server.slow = 0
    const rest = 50_000 - there()
    await c.update('now')
    // The rest of it; then nothing, right before Yakala closes.
    expect(asked).toEqual([50_000, rest, 0])
    expect(c.did.at(-1)).toBe('exit')
  })

  it('when Windows cannot tell, it is tried', async () => {
    const c = computer().boot({ missingSpace: async () => undefined })
    await c.update('now')
    expect(c.did.at(-1)).toBe('exit')
  })
})

describe('what the server may say', () => {
  it('a newer one found while an update is under way does not take its place', async () => {
    let gate = Promise.resolve()
    let open = (): void => undefined
    const c = computer().boot({ fetch: (url, init) => (url.endsWith('/latest') ? gate : Promise.resolve()).then(() => fetch(url, init)) })
    await c.pass(60_000)
    server.publish('1.0.8')
    gate = new Promise((r) => (open = r))
    const look = c.yakala.check()
    c.running = ['d1']
    await c.yakala.start('idle')
    open()
    await look
    // What was pressed, fetched and checked is 1.0.7.
    expect(c.status).toMatchObject({ phase: 'waiting', offer: { version: '1.0.7' } })
    c.yakala.stop()
    expect(c.status).toMatchObject({ phase: 'idle', offer: { version: '1.0.8' } })
  })

  it('an older signed file than one seen before is ignored, also after a restart', async () => {
    server.publish('1.0.8')
    const c = computer().boot()
    await c.pass(60_000)
    server.publish('1.0.7')
    await c.yakala.check()
    expect(c.status.offer?.version).toBe('1.0.8')
    c.boot()
    await c.yakala.check()
    expect(c.status.offer?.version).toBe('1.0.8')
  })

  it('somebody else’s file, a sign-in page, no file: nothing changes, and it is said for the look only', async () => {
    const c = computer().boot()
    await c.pass(60_000)
    const look = async (): Promise<unknown> => {
      await c.yakala.check()
      expect(c.status.offer?.version).toBe('1.0.7')
      return c.status.problem
    }
    server.publish('1.0.9', { signer: stranger })
    expect(await look()).toEqual({ code: 'untrusted', during: 'check' })
    server.manifest = Buffer.from('<html>Please sign in</html>')
    expect(await look()).toEqual({ code: 'unreadable', during: 'check' })
    server.manifest = undefined
    expect(await look()).toEqual({ code: 'not-found', during: 'check' })
    server.publish('1.0.7')
    expect(await look()).toBeUndefined()
    expect(c.disk.failures).toBeUndefined()
  })

  it('what went wrong with an update stays until it was read, whatever a look finds meanwhile', async () => {
    const c = computer().boot()
    await c.pass(60_000)
    c.missing = 5
    await c.update('idle')
    await c.yakala.check()
    server.manifest = undefined
    await c.yakala.check()
    expect(c.status.problem).toMatchObject({ code: 'disk-full', during: 'update' })
    c.yakala.hide('problem')
    await c.yakala.check()
    expect(c.status.problem).toEqual({ code: 'not-found', during: 'check' })
  })

  it('a stored file that was changed on the disk is not used', async () => {
    const c = computer().boot()
    await c.pass(60_000)
    const stored = JSON.parse(c.disk.envelope!) as { payload: string }
    const payload = JSON.parse(Buffer.from(stored.payload, 'base64').toString()) as object
    c.disk.envelope = JSON.stringify({ ...stored, payload: Buffer.from(JSON.stringify({ ...payload, version: '9.0.0' })).toString('base64') })
    c.boot()
    expect(c.status.offer).toBeUndefined()
    expect(c.disk.envelope).toBeUndefined()
  })

  it('up to date, an older one, a newer Windows needed, a step by hand needed', async () => {
    const c = computer().boot()
    const look = async (version: string, o: { windows?: string; from?: string } = {}): Promise<unknown> => {
      server.publish(version, o)
      await c.yakala.check()
      return c.status.offer
    }
    expect(await look('1.0.5')).toBeUndefined()
    expect(await look('1.0.6')).toBeUndefined()
    expect(c.status.lastCheck).toBe(T0)
    expect(await look('1.1.0', { windows: '10.0.22000' })).toMatchObject({ blocked: 'windows', windows: '10.0.22000' })
    expect((await c.yakala.start('now')).phase).toBe('idle')
    expect(await look('1.2.0', { from: '1.1.0' })).toMatchObject({ blocked: 'by-hand' })
    expect((await c.yakala.start('now')).phase).toBe('idle')
    expect(server.hits.some((h) => h.includes('Setup'))).toBe(false)
  })

  it('a server that is down for a day is asked eight times, and then found again', async () => {
    const c = computer().boot()
    server.status = 503
    await c.pass(24 * HOUR)
    expect(server.hits.filter((h) => h === '/latest')).toHaveLength(8)
    server.status = 200
    await c.pass(7 * HOUR)
    expect(c.status.offer?.version).toBe('1.0.7')
    expect(c.status.problem).toBeUndefined()
  })
})

describe('offline, switched off, put away', () => {
  it('without a network nothing counts as a failure: it is tried again five minutes later', async () => {
    const c = computer()
    c.online = false
    c.boot()
    await c.pass(20 * 60_000)
    expect(c.disk.failures).toBeUndefined()
    expect(c.status.problem).toEqual({ code: 'offline', during: 'check' })
    await c.yakala.check()
    expect(c.status.problem).toEqual({ code: 'offline', during: 'check' })
    c.online = true
    await c.pass(6 * 60_000)
    expect(c.status.offer?.version).toBe('1.0.7')
    expect(c.status.problem).toBeUndefined()
  })

  it('Windows says that there is no network, and is wrong: it finds the new version, and installs it', async () => {
    const c = computer()
    c.online = false
    c.connected = true
    c.boot()
    await c.update('now')
    expect(c.did.at(-1)).toBe('exit')
  })

  it('switched off: never asks by itself; the button works, and its find is shown until Yakala is closed', async () => {
    const c = computer()
    c.automatic = false
    c.boot()
    await c.pass(48 * HOUR)
    expect(server.hits).toEqual([])
    await c.yakala.check()
    expect(c.status.offer?.version).toBe('1.0.7')
    expect(c.status.quiet).toBeUndefined()
    c.boot()
    expect(c.status.quiet).toBe(true)
  })

  it('"Sonra": three days of silence, unless a newer one comes', async () => {
    const c = computer().boot()
    await c.pass(60_000)
    c.yakala.hide('offer')
    expect(c.status.quiet).toBe(true)
    c.time += 3 * 24 * HOUR + 1
    expect(c.status.quiet).toBeUndefined()
    c.yakala.hide('offer')
    server.publish('1.0.8')
    await c.yakala.check()
    expect(c.status.offer?.version).toBe('1.0.8')
    expect(c.status.quiet).toBeUndefined()
  })

  it('"Sonra" on a computer whose clock was a year ahead does not last a year', async () => {
    const c = computer()
    c.time = T0 + 365 * 24 * HOUR
    c.boot()
    await c.pass(60_000)
    c.yakala.hide('offer')
    c.time = T0
    expect(c.status.quiet).toBeUndefined()
  })
})

describe('where it must not update', () => {
  it('inside another app’s package: refused before anything is fetched', async () => {
    const c = computer().boot({ insidePackage: 'Claude_pzs8sxrjxfjjc' })
    await c.pass(60_000)
    server.hits.length = 0
    await c.update('idle')
    expect(c.status.problem).toEqual({ code: 'inside-package', during: 'update' })
    expect(server.hits).toEqual([])
  })

  it('a test profile, a development build, an unpacked copy, a build without keys: nothing at all', async () => {
    for (const off of ['test', 'development', 'not-installed', 'no-key'] as const) {
      const c = computer().boot({ off })
      await c.pass(48 * HOUR)
      await c.yakala.start('now')
      await c.yakala.check()
      c.yakala.hide('offer')
      expect(c.status).toEqual({ phase: 'off', off, installed: expect.anything() as unknown })
      expect(c.disk).toEqual({})
      expect(c.files()).toEqual([])
    }
    expect(server.hits).toEqual([])
  })
})

describe('the first start of a version', () => {
  it('a first start ever is no update; coming from 1.0.5, which kept no record, is one', () => {
    expect(computer().boot({ onboarded: false }).status.news).toBeUndefined()
    expect(computer().boot().status.news).toEqual({})
  })

  it('installed by hand, newer or older: also said', () => {
    const c = computer()
    c.disk = { lastVersion: '1.0.6' }
    c.version = '1.0.7'
    expect(c.boot().status.news).toEqual({ from: '1.0.6' })
    c.version = '1.0.5'
    expect(c.boot().status.news).toEqual({ from: '1.0.7' })
  })

  it('what earlier versions left in the updates folder goes', async () => {
    const c = computer().boot()
    mkdirSync(join(c.dir, 'updates'), { recursive: true })
    for (const name of ['Yakala-Setup-1.0.2.exe', `${EXE}.part-000000000000`, 'install.lnk']) writeFileSync(join(c.dir, 'updates', name), 'old')
    await c.pass(60_000)
    await expect.poll(() => c.files()).toEqual([])
  })

  it('…but not the part of the installer that is on offer: it goes on there', async () => {
    const c = computer().boot()
    await c.pass(60_000)
    server.slow = 500
    const going = c.yakala.start('idle')
    await expect.poll(() => c.files().length).toBe(1)
    c.yakala.stop()
    await going
    const part = c.files()
    writeFileSync(join(c.dir, 'updates', 'zzz'), 'old') // the last one it comes to
    c.boot()
    await c.pass(60_000)
    await expect.poll(() => c.files()).toEqual(part)
  })

  it('…and nothing once an update has begun: what is there may be its own by now', async () => {
    const c = computer().boot()
    await c.pass(60_000) // the offer is known from here on
    c.boot()
    mkdirSync(join(c.dir, 'updates'), { recursive: true })
    for (let i = 0; i < 20; i++) writeFileSync(join(c.dir, 'updates', `old-${i}`), 'old')
    const going = c.pass(45_000) // now it begins to clean up
    void c.yakala.start('idle')
    await going
    await c.settled()
    expect(c.files().filter((f) => f.startsWith('old-'))).toHaveLength(20)
  })
})
