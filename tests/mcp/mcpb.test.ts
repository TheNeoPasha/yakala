/**
 * The bridge as one file (Yakala.mcpb, scripts/make-mcpb.mjs) and its entry for the official MCP registry.
 * The bundle is unpacked and started the way an AI app starts it: Node, three pipes, with folders and a port of
 * its own. Never the installed Yakala, its key or its ports.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import yauzl from 'yauzl'
import { SOURCE_URL } from '../../src/shared/constants'
// @ts-expect-error no type declarations
import { BRIDGE_VERSION, createBridge, HOME_URL } from '../../mcp/yakala-mcp.mjs'
// @ts-expect-error no type declarations
import { bundleManifest, makeBundle, registryEntry } from '../../scripts/make-mcpb.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (...p: string[]): string => readFileSync(join(root, ...p), 'utf8')
const pkg = { ...(JSON.parse(read('package.json')) as object), version: '9.8.7' }
const bytes = makeBundle(pkg) as Buffer
const work = mkdtempSync(join(tmpdir(), 'yakala-mcpb-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

function unzip(zip: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((done, fail) => {
    const files = new Map<string, Buffer>()
    yauzl.fromBuffer(zip, { lazyEntries: true }, (err, z) => {
      if (err) return fail(err)
      z.on('error', fail)
      z.on('end', () => done(files))
      z.on('entry', (e: yauzl.Entry) =>
        z.openReadStream(e, (error, stream) => {
          if (error) return fail(error)
          const parts: Buffer[] = []
          stream.on('data', (d: Buffer) => parts.push(d))
          stream.on('end', () => {
            files.set(e.fileName, Buffer.concat(parts))
            z.readEntry()
          })
        })
      )
      z.readEntry()
    })
  })
}

interface Tool {
  name: string
  description: string
}
const bridgeTools = (): Tool[] => {
  let tools: Tool[] = []
  createBridge({ send: (m: { result: { tools: Tool[] } }) => (tools = m.result.tools) }).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
  return tools
}

describe('the bundle', () => {
  it('is made of these files, the same bytes every time', async () => {
    expect(bytes.equals(makeBundle(pkg) as Buffer)).toBe(true)
    const files = await unzip(bytes)
    const resources = ['tr-TR', 'de-DE', 'es-ES', 'id-ID', 'it-IT', 'pt-BR', 'ru-RU'].map((l) => `mcpb-resources/${l}.json`)
    expect([...files.keys()]).toEqual(['manifest.json', 'icon.png', 'LICENSE', ...resources, 'server/index.mjs', 'server/yakala-mcp.mjs'])
    expect(files.get('server/yakala-mcp.mjs')!.toString()).toBe(read('mcp', 'yakala-mcp.mjs'))
    const icon = await sharp(files.get('icon.png')!).metadata()
    expect([icon.format, icon.width, icon.height]).toEqual(['png', 512, 512])
  })

  it("describes the bridge's own tools, in English and every other language of the app", async () => {
    const files = await unzip(bytes)
    const manifest = JSON.parse(files.get('manifest.json')!.toString()) as ReturnType<typeof bundleManifest>
    expect(manifest).toMatchObject({ manifest_version: '0.3', name: 'yakala', version: '9.8.7', license: 'GPL-3.0-or-later', compatibility: { platforms: ['win32'] } })
    expect(files.has(manifest.server.entry_point)).toBe(true)
    expect(manifest.server.mcp_config.args).toEqual([`\${__dirname}/${manifest.server.entry_point}`])
    type Resource = { description: string; long_description: string; tools: Tool[] }
    const resource = (locale: string): Resource => JSON.parse(files.get(`mcpb-resources/${locale}.json`)!.toString()) as Resource
    const turkish = resource('tr-TR')
    const others = ['de-DE', 'es-ES', 'id-ID', 'it-IT', 'pt-BR', 'ru-RU'].map(resource)
    const names = bridgeTools().map((t) => t.name)
    for (const r of others) {
      expect(r.long_description).toContain(SOURCE_URL)
      // The sentence that says Yakala must be installed stands in bold, in every language.
      expect(r.long_description).toMatch(/\*\*[^*]+\*\*/)
      expect(r.description).not.toBe(manifest.description)
    }
    for (const tools of [manifest.tools as Tool[], turkish.tools, ...others.map((r) => r.tools)]) {
      expect(tools.map((t) => t.name)).toEqual(names)
      // A new tool of the bridge needs its sentence in TEXT (scripts/make-mcpb.mjs), in both languages.
      for (const t of tools) expect(t.description, t.name).toMatch(/\S{3}/)
    }
    // `download` takes `start` and `end`.
    expect(manifest.tools[0].description).toContain('the whole video or a part of it')
    expect(turkish.tools[0].description).toContain('videonun tamamını ya da bir kısmını')
    for (const text of [manifest.long_description as string, turkish.long_description]) expect(text).toContain(SOURCE_URL)
    expect(manifest.long_description).toMatch(/\*\*Yakala has to be installed on this computer\.\*\*/)
    expect(turkish.long_description).toMatch(/\*\*Yakala’nın bu bilgisayarda kurulu olması gerekir\.\*\*/)
  })
})

