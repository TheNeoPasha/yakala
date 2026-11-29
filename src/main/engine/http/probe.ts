/**
 * HTTP pre-probe: what is behind a URL? A downloadable file (size, name, ranges), an HTML
 * page or an HLS/DASH manifest. Uses `GET Range: bytes=0-0` because many servers mishandle HEAD.
 */
import type { FileInfo } from '../../../shared/types'
import { EngineError, type HttpProbeOptions, type HttpProbeResult } from '../../contracts'
import { isHttpUrl } from '../../util/url'
import { buildBaseHeaders } from './headers'
import { AMBIGUOUS_TYPES, chooseFileName, isHtmlMime, manifestKind, mimeOf, sniffBody } from './filename'
import {
  discardBody,
  header,
  httpGet,
  parseContentLength,
  parseContentRange,
  toEngineError,
  type Dispatchers,
  type GetResult
} from './net'

export const DEFAULT_PROBE_TIMEOUT_MS = 8000
/** Manifests and HTML pages are small; don't sniff anything bigger. */
const SNIFF_MAX_SIZE = 50 * 1024 * 1024
/** Extensions that are certainly files: no need to sniff when the MIME type is vague. */
const BINARY_EXT = /\.(mp4|m4v|m4a|mkv|webm|mov|avi|wmv|flv|ts|mp3|aac|ogg|opus|wav|flac|zip|rar|7z|gz|tgz|xz|bz2|tar|exe|msi|iso|dmg|apk|pdf|jpg|jpeg|png|gif|webp|bin|img)$/i
/** Statuses with which some servers refuse a Range request they do not like. */
const RANGE_REFUSED = new Set([400, 405, 416, 501])

async function readHead(res: GetResult, max = 1024): Promise<Buffer> {
  const chunks: Buffer[] = []
  let n = 0
  try {
    for await (const chunk of res.body as AsyncIterable<Buffer>) {
      chunks.push(chunk)
      n += chunk.length
      if (n >= max) break
    }
  } catch {
    /* whatever we got is enough */
  }
  discardBody(res.body)
  return Buffer.concat(chunks).subarray(0, max)
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname
  } catch {
    return ''
  }
}

export async function probeHttp(url: string, opts: HttpProbeOptions, dispatchers: Dispatchers): Promise<HttpProbeResult> {
  if (!isHttpUrl(url)) throw new EngineError('invalid-url', 'Not an http(s) URL')
  const timeoutMs = opts.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_PROBE_TIMEOUT_MS
  const timeout = AbortSignal.timeout(timeoutMs)
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
  const dispatcher = dispatchers.get(opts.proxy)
  const base = {
    dispatcher,
    headers: buildBaseHeaders(opts.headers),
    cookies: opts.cookies,
    signal,
    headersTimeout: timeoutMs,
    bodyTimeout: timeoutMs
  }

  const get = async (range?: string): Promise<GetResult> => {
    try {
      return await httpGet(url, { ...base, range })
    } catch (e) {
      if (opts.signal?.aborted) throw e
      if (timeout.aborted) throw new EngineError('network', `No answer from the server within ${Math.round(timeoutMs / 1000)} s`)
      throw toEngineError(e)
    }
  }

  let res = await get('bytes=0-0')
  if (RANGE_REFUSED.has(res.statusCode)) {
    discardBody(res.body)
    res = await get()
  }

  const status = res.statusCode
  const finalUrl = res.url
  const mime = mimeOf(res.headers['content-type'])
  let size: number | undefined
  let resumable = false
  if (status === 206) {
    const cr = parseContentRange(header(res.headers, 'content-range'))
    if (cr && cr.start === 0) {
      size = cr.total
      resumable = true
    }
  } else if (status >= 200 && status < 300) {
    size = parseContentLength(header(res.headers, 'content-length'))
    resumable = size !== undefined && /\bbytes\b/i.test(header(res.headers, 'accept-ranges') ?? '')
  }

  let isHtml = isHtmlMime(mime)
  let manifest = manifestKind(mime, [finalUrl, url])
  const vague =
    status < 400 &&
    !isHtml &&
    !manifest &&
    AMBIGUOUS_TYPES.has(mime) &&
    !BINARY_EXT.test(pathOf(finalUrl)) &&
    (size === undefined || size <= SNIFF_MAX_SIZE)

  if (vague) {
    let head: Buffer
    if (status === 206) {
      discardBody(res.body)
      try {
        const more = await get('bytes=0-1023')
        head = more.statusCode < 300 ? await readHead(more) : Buffer.alloc(0)
        if (more.statusCode >= 300) discardBody(more.body)
      } catch {
        head = Buffer.alloc(0)
      }
    } else {
      head = await readHead(res)
    }
    const sniffed = sniffBody(head)
    if (sniffed === 'html') isHtml = true
    else if (sniffed) manifest = sniffed
  } else {
    discardBody(res.body)
  }

  const isFile = status < 400 && !isHtml && !manifest
  let file: FileInfo | undefined
  if (isFile) {
    file = {
      url,
      finalUrl: finalUrl !== url ? finalUrl : undefined,
      filename: chooseFileName({ disposition: res.headers['content-disposition'], url: finalUrl, mime }),
      size,
      mime: mime || undefined,
      resumable
    }
  }
  return { status, finalUrl, contentType: mime || undefined, isFile, manifest, isHtml, file }
}
