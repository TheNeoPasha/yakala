/**
 * The server of the benches, in a process of its own: in the bench's process it would share the CPU with the engine
 * and hide every difference.
 */
import { spawn } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * /<bytes>/<name>?delay=<ms before the headers>&rate=<bytes/s per connection>&uneven=1&chunk=<bytes written at a time>.
 * Any size, no memory.
 */
const SERVER = `
const { createServer } = require('node:http')
const block = require('node:crypto').randomBytes(8 << 20)
let seq = 0, requests = 0
const s = createServer((q, r) => {
  const u = new URL(q.url, 'http://x')
  if (u.pathname === '/requests') { r.end(String(requests)); requests = 0; seq = 0; return }
  requests++
  const size = Number(u.pathname.split('/')[1]), m = /^bytes=(\\d+)-(\\d*)$/.exec(q.headers.range || '')
  const a = m ? Number(m[1]) : 0, b = m && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1
  const rate = Number(u.searchParams.get('rate')) * (u.searchParams.get('uneven') ? [1.6, 0.4, 1.2, 0.7, 1.5, 0.5, 1, 1.3, 0.6, 0.9][seq++ % 10] : 1)
  const chunk = Number(u.searchParams.get('chunk')) || (rate ? 16384 : 262144)
  const answer = () => {
    if (r.destroyed) return
    r.writeHead(m ? 206 : 200, { 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', etag: '"' + size + '"', ...(m ? { 'content-range': 'bytes ' + a + '-' + b + '/' + size } : {}), 'content-length': String(b - a + 1) })
    let pos = a
    const t0 = performance.now()
    const pump = () => {
      for (;;) {
        if (r.destroyed) return
        if (pos > b) return void r.end()
        const off = pos % block.length, n = Math.min(chunk, block.length - off, b - pos + 1)
        const ok = r.write(block.subarray(off, off + n))
        pos += n
        const due = rate ? t0 + ((pos - a) / rate) * 1000 - performance.now() : 0
        if (due > 2) return void setTimeout(pump, due)
        if (!ok) return void r.once('drain', pump)
      }
    }
    pump()
  }
  // Without a delay at once: setTimeout(0) waits for the next tick of Windows' timer, up to 15.6 ms.
  const delay = Number(u.searchParams.get('delay'))
  if (delay) setTimeout(answer, delay)
  else answer()
})
s.listen(0, '127.0.0.1', () => process.send(s.address().port))
process.on('disconnect', () => process.exit(0))
`

export interface BenchServer {
  origin: string
  stop(): void
}

/** `dir`: a folder of the test for the script; it must live as long as the server. */
export async function benchServer(dir: string): Promise<BenchServer> {
  const file = join(dir, 'server.cjs')
  await writeFile(file, SERVER)
  const child = spawn(process.execPath, [file], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true })
  const port = await new Promise<number>((resolve, reject) => {
    child.once('message', (p) => resolve(p as number))
    child.once('error', reject)
    child.once('exit', (code) => reject(new Error(`the server ended (${code})`)))
  })
  return { origin: `http://127.0.0.1:${port}`, stop: () => child.disconnect() }
}
