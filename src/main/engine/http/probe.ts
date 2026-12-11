/**
 * HTTP pre-probe: what is behind a URL? A downloadable file (size, name, ranges), an HTML
 * page or an HLS/DASH manifest. Uses `GET Range: bytes=0-0` because many servers mishandle HEAD.
 */
import type { FileInfo } from '../../../shared/types'
import { EngineError, type HttpProbeOptions, type HttpProbeResult } from '../../contracts'
import { isHttpUrl } from '../../util/url'
import { buildBaseHeaders } from './headers'
import { isBrowserCheck, looksLikePage, NOT_TEXT, REFUSAL_HEAD, refusalOf, typedAsPage } from './links'
import { AMBIGUOUS_TYPES, BINARY_EXT, chooseFileName, manifestKind, mimeOf, pathExt, sniffBody } from './filename'
import {
  discardBody,
  header,
  httpGet,
  parseContentLength,
  parseContentRange,
  readHead,
  toEngineError,
  type Dispatchers,
  type GetResult
} from './net'

export const DEFAULT_PROBE_TIMEOUT_MS = 8000
/** Manifests and HTML pages are small; don't sniff anything bigger. */
const SNIFF_MAX_SIZE = 50 * 1024 * 1024
/** Statuses with which some servers refuse a Range request they do not like. */
const RANGE_REFUSED = new Set([400, 405, 416, 501])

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

  /** `at`: an earlier answer, to ask where that one came from. */
  const get = async (range?: string, at?: GetResult): Promise<GetResult> => {
    try {
      return await httpGet(at?.url ?? url, { ...base, headers: at?.sent ?? base.headers, range })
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

  let isHtml = typedAsPage(res.headers, [])
  let manifest = manifestKind(mime, [finalUrl, url])
  const vague =
    status < 400 &&
    !isHtml &&
    !manifest &&
    AMBIGUOUS_TYPES.has(mime) &&
    !BINARY_EXT.test(pathExt(finalUrl)) &&
    (size === undefined || size <= SNIFF_MAX_SIZE)

  /** The first bytes. A range brought only the very first one: the others are asked for where that came from. */
  const look = async (max: number, ms?: number): Promise<Buffer> => {
    const first = await readHead(res, status === 206 ? 2 : max, ms) // read to its end: the connection is used again
    if (status !== 206) return first
    try {
      const more = await get(`bytes=0-${max - 1}`, res)
      if (more.statusCode < 300) return await readHead(more, max, ms)
      discardBody(more.body)
    } catch {
      /* then the headers have to do */
    }
    return Buffer.alloc(0)
  }

  let refusal: ReturnType<typeof refusalOf>
  if (status >= 400 || isHtml) {
    // A link that does not end like a page may lead to a file whose server left the type at text/html. Only bytes
    // that no text has make it one here: a page that begins in an unusual way has to stay a page (yt-dlp reads it).
    const exts = [pathExt(url)]
    const open = status < 400 && !manifest && typedAsPage(res.headers, exts) && !isBrowserCheck(res.headers)
    // The first bytes of a refusal or a page came with its headers: they may say what it is about.
    const head = await (open ? look(REFUSAL_HEAD, 1000) : readHead(res, REFUSAL_HEAD, 1000))
    if (open) isHtml = !NOT_TEXT.test(head.toString('latin1')) || looksLikePage(res.headers, head, exts)
    if (status >= 400 || isHtml) refusal = refusalOf({ status, headers: res.headers, head: head.toString('utf8'), urls: [url, finalUrl] })
  } else if (vague) {
    const sniffed = sniffBody(await look(1024))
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
  return { status, finalUrl, contentType: mime || undefined, isFile, manifest, isHtml, ...(refusal ? { refusal } : {}), file }
}