describe('the entry for the MCP registry', () => {
  const entry = registryEntry(pkg, bytes)

  it('keeps the registry’s rules', () => {
    // The account is compared letter by letter with the one that signs in (modelcontextprotocol.io/registry/authentication).
    expect(entry.name).toBe(`io.github.${SOURCE_URL.split('/')[3]}/yakala`)
    expect(entry.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/)
    expect(entry.title.length).toBeLessThanOrEqual(100)
    expect(entry.description.length).toBeLessThanOrEqual(100)
    expect(entry.description).toMatch(/must be installed/)
    expect(entry.version).toBe('9.8.7')
  })

  it('points at the bundle of this very release', () => {
    expect(entry.packages).toEqual([
      {
        registryType: 'mcpb',
        identifier: `${SOURCE_URL}/releases/download/v9.8.7/Yakala.mcpb`,
        version: '9.8.7',
        fileSha256: createHash('sha256').update(bytes).digest('hex'),
        transport: { type: 'stdio' }
      }
    ])
    expect(entry._meta['io.modelcontextprotocol.registry/publisher-provided'].bridgeVersion).toBe(BRIDGE_VERSION)
  })
})

/** A port outside 47821–47830 on which nothing listens. */
async function freePort(): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((done) => {
      const s = createServer().listen(0, '127.0.0.1', () => {
        const p = (s.address() as AddressInfo).port
        s.close(() => done(p))
      })
    })
    if (port < 47821 || port > 47830) return port
  }
}

interface Answer {
  version: string
  tools: string[]
  info: { isError?: boolean; text: string }
  status: { isError?: boolean; text: string }
  exit: number | null
  stderr: string
}

/**
 * Starts `script` as an AI app does and asks it what it is and for a page; `installed` is what lies where an installed
 * Yakala has its bridge (null: a folder). There is never a Yakala.exe next to it: nothing here may start a program.
 */
