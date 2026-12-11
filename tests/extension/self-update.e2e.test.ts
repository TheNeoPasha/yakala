/**
 * After Yakala updated itself, the real extension in a real Chromium moves to the files that the installer
 * put into its folder (extension/lib/self-update.js): reloaded once, storage kept, not from a folder that
 * is not the app's, not while a file is missing. The app's side is the real API server.
 *
 * The extension is loaded as a person does it ("Load unpacked" with developer mode on), through the
 * browser's debugging protocol: extensions given on the command line are treated differently.
 */
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { chromium, type BrowserContext, type Page, type Worker } from 'playwright'
import { afterEach, describe, expect, it } from 'vitest'
import type { ApiServer } from '../../src/main/contracts'
import { startApiServer } from '../../src/main/core/api-server'
import { EXTENSION_ID, EXTENSION_ORIGINS } from '../../src/shared/constants'
import { fakeManager, fakeSettings, freePortWindow, recordingLogger } from '../api/helpers'
import { chromiumExecutable, EXT_DIR, extensionCopy, OUT_DIR } from './harness'

// Both run inside the browser (Playwright serialises the callbacks).
declare const chrome: {
  developerPrivate: {
    updateProfileConfiguration(o: object): Promise<void>
    getExtensionsInfo(o: object): Promise<Array<{ id: string; version: string; state: string }>>
  }
  storage: { local: { get(k: string[]): Promise<Record<string, string>> } }
  runtime: { getManifest(): { version: string } }
}
declare const yk: { discover(o: { fresh: boolean }): Promise<unknown> }
/** The version whose code runs (the manifest may say another one). */
declare const ykCode: string

/** Short enough for a test, long enough to be seen. */
const QUIET_MS = 1500

