/**
 * yakala:// deep links (used by the browser extension to launch the app when it is not running).
 *   yakala://open
 *   yakala://download?url=<encoded>&title=<encoded>&page=<encoded>
 */
import { PROTOCOL } from '../../shared/constants'
import type { ExternalIntent } from '../../shared/types'
import { BIDI_CONTROLS } from '../util/files'
import { isHttpUrl, isLocalNetworkUrl } from '../util/url'

// eslint-disable-next-line no-control-regex
const CONTROL_RUNS = /[\u0000-\u001f\u007f]+/g

/** Any web page can open a deep link: its title is display text (and may name a file), so it is cleaned like the API's. */
function cleanTitle(raw: string | null): string | undefined {
  const t = raw?.replace(CONTROL_RUNS, ' ').replace(BIDI_CONTROLS, '').replace(/\s+/g, ' ').trim().slice(0, 500)
  return t || undefined
}

const isLink = (a: string): boolean => a.toLowerCase().startsWith(`${PROTOCOL}://`)
const PACKED = '--link='

/**
 * A link as an argument for a shortcut (start-outside.ts). Explorer fills in the names between two % in there: a link with
 * %USERNAME% would bring its server the name of the person at this computer. In this form there is no %. Any other
 * argument stays as it is.
 */
export const packLink = (arg: string): string => (isLink(arg) ? PACKED + Buffer.from(arg).toString('base64url') : arg)

/** The link on a command line, as it was opened. */
export function findProtocolArg(argv: readonly string[]): string | undefined {
  return argv.map((a) => (a.startsWith(PACKED) ? Buffer.from(a.slice(PACKED.length), 'base64url').toString() : a)).find(isLink)
}

export function parseProtocolUrl(raw: string): ExternalIntent | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== `${PROTOCOL}:`) return null
  // "yakala://download?url=…" parses with host "download"; tolerate "yakala:download" too.
  const action = (u.hostname || u.pathname.replace(/^\/+/, '')).replace(/\/+$/, '').toLowerCase()
  if (action === 'download' || action === 'add') {
    const url = u.searchParams.get('url') ?? ''
    if (!isHttpUrl(url) || url.length > 8192) return { type: 'show' }
    const title = cleanTitle(u.searchParams.get('title'))
    const page = u.searchParams.get('page') ?? undefined
    return {
      type: 'add',
      // Any web page can open a yakala:// link: a probe is a request from this machine, so links
      // into the local network (router, NAS, localhost services) wait for the user's click.
      autoProbe: !isLocalNetworkUrl(url),
      source: 'protocol',
      request: { url, titleHint: title, pageUrl: page && isHttpUrl(page) ? page : undefined }
    }
  }
  if (action === 'settings') return { type: 'show', view: 'settings' }
  if (action === 'extension') return { type: 'show', view: 'extension' }
  return { type: 'show' }
}