async function session(name: string, script: string, installed?: string | Buffer | null): Promise<Answer> {
  const home = join(work, name)
  const local = join(home, 'Local')
  mkdirSync(join(home, 'Roaming'), { recursive: true })
  mkdirSync(local, { recursive: true })
  if (installed !== undefined) {
    const file = join(local, 'Programs', 'yakala', 'resources', 'mcp', 'yakala-mcp.mjs')
    mkdirSync(installed === null ? file : dirname(file), { recursive: true })
    if (installed !== null) writeFileSync(file, installed)
  }
  const child = spawn(process.execPath, [script], {
    env: {
      SystemRoot: process.env['SystemRoot'],
      LOCALAPPDATA: local,
      APPDATA: join(home, 'Roaming'),
      YAKALA_USER_DATA: join(home, 'data'),
      YAKALA_API_PORT: String(await freePort()),
      ...(installed === undefined ? {} : { YAKALA_MCP_AUTOSTART: '0' })
    } as NodeJS.ProcessEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  })
  let stderr = ''
  child.stderr.on('data', (d: Buffer) => (stderr += d.toString()))
  type Message = { id: number; result: Record<string, unknown> }
  const waiting = new Map<number, (m: Message) => void>()
  createInterface({ input: child.stdout }).on('line', (l) => {
    const m = JSON.parse(l) as Message
    waiting.get(m.id)?.(m)
  })
  let id = 0
  const ask = (method: string, params: object = {}): Promise<Record<string, unknown>> =>
    new Promise((done, fail) => {
      const n = ++id
      const timer = setTimeout(() => fail(new Error(`no answer to ${method}: ${stderr}`)), 20_000)
      waiting.set(n, (m) => {
        clearTimeout(timer)
        done(m.result)
      })
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`)
    })
  const call = async (tool: string, args: object): Promise<{ isError?: boolean; text: string }> => {
    const r = (await ask('tools/call', { name: tool, arguments: args })) as { isError?: boolean; content: { text: string }[] }
    return { isError: r.isError, text: r.content[0].text }
  }
  try {
    const init = (await ask('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '0' } })) as { serverInfo: { version: string } }
    const tools = (await ask('tools/list')) as { tools: Tool[] }
    const info = await call('info', { url: 'https://example.com/video' })
    const status = await call('status', {})
    const ended = new Promise<number | null>((done) => child.on('exit', done))
    child.stdin.end()
    return { version: init.serverInfo.version, tools: tools.tools.map((t) => t.name), info, status, exit: await ended, stderr }
  } finally {
    child.kill()
  }
}

describe('on a computer', () => {
  const launcher = join(work, 'bundle', 'server', 'index.mjs')
  const bridge = read('mcp', 'yakala-mcp.mjs')
  const INSTALLED = bridge.replace(`BRIDGE_VERSION = '${BRIDGE_VERSION}'`, "BRIDGE_VERSION = '77.0.0'")

  beforeAll(async () => {
    for (const [name, data] of await unzip(bytes)) {
      mkdirSync(dirname(join(work, 'bundle', name)), { recursive: true })
      writeFileSync(join(work, 'bundle', name), data)
    }
  })

  const well = (a: Answer): void => {
    expect(a.tools).toEqual(bridgeTools().map((t) => t.name))
    expect(a.stderr).toBe('')
    expect(a.exit).toBe(0)
  }

  it('without Yakala it lists its tools and says where to get the app', async () => {
    const a = await session('none', launcher)
    well(a)
    expect(a.version).toBe(BRIDGE_VERSION)
    expect(a.info.isError).toBe(true)
    expect(a.info.text).toMatch(/^Yakala is not installed on this computer, so nothing was done\./)
    expect(a.info.text).toContain(HOME_URL)
    // The page, not a file: nothing here may lead a model to fetch and run a program.
    expect(a.info.text).not.toMatch(/\.exe|releases\//)
    expect(a.status.isError).not.toBe(true)
  })

  it('the bridge on its own says the same', async () => {
    const a = await session('alone', join(root, 'mcp', 'yakala-mcp.mjs'))
    well(a)
    expect(a.info.text).toContain('is not installed')
  })

  it("with Yakala it serves the installed app's own bridge", async () => {
    const a = await session('installed', launcher, INSTALLED)
    well(a)
    expect(a.version).toBe('77.0.0')
  })

  it('a bridge of 1.0.5 cannot be served from outside: the copy does it', async () => {
    const a = await session('older', launcher, INSTALLED.replace('export function serveStdio()', 'function serveStdio()'))
    well(a)
    expect(a.version).toBe(BRIDGE_VERSION)
  })

  // While Yakala updates itself, its bridge is away or half written for a moment.
  const beforeServing = INSTALLED.indexOf('/** Serves MCP on this process')
  it.each<[string, string | Buffer | null]>([
    ['no JavaScript', 'this is no JavaScript {'],
    ['empty', ''],
    ['as long as it should be, but still all zeros', Buffer.alloc(Buffer.byteLength(INSTALLED))],
    ['cut off in the middle', INSTALLED.slice(0, INSTALLED.length / 2)],
    ['cut off between two functions, so that it loads', INSTALLED.slice(0, beforeServing)],
    ['one that throws while it loads', `${INSTALLED}\nthrow new Error('half')\n`],
    ['a folder', null]
  ])('an installed bridge that is %s: the copy does it', async (what, installed) => {
    expect(beforeServing).toBeGreaterThan(INSTALLED.length / 2)
    const a = await session(what.replace(/\W+/g, '-'), launcher, installed)
    well(a)
    expect(a.version).toBe(BRIDGE_VERSION)
    expect(a.info.isError).toBe(true)
  })
})
