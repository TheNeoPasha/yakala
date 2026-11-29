/**
 * The app id on Yakala's shortcuts (src/main/core/shortcuts.ts) against fake links: Electron's shell
 * and the folders are simulated here, so no test reads or writes a real shortcut.
 */
import { describe, expect, it } from 'vitest'
import { restampShortcuts, SHORTCUT_NAME, shortcutPaths, type ShortcutHost, type ShortcutOptions } from '../../src/main/core/shortcuts'

const APP_ID = 'app.yakala.desktop'
const OLD_ID = 'com.example.yakala'
const EXE = 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\Yakala.exe'
const APPDATA = 'C:\\Users\\Kullanici\\AppData\\Roaming'
const DESKTOP = 'C:\\Users\\Kullanici\\OneDrive\\Masaüstü'
const START = `${APPDATA}\\Microsoft\\Windows\\Start Menu\\Programs\\Yakala.lnk`
const PINS = `${APPDATA}\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar`

type Link = { target: string; appUserModelId?: string }

/** Shortcut files by path, as Electron's shell.readShortcutLink and writeShortcutLink('update') see them. */
class FakeLinks implements ShortcutHost {
  writes: string[] = []
  failWrite = new Set<string>()
  constructor(
    public links: Record<string, Link>,
    public folders: Record<string, string[]> = {}
  ) {}
  readShortcutLink(path: string): Link {
    const link = this.links[path]
    if (!link) throw new Error('Failed to read shortcut link')
    return { ...link }
  }
  updateShortcutLink(path: string, fields: { appUserModelId: string }): boolean {
    this.writes.push(path)
    if (this.failWrite.has(path)) return false
    if (!this.links[path]) return false
    this.links[path] = { ...this.links[path], ...fields }
    return true
  }
  readdir(dir: string): string[] {
    const names = this.folders[dir]
    if (!names) throw new Error(`ENOENT: ${dir}`)
    return names
  }
}

function logs(): { lines: string[]; log: NonNullable<ShortcutOptions['log']> } {
  const lines: string[] = []
  return { lines, log: { info: (...a: unknown[]) => lines.push(`info ${a.join(' ')}`), warn: (...a: unknown[]) => lines.push(`warn ${String(a[0])}`) } }
}

const options = (host: ShortcutHost, over: Partial<ShortcutOptions> = {}): ShortcutOptions => ({
  platform: 'win32',
  packaged: true,
  testProfile: false,
  execPath: EXE,
  appId: APP_ID,
  appData: APPDATA,
  desktop: DESKTOP,
  host,
  ...over
})

describe('which links are looked at', () => {
  it("the installer's Start-menu and desktop links, then every .lnk pinned to the taskbar", () => {
    const host = new FakeLinks({}, { [PINS]: ['Yakala.lnk', 'Explorer.lnk', 'desktop.ini', 'Notlar.LNK'] })
    expect(SHORTCUT_NAME).toBe('Yakala')
    expect(shortcutPaths(options(host))).toEqual([START, `${DESKTOP}\\Yakala.lnk`, `${PINS}\\Yakala.lnk`, `${PINS}\\Explorer.lnk`, `${PINS}\\Notlar.LNK`])
  })

  it('no taskbar folder: only the two links', () => {
    expect(shortcutPaths(options(new FakeLinks({})))).toEqual([START, `${DESKTOP}\\Yakala.lnk`])
  })
})

