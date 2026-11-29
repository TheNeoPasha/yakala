/**
 * The local key: how a program on this computer proves to the API that it runs as this user.
 *
 * Checking that a request has no Origin header is not enough to tell "a program" from "something in
 * a browser": a web page cannot drop that header, but another browser extension can strip it from
 * its own requests. What nothing in a browser can do is read a file in the user's profile. So the
 * app keeps a random key in `<userData>/api-token`, and whoever wants more than the browser
 * extension may do (choose the folder a download is written to, ask where a finished file is) has
 * to present it in `X-Yakala-Token`. The MCP bridge (mcp/yakala-mcp.mjs) reads the same file.
 *
 * The key is kept across restarts so that a bridge that is already running stays valid.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { API_TOKEN_FILE } from '../../shared/constants'

const TOKEN = /^[0-9a-f]{64}$/

/**
 * Reads the key, creating the file (32 random bytes as hex) when it is missing or not a key.
 * If the file cannot be written the key still works for this run of the app; `onError` hears why
 * local programs will not be able to learn it.
 */
export function loadApiToken(userDataDir: string, onError?: (err: unknown) => void): string {
  const file = join(userDataDir, API_TOKEN_FILE)
  try {
    const existing = readFileSync(file, 'utf8').trim()
    if (TOKEN.test(existing)) return existing
  } catch {
    /* first start */
  }
  const token = randomBytes(32).toString('hex')
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`
  try {
    mkdirSync(userDataDir, { recursive: true })
    writeFileSync(tmp, `${token}\n`, { mode: 0o600 })
    renameSync(tmp, file)
  } catch (err) {
    rmSync(tmp, { force: true })
    onError?.(err)
  }
  return token
}

/** Constant-time comparison of a presented key with the real one. */
export function sameToken(presented: string, token: string): boolean {
  const a = Buffer.from(presented, 'utf8')
  const b = Buffer.from(token, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}
