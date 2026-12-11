/**
 * What an installer leaves in %TEMP% when an open AI session still runs the old version, and who clears it
 * away (src/main/update/leftovers.ts). Only in folders made up here: never in the %TEMP% of this computer.
 */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearLeftovers, LEFT_FOR_MS } from '../../src/main/update/leftovers'

const windows = process.platform === 'win32'
const MINUTE = 60_000
/** Windows only: opened like this, nobody else may open the file (FILE_SHARE none). */
const EXCLUSIVE = 0x10000000

let dir = ''
/** Stands for %TEMP%. */
let temp = ''
let said: string[] = []
const log = { info: (...a: unknown[]) => void said.push(a.join(' ')), warn: (...a: unknown[]) => void said.push(`! ${a.join(' ')}`) }
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'yakala-leftovers-'))
  temp = join(dir, 'Temp')
  mkdirSync(temp)
  said = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10 }))

const put = (...path: string[]): string => {
  const file = join(...path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, 'x')
  return file
}
/** What an update leaves: the old version as far as it was in use, and something of the installer's own. */
const left = (at: string): string => {
  for (const f of ['Yakala.exe', 'a.dll', 'zlib.dll', 'locales/tr.pak', 'resources/app.asar', 'resources/bin/x/y.txt']) put(at, 'old-install', f)
  put(at, 'System.dll')
  // As old as the day it was built: moving a file does not change that.
  utimesSync(join(at, 'old-install', 'Yakala.exe'), new Date('2026-10-01'), new Date('2026-10-01'))
  return at
}
/** Every path below a folder, links as what they are. */
const tree = (at: string): string[] =>
  readdirSync(at, { withFileTypes: true })
    .flatMap((e) => [e.name, ...(e.isDirectory() ? tree(join(at, e.name)).map((n) => `${e.name}/${n}`) : [])])
    .sort()
const look = (after = 11 * MINUTE): Promise<void> => clearLeftovers(temp, log, Date.now() + after)