describe.skipIf(!chromiumExecutable())('the extension after an update of Yakala (Chromium E2E)', () => {
  let port = 0
  let app: ApiServer | undefined
  let folder = ''
  let context: BrowserContext | undefined
  let page: Page
  /** How often this extension asks the app for nothing else (as shipped: every fifteen minutes). */
  let every = ''
  let web: Server | undefined
  let sameName = false

  /** Yakala starts (again) and ships this version of the extension. */
  async function yakala(extensionVersion?: string): Promise<void> {
    await app?.close()
    app = await startApiServer({
      manager: fakeManager(),
      settings: fakeSettings({ apiPort: port, language: 'tr' }),
      log: recordingLogger(),
      appVersion: '1.0.7',
      extensionVersion,
      allowedOrigins: [...EXTENSION_ORIGINS],
      localToken: 'ab'.repeat(32),
      emitIntent: () => {},
      onExtensionSeen: () => {}
    })
    expect(app.port).toBe(port)
  }

  /** What the installer does to the folder the browser has loaded the extension from. */
  function install(version: string, change: object = {}): void {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
    cpSync(EXT_DIR, folder, { recursive: true })
    const edit = (file: string, from: RegExp, to: string): void => {
      const p = join(folder, file)
      const before = readFileSync(p, 'utf8')
      const after = before.replace(from, to)
      if (after === before) throw new Error(`${file}: ${from} not found`)
      writeFileSync(p, after)
    }
    edit('lib/api.js', /^export const DEFAULT_PORTS = .+$/m, `export const DEFAULT_PORTS = [${port}]`)
    edit('lib/self-update.js', /QUIET_MS = 120_000/, `QUIET_MS = ${QUIET_MS}`)
    if (every) edit('lib/self-update.js', /LOOK_EVERY_MS = 15 \* 60_000/, `LOOK_EVERY_MS = ${every}`)
    edit('background.js', /$/, `\nglobalThis.yk = api\nglobalThis.ykCode = '${version}'\n`)
    const manifest = join(folder, 'manifest.json')
    const now = JSON.parse(readFileSync(manifest, 'utf8')) as { background: { service_worker: string } }
    // Every version has another name for it (background-name.test.ts). `sameName`: what an extension without that did.
    const name = sameName ? 'background.js' : `background-${version}.js`
    if (!sameName) renameSync(join(folder, now.background.service_worker), join(folder, name))
    writeFileSync(manifest, JSON.stringify({ ...now, background: { ...now.background, service_worker: name }, version, ...change }, null, 2))
  }

  const worker = async (): Promise<Worker> => context!.serviceWorkers().filter((w) => w.url().includes(EXTENSION_ID)).at(-1) ?? (await context!.waitForEvent('serviceworker', { timeout: 10_000 }))
  /** Something asks the app: the popup, a click, the look every fifteen minutes. */
  const look = async (): Promise<void> => {
    await (await worker()).evaluate(() => yk.discover({ fresh: true }).then(() => undefined, () => undefined)).catch(() => undefined) // the reload ends the worker
  }
  const loaded = (): Promise<string> =>
    page.evaluate(async (id) => {
      const e = (await chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true })).find((x) => x.id === id)
      return e ? `${e.version} ${e.state}` : 'gone'
    }, EXTENSION_ID)
  const someSite = (): Promise<string> =>
    new Promise((resolve) => {
      web = createServer((_q, s) => s.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title><h1>x</h1>'))
      web.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(web!.address() as AddressInfo).port}/`))
    })
  const stored = async (key: string): Promise<string | undefined> => (await (await worker()).evaluate((k) => chrome.storage.local.get([k]), key))[key]

  async function begin(lookEvery = ''): Promise<void> {
    every = lookEvery
    port = await freePortWindow()
    folder = extensionCopy({ ports: [port] })
    install('1.2.0')
    await yakala('1.2.0')
    context = await chromium.launchPersistentContext('', { executablePath: chromiumExecutable(), headless: true, ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging'] })
    page = await context.newPage()
    await page.goto('chrome://extensions')
    await expect.poll(() => page.evaluate(() => typeof chrome !== 'undefined' && !!chrome.developerPrivate)).toBe(true)
    await page.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }))
    const cdp = await context.browser()!.newBrowserCDPSession()
    await cdp.send('Extensions.loadUnpacked' as 'Browser.getVersion', { path: folder } as never)
    await expect.poll(loaded).toBe('1.2.0 ENABLED')
    await expect.poll(() => stored('instanceId')).toBeTruthy()
  }
  afterEach(async () => {
    await context?.close()
    web?.close()
    web = undefined
    sameName = false
    await app?.close()
    app = undefined
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  })

  it('loads the new files by itself, once, and keeps its storage', async () => {
    await begin()
    const me = await stored('instanceId')
    install('1.3.0')
    await look()
    await new Promise((r) => setTimeout(r, 500))
    expect(await loaded()).toBe('1.2.0 ENABLED') // an app that has not been updated ships 1.2.0
    await yakala('1.3.0')
    await look()
    await expect.poll(loaded).toBe('1.3.0 ENABLED')
    expect(await stored('instanceId')).toBe(me)
    expect(await stored('reloadedFor')).toBe('1.3.0')
    const first = await worker()
    for (let i = 0; i < 3; i++) await look()
    expect(await worker()).toBe(first) // the same background: no second reload
  })

  it('waits for files that are missing, for a browser that is new enough, and while one of its pages is open', async () => {
    await begin()
    const stays = async (why: string): Promise<void> => {
      await look()
      await new Promise((r) => setTimeout(r, 700))
      expect(await loaded(), why).toBe('1.2.0 ENABLED')
    }
    await yakala('1.3.0')
    // The browser would switch it off without the first, and not start its background without the second.
    for (const file of ['lib/menu-view.js', 'lib/sniff.js']) {
      install('1.3.0')
      rmSync(join(folder, file))
      await stays(file)
    }
    install('1.3.0', { minimum_chrome_version: '999' })
    await stays('too old')
    // A version that wants more than the last one is loaded without a question.
    install('1.3.0', { permissions: [...(JSON.parse(readFileSync(join(EXT_DIR, 'manifest.json'), 'utf8')) as { permissions: string[] }).permissions, 'history'] })
    const own = await context!.newPage()
    await own.goto(`chrome-extension://${EXTENSION_ID}/popup/popup.html?tab=1`)
    await stays('in use')
    await own.close()
    await look()
    await expect.poll(loaded).toBe('1.3.0 ENABLED')
    expect((await worker()).url()).toContain('/background-1.3.0.js')
  })

  it('nobody helps: its background sleeps, and the next page that is opened asks the app', async () => {
    const url = await someSite()
    await begin('3_000')
    // What the browser does after half a minute without work.
    const cdp = await context!.newCDPSession(page)
    let background = ''
    cdp.on('ServiceWorker.workerVersionUpdated', (e) => (background = e.versions.at(-1)?.runningStatus ?? background))
    await cdp.send('ServiceWorker.enable')
    await cdp.send('ServiceWorker.stopAllWorkers')
    await expect.poll(() => background).toBe('stopped')
    install('1.3.0')
    await yakala('1.3.0')
    await new Promise((r) => setTimeout(r, 3_500))
    expect(await loaded()).toBe('1.2.0 ENABLED') // asleep: nothing asks
    await (await context!.newPage()).goto(url)
    await expect.poll(loaded, { timeout: 10_000 }).toBe('1.3.0 ENABLED')
  })

  it('nobody helps, and its background never sleeps: it asks by itself', async () => {
    await begin('2_000')
    install('1.3.0')
    await yakala('1.3.0')
    // (Playwright holds on to the background: it stays awake, as with a film that plays for hours.)
    await expect.poll(loaded, { timeout: 10_000 }).toBe('1.3.0 ENABLED')
  })

  /** The browser is closed while Yakala updates itself: which code and which manifest run when it is opened again? */
  async function closedMeanwhile(): Promise<{ code: string; manifest: string }> {
    port = await freePortWindow()
    folder = extensionCopy({ ports: [port] })
    install('1.2.0')
    await yakala('1.2.0')
    const profile = mkdtempSync(join(OUT_DIR, 'profile-'))
    const start = async (): Promise<{ code: string; manifest: string }> => {
      context = await chromium.launchPersistentContext(profile, { executablePath: chromiumExecutable(), headless: true, args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`] })
      return (await worker()).evaluate(() => ({ code: ykCode, manifest: chrome.runtime.getManifest().version }))
    }
    try {
      expect(await start()).toEqual({ code: '1.2.0', manifest: '1.2.0' })
      await new Promise((r) => setTimeout(r, 1000))
      await context!.close()
      install('1.3.0')
      await yakala('1.3.0')
      return await start()
    } finally {
      await context?.close()
      context = undefined
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
    }
  }

  it('the browser was closed meanwhile: it starts the new background', async () => {
    expect(await closedMeanwhile()).toEqual({ code: '1.3.0', manifest: '1.3.0' })
  })

  // Why the file has a new name with every version. Should this fail some day, Chromium has changed, and the names may go.
  it('(a background that keeps its file name: the browser goes on with the old one under the new manifest)', async () => {
    sameName = true
    expect(await closedMeanwhile()).toEqual({ code: '1.2.0', manifest: '1.3.0' })
  })

  it('a copy that is not the app’s folder stays, and its popup says what to do', async () => {
    await begin()
    await yakala('1.3.0')
    await look()
    await look()
    expect(await loaded()).toBe('1.2.0 ENABLED')
    const popup = await context!.newPage()
    await popup.goto(`chrome-extension://${EXTENSION_ID}/popup/popup.html?tab=1`)
    await expect.poll(() => popup.locator('#sec-update').innerText()).toContain('Eklentinin yeni sürümü var (1.3.0)')
    expect(await popup.locator('#sec-update').innerText()).toContain('Yakala’nın kendi klasöründen yüklenmemiş')
  })
})
