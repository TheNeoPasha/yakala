/**
 * Starting the installer so that it belongs to the desktop (src/main/core/outside.ts), without starting
 * anything: what Explorer is given, and how a private copy of AppData is recognised. The real Explorer is
 * used by scripts/smoke-update.mjs only.
 *
 * The last part reads the Electron layer as text: the switches for tests must not exist in an installed app.
 */
import { spawnSync, type spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeLink, openThroughExplorer, packageAround, quoteArg, type WriteLink } from '../../src/main/core/outside'

let dir = ''
let exe = ''
beforeEach(() => {
  // The temp folder may be written with a short name in it (RUNNER~1).
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'yakala, a=b ')))
  exe = join(dir, 'Yakala-Setup-1.0.7.exe')
  writeFileSync(exe, 'no program')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('inside another app’s package', () => {
  it('is where a new file really lands', () => {
    const packages = 'C:\\Users\\Kullanici\\AppData\\Local\\Packages'
    expect(packageAround(`${packages}\\Claude_pzs8sxrjxfjjc\\LocalCache\\Roaming\\Yakala\\.write-test-1`)).toBe('Claude_pzs8sxrjxfjjc')
    expect(packageAround(`${packages}\\Some.App_8wekyb3d8bbwe\\LocalCache\\Local\\x`)).toBe('Some.App_8wekyb3d8bbwe')
    for (const outside of ['C:\\Users\\Kullanici\\AppData\\Roaming\\Yakala\\x', `${packages}\\Some.App_8wekyb3d8bbwe\\LocalState\\x`, 'R:\\x']) {
      expect(packageAround(outside), outside).toBeUndefined()
    }
  })

  it('a real file on this computer does not trouble it', () => {
    expect(packageAround(exe)).toBeUndefined()
  })
})

describe('the shortcut', () => {
  const links: Parameters<WriteLink>[1][] = []
  const write: WriteLink = (path, link) => {
    links.push(link)
    writeFileSync(path, 'a shortcut')
    return true
  }
  beforeEach(() => void (links.length = 0))

  it('carries the arguments, names the real file, and starts in its folder', () => {
    const link = makeLink(exe, ['--updated'], join(dir, 'install.lnk'), write)
    expect(link).toBe(join(dir, 'install.lnk'))
    expect(links).toEqual([{ target: exe, args: '--updated', cwd: dir }])
  })

  it('quotes what needs it, as Windows programs read it', () => {
    for (const [arg, quoted] of [
      ['--updated', '--updated'],
      ['a b', '"a b"'],
      ['a"b', '"a\\"b"'],
      ['a\\"b', '"a\\\\\\"b"'],
      ['C:\\x y\\', '"C:\\x y\\\\"'],
      ['', '""'],
      ['yakala://add?url=https%3A%2F%2Fexample.org%2F', 'yakala://add?url=https%3A%2F%2Fexample.org%2F']
    ]) {
      expect(quoteArg(arg), arg).toBe(quoted)
    }
  })

  it.runIf(process.platform === 'win32')('…and a program reads what was meant: nothing in a link becomes an argument of its own', () => {
    const args = ['--hidden', 'a b', 'C:\\x y\\', '', 'yakala://add?url=x" --outside=C:\\y "', 'yakala://add?url=x\\" --updated', 'yakala://add?url=x\\\\" --updated \\\\']
    const line = ['-p', '"JSON.stringify(process.argv.slice(1))"', '--', ...args.map(quoteArg)]
    const { stdout } = spawnSync(process.execPath, line, { argv0: 'node', encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true })
    expect(JSON.parse(stdout)).toEqual(args)
  })

  it('one that cannot be made is an error, also when an old one lies there', () => {
    const at = join(dir, 'install.lnk')
    writeFileSync(at, 'from before')
    expect(() => makeLink(exe, [], at, () => false)).toThrow()
    expect(() => makeLink(exe, [], at, () => true)).toThrow() // "made", but there is no file
  })
})

describe('Explorer', () => {
  it('gets one argument, always in quotes, and is not waited for', () => {
    const calls: unknown[][] = []
    const child = Object.assign(new EventEmitter(), { unref: () => undefined })
    const fake = ((...a: unknown[]) => (calls.push(a), child)) as unknown as typeof spawn
    openThroughExplorer('C:\\a,b=c\\install.lnk', { spawn: fake, env: { SystemRoot: 'D:\\Windows' } })
    expect(calls).toEqual([['D:\\Windows\\explorer.exe', ['"C:\\a,b=c\\install.lnk"'], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }]])
    expect(() => child.emit('error', new Error('ENOENT'))).not.toThrow()
  })
})

describe('an installed Yakala', () => {
  // What it does with them is in app-update.test.ts.
  it('ignores the only switch for tests there is, and takes its keys out of the program alone', () => {
    const layer = readFileSync(join(resolve(__dirname, '..', '..'), 'src', 'main', 'core', 'app-update.ts'), 'utf8')
    expect(layer.match(/process\.env/g)).toHaveLength(1)
    expect(layer).toContain("app.isPackaged ? undefined : process.env['YAKALA_UPDATE_TEST']")
    expect(layer).toContain("import updateKeys from '../../../update-keys.json'")
    expect(layer).toContain('const own: { keys?: readonly TrustedKey[]; updates?: string } = updateKeys\n')
    expect(layer).toContain("const keys = test?.keys ?? (own.updates === 'off' ? [] : (own.keys ?? []))\n")
  })
})
