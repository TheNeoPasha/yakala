/**
 * Finding the installed browsers and getting the user to the extension. Chromium browsers refuse
 * chrome://extensions from other programs (Chrome and Edge open a new tab instead, checked for real
 * on 2026-11-06), so Yakala puts the address on the clipboard and opens a new browser window.
 * Firefox and its forks get the signed add-on file. spawn, the clipboard and the install folders
 * (a temporary tree standing in for Program Files and %LOCALAPPDATA%) are fakes.
 */
import type { spawn as nodeSpawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { browserIdFromAppName, defaultBrowserId, detectBrowsers, openExtensionsPage } from '../../src/main/core/browsers'
import { browserFamily, EXTENSIONS_PAGE } from '../../src/shared/constants'
import type { BrowserInfo } from '../../src/shared/types'

const LOCAL = String.raw`C:\Users\Kullanici\AppData\Local`
const CHROME: BrowserInfo = { id: 'chrome', name: 'Google Chrome', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' }
const EDGE: BrowserInfo = { id: 'edge', name: 'Microsoft Edge', path: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' }
const FIREFOX: BrowserInfo = { id: 'firefox', name: 'Firefox', path: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe' }
const BROWSERS = [CHROME, EDGE]
const XPI = 'C:\\Program Files\\Yakala\\resources\\extension-firefox\\yakala-firefox.xpi'

type Outcome = 'spawn' | 'error' | 'throw'

function fakeSpawn(outcome: Outcome, log: string[] = []) {
  const calls: Array<{ cmd: string; args: readonly string[]; opts: Record<string, unknown> }> = []
  let unrefs = 0
  const spawn = ((cmd: string, args: readonly string[], opts: Record<string, unknown>) => {
    log.push('spawn')
    calls.push({ cmd, args, opts })
    if (outcome === 'throw') throw new Error('EACCES')
    const child = Object.assign(new EventEmitter(), {
      unref: () => {
        unrefs++
      }
    })
    queueMicrotask(() => (outcome === 'spawn' ? child.emit('spawn') : child.emit('error', new Error('ENOENT'))))
    return child
  }) as unknown as typeof nodeSpawn
  return { spawn, calls, unrefs: () => unrefs }
}

describe('openExtensionsPage', () => {
  it('copies chrome://extensions and opens a new Chrome window, never passing the address', async () => {
    const copied: string[] = []
    const f = fakeSpawn('spawn')
    const r = await openExtensionsPage(BROWSERS, 'chrome', {
      copy: async (t) => {
        copied.push(t)
        return true
      },
      spawn: f.spawn
    })
    expect(r).toEqual({ opened: true, copied: true, url: 'chrome://extensions' })
    expect(copied).toEqual(['chrome://extensions'])
    expect(f.calls).toHaveLength(1)
    expect(f.calls[0].cmd).toBe(CHROME.path)
    // The browser ignores internal addresses on its command line: only a new window is asked for.
    expect(f.calls[0].args).toEqual(['--new-window'])
    expect(f.calls[0].args.join(' ')).not.toContain('://')
    // Exactly these: windowsHide:true would make the first window of a browser that was not
    // running start hidden, and a shell would reinterpret the path.
    expect(f.calls[0].opts).toEqual({ detached: true, stdio: 'ignore', windowsHide: false })
    expect(f.unrefs()).toBe(1)
  })

  it('Edge gets its own edge://extensions address; the Opera family and Yandex theirs', async () => {
    const r = await openExtensionsPage(BROWSERS, 'edge', { copy: () => true, spawn: fakeSpawn('spawn').spawn })
    expect(r).toEqual({ opened: true, copied: true, url: 'edge://extensions' })
    const more: BrowserInfo[] = [
      { id: 'opera-gx', name: 'Opera GX', path: `${LOCAL}\\Programs\\Opera GX\\opera.exe` },
      { id: 'yandex', name: 'Yandex Browser', path: `${LOCAL}\\Yandex\\YandexBrowser\\Application\\browser.exe` },
      { id: 'whale', name: 'Naver Whale', path: 'C:\\Program Files (x86)\\Naver\\Naver Whale\\Application\\whale.exe' }
    ]
    for (const [id, url] of [
      ['opera-gx', 'opera://extensions'],
      ['yandex', 'browser://extensions'],
      ['whale', 'whale://extensions']
    ] as const) {
      const f = fakeSpawn('spawn')
      expect(await openExtensionsPage(more, id, { copy: () => true, spawn: f.spawn }), id).toEqual({ opened: true, copied: true, url })
      expect(f.calls[0].args, id).toEqual(['--new-window'])
    }
  })

  it('the address is on the clipboard before the browser window appears', async () => {
    const log: string[] = []
    const f = fakeSpawn('spawn', log)
    await openExtensionsPage(BROWSERS, 'chrome', {
      copy: async () => {
        await new Promise((r) => setTimeout(r, 20))
        log.push('copy')
        return true
      },
      spawn: f.spawn
    })
    expect(log).toEqual(['copy', 'spawn'])
  })

  it('a browser that cannot start: opened=false, the address is still copied for the user', async () => {
    for (const outcome of ['error', 'throw'] as const) {
      const r = await openExtensionsPage(BROWSERS, 'chrome', { copy: () => true, spawn: fakeSpawn(outcome).spawn })
      expect(r, outcome).toEqual({ opened: false, copied: true, url: 'chrome://extensions' })
    }
  })

  it('a clipboard failure still opens the window (the guide then shows the address to type)', async () => {
    const refused = await openExtensionsPage(BROWSERS, 'chrome', { copy: async () => false, spawn: fakeSpawn('spawn').spawn })
    expect(refused).toEqual({ opened: true, copied: false, url: 'chrome://extensions' })
    const threw = await openExtensionsPage(BROWSERS, 'chrome', {
      copy: () => {
        throw new Error('clipboard busy')
      },
      spawn: fakeSpawn('spawn').spawn
    })
    expect(threw).toEqual({ opened: true, copied: false, url: 'chrome://extensions' })
  })

  it('an unknown or uninstalled browser: nothing is copied or started', async () => {
    for (const id of ['brave', 'firefox', 'opera-gx', '']) {
      const copied: string[] = []
      const f = fakeSpawn('spawn')
      const r = await openExtensionsPage(BROWSERS, id, {
        copy: (t) => {
          copied.push(t)
          return true
        },
        spawn: f.spawn,
        addonPath: XPI
      })
      expect(r, id).toEqual({ opened: false, copied: false, url: '' })
      expect(copied, id).toEqual([])
      expect(f.calls, id).toEqual([])
    }
  })

  it('Firefox: starts it with the signed add-on file (it asks to add it); nothing goes on the clipboard', async () => {
    const copied: string[] = []
    const f = fakeSpawn('spawn')
    const r = await openExtensionsPage([CHROME, FIREFOX], 'firefox', { copy: (t) => (copied.push(t), true), spawn: f.spawn, addonPath: XPI })
    expect(r).toEqual({ opened: true, copied: false, url: '', installPrompt: true })
    expect(f.calls).toEqual([{ cmd: FIREFOX.path, args: [XPI], opts: { detached: true, stdio: 'ignore', windowsHide: false } }])
    expect(copied).toEqual([])
    // Firefox that does not start: no prompt, the guide offers the file to drag in
    expect(await openExtensionsPage([FIREFOX], 'firefox', { copy: () => true, spawn: fakeSpawn('error').spawn, addonPath: XPI })).toEqual({
      opened: false,
      copied: false,
      url: '',
      installPrompt: false
    })
  })

  it('Firefox without a signed add-on in the build: nothing is started (it would refuse an unsigned one)', async () => {
    for (const id of ['firefox', 'zen'] as const) {
      const f = fakeSpawn('spawn')
      const browsers: BrowserInfo[] = [FIREFOX, { id: 'zen', name: 'Zen', path: 'C:\\Program Files\\Zen Browser\\zen.exe' }]
      expect(await openExtensionsPage(browsers, id, { copy: () => true, spawn: f.spawn }), id).toEqual({ opened: false, copied: false, url: '' })
      expect(f.calls, id).toEqual([])
    }
  })

  it('every browser Yakala knows has its page: chrome-like ://extensions, Gecko about:addons', () => {
    for (const [id, url] of Object.entries(EXTENSIONS_PAGE)) {
      if (browserFamily(id as BrowserInfo['id']) === 'gecko') expect(url, id).toBe('about:addons')
      else expect(url, id).toMatch(/^[a-z]+:\/\/extensions$/)
    }
    expect(Object.keys(EXTENSIONS_PAGE).filter((id) => browserFamily(id as BrowserInfo['id']) === 'gecko').sort()).toEqual(['firefox', 'floorp', 'librewolf', 'waterfox', 'zen'])
  })
})

describe.skipIf(process.platform !== 'win32')('detectBrowsers (fake install folders)', () => {
  let root: string
  const saved: Record<string, string | undefined> = {}
  const KEYS = ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA']

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'yakala-browsers-'))
    for (const k of KEYS) saved[k] = process.env[k]
    process.env['ProgramFiles'] = join(root, 'pf')
    process.env['ProgramFiles(x86)'] = join(root, 'pf86')
    process.env['LOCALAPPDATA'] = join(root, 'local')
  })

  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    }
    rmSync(root, { recursive: true, force: true })
  })

  const install = (...rel: string[]): void => {
    for (const r of rel) {
      const p = join(root, r)
      mkdirSync(dirname(p), { recursive: true })
      writeFileSync(p, '')
    }
  }
  const found = (): Record<string, string> => Object.fromEntries(detectBrowsers().map((b) => [b.id, b.name]))

  it('Opera, Opera GX and Opera Air are three browsers, each with its own name', () => {
    install('local/Programs/Opera/opera.exe', 'local/Programs/Opera GX/opera.exe', 'local/Programs/Opera Air/opera.exe')
    expect(found()).toEqual({ opera: 'Opera', 'opera-gx': 'Opera GX', 'opera-air': 'Opera Air' })
    const gx = detectBrowsers().find((b) => b.id === 'opera-gx')
    expect(gx?.path).toBe(join(root, 'local', 'Programs', 'Opera GX', 'opera.exe'))
  })

  it('the other Chromium browsers at their usual places', () => {
    install(
      'local/Yandex/YandexBrowser/Application/browser.exe',
      'local/Chromium/Application/chrome.exe',
      'local/Thorium/Application/thorium.exe',
      'local/Perplexity/Comet/Application/comet.exe',
      'pf86/Naver/Naver Whale/Application/whale.exe',
      'local/CocCoc/Browser/Application/browser.exe',
      'local/Vivaldi/Application/vivaldi.exe',
      'pf/BraveSoftware/Brave-Browser/Application/brave.exe'
    )
    expect(found()).toEqual({
      brave: 'Brave',
      vivaldi: 'Vivaldi',
      yandex: 'Yandex Browser',
      chromium: 'Chromium',
      thorium: 'Thorium',
      comet: 'Comet',
      whale: 'Naver Whale',
      coccoc: 'Cốc Cốc'
    })
  })

  it('Firefox (per machine or per user) and the forks that take Mozilla-signed add-ons', () => {
    install('local/Mozilla Firefox/firefox.exe', 'pf/LibreWolf/librewolf.exe', 'pf/Waterfox/waterfox.exe', 'pf/Zen Browser/zen.exe', 'pf/Ablaze Floorp/floorp.exe')
    expect(found()).toEqual({ firefox: 'Firefox', librewolf: 'LibreWolf', waterfox: 'Waterfox', zen: 'Zen', floorp: 'Floorp' })
    for (const b of detectBrowsers()) expect(browserFamily(b.id), b.id).toBe('gecko')
    rmSync(join(root, 'local', 'Mozilla Firefox'), { recursive: true })
    install('pf/Mozilla Firefox/firefox.exe')
    expect(detectBrowsers().find((b) => b.id === 'firefox')?.path).toBe(join(root, 'pf', 'Mozilla Firefox', 'firefox.exe'))
  })

  it('pre-release channels are separate programs and are not taken for the stable browser', () => {
    install(
      'pf/Firefox Developer Edition/firefox.exe',
      'pf/Firefox Nightly/firefox.exe',
      'pf/Google/Chrome Beta/Application/chrome.exe',
      'local/Google/Chrome SxS/Application/chrome.exe',
      'local/Programs/Opera developer/opera.exe'
    )
    expect(found()).toEqual({})
  })
})

