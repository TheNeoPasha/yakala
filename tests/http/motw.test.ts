/**
 * Mark of the Web: finished programs, scripts, archives and documents get the NTFS
 * `Zone.Identifier` stream a browser writes (SmartScreen, Office Protected View); media files
 * stay untouched (Explorer does not preview marked files, and media are previewed most). The
 * .part never carries it, so resume and the final-name uniqueness check work as before, and the
 * mark never fails a download.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createHttpEngineWith } from '../../src/main/engine/http'
import { isProgram, markFromInternet, needsMark } from '../../src/main/engine/http/motw'
import { isMediaFile } from '../../src/main/engine/filetypes'
import { isMediaFileName } from '../../src/shared/media'
import { createRateLimiter } from '../../src/main/core/limiter'
import type { HttpEngine, StartContext } from '../../src/main/contracts'
import { nullLogger } from '../../src/main/util/logger'
import type { DownloadItem } from '../../src/shared/types'
import { randomData, sha256, startTestServer, type TestServer } from './server'
import { fileSha, listDir, makeItem, makeTempDir, recorder, removeDir, testSettings, waitFor } from './helpers'

const MiB = 1024 * 1024
const onWindows = process.platform === 'win32'

let server: TestServer
let engine: HttpEngine
let base: string
let dir: string

const ctx = (connections = 4): StartContext => ({ settings: testSettings({ connections }), limiter: createRateLimiter(0) })

/** The Zone.Identifier stream of a file, or undefined when it has none. */
async function zoneOf(path: string): Promise<string | undefined> {
  try {
    return await readFile(`${path}:Zone.Identifier`, 'utf8')
  } catch {
    return undefined
  }
}

beforeAll(async () => {
  server = await startTestServer()
  engine = createHttpEngineWith({ log: nullLogger, tempDir: '' }, { retryDelaysMs: [40, 80, 120], stateIntervalMs: 150, hostCapMs: 0 })
  base = await makeTempDir('motw')
})

afterAll(async () => {
  await engine.dispose()
  await server.close()
  await removeDir(base)
})

beforeEach(async () => {
  server.reset()
  dir = join(base, `t${Math.random().toString(36).slice(2, 8)}`)
  await mkdir(dir, { recursive: true })
})

describe('which files are marked', () => {
  it('programs, scripts, archives and documents (any case), not media', () => {
    for (const f of ['setup.exe', 'SETUP.EXE', 'a.msi', 'run.ps1', 'x.bat', 'pack.zip', 'pack.7z', 'disk.iso', 'doc.pdf', 'sheet.xlsm', 'page.html'])
      expect(needsMark(f), f).toBe(true)
    for (const f of ['clip.mp4', 'clip.MOV', 'a.mkv', 'a.webm', 'a.mxf', 'song.mp3', 'a.wav', 'a.flac', 'pic.jpg', 'pic.png', 'sub.srt', 'a.part', 'noext'])
      expect(needsMark(f), f).toBe(false)
  })

  it('goes by the extension Windows goes by: long ones count, trailing dots and spaces do not', () => {
    // ClickOnce and app-bundle files have extensions longer than the 7 characters file names are split at elsewhere.
    for (const f of ['tool.application', 'tool.appref-ms', 'app.msixbundle', 'app.appxbundle', 'x.settingcontent-ms', 'setup.exe.', 'setup.exe . .', 'C:\\Users\\a.b\\setup.EXE'])
      expect(needsMark(f), f).toBe(true)
    for (const f of ['setup.exe.mp4', 'exe', '.exe.txt', 'C:\\a.exe\\clip.mp4']) expect(needsMark(f), f).toBe(false)
  })
})

