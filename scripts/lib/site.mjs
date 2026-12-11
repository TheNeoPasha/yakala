/** The addresses of the site and of what it links to, and a small server that behaves like GitHub Pages. */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import { publishedRepository } from '../build-firefox.mjs'

/** The installer's name on every release, so that one link always gives the newest one (GitHub's releases/latest/download/<name>). */
export const INSTALLER_ASSET = 'Yakala-Setup.exe'
export const SUMS_ASSET = 'SHA256SUMS.txt'
export const MCPB_ASSET = 'Yakala.mcpb'

/**
 * Everything follows from package.json's "repository", so a fork changes it in one place.
 * @returns {{ repo: string, account: string, name: string, site: string, base: string, mcpName: string }}
 */
export function addressesOf(pkg) {
  const repo = publishedRepository(pkg)
  if (!repo) throw new Error('package.json "repository" still has the OWNER placeholder: the site must say where the source and the installer are')
  const [, account, name] = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)$/.exec(repo)
  const base = `/${name}/`
  return {
    repo,
    account,
    name,
    // GitHub Pages serves a repository's site under the account's name in lower case; the path keeps its case.
    site: `https://${account.toLowerCase()}.github.io${base}`,
    base,
    // The MCP registry compares the account exactly as GitHub spells it (docs/specs/site.md).
    mcpName: `io.github.${account}/${name}`
  }
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2'
}

/**
 * Serves `dir` as GitHub Pages serves a project's site: under `base`, /folder → /folder/, unknown addresses
 * answer 404.html with status 404, texts compressed. For `npm run site -- --serve`, the pictures and the tests.
 */
export function serveSite(dir, { base = '/', port = 0 } = {}) {
  const root = resolve(dir)
  const server = createServer((req, res) => {
    let url, path
    try {
      url = new URL(`http://x${req.url}`)
      path = decodeURIComponent(url.pathname)
    } catch {
      return res.writeHead(400).end()
    }
    const send = (status, file) => {
      const type = TYPES[extname(file)] ?? 'application/octet-stream'
      let body = readFileSync(file)
      const headers = { 'content-type': type, 'cache-control': 'no-store' }
      if (/^text|javascript|xml/.test(type) && /\bgzip\b/.test(String(req.headers['accept-encoding']))) {
        body = gzipSync(body)
        headers['content-encoding'] = 'gzip'
      }
      res.writeHead(status, headers).end(body)
    }
    const missing = () => (existsSync(join(root, '404.html')) ? send(404, join(root, '404.html')) : res.writeHead(404).end())
    if (!path.startsWith(base)) return missing()
    let file = join(root, path.slice(base.length))
    if (file !== root && !file.startsWith(root + sep)) return res.writeHead(403).end()
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!path.endsWith('/')) return res.writeHead(301, { location: `${url.pathname}/${url.search}` }).end()
      file = join(file, 'index.html')
    }
    if (existsSync(file)) send(200, file)
    else missing()
  })
  return new Promise((done, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () => {
      const origin = `http://127.0.0.1:${server.address().port}`
      done({ origin, url: origin + base, close: () => new Promise((r) => (server.closeAllConnections(), server.close(() => r()))) })
    })
  })
}