describe('the old version that an update has left', () => {
  it('goes as a whole, and the log says so once', async () => {
    left(join(temp, 'nsv3F4A.tmp'))
    left(join(temp, 'NSA1.TMP'))
    put(temp, 'other.txt')
    await look()
    expect(tree(temp)).toEqual(['other.txt'])
    expect(said.sort()).toEqual(['deleted the old version that an update had left in NSA1.TMP', 'deleted the old version that an update had left in nsv3F4A.tmp'])
    said = []
    await look()
    expect(said).toEqual([])
  })

  it('stays for ten minutes: until then an installer may be at work, and this the only copy', async () => {
    expect(LEFT_FOR_MS).toBe(10 * MINUTE)
    const at = left(join(temp, 'ns1.tmp'))
    const all = tree(temp)
    for (const after of [-60 * MINUTE, 0, 9.5 * MINUTE]) await look(after)
    expect(tree(temp)).toEqual(all)
    // The installer still moves files into it, five minutes after it was made.
    for (const folder of [at, join(at, 'old-install')]) {
      const later = new Date(Date.now() + 5 * MINUTE)
      utimesSync(folder, later, later)
      await look(14.5 * MINUTE)
      expect(tree(temp), folder).toEqual(all)
      utimesSync(folder, new Date(), new Date())
    }
    expect(said).toEqual([])
    await look()
    expect(tree(temp)).toEqual([])
  })

  it.runIf(windows)('stays as a whole while an AI session runs it, although the installer has moved it', async () => {
    const at = left(join(temp, 'ns1.tmp'))
    const exe = join(at, 'old-install', 'Yakala.exe')
    // A program without a window, which waits for its input. It is moved while it runs, as the installer does it.
    const own = join(dir, `bridge-${process.pid}.exe`)
    copyFileSync(join(process.env['SystemRoot'] ?? 'C:/Windows', 'System32', 'sort.exe'), own)
    const bridge = spawn(own, [], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
    try {
      await once(bridge, 'spawn')
      rmSync(exe)
      renameSync(own, exe)
      const all = tree(temp)
      await look()
      await look(48 * 60 * MINUTE)
      expect(tree(temp)).toEqual(all)
      expect(said).toEqual([])
    } finally {
      bridge.stdin.end()
      await once(bridge, 'close')
    }
    await expect.poll(async () => (await look(), tree(temp)), { timeout: 10_000 }).toEqual([])
  })

  it.runIf(windows)('a file in it that cannot be deleted: the program stays too, and the rest goes the next time', async () => {
    const at = left(join(temp, 'ns1.tmp'))
    left(join(temp, 'ns2.tmp'))
    const held = openSync(join(at, 'old-install', 'resources', 'app.asar'), constants.O_RDONLY | EXCLUSIVE)
    await look()
    closeSync(held)
    expect(tree(temp)).toContain('ns1.tmp/old-install/Yakala.exe')
    expect(tree(temp)).not.toContain('ns2.tmp') // the others do not wait for it
    expect(said).toEqual([expect.stringMatching(/^! the old version in ns1\.tmp cannot be deleted yet: E[A-Z]+$/), 'deleted the old version that an update had left in ns2.tmp'])
    await look()
    expect(tree(temp)).toEqual([])
  })
})

describe('nothing else is touched', () => {
  it('other folders, other names, other places', async () => {
    put(temp, 'ns1.tmp', 'app-64.7z') // an installer of somebody else, or one that was ended
    put(temp, 'ns2.tmp', 'old-install', 'Other.exe')
    put(temp, 'ns3.tmp', 'Yakala.exe')
    put(temp, 'ns4.tmp', 'old-install', 'Yakala.exe', 'a folder of this name')
    put(temp, 'ns5.tmp')
    mkdirSync(join(temp, 'ns6.tmp'))
    put(temp, 'old-install', 'Yakala.exe')
    for (const name of ['xns1.tmp', 'ns1.tmp.old', 'ns1', 'ns 1.tmp', '..ns1.tmp', join('folder', 'ns1.tmp')]) left(join(temp, name))
    left(join(dir, 'ns1.tmp')) // next to %TEMP%
    const all = tree(dir)
    await look(365 * 24 * 60 * MINUTE)
    expect(tree(dir)).toEqual(all)
    expect(said).toEqual([])
  })

  it('a link is never followed: not to such a folder, and not out of one', async () => {
    // Folders that look just like one, and belong to somebody.
    const own = join(dir, 'own')
    left(join(own, 'ns1.tmp'))
    put(own, 'videos', 'deep', 'a.mp4')
    const mine = tree(own)
    symlinkSync(join(own, 'ns1.tmp'), join(temp, 'ns1.tmp'), 'junction')
    mkdirSync(join(temp, 'ns2.tmp'))
    symlinkSync(join(own, 'ns1.tmp', 'old-install'), join(temp, 'ns2.tmp', 'old-install'), 'junction')
    const all = tree(temp)
    await look()
    expect(tree(temp)).toEqual(all)
    expect(said).toEqual([])
    // In a real one the links go, and what they lead to stays. Also links to folders that are gone.
    const at = left(join(temp, 'ns3.tmp'))
    for (const name of ['link', 'old-install/videos', 'old-install/resources/videos', 'old-install/Z']) symlinkSync(join(own, 'videos'), join(at, name), 'junction')
    symlinkSync(join(own, 'nothing'), join(at, 'old-install', 'nowhere'), 'junction')
    await look()
    expect(existsSync(at)).toBe(false)
    expect(tree(temp)).toEqual(all)
    expect(tree(own)).toEqual(mine)
  })

  it('a folder that cannot be read is no reason to fail', async () => {
    await clearLeftovers(join(temp, 'not there'), log)
    await clearLeftovers(put(temp, 'a file'), log)
    expect(said).toEqual([])
  })
})

it('the folder is called what electron-builder calls it', () => {
  const root = resolve(__dirname, '..', '..')
  const uninstaller = readFileSync(join(root, 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'uninstaller.nsh'), 'utf8')
  expect(uninstaller).toContain('CreateDirectory "$PLUGINSDIR\\old-install"')
  expect(readFileSync(join(root, 'electron-builder.yml'), 'utf8')).toMatch(/^productName: Yakala\r?$/m)
})
