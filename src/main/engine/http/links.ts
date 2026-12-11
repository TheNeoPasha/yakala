/**
 * What a link says about its own lifetime, and what a server's answer says when it is not the file.
 * Pure, unit-tested. The words of an answer are only used to explain a failure, never to trust it.
 */
import type { ErrorCode } from '../../../shared/types'
import { splitExt } from '../../util/files'
import { BINARY_EXT, isHtmlMime, mimeOf, parseContentDisposition } from './filename'
import { header, type ResponseHeaders } from './net'

/** `20261202T101500Z` (the date of a signed S3 or Google link) → epoch ms. */
function basicIso(v: string | undefined): number | undefined {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(v ?? '')
  if (!m) return undefined
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
  return Number.isNaN(t) ? undefined : t
}

/** Parameters that hold the end of a link's life as Unix seconds … */
const EPOCH_PARAMS = ['expires', 'expire', 'exp', 'x-expires', 'validto', 'e']
/** … and the ones next to which such a number is believed (a shop's `?e=1700000000` alone is no signed link). */
const SIGNATURES = /^(?:signature|sig|sign|key-pair-id|policy|token|hash|hmac|md5|st|auth|verify|googleaccessid|awsaccesskeyid)$/
/** CDN tokens with the end inside: `hdnts=exp=1700000000~acl=…`. */
const TOKEN_PARAMS = /^(?:hdnts|hdnea|hdntl|token|__token__)$/

/** When the link itself stops working (epoch ms), if it says so: signed S3, Google, Azure, CloudFront, Akamai … links. */
export function linkExpiry(url: string): number | undefined {
  const params = new Map<string, string>()
  try {
    for (const [k, v] of new URL(url).searchParams) if (!params.has(k.toLowerCase())) params.set(k.toLowerCase(), v)
  } catch {
    return undefined
  }
  for (const p of ['x-amz', 'x-goog']) {
    const from = basicIso(params.get(`${p}-date`))
    const seconds = params.get(`${p}-expires`) ?? ''
    if (from !== undefined && /^\d{1,7}$/.test(seconds)) return from + Number(seconds) * 1000
  }
  const se = params.get('se')
  if (se && params.has('sig')) {
    const t = Date.parse(se)
    if (!Number.isNaN(t)) return t
  }
  for (const [k, v] of params) {
    const m = TOKEN_PARAMS.test(k) ? /(?:^|[~*!:;])exp=(\d{10})(?:[~*!:;]|$)/.exec(v) : null
    if (m) return Number(m[1]) * 1000
  }
  if ([...params.keys()].some((k) => SIGNATURES.test(k)))
    for (const k of EPOCH_PARAMS) {
      const v = params.get(k) ?? ''
      if (/^\d{10}$/.test(v)) return Number(v) * 1000
      if (/^\d{13}$/.test(v)) return Number(v)
    }
  return undefined
}

/** Why an answer is not the file that was asked for. */
export type Refusal = Extract<ErrorCode, 'browser-check' | 'link-expired' | 'not-a-file'>

/** Bytes of a refusal's body worth reading: a page title or an XML error is in the first few hundred. */
export const REFUSAL_HEAD = 4096

/** What such pages call themselves (Cloudflare, DDoS-Guard, Anubis, HUMAN …); the last three only as the whole title. */
const CHECK_TITLE =
  /<title[^>]*>\s*(?:just a moment|attention required! \| cloudflare|please wait\.{3} \| cloudflare|checking your browser|verify(?:ing)? (?:that )?you are (?:a )?human|are you (?:a )?(?:human|robot)|making sure you.{1,8}re not a bot|ddos-guard|access to this page has been denied|(?:robot check|bot verification|security check)\s*<)/i
const EXPIRED_TEXT =
  /request has expired|expiredtoken|token (?:has |is )?expired|(?:link|url|signature)[^<\n]{0,40}\bexpired|signature not valid in the specified time frame/i

