/**
 * The small reads a part needs before its download: the fronts of files (their index) and media playlists.
 *
 * yt-dlp makes them, the way it makes the download itself: through the same proxy (also one that only Windows or the
 * environment names), with the same cookies and headers, over the same address family, and not before YouTube hands
 * the file out (`available_at`). All of a part's reads in one run, because starting yt-dlp is what takes the time:
 * 0.6 s for one read and for two (measured with a local server).
 */
import { randomBytes } from 'node:crypto'
import { statSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { EngineError } from '../../../contracts'
import { escapeOutputTemplate } from '../../../util/files'
import { errorDetail, mapPartError } from '../errors'
import { FILE_PREFIX, type InfoJsonLease } from '../infojson'
import { run } from '../run'
import type { Answer, Ask } from './plan'

/** A 12-hour stream of 2 s segments with long signed addresses stays below this. */
const MAX_PLAYLIST = 32 * 1024 * 1024
const TIMEOUT = 60_000
const LOOK_EVERY = 100
const MAX_REDIRECTS = 20

export interface ReaderOptions {
  exe(): string
  /** What every yt-dlp run of the download gets (args.ts buildCommonArgs). */
  args(): readonly string[]
  env(): NodeJS.ProcessEnv
  tempDir: string
  writeInfo(text: string): Promise<InfoJsonLease | undefined>
  signal: AbortSignal
}

const sizeOf = (file: string): number => statSync(file, { throwIfNoEntry: false })?.size ?? 0

/**
 * Where the requests of a --print-traffic run were sent on to: the addresses in a playlist count from there. These
 * lines hold the cookies too, so they are read here and go nowhere else.
 */
function redirects(): { line(l: string): void; end(url: string): string } {
  const to = new Map<string, string>()
  let asked = ''
  let moved = false
  return {
    line(l) {
      const sent = /^send: b['"]GET (\S+) HTTP\/1\.[01](.*)/.exec(l)
      if (sent) asked = /^https?:/.test(sent[1]) ? sent[1].replace(/^https?:\/\//, '') : `${/\\r\\nHost: ([^\\]+)/i.exec(sent[2])?.[1] ?? ''}${sent[1]}`
      const status = /^reply: ['"]HTTP\/[\d.]+ (\d{3})/.exec(l)
      if (status) moved = /^30[12378]$/.test(status[1])
      const location = moved ? /^header: location: (\S+)/i.exec(l) : null
      if (location) to.set(asked, location[1])
    },
    end(url) {
      try {
        let u = new URL(url)
        for (let i = 0; i < MAX_REDIRECTS; i++) {
          const next = to.get(`${u.host}${u.pathname}${u.search}`)
          if (!next) break
          u = new URL(next, u)
        }
        return u.toString()
      } catch {
        return url
      }
    }
  }
}

/** Throws when one of the reads is refused or the network fails; an answer longer than was asked for is undefined. */
export function createReader(o: ReaderOptions): (asks: readonly Ask[]) => Promise<Answer[]> {
  return async (asks) => {
    const formats = asks.map((a, n) => ({ format_id: `r${n}`, url: a.url, ext: 'mp4', protocol: 'https', http_headers: a.headers ?? {}, available_at: a.availableAt ?? undefined }))
    const info = await o.writeInfo(JSON.stringify({ id: 'part', title: 'part', extractor: 'generic', extractor_key: 'Generic', webpage_url: asks[0].url, formats }))
    if (!info) throw new EngineError('disk-full', 'The temporary folder cannot be written to')
    // Named like an info JSON: what a crash leaves is swept with those.
    const base = join(o.tempDir, `${FILE_PREFIX}${randomBytes(12).toString('hex')}`)
    const files = asks.map((_a, n) => `${base}.r${n}.bin`)
    const most = asks.map((a) => a.bytes ?? MAX_PLAYLIST)
    const tooLong = (): boolean => files.some((f, n) => sizeOf(f) > most[n])
    const lists = asks.some((a) => a.bytes === undefined)
    const traffic = redirects()
    /** Read to the end: what an error or a timeout cut off is a file too. */
    const complete = new Set<string>()
    try {
      const h = run({
        exe: o.exe(),
        args: [
          ...o.args(),
          ...['--no-part', '--no-mtime', '--no-progress', '--fixup', 'never', '--retries', '3', '--max-filesize', String(Math.max(...most))],
          ...['--print', 'after_move:YKREAD %(format_id)s', ...(lists ? ['--print-traffic'] : [])],
          ...['-f', formats.map((f) => f.format_id).join(','), '-o', `${escapeOutputTemplate(base)}.%(format_id)s.bin`, '--load-info-json', info.path]
        ],
        env: o.env(),
        signal: o.signal,
        timeoutMs: TIMEOUT,
        onStdoutLine: (l) => (l.startsWith('YKREAD ') ? complete.add(l.slice(7).trim()) : traffic.line(l))
      })
      // --max-filesize stops a server that says how much it is going to send. This is for one that does not.
      const watch = setInterval(() => {
        if (tooLong()) void h.kill()
      }, LOOK_EVERY)
      const r = await h.done.finally(() => clearInterval(watch))
      if (r.aborted) throw new EngineError('canceled', 'Canceled')
      const whole = tooLong()
      return await Promise.all(
        asks.map(async (a, n) => {
          if (complete.has(formats[n].format_id) && sizeOf(files[n]) <= most[n]) return { body: await readFile(files[n]), url: traffic.end(a.url) }
          // yt-dlp ends well when it was the size that stopped it.
          if (whole || r.code === 0) return undefined
          const e = mapPartError(r.stderrTail, r.code)
          throw new EngineError(r.timedOut ? 'network' : e.code, e.message, errorDetail(r.stderrTail))
        })
      )
    } finally {
      await info.release()
      for (const f of files) await rm(f, { force: true }).catch(() => {})
    }
  }
}