describe('what the local API may save: media only', () => {
  it('video, audio, image and subtitle files, by the extension Windows goes by; nothing else', () => {
    for (const f of ['clip.mp4', 'CLIP.MOV', 'a.mkv', 'a.webm', 'a.m4v', 'a.mxf', 'a.m2ts', 'a.avi', 'song.mp3', 'a.m4a', 'a.opus', 'a.flac', 'a.wav', 'pic.jpg', 'pic.webp', 'pic.png', 'sub.srt', 'sub.vtt', 'sub.ass', 'clip.mp4.', 'setup.exe.mp4'])
      expect(isMediaFile(f), f).toBe(true)
    // Found in a review: none of these is a "program", all of them run code where they land.
    for (const f of ['post-commit', 'settings.local.json', 'CLAUDE.local.md', 'zz_loader.pth', 'vite.config.mjs', 'eslint.config.cjs', 'config', 'Limiter.vst3', 'Loader.fuse', 'desktop.ini'])
      expect(isMediaFile(f), f).toBe(false)
    // Video types that are also code, scripts in pictures, playlists, programs, archives, documents.
    for (const f of ['vite.config.ts', 'x.mts', 'logo.svg', 'list.m3u8', 'setup.exe', 'clip.mp4.exe', 'pack.zip', 'doc.pdf', 'noext', 'mp4', 'a.part', 'x.unknown_video'])
      expect(isMediaFile(f), f).toBe(false)
  })

  it('the window\'s copy of the rule (src/shared/media.ts, for "Tekrar indir") says the same for every name', () => {
    const names = [
      'clip.mp4', 'CLIP.MOV', 'a.mkv', 'song.mp3', 'pic.jpg', 'sub.srt', 'clip.mp4.', 'clip.mp4 . ', 'setup.exe.mp4', 'D:\\Kurgu\\Video.mp4', 'C:\\a.exe\\clip',
      'post-commit', 'vite.config.ts', 'x.mts', 'logo.svg', 'list.m3u8', 'setup.exe', 'clip.mp4.exe', 'pack.zip', 'doc.pdf', 'noext', 'mp4', '.mp4', 'a.part'
    ]
    for (const f of names) expect(isMediaFileName(f), f).toBe(isMediaFile(f))
  })

  it('Office files whose macros are blocked only with the mark, and playlists, get the mark', () => {
    for (const f of ['Budget.xlsb', 'Report.xltm', 'Show.ppsm', 'Normal.dotm', 'deck.potm', 'a.sldm', 'a.xlw', 'a.odt', 'mix.asx', 'list.m3u', 'list.m3u8', 'a.pls', 'a.wpl', 'a.xspf', 'a.mcf', 'a.pcd'])
      expect(needsMark(f), f).toBe(true)
  })
})

describe('what counts as a program (never saved for the local API, see download.test.ts)', () => {
  it('programs, installers, scripts and shortcuts: yes; archives, documents and media: no', () => {
    for (const f of ['setup.exe', 'SETUP.EXE', 'a.msi', 'a.msix', 'run.ps1', 'x.bat', 'x.cmd', 'x.com', 'x.scr', 'x.pif', 'a.vbs', 'a.js', 'a.jse', 'a.wsf', 'a.hta', 'link.lnk', 'site.url', 'keys.reg', 'a.cpl', 'a.dll', 'a.jar', 'a.msc', 'help.chm', 'tool.application', 'tool.appref-ms', 'a.scf', 'a.inf', 'a.xll', 'setup.exe.', 'clip.mp4.exe'])
      expect(isProgram(f), f).toBe(true)
    for (const f of ['clip.mp4', 'clip.exe.mp4', 'a.mkv', 'song.mp3', 'pic.jpg', 'sub.srt', 'pack.zip', 'pack.7z', 'doc.pdf', 'sheet.xlsm', 'page.html', 'noext', 'exe', 'a.part'])
      expect(isProgram(f), f).toBe(false)
  })

  it('also what Windows runs less obviously: Script Host and Python scripts, Sandbox and Remote Desktop files, App Installer, themes, add-ins, web queries', () => {
    // Found missing in a review: a ".ws" is run by Windows Script Host on a double click, like ".wsf".
    const more = ['a.ws', 'a.wsb', 'a.rdp', 'a.appinstaller', 'a.msu', 'a.theme', 'a.themepack', 'a.deskthemepack', 'a.msstyles', 'a.xlam', 'a.xla', 'a.ppam', 'a.iqy', 'a.slk', 'a.jnlp', 'a.py', 'a.pyw', 'a.pyz', 'a.ps2', 'a.psc1', 'a.vb', 'a.vbp', 'a.xbap', 'a.vsto', 'a.searchconnector-ms', 'a.mdb', 'a.adp', 'a.hlp']
    for (const f of more) {
      expect(isProgram(f), f).toBe(true)
      expect(needsMark(f), f).toBe(true)
    }
    // Every program is marked as well, whoever downloads it.
    for (const f of ['setup.exe', 'site.url', 'a.ws', 'a.rdp']) expect(needsMark(f), f).toBe(true)
    // Certificates get the mark but are no programs; media, subtitles and pictures stay untouched.
    expect(needsMark('ca.crt')).toBe(true)
    expect(isProgram('ca.crt')).toBe(false)
    const media = ['a.mp4', 'a.m4v', 'a.mkv', 'a.webm', 'a.mov', 'a.ts', 'a.m2ts', 'a.mts', 'a.avi', 'a.flv', 'a.3gp', 'a.mxf', 'a.vob', 'a.m4a', 'a.opus', 'a.ogg', 'a.mp3', 'a.aac', 'a.flac', 'a.wav', 'a.mod', 'a.srt', 'a.vtt', 'a.ass', 'a.jpg', 'a.png', 'a.webp', 'a.gif']
    for (const f of media) {
      expect(isProgram(f), f).toBe(false)
      expect(needsMark(f), f).toBe(false)
    }
  })
})

