// Smoke test of the AI connection in the PACKAGED app (dist/win-unpacked), in an isolated profile:
//   - the app writes its local key (api-token) on first start;
//   - the shipped MCP bridge, run the way an AI app runs it (Yakala.exe as Node), downloads a video into a
//     chosen folder and reports the file; the same request again returns the same file;
//   - without the key the bridge is told so and nothing is queued; the API refuses the key-only powers;
//   - Settings › Bağlantılar › Yapay zekâ bağlantısı, in a second start of the app on a made-up computer
//     (USERPROFILE, APPDATA and LOCALAPPDATA in .r\mcp\home, and a PATH with no AI app's program on it):
//     Cursor (a settings file) and ChatGPT & Codex (config.toml, written by Yakala itself because no codex
//     program is found) are connected and removed through window.yakala, and everything else in their
//     files stays as it was;
//   - with --claude: Claude Code is connected through its real CLI, with CLAUDE_CONFIG_DIR pointing into
//     .r\mcp so that the real Claude Code configuration is never touched.
// The real settings files of this computer's AI apps are hashed before and after: none may change.
//   npm run dist && node scripts/smoke-mcp.mjs [--claude] [--url <video page>]
import { _electron as electron } from 'playwright'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { root, ffprobe } from './lib/launch-app.mjs'

const args = process.argv.slice(2)
const withClaude = args.includes('--claude')
const url = args.includes('--url') ? args[args.indexOf('--url') + 1] : 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
const PORT = 48960
const unpacked = join(root, 'dist', 'win-unpacked')
const exe = join(unpacked, 'Yakala.exe')
const script = join(unpacked, 'resources', 'mcp', 'yakala-mcp.mjs')
const base = join(root, '.r', 'mcp')
const profile = join(base, 'p')
const downloads = join(base, 'd')
const folder = join(base, 'Videolar ğüşiöç')
const claudeDir = join(base, 'claude')
const emptyProfile = join(base, 'none')
/** The made-up computer of the second start: its home folder, AppData and Program Files. */
const fakeHome = join(base, 'home')
const fakeRoaming = join(fakeHome, 'AppData', 'Roaming')
const fakeLocal = join(fakeHome, 'AppData', 'Local')
const fakeProgramFiles = join(base, 'Program Files')

