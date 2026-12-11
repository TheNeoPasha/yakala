/**
 * Yakala MCP bridge: lets any AI app that starts local MCP servers (Claude Code, Claude Desktop, the
 * ChatGPT desktop app and Codex, Cursor, VS Code with GitHub Copilot, Gemini CLI, LM Studio …)
 * download videos with the Yakala app on this computer and learn where the finished file is.
 *
 *   AI app  ── MCP over stdio (JSON-RPC 2.0, one JSON message per line) ──  this script
 *   this script  ── POST http://127.0.0.1:47821…47830/v1/* (docs/extension-protocol.md) ──  Yakala
 *
 * It ships with Yakala (<install>\resources\mcp\yakala-mcp.mjs) and needs nothing else installed:
 * Yakala.exe runs it as Node. What the AI app is told to start (Settings › Bağlantılar writes it
 * into the app's settings, or shows it for pasting):
 *   command  <install>\Yakala.exe
 *   args     <install>\resources\mcp\yakala-mcp.mjs
 *   env      ELECTRON_RUN_AS_NODE=1
 * Any Node 20+ runs it too (`node mcp/yakala-mcp.mjs`), which is how the tests use it.
 *
 * No dependencies on purpose: the tools-only part of MCP is small, and nothing here is bundled.
 * stdout carries protocol messages only; diagnostics go to stderr when YAKALA_MCP_DEBUG=1.
 *
 * The local key. Choosing the folder of a download and learning where a file is are not for browsers
 * (another extension could ask without an Origin header), so the app wants its local key for them:
 * 64 hex characters in the file "api-token" of its data folder (src/main/core/api-token.ts). This
 * script reads that file for every call and shows the key in X-Yakala-Token; it never prints it.
 * Every signed-in Windows user has a Yakala of their own on 127.0.0.1 (the next one takes the next
 * free port), and anything else may listen there too. So the key is shown only to a Yakala that has
 * proved it has it: a ping carries a fresh random nonce, and the app answers with an HMAC of its own
 * port and the nonce keyed with its key (keyProof in src/main/core/api-server.ts), which tells
 * nothing about the key itself. The proof must be for the port that was asked: a listener that hands
 * the nonce on to this user's Yakala on another port gets back a proof for that port, not its own.
 * Once this user has a key, no other Yakala is used at all, not even without the key: it would get
 * this user's downloads and tell the AI app about its own.
 *
 * Time. Every tool call answers within 55 seconds of its start, whatever it waits for: Yakala starting,
 * a page being read, a download (one queued at the last moment a few seconds later, with its id). MCP
 * clients commonly give a call 60 seconds, and a client that has given up never learns the id of a
 * download that was queued in the meantime.
 *
 * Environment (for tests and unusual setups):
 *   YAKALA_API_PORT        the one port to talk to, instead of scanning 47821…47830
 *   YAKALA_MCP_AUTOSTART=0 never start Yakala when it is not running
 *   YAKALA_USER_DATA       the app's data folder, when it is not %APPDATA%\Yakala (the same variable the app reads)
 *
 * The words of Yakala's own window that the answers quote (Çıkış, İndir, Sürdür, Ayarlar › Motor) are
 * in the app's language, which every ping tells; the rest of the text is English, for the model.
 */
import { spawn } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

/** Version of this bridge (not of the app): sent as `X-Yakala-Client: mcp/<version>` and as serverInfo. */
export const BRIDGE_VERSION = '1.5.0'
/** The window the app binds in: API_PORT_DEFAULT … +API_PORT_RANGE-1 (src/shared/constants.ts). */
export const API_PORTS = Array.from({ length: 10 }, (_, i) => 47821 + i)

/** MCP revisions whose tools-only subset this server speaks, newest first. */
const KNOWN_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

const DEFAULT_WAIT_SECONDS = 45
/** Kept under a minute: MCP clients commonly give a tool call 60 seconds. */
const MAX_WAIT_SECONDS = 55
/**
 * One deadline per tool call, shared by everything the call waits for: starting Yakala, the access
 * check, reading the page, queueing and following the download.
 */
export const CALL_MS = 55_000
/**
 * Queueing and the first look at what was queued may run this much past the deadline, so that a
 * download queued at the last moment is still answered with its id (and its file, if it had one).
 */
export const LATE_MS = 3_000
const START_TIMEOUT_MS = 30_000
/** How long a ping may take. A port that took the connection but answers slower is asked again, SLOW_PING times as patiently. */
const PING_MS = 1_000
const SLOW_PING = 5
const FINAL = new Set(['completed', 'failed', 'canceled', 'paused'])
/** /v1/items takes at most this many ids in one request (MAX_ITEM_IDS in src/main/core/api-server.ts). */
const IDS_PER_REQUEST = 50
/** `status` looks at no more ids than this in one call. */
const MAX_STATUS_IDS = 500

/** The right to download: in the server instructions and in the download tool itself, since many AI apps ignore instructions. */
const RIGHTS = 'Only download content the user has the right to use; DRM-protected services are not supported.'

const INSTRUCTIONS =
  'Yakala downloads videos from web pages (YouTube, Instagram, X, TikTok, Vimeo and many more) to this computer ' +
  'in their original streams, without re-encoding. Without a quality, `download` saves the compatible version ' +
  '(quality "compatible"): an H.264 + AAC MP4 that plays on phones, TVs, messaging apps and players and opens in ' +
  'editing programs. Ask for "best" when the highest resolution matters more than compatibility. The answer ' +
  `contains the path of the finished file. With \`start\` and \`end\` only that part of the video is downloaded; \`info\` tells a video's length and chapters. ${RIGHTS}`