describe('browserIdFromAppName (Windows’ name for the https handler)', () => {
  const OPERA: BrowserInfo = { id: 'opera', name: 'Opera', path: `${LOCAL}\\Programs\\Opera\\opera.exe` }
  const OPERA_GX: BrowserInfo = { id: 'opera-gx', name: 'Opera GX', path: `${LOCAL}\\Programs\\Opera GX\\opera.exe` }
  const all: BrowserInfo[] = [
    CHROME,
    EDGE,
    { id: 'brave', name: 'Brave', path: 'b.exe' },
    OPERA,
    OPERA_GX,
    { id: 'opera-air', name: 'Opera Air', path: 'oa.exe' },
    { id: 'vivaldi', name: 'Vivaldi', path: 'v.exe' },
    { id: 'yandex', name: 'Yandex Browser', path: 'y.exe' },
    { id: 'whale', name: 'Naver Whale', path: 'w.exe' },
    FIREFOX,
    { id: 'librewolf', name: 'LibreWolf', path: 'l.exe' },
    { id: 'zen', name: 'Zen', path: 'z.exe' }
  ]
  it('maps the names Windows reports to installed browsers', () => {
    expect(browserIdFromAppName('Google Chrome', all)).toBe('chrome')
    expect(browserIdFromAppName('Microsoft Edge', all)).toBe('edge')
    expect(browserIdFromAppName('Brave', all)).toBe('brave')
    expect(browserIdFromAppName('Opera Stable', all)).toBe('opera')
    expect(browserIdFromAppName('Opera GX Stable', all)).toBe('opera-gx')
    expect(browserIdFromAppName('Opera Air Stable', all)).toBe('opera-air')
    expect(browserIdFromAppName('Vivaldi', all)).toBe('vivaldi')
    expect(browserIdFromAppName('Yandex', all)).toBe('yandex')
    expect(browserIdFromAppName('Naver Whale', all)).toBe('whale')
    expect(browserIdFromAppName('Firefox', all)).toBe('firefox')
    expect(browserIdFromAppName('Mozilla Firefox', all)).toBe('firefox')
    expect(browserIdFromAppName('LibreWolf', all)).toBe('librewolf')
    expect(browserIdFromAppName('Zen', all)).toBe('zen')
  })
  it('only names a browser that the guide can open', () => {
    expect(browserIdFromAppName('Brave', BROWSERS)).toBeUndefined()
    expect(browserIdFromAppName('Firefox', BROWSERS)).toBeUndefined()
    expect(browserIdFromAppName('Chromium', all)).toBeUndefined()
    expect(browserIdFromAppName('Waterfox', all)).toBeUndefined()
    expect(browserIdFromAppName('', all)).toBeUndefined()
    expect(browserIdFromAppName(undefined, all)).toBeUndefined()
  })
  it('never puts the badge on a different program: pre-release channels, Opera vs. Opera GX', () => {
    // Detection finds only the stable installs; "Varsayılan" on them would install into the wrong browser.
    for (const name of [
      'Google Chrome Beta',
      'Google Chrome Dev',
      'Google Chrome Canary',
      'Microsoft Edge Beta',
      'Microsoft Edge Dev',
      'Microsoft Edge Canary',
      'Brave Nightly',
      'Vivaldi Snapshot',
      'Firefox Developer Edition',
      'Firefox Nightly',
      'Opera developer'
    ])
      expect(browserIdFromAppName(name, all), name).toBeUndefined()
    expect(browserIdFromAppName('Opera GX Stable', [OPERA])).toBeUndefined()
    expect(browserIdFromAppName('Opera GX Stable', [OPERA_GX])).toBe('opera-gx')
    expect(browserIdFromAppName('Opera Stable', [OPERA_GX])).toBeUndefined()
    // "Microsoft Edge" contains "dev"? No: whole words only.
    expect(browserIdFromAppName('Microsoft Edge', all)).toBe('edge')
  })
})