/** A page that wants to see a browser (or a person) first: Cloudflare and AWS WAF say so in a header. */
export function isBrowserCheck(headers: ResponseHeaders, head = ''): boolean {
  if (header(headers, 'cf-mitigated')?.trim().toLowerCase() === 'challenge') return true
  if (/^(?:challenge|captcha)$/i.test(header(headers, 'x-amzn-waf-action')?.trim() ?? '')) return true
  return CHECK_TITLE.test(head)
}

/**
 * What a refused request was about, when the answer says more than its status. `urls`: the link asked
 * for and the address it led to; a link whose own time is over explains any refusal.
 */
export function refusalOf(r: {
  status: number
  headers: ResponseHeaders
  head?: string
  urls: readonly (string | undefined)[]
  now?: number
}): Refusal | undefined {
  if (isBrowserCheck(r.headers, r.head)) return 'browser-check'
  if (r.status < 400 || r.status >= 500 || [407, 408, 416, 429, 451].includes(r.status)) return undefined
  if (r.head && EXPIRED_TEXT.test(r.head)) return 'link-expired'
  const now = r.now ?? Date.now()
  return r.urls.some((u) => u !== undefined && (linkExpiry(u) ?? Infinity) <= now) ? 'link-expired' : undefined
}

const PAGE_EXT = /^(?:x?html?|shtml|mhtml?)$/
/** Files that are text themselves: a few words can be all there is of them. */
const TEXT_EXT = /^(?:txt|csv|tsv|srt|vtt|ass|ssa|lrc|json|xml|svg|md|log|ini|css|js)$/
/** What servers answer in besides pages: {"error":"session expired"}, "Download limit reached". */
const MESSAGE_MIME = /^(?:text\/(?:plain|xml)|application\/(?:xml|(?:problem\+)?json))$/i
/** Control characters that no text has. */
// eslint-disable-next-line no-control-regex
export const NOT_TEXT = /[\u0000-\u0008\u000b\u000e-\u001a\u001c-\u001f]/
/** What web pages begin with: the tags that browsers recognise an untyped page by. */
const MARKUP =
  /^(?:<\?xml[^>]*>\s*<(?:!doctype\s+html|html)|<!--|<(?:!doctype\s+html|html|head|body|title|meta|link|base|style|script|noscript|iframe|div|table|form|center|font|h1|p|a|b|br)[\s/>])/i

/**
 * An answer that calls itself a web page where a file was expected (`exts`: the extensions the download goes by), or a text where
 * that file is never one ("ts" is also TypeScript). One that names itself a download (Content-Disposition) is one: no login or
 * check page has a file's name.
 */
export function typedAsPage(headers: ResponseHeaders, exts: readonly string[]): boolean {
  const mime = mimeOf(headers['content-type'])
  const message = MESSAGE_MIME.test(mime ?? '') && exts.some((e) => e !== 'ts' && BINARY_EXT.test(e))
  if (!(isHtmlMime(mime) || message) || exts.some((e) => PAGE_EXT.test(e))) return false
  const disposition = header(headers, 'content-disposition') ?? ''
  if (/\battachment\b/i.test(disposition)) return false
  return !/\bfilename/i.test(disposition) || PAGE_EXT.test(splitExt(parseContentDisposition(disposition) ?? '')[1])
}

/**
 * Whether such an answer is a page in truth, by its first bytes (REFUSAL_HEAD of them, or all there are): nothing,
 * the tags pages begin with, a few words ("one download at a time"), or packed although that was not asked for.
 * Anything else is the file: scripts that send files often leave the type at text/html.
 */
export function looksLikePage(headers: ResponseHeaders, head: Buffer, exts: readonly string[]): boolean {
  if (/\b(?:gzip|deflate|br|zstd)\b/i.test(header(headers, 'content-encoding') ?? '')) return true
  const text = head.toString('utf8').trimStart()
  if (!text || MARKUP.test(text)) return true
  return head.length < REFUSAL_HEAD && !NOT_TEXT.test(text) && !exts.some((e) => TEXT_EXT.test(e))
}

export const REFUSAL_MESSAGE: Readonly<Record<Refusal, string>> = {
  'browser-check': 'The site wants to check the browser first (a "verify you are human" page came instead of the file)',
  'link-expired': 'The link has expired',
  'not-a-file': 'The server sent a web page instead of the file'
}