const TOOLS = [
  {
    name: 'download',
    title: 'Download a video with Yakala',
    description:
      'Downloads the video (or audio) of one web page with the Yakala app and returns the path of the file. ' +
      'Works for YouTube, Instagram, X, TikTok, Facebook, Vimeo and the other sites yt-dlp supports; streams are never re-encoded. ' +
      'One video per call: Yakala reads the page first, and a playlist or channel link is refused; list its videos with `info` ' +
      'and download the ones that are needed one by one. ' +
      'If Yakala is not running it is started first. A call answers within about a minute; if the download is still running then, ' +
      'the answer has its id: call `status` with it. ' +
      'What was downloaded through this connection is not downloaded again to the same folder in the same quality (another part of it is): a finished download ' +
      'asked for through this connection before, of the same link, whose file is still there, unchanged, is returned at once, also when ' +
      'the page cannot be read any more; one that is still in progress or paused in Yakala is returned once Yakala has read the page. ' +
      'With `start` and/or `end` only that part of the video is downloaded: "1:20 to 1:50 of this video" is `start` "1:20" with `end` "1:50", ' +
      '"the first 30 seconds" is `end` "0:30" alone. For a chapter ("the part about …") or the end of a video call `info` first: ' +
      'it lists the chapters with their `start` and `end`, and "the last minute" is `start` = its `duration_seconds` - 60, without `end`. ' +
      'The picture is not re-encoded, so a video part begins at the last keyframe at or before `start`, usually a few seconds early; sound-only parts begin exactly there. ' +
      'Only video, audio, image and subtitle files are saved: a link that is such a file itself is saved as it is, ' +
      'any other kind of file (programs, documents, archives …) is refused. ' +
      'Only download content the user has the right to use. ' +
      'DRM-protected services (Netflix, Spotify …) cannot be downloaded, and videos that need a login must be downloaded ' +
      'from the browser with the Yakala extension.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Address of the page that shows the video (http or https).' },
        quality: {
          type: 'string',
          description:
            '"compatible" (default; "edit" means the same): H.264 + AAC in MP4, the version that plays everywhere: phones, TVs, ' +
            'messaging apps, players and editing programs; on YouTube usually up to 1080p. ' +
            '"best": the highest resolution, often AV1 or VP9 with Opus, which some phones, TVs and editing programs cannot open. ' +
            '"audio": the original audio stream only; "m4a": the original AAC audio; "mp3": audio converted to MP3. ' +
            '"4k" or a height such as "720p" or "1080p": the best original streams up to that height. ' +
            'Or the id of a quality listed by `info`. Other words are refused.'
        },
        folder: {
          type: 'string',
          description:
            "Absolute path with a drive letter (D:\\Videolar) of an existing folder to save into. Default: Yakala's own download folder. " +
            'Network paths (\\\\server\\share) are refused, a mapped network drive letter works; folders that Windows starts programs from (Startup) are refused too.'
        },
        start: {
          type: 'string',
          description: 'Only a part of the video: where it begins, counted from the beginning of the video, as "1:20", "1:02:03" or seconds ("80"). Default: the beginning.'
        },
        end: {
          type: 'string',
          description: 'Where the part ends: counted from the beginning of the video too (not how long the part is), and written the same way. Default: the end of the video.'
        },
        wait_seconds: {
          type: 'number',
          description:
            `Seconds to wait for the download to finish, 0 to ${MAX_WAIT_SECONDS}, counted from the start of the call: ` +
            `starting Yakala and reading the page are part of it. Default ${DEFAULT_WAIT_SECONDS}.`
        }
      },
      required: ['url']
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: 'status',
    title: 'Yakala download status',
    description:
      'Progress and result of Yakala downloads: state, percent, speed and, once completed, the path of the file. ' +
      `Pass the ids that \`download\` returned (up to ${MAX_STATUS_IDS}). Without ids it lists the recent downloads asked for through this connection: ` +
      'at most 5, running, waiting and paused ones first, finished ones only from the last 30 minutes. ' +
      'wait_seconds makes it wait for them to finish. It never starts Yakala.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          description: `Download ids from \`download\`, up to ${MAX_STATUS_IDS}. Omit for the recent downloads.`
        },
        wait_seconds: {
          type: 'number',
          description: `Seconds to wait for these downloads to finish, 0 to ${MAX_WAIT_SECONDS}. Default 0.`
        }
      }
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'info',
    title: 'Look up a video with Yakala',
    description:
      'Looks at a page without downloading anything: title, length, chapters (with the `start` and `end` that `download` takes) and the ' +
      'qualities Yakala can download (resolution, codecs, container, approximate size of the whole video), or the first 30 videos ' +
      'of a playlist or channel with their links. Use it to check what is available before choosing a quality, and for the times ' +
      'of a chapter or of the end of a video. If Yakala is not running it is started first; ' +
      'a page that takes longer than about a minute to read is answered with a request to ask again.',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string', description: 'Address of the page that shows the video (http or https).' } },
      required: ['url']
    },
    annotations: { readOnlyHint: true, openWorldHint: true }
  }
]

/** A problem to tell the AI app about (the tool result carries isError), as opposed to a bug in this script. */
export class ToolError extends Error {}

/** The call's time ran out while Yakala was still working on a request; each step says what that means for it. */
class TimeUp extends ToolError {
  constructor() {
    super('Yakala did not answer in time. Try again in a moment.')
  }
}

/**
 * The words of Yakala's own window and extension that an answer quotes, so that the user finds them: the tray's
 * Quit, the extension's Download button, a row's Resume and Settings › Engine, in each language of the app
 * (tests/mcp/yakala-mcp.test.ts compares them with the app's texts).
 */
const UI_WORDS = {
  tr: { quit: 'Çıkış', download: 'İndir', resume: 'Sürdür', engine: 'Ayarlar › Motor' },
  en: { quit: 'Quit', download: 'Download', resume: 'Resume', engine: 'Settings › Engine' },
  de: { quit: 'Beenden', download: 'Herunterladen', resume: 'Fortsetzen', engine: 'Einstellungen › Engine' },
  es: { quit: 'Salir', download: 'Descargar', resume: 'Reanudar', engine: 'Configuración › Motor' },
  id: { quit: 'Keluar', download: 'Unduh', resume: 'Lanjutkan', engine: 'Pengaturan › Mesin' },
  it: { quit: 'Esci', download: 'Scarica', resume: 'Riprendi', engine: 'Impostazioni › Motore' },
  'pt-BR': { quit: 'Sair', download: 'Baixar', resume: 'Retomar', engine: 'Configurações › Motor' },
  ru: { quit: 'Выход', download: 'Скачать', resume: 'Продолжить', engine: 'Настройки › Движок' }
}

/** In the app's language, which the ping tells; Turkish, the app's first language, while it is not known; English for a language this bridge does not know. */
export function uiWords(language) {
  if (language === undefined) return UI_WORDS.tr
  return Object.hasOwn(UI_WORDS, language) ? UI_WORDS[language] : UI_WORDS.en
}

const NOT_STARTED = 'Yakala is not running and could not be started. Ask the user to open Yakala, then try again.'
/**
 * Where people get Yakala: the repository's page, which starts with the download button. The same address as
 * SOURCE_URL in src/shared/constants.ts (tests/build/project.test.ts compares them). Never the installer itself:
 * what a model reads must not lead it to fetch and run a program.
 */
export const HOME_URL = 'https://github.com/TheNeoPasha/yakala'
const NOT_INSTALLED =
  'Yakala is not installed on this computer, so nothing was done. These tools work through the free, open-source Yakala app for ' +
  `Windows 10 and 11: the user can download it from ${HOME_URL} and install it; then ask again.`
const UPDATING =
  'Yakala is being updated right now, so nothing was done. It opens again by itself when it is ready: try again in a minute. ' +
  'If it still does not answer then, ask the user to open Yakala.'
const NO_ANSWER = 'Yakala was started but did not answer. Ask the user to check that it opened, then try again.'
const BUSY = 'Yakala did not answer in time: it may be busy. Try again in a moment.'
const NOT_RUNNING = 'Yakala is not running, so nothing is downloading.'
// When the only Yakala that answers cannot prove this user's key: almost always another Windows user's.
const OTHERS = "the Yakala that answers on this computer is another Windows user's: it does not have this user's key"
const NOT_STARTED_HERE = `Yakala is not running in this Windows account (${OTHERS}) and could not be started. Ask the user to open Yakala, then try again.`
const noAnswerHere = (language) =>
  `Yakala was started, but none with this Windows user's key answered (${OTHERS}). ` +
  `Ask the user to check that Yakala opened in this account; if it is open, to close it from its tray icon (${uiWords(language).quit}) and open it again.`
const NOT_RUNNING_HERE = `Yakala is not running in this Windows account, so nothing is downloading (${OTHERS}).`