describe('defaultBrowserId (the https handler, matched by program folder)', () => {
  const OPERA = { id: 'opera' as const, name: 'Opera', path: `${LOCAL}\\Programs\\Opera\\opera.exe` }
  const OPERA_GX = { id: 'opera-gx' as const, name: 'Opera GX', path: `${LOCAL}\\Programs\\Opera GX\\opera.exe` }
  const installed: BrowserInfo[] = [CHROME, EDGE, OPERA, OPERA_GX, FIREFOX]
  it('the folder of the handler program names the detected install (what this machine reports)', () => {
    // Read on 2026-11-06 with app.getApplicationInfoForProtocol('https://').
    expect(defaultBrowserId({ name: 'Google Chrome', path: String.raw`C:\Program Files\Google\Chrome\Application\chrome.exe` }, installed)).toBe('chrome')
    expect(defaultBrowserId({ name: 'Microsoft Edge', path: String.raw`c:\program files (x86)\microsoft\edge\application\msedge.exe` }, installed)).toBe('edge')
    // Opera registers launcher.exe next to opera.exe, Opera GX in its own folder.
    expect(defaultBrowserId({ name: 'Opera Stable', path: `${LOCAL}\\Programs\\Opera\\launcher.exe` }, installed)).toBe('opera')
    expect(defaultBrowserId({ name: 'Opera GX Stable', path: `${LOCAL}\\Programs\\Opera GX\\launcher.exe` }, installed)).toBe('opera-gx')
    expect(defaultBrowserId({ name: 'Firefox', path: String.raw`C:\Program Files\Mozilla Firefox\firefox.exe` }, installed)).toBe('firefox')
  })
  it('another channel or product in its own folder is not the detected install', () => {
    for (const path of [
      String.raw`C:\Program Files\Google\Chrome Beta\Application\chrome.exe`,
      `${LOCAL}\\Google\\Chrome SxS\\Application\\chrome.exe`,
      String.raw`C:\Program Files (x86)\Microsoft\Edge Dev\Application\msedge.exe`,
      `${LOCAL}\\Programs\\Opera developer\\launcher.exe`,
      `${LOCAL}\\Programs\\Opera Air\\launcher.exe`,
      String.raw`C:\Program Files\Firefox Developer Edition\firefox.exe`
    ])
      expect(defaultBrowserId({ name: 'x', path }, installed), path).toBeUndefined()
  })
  it('without a program path the display name decides', () => {
    expect(defaultBrowserId({ name: 'Google Chrome' }, installed)).toBe('chrome')
    expect(defaultBrowserId({ name: 'Google Chrome Beta' }, installed)).toBeUndefined()
    expect(defaultBrowserId({ name: 'Firefox' }, installed)).toBe('firefox')
    expect(defaultBrowserId({}, installed)).toBeUndefined()
  })
})
