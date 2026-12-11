import type { CookieRecord, ErrorCode } from '../../shared/types'

/**
 * One rule for the queue and the engines: a site that complains ("too many requests", "are you a bot") to a request with
 * the person's session is not asked again by itself, nor in another way. That is how accounts get locked; the person decides.
 */
export function sessionAtRisk(code: ErrorCode, cookies: readonly CookieRecord[] | undefined): boolean {
  return code === 'rate-limited' && !!cookies?.length
}