const debug = (...parts) => {
  if (process.env.YAKALA_MCP_DEBUG === '1') process.stderr.write(`[yakala-mcp] ${parts.join(' ')}\n`)
}

/** Resolves after `ms`, or at once when the call is cancelled. Leaves no listener behind on the signal. */
const sleep = (ms, signal) =>
  new Promise((done) => {
    if (signal?.aborted) return done()
    const finish = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      done()
    }
    const timer = setTimeout(finish, ms)
    signal?.addEventListener('abort', finish, { once: true })
  })

/* ---------------------------------------------------------------------------------- */
/* The local key                                                                       */
/* ---------------------------------------------------------------------------------- */

const KEY_FILE = 'api-token'
const KEY = /^[0-9a-f]{64}$/

/** Data folders of the app whose key this bridge may show: the installed app's, then a development build's. */
export function dataDirs(env = process.env) {
  if (env.YAKALA_USER_DATA) return [env.YAKALA_USER_DATA]
  return env.APPDATA ? [join(env.APPDATA, 'Yakala'), join(env.APPDATA, 'Yakala-dev')] : []
}

/** The local keys found on this computer, most likely first. Read fresh on purpose: a profile that was deleted gets a new one. */
export function localKeys(env = process.env) {
  const keys = []
  for (const dir of dataDirs(env)) {
    try {
      const key = readFileSync(join(dir, KEY_FILE), 'utf8').trim()
      if (KEY.test(key) && !keys.includes(key)) keys.push(key)
    } catch {
      // no such profile on this computer
    }
  }
  return keys
}

/* ---------------------------------------------------------------------------------- */
/* Yakala's local API                                                                  */
/* ---------------------------------------------------------------------------------- */

/**
 * One POST to the app. Resolves with the parsed reply (also for `{ ok: false }`), rejects when nothing
 * answers. An answer that did not come in time rejects with `timedOut`, and with `connected` when the
 * port took the connection: something is there, only slow.
 */
function post(port, endpoint, body, { timeoutMs = 15_000, signal, key } = {}) {
  return new Promise((done, fail) => {
    const data = Buffer.from(JSON.stringify(body ?? {}))
    // No Origin header (a program, never a web page) and, where it is needed, the local key.
    const headers = { 'Content-Type': 'application/json', 'Content-Length': data.length, 'X-Yakala-Client': `mcp/${BRIDGE_VERSION}` }
    if (key) headers['X-Yakala-Token'] = key
    let connected = false
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: `/v1/${endpoint}`,
        agent: false,
        timeout: timeoutMs,
        signal,
        headers
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('error', fail)
        res.on('end', () => {
          try {
            done(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          } catch {
            fail(new Error(`port ${port} did not answer with JSON`))
          }
        })
      }
    )
    req.on('socket', (socket) => socket.once('connect', () => (connected = true)))
    req.on('timeout', () => req.destroy(Object.assign(new Error('Yakala did not answer in time'), { timedOut: true, connected })))
    req.on('error', fail)
    req.end(data)
  })
}

/** What a Yakala whose local key is `key`, listening on `port`, answers to a ping with `nonce` (keyProof in src/main/core/api-server.ts). */
export function proofOf(key, port, nonce) {
  return createHmac('sha256', key).update(`yakala-key-proof:${port}:${nonce}`).digest('hex')
}

/**
 * What a ping that failed says about its port: 'busy' when the port took the connection and only the
 * answer was late, else 'none'. Only a refused connection, or one that never opened (Windows may retry
 * a refused one for a while), means that nothing runs there: a busy Yakala is not a closed one.
 */
export function seenAfter(err) {
  return err?.timedOut && err.connected ? 'busy' : 'none'
}

/**
 * What a port says to a ping. `seen`: 'yakala'; 'busy' when it took the connection but did not answer in
 * time; else 'none'. A Yakala proves which of `keys` it has (`key`); `foreign` when it proves another one
 * (another Windows user's Yakala), or proves it for another port (a listener that passed the ping on).
 * One that proves nothing is from before the key (1.0.3) and wants none.
 * `language`: the language of its window ('tr', 'en', 'pt-BR' …), for the words the answers quote.
 */
async function knock(port, timeoutMs, keys) {
  // A fresh nonce for every ping: an answer can only prove the key for this very ping, on this port.
  const nonce = randomBytes(16).toString('hex')
  try {
    const reply = await post(port, 'ping', { nonce }, { timeoutMs })
    if (reply?.app !== 'yakala') return { port, seen: 'none' }
    const language = typeof reply.language === 'string' && /^[a-z]{2,3}(-[A-Z]{2})?$/.test(reply.language) ? reply.language : undefined
    const features = Array.isArray(reply.features) ? reply.features.filter((f) => typeof f === 'string') : []
    if (reply.proof === undefined) return { port, seen: 'yakala', language, features }
    const key = keys.find((k) => reply.proof === proofOf(k, port, nonce))
    return key ? { port, seen: 'yakala', key, language, features } : { port, seen: 'yakala', foreign: true }
  } catch (err) {
    return { port, seen: seenAfter(err) }
  }
}

/**
 * This Windows user's Yakala among the answers of the ports (lowest port first). When this user has a
 * key, that is only the Yakala that proves it. One that proves nothing cannot be theirs then: the Yakala
 * that writes the key also proves it (and ships this bridge), and the one from before the key (1.0.3)
 * ships a bridge that never reads keys. So it is another Windows user's old Yakala, or a program that
 * answers like one, and like another user's current Yakala it is never taken: it would get this user's
 * downloads and tell the AI app about its own. Without a key nothing can be proved: an app from before
 * the key (it wants none), else the first Yakala (what it answers then says that the key is missing).
 * `at` is where to go, which key to show there and the language of that Yakala's window; `foreign`
 * that only Yakalas that are not this user's answered.
 */
export function choose(answers, haveKeys) {
  const yakalas = answers.filter((a) => a.seen === 'yakala')
  const mine = haveKeys ? yakalas.find((a) => a.key) : (yakalas.find((a) => !a.foreign) ?? yakalas[0])
  const at = mine && {
    port: mine.port,
    ...(mine.key ? { key: mine.key } : {}),
    ...(mine.language ? { language: mine.language } : {}),
    ...(mine.features?.length ? { features: mine.features } : {})
  }
  return { at, busy: answers.some((a) => a.seen === 'busy'), foreign: !mine && yakalas.length > 0 }
}

/** The program to start when Yakala is not running: the one running this script, else the usual install. */
export function yakalaExe(execPath = process.execPath, env = process.env) {
  if (basename(execPath).toLowerCase() === 'yakala.exe') return execPath
  const installed = env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Programs', 'yakala', 'Yakala.exe') : ''
  return installed && existsSync(installed) ? installed : undefined
}

/** How long Yakala's note that it closed for an update is believed: far longer than one takes, but one that failed must not keep Yakala closed. */
const UPDATE_MS = 10 * 60_000

/**
 * Has Yakala closed for its own update? Right before that it writes `pending` into update.json in its data
 * folder, with the time in `at` (src/main/update/state.ts), and its next start removes it.
 */