describe.runIf(onWindows)('Mark of the Web on NTFS', () => {
  it('an archive gets ZoneId=3 with the page and host URL, without query strings (signed URLs carry tokens)', async () => {
    const data = randomData(3 * MiB)
    server.files.set('/cdn/pack.zip', { data })
    server.routes.set('/get/pack', (_req, res) => void res.writeHead(302, { location: '/cdn/pack.zip?token=SECRET' }).end())
    const item = makeItem(`${server.url}/get/pack?session=SECRET`, dir, { pageUrl: 'https://site.example/files?id=SECRET#x' })
    const r = await engine.start(item, ctx(), recorder().cb).done
    expect(r.filePath).toBe(join(dir, 'pack.zip'))
    expect(await fileSha(r.filePath)).toBe(sha256(data))
    const zone = await zoneOf(r.filePath)
    expect(zone).toBeDefined()
    expect(zone).toMatch(/^\[ZoneTransfer\]\r\nZoneId=3\r\n/)
    expect(zone).toContain('ReferrerUrl=https://site.example/files\r\n')
    expect(zone).toContain(`HostUrl=${server.url}/cdn/pack.zip\r\n`)
    expect(zone).not.toContain('SECRET')
    expect(await listDir(dir)).toEqual(['pack.zip'])
  })

  it('media files are left exactly as downloaded (no stream)', async () => {
    const data = randomData(3 * MiB)
    server.files.set('/media/clip.mp4', { data, contentType: 'video/mp4' })
    const r = await engine.start(makeItem(`${server.url}/media/clip.mp4`, dir), ctx(), recorder().cb).done
    expect(await fileSha(r.filePath)).toBe(sha256(data))
    expect(await zoneOf(r.filePath)).toBeUndefined()
  })

  it('a taken name: the new file gets the unique name and the mark, the old file is untouched', async () => {
    await writeFile(join(dir, 'tool.exe'), 'older file')
    const data = randomData(2 * MiB)
    server.files.set('/files/tool.exe', { data, contentType: 'application/octet-stream' })
    const r = await engine.start(makeItem(`${server.url}/files/tool.exe`, dir), ctx(), recorder().cb).done
    expect(r.filePath).toBe(join(dir, 'tool (2).exe'))
    expect(await fileSha(r.filePath)).toBe(sha256(data))
    expect(await zoneOf(r.filePath)).toMatch(/ZoneId=3/)
    expect(await readFile(join(dir, 'tool.exe'), 'utf8')).toBe('older file')
    expect(await zoneOf(join(dir, 'tool.exe'))).toBeUndefined()
    expect((await listDir(dir)).sort()).toEqual(['tool (2).exe', 'tool.exe'])
  })

  it('pause/resume: the .part is never marked, the finished file is, and the bytes are intact', async () => {
    const data = randomData(8 * MiB)
    server.files.set('/files/big.zip', { data, throttle: 1 * MiB, etag: '"z1"' })
    const item = makeItem(`${server.url}/files/big.zip`, dir)
    let downloaded = 0
    const rec = recorder((p) => (downloaded = p.downloadedBytes))
    const task = engine.start(item, ctx(), rec.cb)
    await waitFor(() => downloaded >= 2 * MiB)
    await task.pause()
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    const state = rec.lastState() as { partPath: string }
    expect(existsSync(state.partPath)).toBe(true)
    expect(await zoneOf(state.partPath)).toBeUndefined()

    const resumed: DownloadItem = { ...item, engineState: state as unknown as Record<string, unknown> }
    const r = await engine.start(resumed, ctx(), recorder().cb).done
    expect(await fileSha(r.filePath)).toBe(sha256(data))
    expect(await zoneOf(r.filePath)).toMatch(/ZoneId=3/)
    expect(await listDir(dir)).toEqual(['big.zip'])
  })

  it('a run that finds the file already finished (quit during the rename) still marks it', async () => {
    const data = randomData(4 * MiB)
    server.files.set('/files/done.zip', { data, throttle: 512 * 1024, etag: '"d1"' })
    const item = makeItem(`${server.url}/files/done.zip`, dir)
    let downloaded = 0
    const rec = recorder((p) => (downloaded = p.downloadedBytes))
    const task = engine.start(item, ctx(), rec.cb)
    await waitFor(() => downloaded >= 1 * MiB)
    await task.pause()
    await expect(task.done).rejects.toMatchObject({ code: 'paused' })
    const state = rec.lastState() as { partPath: string; finalPath: string }
    // Simulate the rename having happened right before the app quit (content complete).
    await writeFile(state.partPath, data)
    await rename(state.partPath, state.finalPath)
    server.reset()
    const r = await engine.start({ ...item, engineState: state as unknown as Record<string, unknown> }, ctx(), recorder().cb).done
    expect(r.filePath).toBe(state.finalPath)
    expect(server.log).toHaveLength(0)
    expect(await zoneOf(r.filePath)).toMatch(/ZoneId=3/)
  })

  it('never throws, and never creates a file that is not there (a stream write would make an empty one)', async () => {
    expect(await markFromInternet(join(dir, 'missing-folder', 'x.zip'), 'https://a.example/x.zip')).toBe(false)
    expect(await markFromInternet(join(dir, 'moved-away.exe'), 'https://a.example/moved-away.exe')).toBe(false)
    expect(existsSync(join(dir, 'moved-away.exe'))).toBe(false)
    await mkdir(join(dir, 'folder.zip'))
    expect(await markFromInternet(join(dir, 'folder.zip'), 'https://a.example/folder.zip')).toBe(false)
    await writeFile(join(dir, 'clip.mp4'), 'media')
    expect(await markFromInternet(join(dir, 'clip.mp4'), 'https://a.example/clip.mp4')).toBe(false)
    expect(await zoneOf(join(dir, 'clip.mp4'))).toBeUndefined()
    // Unusable URLs are left out, the mark itself is still written.
    await writeFile(join(dir, 'odd.zip'), 'zip')
    expect(await markFromInternet(join(dir, 'odd.zip'), 'not a url', 'javascript:alert(1)')).toBe(true)
    expect(await zoneOf(join(dir, 'odd.zip'))).toBe('[ZoneTransfer]\r\nZoneId=3\r\n')
    expect(await readFile(join(dir, 'odd.zip'), 'utf8')).toBe('zip')
    expect((await listDir(dir)).sort()).toEqual(['clip.mp4', 'folder.zip', 'odd.zip'])
  })
})
