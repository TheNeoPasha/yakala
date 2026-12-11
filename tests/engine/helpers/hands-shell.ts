/**
 * Another program on the same computer (hands-*.test.ts): it ends a process by its number, or opens a file so that nobody else
 * can, as a virus scanner, a player or a sync program does. One hidden PowerShell that takes a command at a time.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

const END = '<<over>>'
const quoted = (s: string): string => `'${s.replaceAll("'", "''")}'`

export class Other {
  private readonly p: ChildProcessWithoutNullStreams
  private out = ''
  private readonly waiting: Array<(text: string) => void> = []
  private n = 0

  constructor() {
    this.p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], { windowsHide: true })
    this.p.stdout.setEncoding('utf8')
    this.p.stdout.on('data', (d: string) => {
      this.out += d
      for (let i = this.out.indexOf(END); i >= 0; i = this.out.indexOf(END)) {
        const text = this.out.slice(0, i).trim()
        this.out = this.out.slice(i + END.length)
        this.waiting.shift()?.(text)
      }
    })
    this.p.stderr.resume()
  }

  ask(command: string): Promise<string> {
    return new Promise((r) => {
      this.waiting.push(r)
      this.p.stdin.write(`try { ${command} } catch { 'ERR ' + $_.Exception.InnerException.Message + $_.Exception.Message }; '${END}'\n`)
    })
  }

  /** The processes a process has started. */
  async children(pid: number): Promise<Array<{ pid: number; name: string }>> {
    const text = await this.ask(`Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | ForEach-Object { "$($_.ProcessId) $($_.Name)" }`)
    return text.split(/\r?\n/).flatMap((l) => (/^\d+ /.test(l) ? [{ pid: Number.parseInt(l), name: l.slice(l.indexOf(' ') + 1).trim() }] : []))
  }

  /** The processes with this in their command line. */
  async named(name: string, word: string): Promise<number[]> {
    const text = await this.ask(`Get-CimInstance Win32_Process -Filter "Name='${name}'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains(${quoted(word)}) } | ForEach-Object { $_.ProcessId }`)
    return text.split(/\s+/).map(Number).filter(Boolean)
  }

  /**
   * Opens a file so that others may only do what `share` says ('None', 'Read', 'ReadWrite', 'ReadWrite, Delete' …); `false`
   * when it could not. The answer gives it back.
   */
  async hold(path: string, share = 'None', access: 'Read' | 'ReadWrite' = 'Read'): Promise<(() => Promise<unknown>) | false> {
    const h = `$h${++this.n}`
    const text = await this.ask(`${h} = [IO.File]::Open(${quoted(path)}, 'Open', '${access}', '${share}'); 'open'`)
    return text === 'open' && (() => this.ask(`${h}.Close()`))
  }

  /** Nobody can write to these bytes (of a file that others may open): a write there fails, as on a full disk. */
  async lock(path: string, from: number, length: number): Promise<(() => Promise<unknown>) | false> {
    const h = `$h${++this.n}`
    const text = await this.ask(`${h} = [IO.File]::Open(${quoted(path)}, 'OpenOrCreate', 'ReadWrite', 'ReadWrite, Delete'); ${h}.Lock(${from}, ${length}); 'locked'`)
    return text === 'locked' && (() => this.ask(`${h}.Close()`))
  }

  async close(): Promise<void> {
    this.p.stdin.end('exit\n')
    const over = new Promise<void>((r) => this.p.once('exit', () => r()))
    const late = new Promise<void>((r) => setTimeout(r, 3000))
    await Promise.race([over, late])
    if (this.p.exitCode === null) this.p.kill()
  }
}