function isUpdating(env) {
  return dataDirs(env).some((dir) => {
    const file = join(dir, 'update.json')
    try {
      const { pending } = JSON.parse(readFileSync(file, 'utf8'))
      if (typeof pending?.to !== 'string') return false
      const age = Date.now() - (typeof pending.at === 'number' ? pending.at : statSync(file).mtimeMs)
      // A moment in the future is the file system's rounding, more is a clock that was wrong.
      return age > -5_000 && age < UPDATE_MS
    } catch {
      return false // no note, or a damaged one
    }
  })
}

/**
 * Starts Yakala through Explorer, so that it belongs to the desktop like a double-clicked program:
 * not to the AI app's process tree, whose end (or sandbox) it must not share. During an update nothing is
 * started: the program may be away for a moment, and when it is there, it would hold files that are being replaced.
 */
export function startYakala({ execPath = process.execPath, env = process.env, run = spawn } = {}) {
  if (isUpdating(env)) return 'updating'
  const exe = yakalaExe(execPath, env)
  // For a path that leads nowhere Explorer opens the Documents folder: looked at right before, also when it is this very program.
  if (!exe || !existsSync(exe)) return 'not-installed'
  debug('starting', exe)
  let path = exe
  try {
    // Inside an app package (Claude Desktop) a path can lead to a private copy of a file that the desktop's Explorer finds only here.
    path = realpathSync.native(exe)
  } catch {
    // Some RAM and network drives cannot say it.
  }
  // Always in quotes, which Node leaves out around a path without a space: Explorer reads a bare "," or "=" as its own syntax.
  const child = run(join(env.SystemRoot ?? 'C:\\Windows', 'explorer.exe'), [`"${path}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true })
  // A failed spawn is reported as an event; unheard, it would end this process. Waiting for Yakala then tells the user.
  child.on('error', (err) => debug('could not start Yakala:', err.message))
  child.unref()
  return true
}

/* ---------------------------------------------------------------------------------- */
/* What the model reads                                                                */
/* ---------------------------------------------------------------------------------- */

/** The revision to answer `initialize` with: the client's when this server speaks it, else the newest one it speaks (as MCP says). */
export function protocolFor(asked) {
  return KNOWN_PROTOCOLS.includes(asked) ? asked : KNOWN_PROTOCOLS[0]
}

const QUALITY_HELP =
  'Use "compatible" (H.264 + AAC in MP4, the default; "edit" means the same), "best", "audio", "m4a", "mp3", "4k", ' +
  'a height such as "720p" or "1080p", or an id listed by `info` (best, compat-best, compat-h720, h1080, audio, audio-m4a, audio-mp3, fmt:<format id>).'
/**
 * Words the model may use for the app's quality ids. "compatible" is the main word (Turkish "uyumlu");
 * "edit" and "kurgu" stay: AI apps, prompts and skills use them.
 */
const QUALITY_WORDS = { compatible: 'compat-best', uyumlu: 'compat-best', edit: 'compat-best', kurgu: 'compat-best', m4a: 'audio-m4a', mp3: 'audio-mp3', '4k': 'h2160' }
/**
 * The app's own quality ids (parseQualityId in src/main/engine/ytdlp/selectors.ts). The app quietly
 * downloads "best" for anything else, so nothing else may reach it.
 */
const QUALITY_ID = /^(?:best|compat-best|audio|audio-m4a|audio-mp3|(?:compat-)?h\d{2,4})$/
/** `fmt:` and a yt-dlp format id (FORMAT_ID_RE there), whose spelling is kept. */
const FORMAT_ID = /^fmt:([\w.\-=]{1,120})$/i
/** 720, 720p, 1080p60: the frame rate after the "p" does not choose anything. */
const HEIGHT = /^([1-9]\d{2,3})(?:p(?:\d{2,3})?)?$/

/** "edit", "best", "1080p" … → the app's quality id; an id from `info` passes through. Anything else is refused. */
export function qualityIdOf(quality) {
  if (quality === undefined || quality === null) return 'compat-best'
  const raw = typeof quality === 'string' || typeof quality === 'number' ? String(quality).trim() : ''
  const q = raw.toLowerCase()
  if (Object.hasOwn(QUALITY_WORDS, q)) return QUALITY_WORDS[q]
  // The app reads "compat" as "compat-best", but only the long spelling matches the rows it offers.
  if (q === 'compat') return 'compat-best'
  const height = HEIGHT.exec(q)
  if (height) return `h${height[1]}`
  if (QUALITY_ID.test(q)) return q
  const format = FORMAT_ID.exec(raw)
  if (format) return `fmt:${format[1]}`
  throw new ToolError(`Unknown quality${raw ? ` "${raw.slice(0, 60)}"` : ''}. ${QUALITY_HELP}`)
}

const TIME = /^(?:(?:(\d{1,3}):)?(\d{1,4}):)?(\d{1,6}(?:\.\d+)?)$/
/** No video is longer: 10 days, as in src/shared/clip.ts. */
const MAX_TIME = 864_000

/** "1:20", "1:02:03", "1:20.5", "80" or a number of seconds → seconds; undefined when not given. */
export function secondsOf(v, name) {
  if (v === undefined || v === null || v === '') return undefined
  const said = typeof v === 'string' ? v.trim().replace(',', '.') : typeof v === 'number' ? String(v) : ''
  // "1.20" is 1:20 to a person and 1.2 seconds to a program: not guessed. "1.75" can only be a fraction.
  const [, a, b] = (typeof v === 'string' && /^(\d{1,6})\.(\d\d?)$/.exec(said)) || []
  if (b !== undefined && Number(b) < 60) {
    throw new ToolError(
      `"${name}" is not clear: "${v.trim()}" could be minutes and seconds or a fraction of a second. ` +
        `Write "${a}:${b.padStart(2, '0')}" for minutes and seconds, or "${clockOf(Number(said))}" for ${Number(said)} seconds.`
    )
  }
  const m = TIME.exec(said)
  const [h, min, s] = [m?.[1], m?.[2], m?.[3]].map((x) => (x === undefined ? 0 : Number(x)))
  const total = Math.round((h * 3600 + min * 60 + s) * 1000) / 1000
  if (!m || total > MAX_TIME || (m[2] && s >= 60) || (m[1] && min > 59)) {
    throw new ToolError(`"${name}" must be a time like "1:20" or "1:02:03", or a number of seconds, counted from the beginning of the video.`)
  }
  return total
}

/** 80 → "1:20", 3723 → "1:02:03", 80.5 → "1:20.5": what `start` and `end` take. */
export function clockOf(seconds) {
  const ms = Math.round(seconds * 1000)
  const s = Math.floor(ms / 1000)
  const two = (n) => String(n).padStart(2, '0')
  const rest = ms % 1000 ? `.${String(ms % 1000).padStart(3, '0').replace(/0+$/, '')}` : ''
  const h = Math.floor(s / 3600)
  return `${h ? `${h}:${two(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${two(s % 60)}${rest}`
}

/** Less than a second from one to the other? In milliseconds: 4.1 - 3.1 is a little less than 1 to a computer. */
const tooShort = (from, to) => Math.round((to - from) * 1000) < 1000

/** The part of the video a call asks for, or undefined for all of it. */
export function clipOf(args) {
  const start = secondsOf(args.start, 'start')
  const end = secondsOf(args.end, 'end')
  if (start === undefined && end === undefined) return undefined
  if (end !== undefined && tooShort(start ?? 0, end)) throw new ToolError('"end" must be at least one second after "start".')
  return { start: start ?? 0, ...(end === undefined ? {} : { end }) }
}

/** The video of a page that shows one; a link to one video inside a list is that video. */
const videoOf = (result) => (result?.type === 'playlist' ? result.video : result?.info)

/** Why no part of this page can be downloaded, or undefined. */
function clipRefusal(result, clip) {
  if (!clip) return undefined
  if (result?.type === 'file') return 'This link is a file itself, which is saved whole: call `download` without `start` and `end`.'
  const length = videoOf(result)?.duration
  if (typeof length === 'number' && tooShort(clip.start, length)) return `The video is only ${clockOf(Math.floor(length))} long: nothing begins at ${clockOf(clip.start)}.`
  return undefined
}

/** The chapter that a part is, or undefined: its file is called after it, as when it is picked in Yakala's window. */
function chapterOf(video, clip) {
  const length = video?.duration ?? Infinity
  const end = Math.min(clip.end ?? length, length)
  return video?.chapters?.find((c) => Math.abs(c.start - clip.start) < 0.5 && Math.abs(Math.min(c.end, length) - end) < 1)?.title
}

const TOO_OLD_FOR_PARTS =
  'This Yakala cannot download a part of a video yet. Ask the user to update it to 1.0.6 or newer, or call `download` without `start` and `end`.'

/** What to do about each kind of failure, with the words of Yakala's window in its language. */
function hints(language) {
  const words = uiWords(language)
  const loggedIn = `It needs a logged-in session: open the page in the browser and use the Yakala extension's ${words.download} button there.`
  return {
    drm: 'DRM-protected content cannot be downloaded.',
    'login-required': loggedIn,
    private: `It is private or removed. If the user can see it in the browser, the Yakala extension's ${words.download} button may work there.`,
    'age-restricted': loggedIn,
    'rate-limited': 'The site is limiting requests. Try again later, or download from the browser with the Yakala extension.',
    'engine-missing': `Yakala’s engine is not ready: open Yakala, ${words.engine}.`,
    live: 'Live streams can be downloaded once they have ended.',
    'link-expired': 'Some links work only for a short time or only while the user is signed in: the user can open the page it came from in the browser and start the download there.',
    'browser-check': 'The site shows an "are you human" check that only a browser passes: the user can open the page there and download it.',
    'not-a-file': 'The link may have expired, need a login, or the site may allow one download at a time.',
    'pieces-refused': 'Try the same link again later: Yakala goes on where it stopped. If that does not help, choose another quality, or the user can download it from the browser with the extension.',
    'no-parts': 'Call `download` without `start` and `end` to get the whole video, or choose a smaller quality.',
    'blocked-type': "Other kinds of files are never saved through this connection: the user can paste the link into Yakala's window to download it themselves."
  }
}

function problem(error, fallback = 'the download failed', language) {
  const hint = hints(language)[error?.code]
  const message = String(error?.message ?? fallback).trimEnd()
  // The hint is a sentence of its own: the model should not read "… are saved Other kinds …".
  const glue = /[.!?…:;]$/.test(message) ? ' ' : '. '
  return `${error?.code ?? 'unknown'}: ${message}${hint ? `${glue}${hint}` : ''}`
}

/**
 * Why `download` does not queue what the page turned out to be (the answer of /v1/probe), or
 * undefined for one video or a file. A whole playlist or channel is not for one call: the model lists
 * it with `info` and picks the videos. A page that cannot be downloaded is told at once.
 */
export function refusalOf(result, language) {
  switch (result?.type) {
    case 'video':
    case 'file':
      return undefined
    case 'playlist': {
      // A link to one video inside a list (watch?v=…&list=…) is that video.
      if (result.video) return undefined
      const list = result.playlist ?? {}
      const count = Number.isInteger(list.count) && list.count > 0 ? list.count : (list.entries?.length ?? 0)
      return (
        `This link is a playlist or channel${list.title ? ` ("${list.title}")` : ''} with ${count} video${count === 1 ? '' : 's'}, ` +
        'and `download` takes one video per call. Call `info` with this link to list its videos, then download the ones ' +
        'that are needed one by one with their own links.'
      )
    }
    default:
      return problem(result?.error, 'Yakala could not read this page', language)
  }
}

const mb = (bytes) => (typeof bytes === 'number' && bytes > 0 ? Math.max(0.1, Math.round(bytes / 104857.6) / 10) : undefined)

/** One download as the model sees it. */
function describe(item, language) {
  const out = { id: item.id, title: item.title, status: item.status }
  if (item.status === 'completed') {
    out.file = item.filePath
    if (item.fileMissing) out.note = 'The file has been moved or deleted since the download.'
    else if (item.missingPieces) out.missing_pieces = item.missingPieces
    if (item.totalBytes || item.downloadedBytes) out.size_mb = mb(item.totalBytes ?? item.downloadedBytes)
  } else {
    out.folder = item.outputDir
    if (item.percent !== undefined) out.percent = Math.round(item.percent)
    if (item.speed) out.speed_mb_per_second = mb(item.speed)
    if (item.eta !== undefined) out.seconds_left = Math.round(item.eta)
  }
  const quality = [item.qualityLabel, item.qualityDetail].filter(Boolean).join(' · ')
  if (quality) out.quality = quality
  if (item.clip) out.part = `${clockOf(item.clip.start)}-${item.clip.end === undefined ? 'end' : clockOf(item.clip.end)}`
  if (item.duration !== undefined) out.duration_seconds = Math.round(item.duration)
  if (item.site) out.site = item.site
  if (item.error) out.error = problem(item.error, undefined, language)
  return out
}

/** The answer about some downloads: how each one stands, and notes that tell the model what to do next. */
function answer(state, extra = {}, notes = [], language) {
  const out = { downloads: state.items.map((item) => describe(item, language)), ...extra }
  const said = [...notes]
  if (state.missing.length) {
    out.not_found = state.missing
    said.push(
      "Ids that are not found are not in Yakala's list any more (they were removed there), or come from Yakala 1.0.3 or older, " +
        'whose downloads this connection does not see. Call `status` without ids to see the recent downloads.'
    )
  }
  const lacking = out.downloads.filter((d) => d.missing_pieces)
  if (lacking.length) {
    said.push(
      '`missing_pieces`: this many pieces of the video are not in the file, because the site did not give them. The download is finished, ' +
        'but picture or sound may jump there: tell the user. Another `quality` may be whole; the same one again returns this same file.' +
        (lacking.some((d) => d.part) ? ' With `part` they are counted in the whole video: some or all of them may lie outside of that part.' : '')
    )
  }
  if (state.items.some((i) => i.status === 'paused')) {
    said.push(
      `A paused download waits in Yakala until it is resumed there (${uiWords(language).resume}). The user pauses one, or Yakala does when it is closed while the download runs.`
    )
  }
  if (state.items.some((i) => !FINAL.has(i.status))) said.push('Still downloading: call `status` with these ids (and wait_seconds) to follow it.')
  if (said.length) out.note = said.join(' ')
  return out
}

/** What a download that was queued before something went wrong is: the model can still follow it. */
const queuedBefore = (ids) =>
  `The download was queued in Yakala before that (${ids.length > 1 ? 'ids' : 'id'} ${ids.join(', ')}): ` +
  `call \`status\` with ${ids.length > 1 ? 'them' : 'it'} once Yakala answers again.`

/** Enough for any talk or album; more would only fill the model's memory. */
const MAX_CHAPTERS = 100

function describeVideo(info) {
  const chapters = Array.isArray(info.chapters) ? info.chapters : []
  return {
    title: info.title,
    site: info.site,
    uploader: info.uploader,
    duration_seconds: info.duration === undefined ? undefined : Math.round(info.duration),
    live: info.isLive || undefined,
    // Written as `start` and `end` take them.
    chapters: chapters.length ? chapters.slice(0, MAX_CHAPTERS).map((c) => ({ title: c.title, start: clockOf(c.start), end: clockOf(c.end) })) : undefined,
    chapters_note: chapters.length > MAX_CHAPTERS ? `Only the first ${MAX_CHAPTERS} of ${chapters.length} chapters are listed.` : undefined,
    url: info.webpageUrl ?? info.url,
    qualities: (info.qualities ?? []).map((q) => ({
      id: q.id,
      label: q.label,
      detail: q.detail,
      container: q.ext,
      size_mb: mb(q.filesize),
      // The same fact twice: edit_friendly is the name AI apps and prompts know, compatible the general one.
      edit_friendly: q.compatible || undefined,
      compatible: q.compatible || undefined,
      converted: q.lossless === false || undefined
    })),
    subtitles: info.subtitles?.length ? [...new Set(info.subtitles.map((s) => s.lang))].slice(0, 40) : undefined
  }
}

/* ---------------------------------------------------------------------------------- */
/* The bridge                                                                          */
/* ---------------------------------------------------------------------------------- */

/**
 * @param {object} deps
 * @param {(message: object) => void} deps.send  writes one JSON-RPC message to the client
 * @param {number[]} [deps.ports]                ports to look for Yakala on
 * @param {() => boolean | 'not-installed' | 'updating'} [deps.start]  starts Yakala; false when it cannot, 'not-installed' when there is none
 * @param {number} [deps.startTimeoutMs]
 * @param {() => string[]} [deps.keys]           this Windows user's local keys, most likely first (read for every look)
 * @param {number} [deps.pollMs]                 how often a running download is looked at
 * @param {number} [deps.callMs]                 the time one tool call may take before it answers
 * @param {number} [deps.pingMs]                 how long a ping may take before the port is asked again, more patiently
 */
export function createBridge({
  send,
  ports = API_PORTS,
  start = startYakala,
  startTimeoutMs = START_TIMEOUT_MS,
  keys = localKeys,
  pollMs = 1000,
  callMs = CALL_MS,
  pingMs = PING_MS
}) {
  let found // where this user's Yakala answered last time, and the key it proved: the next look starts there
  let lastLanguage // the language of this user's Yakala when it last answered
  let scanning // the look for Yakala in progress: calls that come meanwhile share it
  let starting // Yakala being started: one start for every call that waits for it (each extra start shows its window)
  const running = new Map() // request id → AbortController of a tool call in progress

  /* ------------------------------ finding Yakala ------------------------------ */

  /**
   * What every port answers to a ping. When `patient`, a port that took the connection but did not
   * answer in time is asked again with more time (a busy Yakala is not a closed one), unless this
   * user's Yakala has proved its key already: it is the one to use, and waiting for a port that some
   * hung program holds would only make the call slower.
   */
  async function answering(patient, mine) {
    const first = await Promise.all(ports.map((p) => knock(p, pingMs, mine)))
    if (!patient || choose(first, mine.length > 0).at?.key) return first
    return Promise.all(first.map((a) => (a.seen === 'busy' ? knock(a.port, pingMs * SLOW_PING, mine) : a)))
  }

  /**
   * Where this user's Yakala answers (see choose): on the port of last time while it promptly does, else
   * after a patient look at every port (a slow port of last time is asked again there, and a port that a
   * hung program holds now does not hide this user's Yakala on another one).
   */
  async function scan() {
    // Read for every look: the app may have a new key since (a profile that was deleted).
    const mine = keys()
    if (found) {
      const there = choose([await knock(found.port, pingMs, mine)], mine.length > 0)
      if (there.at) return there
    }
    return choose(await answering(true, mine), mine.length > 0)
  }

  /** Starts Yakala and waits until this user's Yakala answers, for every call that needs it. */
  async function startAndWait(foreign) {
    const started = start()
    if (started === 'updating') throw new ToolError(UPDATING)
    if (started !== true) throw new ToolError(foreign ? NOT_STARTED_HERE : started === 'not-installed' ? NOT_INSTALLED : NOT_STARTED)
    const deadline = Date.now() + startTimeoutMs
    while (Date.now() < deadline) {
      await sleep(500)
      const mine = keys()
      const seen = choose(await answering(false, mine), mine.length > 0)
      if (seen.at) return seen.at
      foreign ||= seen.foreign
    }
    // This user's Yakala never answered: the language it had last time, if it ever did.
    throw new ToolError(foreign ? noAnswerHere(lastLanguage) : NO_ANSWER)
  }

  /** Waits for a start that other calls may share, until this call is cancelled or out of time; the start goes on for them. */
  function waitFor(shared, call) {
    return new Promise((done, fail) => {
      let timer
      const finish = (settle, value) => {
        clearTimeout(timer)
        call.signal.removeEventListener('abort', cancelled)
        settle(value)
      }
      const cancelled = () => finish(fail, new ToolError('The call was cancelled.'))
      shared.then(
        (value) => finish(done, value),
        (err) => finish(fail, err)
      )
      if (call.signal.aborted) return cancelled()
      timer = setTimeout(() => finish(fail, new ToolError(NO_ANSWER)), Math.max(0, call.deadline - Date.now()))
      call.signal.addEventListener('abort', cancelled, { once: true })
    })
  }

  /** Looks for this user's Yakala; calls that come meanwhile share the look. */
  function look() {
    if (!scanning) {
      scanning = scan().finally(() => (scanning = undefined))
      scanning.catch(() => {}) // every call that waits hears the outcome itself
    }
    return scanning
  }

  /**
   * Where this call talks to this user's Yakala (`call.at`: the port and the key it proved). When nothing
   * of it answers, `startIfNeeded` starts it and waits; otherwise undefined, and `call.foreign` says
   * whether another user's Yakala answered instead. A Yakala that only answers slowly is busy, not
   * closed: it is not started again, and a call that would not start it is told so. One that does not
   * even answer patiently is started all the same, because a port can also be held by another program
   * that does not answer, and Yakala then takes the next one (a busy Yakala hands the second start over
   * to itself).
   */
  async function connect(startIfNeeded, call) {
    const seen = await look()
    if (seen.at) return remember(call, seen.at)
    if (!startIfNeeded) {
      if (seen.busy) throw new ToolError(BUSY)
      call.foreign = seen.foreign
      return undefined
    }
    if (!starting) {
      starting = startAndWait(seen.foreign).finally(() => (starting = undefined))
      starting.catch(() => {}) // the same: a call that gave up must not leave the outcome unheard
    }
    return remember(call, await waitFor(starting, call))
  }

  /** This call talks to `at` from now on, and so does the next look. */
  function remember(call, at) {
    if (at.language) lastLanguage = at.language
    return (call.at = found = at)
  }

  /* ------------------------------ talking to it ------------------------------ */

  /**
   * One request to this call's Yakala, showing the key it proved (none to an app from before the key).
   * It may take until `until`: right after a start Yakala answers only once it has loaded its list (every
   * endpoint but ping waits for that), and reading a page can take a minute.
   */
  async function ask(endpoint, body, call, until) {
    // A request must never go to a port Node picks for it (80 when none is given).
    const { port, key } = call.at ?? {}
    if (port === undefined) throw new ToolError('Yakala stopped answering. Is it still open?')
    const ms = until - Date.now()
    if (ms <= 0) throw new TimeUp()
    try {
      return await post(port, endpoint, body, { timeoutMs: ms, signal: call.signal, key })
    } catch (err) {
      if (call.signal.aborted) throw err
      // Still unanswered when the call's time is up: Yakala is still at it.
      if (err?.timedOut) throw new TimeUp()
      // The next call looks for Yakala again.
      if (found?.port === port) found = undefined
      throw new ToolError(`Yakala stopped answering (${err.message}). Is it still open?`)
    }
  }

  /**
   * A call that must succeed: `{ ok: false }` and connection problems become a ToolError, and a request
   * still unanswered at `until` (the call's deadline unless said otherwise) a TimeUp.
   */
  async function api(endpoint, body, call, until = call.deadline) {
    let reply = await ask(endpoint, body, call, until)
    if (reply?.error?.code === 'invalid-key') {
      // Nothing was done: the app's key changed after it proved it (its profile was made anew). Look
      // again, past this answer, and ask once more wherever this user's Yakala proves its key now.
      const seen = await scan()
      if (seen.at) {
        remember(call, seen.at)
        reply = await ask(endpoint, body, call, until)
      }
    }
    if (reply?.ok === true) return reply
    const quit = uiWords(call.at?.language).quit
    switch (reply?.error?.code) {
      case 'invalid-key':
        throw new ToolError(
          "Yakala did not accept this Windows user's local key, so it will not choose folders or tell file paths. " +
            `Ask the user to close Yakala from its tray icon (${quit}), open it again and retry.`
        )
      case 'key-required':
        // With a key of this user only a Yakala that proved it is used, and it is shown the key: so none was found.
        throw new ToolError(
          'Yakala wants its local key for this and the bridge found none (the file "api-token" in Yakala\'s data folder). ' +
            `Ask the user to close Yakala from its tray icon (${quit}), open it again and retry: Yakala creates the file when it starts.`
        )
      case 'not-found':
        if (endpoint === 'items') throw new ToolError('This Yakala is too old for AI connections (MCP). Update Yakala to 1.0.3 or newer.')
    }
    throw new ToolError(`Yakala refused the request: ${reply?.error?.message ?? 'unknown error'}`)
  }

  /**
   * May this bridge learn file paths? Asked before anything is queued, so that a download never starts
   * whose result could not be reported (an app that is too old, or a key that cannot be read).
   */
  const checkAccess = (call) => api('items', { ids: ['access-check'] }, call)

  /**
   * What the page is (/v1/probe, as one video). The app keeps the answer for a few minutes, so the
   * download that follows does not read the page again; when the call's time runs out first, Yakala goes
   * on reading and keeps the answer for the next call.
   */
  async function readPage(url, call, tool) {
    try {
      return (await api('probe', { request: { url, noPlaylist: true } }, call)).result
    } catch (err) {
      if (!(err instanceof TimeUp)) throw err
      throw new ToolError(
        `Yakala is still reading this page (some sites take a minute)${tool === 'download' ? ', so nothing was queued yet' : ''}. ` +
          `Call \`${tool}\` again in a moment: Yakala goes on reading it and keeps the answer.`
      )
    }
  }

  /**
   * A finished download of this link, quality and folder whose file is still there, unchanged (what
   * /v1/download answers with `mode: "reuse"`), or undefined. Asked before the page is read, so that a
   * video this connection was given before is handed over at once, also when the page cannot be read any more (a
   * video taken down, a site that limits requests). Only a Yakala that proves its key knows this mode.
   */
  async function downloaded(request, call) {
    if (!call.at?.key) return undefined
    const reply = await api('download', { request, mode: 'reuse' }, call)
    return reply.action === 'queued' && reply.items?.length ? reply.items : undefined
  }

  /** Queues the download. A download queued at the last moment may answer a little after the deadline. */
  async function queue(request, call) {
    try {
      return await api('download', { request, mode: 'quick' }, call, call.deadline + LATE_MS)
    } catch (err) {
      if (!(err instanceof TimeUp)) throw err
      throw new ToolError('Yakala did not confirm the download in time, so it may have been queued or not: call `status` without ids in a moment to see.')
    }
  }

  /** Where these downloads stand; /v1/items takes IDS_PER_REQUEST ids at a time. */
  async function lookUp(ids, call, until) {
    const state = { items: [], missing: [] }
    for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) {
      const reply = await api('items', { ids: ids.slice(i, i + IDS_PER_REQUEST) }, call, until)
      state.items.push(...(reply.items ?? []))
      state.missing.push(...(reply.missing ?? []))
    }
    return state
  }

  /**
   * Polls the downloads until all are finished, `until` is reached or the call is cancelled. `queued` is
   * what /v1/download answered for a download just queued: when the call's time runs out before Yakala
   * says more it is the answer, and when Yakala stops answering the error names that download.
   */
  async function follow(ids, until, call, queued) {
    let state = queued && { items: queued, missing: [] }
    let reported = ''
    for (let first = true; ; first = false) {
      try {
        // A download queued at the last moment still gets one look: it may already have its file.
        state = await lookUp(ids, call, first && queued ? call.deadline + LATE_MS : call.deadline)
      } catch (err) {
        if (err instanceof TimeUp && state) return state
        if (queued && err instanceof ToolError) throw new ToolError(`${err.message} ${queuedBefore(ids)}`)
        throw err
      }
      const active = state.items.filter((i) => !FINAL.has(i.status))
      if (call.progressToken !== undefined && active.length) {
        const percent = Math.round(state.items.reduce((sum, i) => sum + (FINAL.has(i.status) ? 100 : (i.percent ?? 0)), 0) / state.items.length)
        const message = active.map((i) => `${i.title}: ${i.status}${i.percent === undefined ? '' : ` ${Math.round(i.percent)}%`}`).join('; ')
        if (message !== reported) {
          reported = message
          send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: call.progressToken, progress: percent, total: 100, message } })
        }
      }
      if (!active.length || Date.now() >= until || call.signal.aborted) return state
      await sleep(Math.max(0, Math.min(pollMs, until - Date.now())), call.signal)
    }
  }

  const text = (v, name) => {
    if (typeof v !== 'string' || !v.trim()) throw new ToolError(`"${name}" must be a non-empty string.`)
    return v.trim()
  }
  const pageUrl = (v) => {
    const url = text(v, 'url')
    if (!/^https?:\/\/[^\s/]+/i.test(url)) throw new ToolError('"url" must be an http or https address.')
    return url
  }
  const wait = (v, fallback) => {
    if (v === undefined || v === null) return fallback
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new ToolError('"wait_seconds" must be a number.')
    return Math.min(MAX_WAIT_SECONDS, Math.max(0, v))
  }
  /** When the waiting for downloads ends: wait_seconds after the call started, and never past its deadline. */
  const waitEnd = (call, seconds) => Math.min(call.started + seconds * 1000, call.deadline)

  const tools = {
    async download(args, call) {
      const request = { url: pageUrl(args.url), qualityId: qualityIdOf(args.quality), noPlaylist: true }
      if (args.folder !== undefined && args.folder !== null) request.outputDir = text(args.folder, 'folder')
      const clip = clipOf(args)
      if (clip) request.clip = clip
      const until = waitEnd(call, wait(args.wait_seconds, DEFAULT_WAIT_SECONDS))
      await connect(true, call)
      // An older Yakala would drop the part and download the whole video.
      if (clip && !call.at?.features?.includes('clip')) throw new ToolError(TOO_OLD_FOR_PARTS)
      await checkAccess(call)
      const have = await downloaded(request, call)
      if (have) return answer(await follow(have.map((i) => i.id), until, call, have), { already_in_yakala: have.map((i) => i.id) }, [], call.at?.language)
      const page = await readPage(request.url, call, 'download')
      const refusal = refusalOf(page, call.at?.language) ?? clipRefusal(page, clip)
      if (refusal) throw new ToolError(refusal)
      const chapter = clip && chapterOf(videoOf(page), clip)
      if (chapter) clip.chapter = chapter
      const reply = await queue(request, call)
      if (reply.action !== 'queued' || !reply.items?.length) throw new ToolError('Yakala did not queue the download; look at its window.')
      const state = await follow(reply.items.map((i) => i.id), until, call, reply.items)
      const already = reply.items.filter((i) => i.duplicate).map((i) => i.id)
      return answer(state, already.length ? { already_in_yakala: already } : {}, [], call.at?.language)
    },

    async status(args, call) {
      if (args.ids !== undefined && args.ids !== null && (!Array.isArray(args.ids) || args.ids.some((id) => typeof id !== 'string' || !id))) {
        throw new ToolError('"ids" must be a list of download ids.')
      }
      const until = waitEnd(call, wait(args.wait_seconds, 0))
      if (!(await connect(false, call))) return { downloads: [], note: call.foreign ? NOT_RUNNING_HERE : NOT_RUNNING }
      let ids = [...new Set(args.ids ?? [])]
      const notes = []
      if (ids.length > MAX_STATUS_IDS) {
        notes.push(`Only the first ${MAX_STATUS_IDS} of the ${ids.length} ids were looked at: ask again for the others.`)
        ids = ids.slice(0, MAX_STATUS_IDS)
      }
      if (!ids.length) {
        ids = ((await api('status', {}, call)).recent ?? []).map((r) => r.id)
        if (!ids.length) return { downloads: [], note: 'No downloads are running and none finished in the last 30 minutes.' }
      }
      return answer(await follow(ids, until, call), {}, notes, call.at?.language)
    },

    async info(args, call) {
      const url = pageUrl(args.url)
      await connect(true, call)
      const result = await readPage(url, call, 'info')
      switch (result?.type) {
        case 'video':
          return { type: 'video', ...describeVideo(result.info) }
        case 'playlist': {
          const entries = result.playlist.entries ?? []
          return {
            type: 'playlist',
            title: result.playlist.title,
            site: result.playlist.site,
            uploader: result.playlist.uploader,
            count: result.playlist.count,
            videos: entries.slice(0, 30).map((e) => ({ index: e.index, title: e.title, url: e.url, duration_seconds: e.duration === undefined ? undefined : Math.round(e.duration) })),
            note: entries.length > 30 ? `Only the first 30 of ${entries.length} videos are listed.` : undefined,
            video: result.video ? describeVideo(result.video) : undefined
          }
        }
        case 'file':
          return { type: 'file', name: result.file.filename, size_mb: mb(result.file.size), mime: result.file.mime, note: 'A direct file: `download` saves it as it is.' }
        default:
          throw new ToolError(problem(result?.error, undefined, call.at?.language))
      }
    }
  }

  async function callTool(id, params) {
    const tool = Object.hasOwn(tools, params?.name) ? tools[params.name] : undefined
    if (!tool) return send({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${params?.name}` } })
    const controller = new AbortController()
    running.set(id, controller)
    const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {}
    const started = Date.now()
    const call = { signal: controller.signal, progressToken: params._meta?.progressToken, started, deadline: started + callMs }
    let result
    try {
      const out = await tool(args, call)
      result = { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], isError: false }
    } catch (err) {
      if (!(err instanceof ToolError)) debug('tool failed:', err?.stack ?? String(err))
      const message = err instanceof ToolError ? err.message : `The Yakala bridge failed: ${err?.message ?? err}`
      result = { content: [{ type: 'text', text: message }], isError: true }
    } finally {
      running.delete(id)
    }
    // A cancelled request gets no answer (MCP: the client has stopped listening for it).
    if (!controller.signal.aborted) send({ jsonrpc: '2.0', id, result })
  }

  /** Handles one message from the client. Tool calls run in the background so that cancellations still arrive. */
  function handle(message) {
    if (Array.isArray(message)) return message.forEach(handle)
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') {
      return send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } })
    }
    const { id, method, params } = message
    if (typeof method !== 'string') return // a response to something we never asked: nothing to do
    if (id === undefined || id === null) {
      if (method === 'notifications/cancelled') running.get(params?.requestId)?.abort()
      return
    }
    switch (method) {
      case 'initialize':
        return send({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: protocolFor(params?.protocolVersion),
            capabilities: { tools: {} },
            serverInfo: { name: 'yakala', title: 'Yakala', version: BRIDGE_VERSION },
            instructions: INSTRUCTIONS
          }
        })
      case 'ping':
        return send({ jsonrpc: '2.0', id, result: {} })
      case 'tools/list':
        return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } })
      case 'tools/call':
        return void callTool(id, params)
      default:
        return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } })
    }
  }

  return { handle }
}

/* ---------------------------------------------------------------------------------- */
/* stdio                                                                               */
/* ---------------------------------------------------------------------------------- */

/** Serves MCP on this process's stdin and stdout (mcpb/server/index.mjs calls it for the .mcpb bundle). */
export function serveStdio() {
  const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`)
  const onePort = Number(process.env.YAKALA_API_PORT)
  const bridge = createBridge({
    send,
    ports: Number.isInteger(onePort) && onePort > 0 ? [onePort] : API_PORTS,
    start: process.env.YAKALA_MCP_AUTOSTART === '0' ? () => false : startYakala
  })
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  lines.on('line', (line) => {
    if (!line.trim()) return
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
    }
    try {
      bridge.handle(message)
    } catch (err) {
      debug('handler failed:', err?.stack ?? String(err))
    }
  })
  // The client closed the connection: nothing left to serve.
  lines.on('close', () => process.exit(0))
}

/** Run as a program (not imported by a test)? Compared as real paths: Windows spells one file in many ways. */
function isEntryPoint() {
  try {
    const norm = (p) => (process.platform === 'win32' ? realpathSync.native(p).toLowerCase() : realpathSync.native(p))
    return norm(process.argv[1]) === norm(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isEntryPoint()) serveStdio()