let failed = 0
const check = (ok, what, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}${detail ? `  (${detail})` : ''}`)
}
const hashOf = (file) => (existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'absent')

if (!existsSync(exe) || !existsSync(script)) {
  console.error('dist\\win-unpacked is missing: run `npm run dist` first')
  process.exit(1)
}
rmSync(base, { recursive: true, force: true })
for (const d of [profile, downloads, folder, claudeDir, emptyProfile, fakeRoaming, fakeLocal, fakeProgramFiles]) mkdirSync(d, { recursive: true })
writeFileSync(join(profile, 'settings.json'), JSON.stringify({ downloadDir: downloads, apiPort: PORT, onboarded: true }))

// The real settings of this computer's AI apps: read only, to prove that nothing wrote them.
const realHome = homedir()
const realAppData = process.env.APPDATA ?? join(realHome, 'AppData', 'Roaming')
const realFiles = [
  join(realHome, '.claude.json'),
  join(realHome, '.cursor', 'mcp.json'),
  join(process.env.CODEX_HOME || join(realHome, '.codex'), 'config.toml'),
  join(realHome, '.gemini', 'settings.json'),
  join(realHome, '.lmstudio', 'mcp.json'),
  join(realAppData, 'Code', 'User', 'mcp.json'),
  join(realAppData, 'Claude', 'claude_desktop_config.json')
]
const realBefore = realFiles.map(hashOf)

/** One POST to the app, as a program without an Origin. */
function post(endpoint, body, headers = {}) {
  return new Promise((done, fail) => {
    const data = Buffer.from(JSON.stringify(body))
    const req = request(
      { host: '127.0.0.1', port: PORT, method: 'POST', path: `/v1/${endpoint}`, agent: false, headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, 'X-Yakala-Client': 'smoke/1', ...headers } },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => done({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') }))
      }
    )
    req.on('error', fail)
    req.end(data)
  })
}

/** The bridge as an AI app starts it: the packaged Yakala.exe running the shipped script as Node. */
function startBridge(userData) {
  const child = spawn(exe, [script], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', YAKALA_USER_DATA: userData, YAKALA_API_PORT: String(PORT), YAKALA_MCP_AUTOSTART: '0' },
    windowsHide: true
  })
  const waiting = new Map()
  let buffer = ''
  let stderr = ''
  let nextId = 0
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines.filter(Boolean)) {
      const m = JSON.parse(line)
      if (m.id !== undefined && m.id !== null) waiting.get(m.id)?.(m)
    }
  })
  child.stderr.setEncoding('utf8').on('data', (c) => (stderr += c))
  const rpc = (method, params) =>
    new Promise((done, fail) => {
      const id = ++nextId
      const timer = setTimeout(() => fail(new Error(`${method}: no answer in 90 s`)), 90_000)
      waiting.set(id, (m) => (clearTimeout(timer), done(m)))
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  const tool = async (name, toolArgs) => {
    const m = await rpc('tools/call', { name, arguments: toolArgs })
    const text = m.result?.content?.[0]?.text ?? ''
    return { isError: m.result?.isError !== false, text, data: m.result?.isError === false ? JSON.parse(text) : undefined }
  }
  return { rpc, tool, stderr: () => stderr, stop: () => child.stdin.end() }
}

const app = await electron.launch({ executablePath: exe, env: { ...process.env, YAKALA_USER_DATA: profile, CLAUDE_CONFIG_DIR: claudeDir } })
try {
  const win = await app.firstWindow()
  await win.waitForFunction(() => !!window.yakala, null, { timeout: 20_000 })
  const info = await win.evaluate(() => window.yakala.getAppInfo())
  console.log(`app ${info.version} on port ${info.apiPort}`)
  check(info.apiPort === PORT && info.isPackaged, 'the packaged app runs on its own port')
  for (let i = 0; i < 60 && (await win.evaluate(() => window.yakala.getEngineStatus())).state !== 'ready'; i++) await win.waitForTimeout(1000)

  console.log('\nthe local key')
  const keyFile = join(profile, 'api-token')
  const key = existsSync(keyFile) ? readFileSync(keyFile, 'utf8').trim() : ''
  check(/^[0-9a-f]{64}$/.test(key), 'api-token was written on first start')
  const noKey = await post('items', { ids: ['x'] })
  check(noKey.status === 403 && noKey.body.error?.code === 'key-required', 'file paths without the key: refused', `${noKey.status} ${noKey.body.error?.code}`)
  const wrongKey = await post('ping', {}, { 'X-Yakala-Token': 'f'.repeat(64) })
  check(wrongKey.status === 403 && wrongKey.body.error?.code === 'invalid-key', 'a wrong key: refused on every endpoint', `${wrongKey.status} ${wrongKey.body.error?.code}`)
  const noKeyFolder = await post('download', { request: { url, outputDir: folder } })
  check(noKeyFolder.status === 403 && noKeyFolder.body.error?.code === 'key-required', 'choosing the folder without the key: refused', `${noKeyFolder.status} ${noKeyFolder.body.error?.code}`)
  const strippedOrigin = await post('items', { ids: ['x'] }, { 'X-Yakala-Token': key, Origin: 'chrome-extension://ofpkeioflbiakhjbmbpbnlipfndfddgd' })
  check(strippedOrigin.status === 403, 'the right key from a browser context: refused', String(strippedOrigin.status))
  check((await win.evaluate(() => window.yakala.list())).length === 0, 'none of that queued anything')

  console.log('\nthe bridge, run by the packaged Yakala.exe')
  const bridge = startBridge(profile)
  const init = await bridge.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } })
  console.log(`  bridge ${init.result?.serverInfo?.version}, protocol ${init.result?.protocolVersion}`)
  const tools = (await bridge.rpc('tools/list')).result?.tools?.map((t) => t.name) ?? []
  check(tools.join() === 'download,status,info', 'tools: download, status, info', tools.join())

  let res = await bridge.tool('download', { url, folder, wait_seconds: 55 })
  let item = res.data?.downloads?.[0]
  for (let i = 0; i < 8 && item && item.status !== 'completed' && item.status !== 'failed'; i++) {
    res = await bridge.tool('status', { ids: [item.id], wait_seconds: 55 })
    item = res.data?.downloads?.[0]
  }
  check(!res.isError && item?.status === 'completed', 'download into a chosen folder (Turkish characters in its name)', res.isError ? res.text : `${item?.status} ${item?.error ?? ''}`)
  check(typeof item?.file === 'string' && item.file.startsWith(folder) && existsSync(item.file), 'the answer has the path of the finished file', item?.file)
  if (item?.file && existsSync(item.file)) {
    const streams = ffprobe(item.file).streams.map((s) => `${s.codec_type}:${s.codec_name}`)
    check(streams.includes('video:h264') && streams.includes('audio:aac'), 'the file is the compatible kind (H.264 + AAC)', streams.join(' '))
  }
  const again = await bridge.tool('download', { url, folder, wait_seconds: 20 })
  check(again.data?.downloads?.[0]?.file === item?.file && again.data?.already_in_yakala?.length === 1, 'the same request again: the same file, not a second download')
  // What the bridge asks before it reads the page (mode "reuse"): only a finished download, never a new one.
  const withKey = { 'X-Yakala-Token': key }
  const reuse = await post('download', { request: { url, qualityId: 'compat-best', outputDir: folder }, mode: 'reuse' }, withKey)
  check(reuse.body.action === 'queued' && reuse.body.items?.[0]?.duplicate === true, 'asked only for what is downloaded already: that download', JSON.stringify(reuse.body).slice(0, 140))
  const nothing = await post('download', { request: { url: `${url}&t=2`, qualityId: 'compat-best', outputDir: folder }, mode: 'reuse' }, withKey)
  check(nothing.body.action === 'none', '… and nothing for a link that was not downloaded', JSON.stringify(nothing.body).slice(0, 140))
  // An unfinished video's files are called "<title>.yakala-<6 hex digits>.…" (engine-media.md 2d), a plain file's "<name>.part".
  const finished = readdirSync(folder).filter((f) => !/\.yakala-[\da-f]{6}\.|\.part$/.test(f))
  check(finished.length === 1, 'one file in the folder', readdirSync(folder).join(', '))
  check(bridge.stderr() === '', 'nothing on stderr', bridge.stderr().slice(0, 200))
  bridge.stop()

  const blind = startBridge(emptyProfile)
  const before = (await win.evaluate(() => window.yakala.list())).length
  const refused = await blind.tool('download', { url: `${url}&t=1`, wait_seconds: 0 })
  check(refused.isError && /local key/.test(refused.text), 'a bridge that cannot read the key: told so', refused.text.slice(0, 120))
  check((await win.evaluate(() => window.yakala.list())).length === before, '… and nothing was queued')
  blind.stop()

  console.log('\nSettings › Bağlantılar › Yapay zekâ bağlantısı: Claude Code')
  const hasApi = await win.evaluate(() => typeof window.yakala.getAiLinks === 'function')
  check(hasApi, 'this build has the AI connection (window.yakala.getAiLinks)')
  if (hasApi) {
    const links = await win.evaluate(() => window.yakala.getAiLinks())
    check(links.available && links.target?.exe === exe && links.target?.script === script, 'the manual setup points at this install', JSON.stringify(links.target))
    const claudeCode = links.apps.find((a) => a.id === 'claude-code')
    console.log(`  apps: ${links.apps.map((a) => `${a.id}=${a.state}`).join(', ') || 'none'}; Claude Code's program: ${claudeCode?.cliPath ?? 'not found'}`)
    if (claudeCode) check(claudeCode.command.includes(exe) && claudeCode.command.includes(script), 'Claude Code’s command to copy points at this install')
    // Before anything is registered: does this Claude Code really keep to CLAUDE_CONFIG_DIR? A fresh
    // folder must list no servers at all.
    let isolated = false
    if (withClaude && claudeCode?.cliPath && /\.exe$/i.test(claudeCode.cliPath)) {
      try {
        const out = execFileSync(claudeCode.cliPath, ['mcp', 'list'], { env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir }, encoding: 'utf8', timeout: 60_000, windowsHide: true })
        isolated = /no MCP servers configured/i.test(out) || !/yakala|connected/i.test(out)
        check(isolated, 'Claude Code keeps to the test configuration folder', out.trim().split(/\r?\n/)[0])
      } catch (err) {
        check(false, 'Claude Code could be asked for its servers', String(err?.message ?? err).split('\n')[0])
      }
    }
    if (withClaude && isolated && claudeCode.state !== 'no-cli') {
      const linked = await win.evaluate(() => window.yakala.connectAi('claude-code'))
      check(linked.state === 'connected', 'connect: Claude Code now knows the bridge', `${linked.state} ${linked.error ?? ''}`)
      const config = existsSync(join(claudeDir, '.claude.json')) ? JSON.parse(readFileSync(join(claudeDir, '.claude.json'), 'utf8')) : {}
      const entry = config.mcpServers?.yakala
      check(entry?.command === exe && entry?.args?.[0] === script && entry?.env?.ELECTRON_RUN_AS_NODE === '1', 'the entry Claude Code wrote runs this exe with this script', JSON.stringify(entry))
      const unlinked = await win.evaluate(() => window.yakala.disconnectAi('claude-code'))
      check(unlinked.state === 'not-connected', 'disconnect: the entry is gone', `${unlinked.state} ${unlinked.error ?? ''}`)
    } else if (withClaude) {
      check(false, 'connect was asked for, but Claude Code was not found or does not keep to a test folder', claudeCode?.state ?? 'not listed')
    }
  }
} finally {
  await app.close()
}