describe('links from a build with another app id', () => {
  it('get APP_ID: the Start-menu link, the desktop link and a pin copied from them', () => {
    const host = new FakeLinks(
      {
        [START]: { target: EXE, appUserModelId: OLD_ID },
        [`${DESKTOP}\\Yakala.lnk`]: { target: EXE, appUserModelId: OLD_ID },
        [`${PINS}\\Yakala.lnk`]: { target: EXE, appUserModelId: OLD_ID }
      },
      { [PINS]: ['Yakala.lnk'] }
    )
    const { lines, log } = logs()
    expect(restampShortcuts(options(host, { log }))).toEqual([START, `${DESKTOP}\\Yakala.lnk`, `${PINS}\\Yakala.lnk`])
    for (const link of Object.values(host.links)) expect(link.appUserModelId).toBe(APP_ID)
    expect(lines).toEqual([`info gave 3 shortcut(s) the app id ${APP_ID}: Yakala.lnk, Yakala.lnk, Yakala.lnk`])
  })

  it('a link that opens this exe without any id gets it too', () => {
    const host = new FakeLinks({ [`${DESKTOP}\\Yakala.lnk`]: { target: EXE, appUserModelId: '' } })
    expect(restampShortcuts(options(host))).toEqual([`${DESKTOP}\\Yakala.lnk`])
    expect(host.links[`${DESKTOP}\\Yakala.lnk`].appUserModelId).toBe(APP_ID)
  })

  it('the target is compared as Windows compares paths: case and . segments do not matter', () => {
    const pinned = `${PINS}\\Yakala (2).lnk`
    const host = new FakeLinks({ [pinned]: { target: 'c:\\users\\kullanici\\appdata\\local\\programs\\yakala\\.\\YAKALA.EXE', appUserModelId: OLD_ID } }, { [PINS]: ['Yakala (2).lnk'] })
    expect(restampShortcuts(options(host))).toEqual([pinned])
    // A Turkish user folder: "ı" and "I" are the same letter to the file system, "İ" and "i" are not.
    const turkish = (target: string): string[] =>
      restampShortcuts(options(new FakeLinks({ [START]: { target, appUserModelId: OLD_ID } }), { execPath: 'C:\\Users\\Işık\\AppData\\Local\\Programs\\yakala\\Yakala.exe' }))
    expect(turkish('C:\\USERS\\IŞIK\\AppData\\Local\\Programs\\yakala\\Yakala.exe')).toEqual([START])
    expect(turkish('C:\\Users\\İşık\\AppData\\Local\\Programs\\yakala\\Yakala.exe')).toEqual([])
  })
})

describe('links that are left alone', () => {
  it('links that already carry APP_ID: nothing is written', () => {
    const host = new FakeLinks({ [START]: { target: EXE, appUserModelId: APP_ID }, [`${DESKTOP}\\Yakala.lnk`]: { target: EXE, appUserModelId: APP_ID } })
    expect(restampShortcuts(options(host))).toEqual([])
    expect(host.writes).toEqual([])
  })

  it("other programs' pins, another Yakala's links, links to nothing on disk and links that cannot be read", () => {
    const host = new FakeLinks(
      {
        [`${PINS}\\Explorer.lnk`]: { target: 'C:\\Windows\\explorer.exe', appUserModelId: '' },
        [`${PINS}\\Ayarlar.lnk`]: { target: '' },
        [`${DESKTOP}\\Yakala.lnk`]: { target: 'D:\\Eski\\Yakala\\Yakala.exe', appUserModelId: OLD_ID }
      },
      { [PINS]: ['Explorer.lnk', 'Ayarlar.lnk', 'Bozuk.lnk'] }
    )
    expect(restampShortcuts(options(host))).toEqual([])
    expect(host.writes).toEqual([])
  })

  it('a link that cannot be written is logged, and the others are still done', () => {
    const host = new FakeLinks({ [START]: { target: EXE, appUserModelId: OLD_ID }, [`${DESKTOP}\\Yakala.lnk`]: { target: EXE, appUserModelId: OLD_ID } })
    host.failWrite.add(START)
    const { lines, log } = logs()
    expect(restampShortcuts(options(host, { log }))).toEqual([`${DESKTOP}\\Yakala.lnk`])
    expect(lines).toEqual(['warn could not give the shortcut "Yakala.lnk" the app id', `info gave 1 shortcut(s) the app id ${APP_ID}: Yakala.lnk`])
  })

  it('a write that throws is caught the same way', () => {
    const host = new FakeLinks({ [START]: { target: EXE, appUserModelId: OLD_ID } })
    host.updateShortcutLink = () => {
      throw new Error('E_ACCESSDENIED')
    }
    const { lines, log } = logs()
    expect(restampShortcuts(options(host, { log }))).toEqual([])
    expect(lines).toEqual(['warn could not give the shortcut "Yakala.lnk" the app id'])
  })
})

describe('only an installed build on Windows, never a test profile', () => {
  const stale = (): FakeLinks => new FakeLinks({ [START]: { target: EXE, appUserModelId: OLD_ID } }, { [PINS]: [] })
  it.each([
    ['a development run', { packaged: false }],
    ['a YAKALA_USER_DATA test profile', { testProfile: true }],
    ['another system', { platform: 'linux' as NodeJS.Platform }]
  ])('%s reads and writes no link', (_name, over) => {
    const host = stale()
    let reads = 0
    const read = host.readShortcutLink.bind(host)
    host.readShortcutLink = (p) => {
      reads++
      return read(p)
    }
    host.readdir = () => {
      reads++
      return []
    }
    expect(restampShortcuts(options(host, over))).toEqual([])
    expect(reads).toBe(0)
    expect(host.writes).toEqual([])
  })
})
