/** Process layer: line splitting, stderr tail, timeout, abort, tree kill (uses `node` itself as the child). */
import { describe, expect, it } from 'vitest'
import { killTree, run, runQuick } from '../../src/main/engine/ytdlp/run'

const NODE = process.execPath
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

describe('run()', () => {
  it('streams UTF-8 lines from stdout and keeps a stderr tail', async () => {
    const out: string[] = []
    const script = `
      process.stdout.write('Çalışma ğüşiöç İ\\n🎬 emoji\\r\\nson satır');
      for (let i = 0; i < 100; i++) process.stderr.write('err ' + i + '\\n');
      process.exit(3)`
    const h = run({ exe: NODE, args: ['-e', script], onStdoutLine: (l) => out.push(l), stderrLines: 10 })
    const r = await h.done
    expect(r.code).toBe(3)
    expect(out).toEqual(['Çalışma ğüşiöç İ', '🎬 emoji', 'son satır'])
    expect(r.stderrTail).toHaveLength(10)
    expect(r.stderrTail[9]).toBe('err 99')
    expect(r.timedOut).toBe(false)
  })

  it('collects stdout for -J style output', async () => {
    const r = await run({ exe: NODE, args: ['-e', 'console.log(JSON.stringify({ title: "Türkçe başlık" }))'], collectStdout: true }).done
    expect(JSON.parse(r.stdout)).toEqual({ title: 'Türkçe başlık' })
  })

  it('timeout kills the process', async () => {
    const t0 = Date.now()
    const r = await run({ exe: NODE, args: ['-e', 'setTimeout(() => {}, 30000)'], timeoutMs: 400 }).done
    expect(r.timedOut).toBe(true)
    expect(Date.now() - t0).toBeLessThan(10_000)
  })

  it('AbortSignal kills the process', async () => {
    const ctrl = new AbortController()
    const h = run({ exe: NODE, args: ['-e', 'setTimeout(() => {}, 30000)'], signal: ctrl.signal })
    setTimeout(() => ctrl.abort(), 300)
    const r = await h.done
    expect(r.aborted).toBe(true)
  })

  it('kill() takes down the whole tree (grandchildren too)', async () => {
    let grandchild = 0
    const script = `
      const { spawn } = require('node:child_process');
      const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
      console.log('GC ' + c.pid);
      setTimeout(() => {}, 60000)`
    const h = run({
      exe: NODE,
      args: ['-e', script],
      onStdoutLine: (l) => {
        const m = /^GC (\d+)/.exec(l)
        if (m) grandchild = Number(m[1])
      }
    })
    for (let i = 0; i < 100 && !grandchild; i++) await sleep(50)
    expect(grandchild).toBeGreaterThan(0)
    expect(alive(grandchild)).toBe(true)
    await h.kill()
    const r = await h.done
    expect(r.killed).toBe(true)
    for (let i = 0; i < 40 && alive(grandchild); i++) await sleep(50)
    expect(alive(grandchild)).toBe(false)
  })

  it('spawn failure rejects done', async () => {
    await expect(run({ exe: 'C:\\definitely\\not\\here.exe', args: [] }).done).rejects.toThrow()
  })

  it('runQuick returns trimmed output; killTree tolerates dead pids', async () => {
    const r = await runQuick(NODE, ['--version'])
    expect(r.code).toBe(0)
    expect(r.stdout).toMatch(/^v\d+\.\d+\.\d+$/)
    await killTree(999_999)
    await killTree(undefined)
  })
})