console.log('\nSettings › Bağlantılar › Yapay zekâ bağlantısı: apps on a made-up computer')
// Cursor is there (its folder), and ChatGPT & Codex (its folder and a config.toml of the user's own).
mkdirSync(join(fakeHome, '.cursor'))
mkdirSync(join(fakeHome, '.codex'))
const codexConfig = join(fakeHome, '.codex', 'config.toml')
const codexOriginal = '# my Codex settings\nmodel = "gpt-5.5"\n\n[mcp_servers.docs]\ncommand = "npx"\nargs = ["-y", "docs-server"]\n'
writeFileSync(codexConfig, codexOriginal)
const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
const fakeEnv = { ...process.env }
for (const name of Object.keys(fakeEnv)) if (/^(CODEX_HOME|COPILOT_HOME|GEMINI_CLI_HOME|CLAUDE_CONFIG_DIR|Path)$/i.test(name)) delete fakeEnv[name]
Object.assign(fakeEnv, {
  YAKALA_USER_DATA: profile,
  USERPROFILE: fakeHome,
  APPDATA: fakeRoaming,
  LOCALAPPDATA: fakeLocal,
  ProgramFiles: fakeProgramFiles,
  // No AI app's program on PATH: Yakala writes config.toml itself.
  PATH: `${join(systemRoot, 'System32')};${systemRoot}`
})
const second = await electron.launch({ executablePath: exe, env: fakeEnv })
try {
  const win = await second.firstWindow()
  await win.waitForFunction(() => !!window.yakala, null, { timeout: 20_000 })
  const links = await win.evaluate(() => window.yakala.getAiLinks())
  check(links.apps.map((a) => `${a.id}:${a.state}`).join() === 'codex:not-connected,cursor:not-connected', 'only the apps of this computer are listed', links.apps.map((a) => `${a.id}:${a.state}`).join())
  const cursor = await win.evaluate(() => window.yakala.connectAi('cursor'))
  check(cursor.state === 'connected' || cursor.state === 'restart', 'Cursor: connected', `${cursor.state} ${cursor.error ?? ''}`)
  const cursorFile = join(fakeHome, '.cursor', 'mcp.json')
  const cursorEntry = existsSync(cursorFile) ? JSON.parse(readFileSync(cursorFile, 'utf8')).mcpServers?.yakala : undefined
  check(cursorEntry?.type === 'stdio' && cursorEntry?.command === exe && cursorEntry?.args?.[0] === script && cursorEntry?.env?.ELECTRON_RUN_AS_NODE === '1', '… its mcp.json runs this exe with this script', JSON.stringify(cursorEntry))
  const codex = await win.evaluate(() => window.yakala.connectAi('codex'))
  check(codex.state === 'connected' && !codex.cliPath, 'ChatGPT & Codex: connected through config.toml', `${codex.state} ${codex.error ?? ''}`)
  const toml = readFileSync(codexConfig, 'utf8')
  const parsed = parseToml(toml)
  check(toml.startsWith(codexOriginal), '… everything that was in config.toml is still there, byte for byte')
  check(parsed.mcp_servers?.yakala?.command === exe && parsed.mcp_servers?.yakala?.args?.[0] === script && parsed.mcp_servers?.yakala?.env?.ELECTRON_RUN_AS_NODE === '1', '… [mcp_servers.yakala] runs this exe with this script', JSON.stringify(parsed.mcp_servers?.yakala))
  check(readFileSync(`${codexConfig}.yakala-yedek`, 'utf8') === codexOriginal, '… and a copy of the file as it was is kept next to it')
  const codexOff = await win.evaluate(() => window.yakala.disconnectAi('codex'))
  check(codexOff.state === 'not-connected' && readFileSync(codexConfig, 'utf8') === codexOriginal, 'removing it gives config.toml back as it was', codexOff.state)
  const cursorOff = await win.evaluate(() => window.yakala.disconnectAi('cursor'))
  check(cursorOff.state === 'not-connected' && JSON.stringify(JSON.parse(readFileSync(cursorFile, 'utf8'))) === '{"mcpServers":{}}', 'removing Cursor’s leaves its mcp.json without it', cursorOff.state)
} finally {
  await second.close()
}

const realAfter = realFiles.map(hashOf)
check(realAfter.every((h, i) => h === realBefore[i]), 'the real settings of this computer’s AI apps were not touched', realFiles.filter((_, i) => realAfter[i] !== realBefore[i]).join(', '))
console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed')
process.exit(failed ? 1 : 0)
