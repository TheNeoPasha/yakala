/**
 * Chromium with the extension, started as a person would start it and spoken to over the bare DevTools
 * protocol. Playwright (launched or attached) takes every download over itself, so the browser never asks for
 * a file name (downloads.onDeterminingFilename) and nothing of the hand-off can be seen. Here the downloads
 * are the browser's own. Own profile and download folder, deleted on close.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXTENSION_ID } from '../../src/shared/constants'
import { chromiumExecutable, extensionCopy, OUT_DIR } from './harness'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export interface NativePage {
  /** Runs an expression in the page, as if the person had just clicked. */
  run<T>(expression: string): Promise<T>
}
export interface NativeBrowser {
  /** Runs an expression in the extension's service worker. */
  worker<T>(expression: string): Promise<T>
  open(url: string): Promise<NativePage>
  /** What the browser shows under "Errors" on the extension's card, as far as its service worker caused it. */
  errors: string[]
  downloadDir: string
  close(): Promise<void>
}

interface Reply {
  id?: number
  result?: Record<string, unknown>
  error?: { message: string }
  method?: string
  params?: { entry?: { level: string; text: string }; exceptionDetails?: { text: string; exception?: { description?: string } } }
}

export async function launchNative(ports: readonly number[]): Promise<NativeBrowser> {
  const exe = chromiumExecutable()
  if (!exe) throw new Error('No runnable Chromium (run: npx playwright install chromium)')
  const ext = extensionCopy({ grantOptional: true, ports })
  mkdirSync(OUT_DIR, { recursive: true })
  const root = mkdtempSync(join(OUT_DIR, 'native-'))
  const profile = join(root, 'profile')
  const downloadDir = join(root, 'downloads')
  mkdirSync(join(profile, 'Default'), { recursive: true })
  mkdirSync(downloadDir)
  writeFileSync(
    join(profile, 'Default', 'Preferences'),
    JSON.stringify({
      download: { default_directory: downloadDir, prompt_for_download: false, directory_upgrade: true },
      // Else Chromium holds the second download of a page back until somebody allows "several files".
      profile: { default_content_setting_values: { automatic_downloads: 1 } }
    })
  )
  const child = spawn(
    exe,
    [
      '--headless=new',
      '--no-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
      '--disable-features=DisableLoadExtensionCommandLineSwitch',
      '--lang=tr-TR',
      'about:blank'
    ],
    { windowsHide: true, stdio: 'ignore' }
  )
  const portFile = join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 200 && !(existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n')); i++) await sleep(100)
  const port = readFileSync(portFile, 'utf8').split('\n')[0]
  const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string }
  const ws = new WebSocket(webSocketDebuggerUrl)
  await new Promise((r, no) => {
    ws.onopen = r
    ws.onerror = no
  })
  let seq = 0
  const waiting = new Map<number, (d: Reply) => void>()
  const errors: string[] = []
  ws.onmessage = (m) => {
    const d = JSON.parse(String(m.data)) as Reply
    if (d.id !== undefined) waiting.get(d.id)?.(d)
    if (d.id !== undefined) waiting.delete(d.id)
    const thrown = d.method === 'Runtime.exceptionThrown' && d.params?.exceptionDetails
    if (thrown) errors.push(thrown.exception?.description ?? thrown.text)
    if (d.method === 'Log.entryAdded' && d.params?.entry?.level === 'error') errors.push(d.params.entry.text)
  }
  const call = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> =>
    new Promise((res, rej) => {
      const id = ++seq
      waiting.set(id, (d) => (d.error ? rej(new Error(`${method}: ${d.error.message}`)) : res(d.result ?? {})))
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  const attach = async (targetId: string): Promise<string> => (await call('Target.attachToTarget', { targetId, flatten: true })).sessionId as string
  const evaluate = async (session: string, expression: string): Promise<unknown> => {
    const r = (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, session)) as {
      result: { value: unknown }
      exceptionDetails?: { text: string; exception?: { description?: string } }
    }
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  let session: string | undefined
  const browser: NativeBrowser = {
    errors,
    downloadDir,
    // The service worker comes and goes: attached again when the old one is gone.
    async worker<T>(expression: string): Promise<T> {
      for (let i = 0; ; i++) {
        try {
          if (!session) {
            const { targetInfos } = (await call('Target.getTargets')) as { targetInfos: { type: string; url: string; targetId: string }[] }
            const t = targetInfos.find((x) => x.type === 'service_worker' && x.url.includes(EXTENSION_ID))
            if (!t) throw new Error('the extension’s service worker does not run')
            session = await attach(t.targetId)
            await call('Runtime.enable', {}, session)
            await call('Log.enable', {}, session)
          }
          return (await evaluate(session, expression)) as T
        } catch (e) {
          session = undefined
          if (i > 40) throw e
          await sleep(150)
        }
      }
    },
    async open(url) {
      const s = await attach((await call('Target.createTarget', { url })).targetId as string)
      // A new tab begins with an empty document, which is complete as well and goes away under the question.
      const state = (): Promise<unknown> => evaluate(s, "location.href !== 'about:blank' && document.readyState").catch(() => undefined)
      for (let i = 0; (await state()) !== 'complete'; i++) {
        if (i > 300) throw new Error(`${url} did not load`)
        await sleep(50)
      }
      return { run: <T,>(expression: string) => evaluate(s, expression) as Promise<T> }
    },
    async close() {
      await Promise.race([call('Browser.close').catch(() => undefined), sleep(3000)])
      await Promise.race([new Promise((r) => (child.exitCode === null ? child.once('exit', r) : r(undefined))), sleep(5000)])
      child.kill()
      ws.close()
      for (const dir of [root, ext]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
    }
  }
  return browser
}
