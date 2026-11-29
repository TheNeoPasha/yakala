/**
 * The autostart entry (src/main/core/login-item.ts) against a fake Run key: Electron's login-item API
 * and reg.exe are both simulated here, so no test reads or writes the real registry.
 */
import { describe, expect, it } from 'vitest'
import {
  createLoginItem,
  decodeRegOutput,
  parseRegQuery,
  RUN_KEY,
  STARTUP_APPROVED_KEY,
  startsExe,
  type LoginItemHost,
  type LoginItemOptions,
  type RegRunner
} from '../../src/main/core/login-item'

const NAME = 'app.yakala.desktop'
const EXE = 'C:\\Users\\Kullanici\\AppData\\Local\\Programs\\yakala\\Yakala.exe'
/** A profile folder with a space and Turkish letters: Electron writes the exe without quotes. */
const SPACED = 'C:\\Users\\Kullanıcı Örnek\\AppData\\Local\\Programs\\yakala\\Yakala.exe'
const OTHER_INSTALL = 'D:\\Eski\\Yakala\\Yakala.exe'
const ONEDRIVE = '"C:\\Users\\Kullanici\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe" /background'

type Value = { type: string; data: string }

/** HKCU's Run and StartupApproved\Run keys: value names are case-insensitive, as in the registry. */
class FakeKeys {
  run = new Map<string, Value>()
  approved = new Set<string>()
  calls: string[] = []

  constructor(values: Record<string, string | Value>, approved: string[] = []) {
    for (const [name, v] of Object.entries(values)) this.run.set(name, typeof v === 'string' ? { type: 'REG_SZ', data: v } : v)
    for (const name of approved) this.approved.add(name)
  }

  find(name: string): string | undefined {
    return [...this.run.keys()].find((k) => k.toLowerCase() === name.toLowerCase())
  }

  remove(name: string): boolean {
    const key = this.find(name)
    const approvedKey = [...this.approved].find((k) => k.toLowerCase() === name.toLowerCase())
    if (approvedKey) this.approved.delete(approvedKey)
    return key ? this.run.delete(key) : false
  }

  names(): string[] {
    return [...this.run.keys()].sort()
  }
}

/** The program part of a command line the way Electron's base::CommandLine parses it. */
const programOf = (s: string): string => (s.startsWith('"') ? s.slice(1, s.indexOf('"', 1)) : s.split(' ')[0])

/**
 * Electron's app.getLoginItemSettings / setLoginItemSettings on Windows: it writes "<exe> <args>"
 * without quotes and lists the values whose program part equals that of its own exe.
 */
function electron(keys: FakeKeys, execPath: string, opts: { noList?: boolean; machine?: Array<{ name: string; path: string }> } = {}): LoginItemHost {
  return {
    getLoginItemSettings() {
      keys.calls.push('electron:list')
      if (opts.noList) return {}
      const mine = programOf(execPath).toLowerCase()
      const user = [...keys.run]
        .filter(([, v]) => programOf(v.data).toLowerCase() === mine)
        .map(([name, v]) => ({ name, path: programOf(v.data), scope: 'user' }))
      return { launchItems: [...user, ...(opts.machine ?? []).map((m) => ({ ...m, scope: 'machine' }))] }
    },
    setLoginItemSettings({ openAtLogin, name, args = [] }) {
      keys.calls.push(`electron:${openAtLogin ? 'write' : 'delete'} ${name}`)
      keys.remove(name)
      if (openAtLogin) keys.run.set(name, { type: 'REG_SZ', data: [execPath, ...args].join(' ') })
    }
  }
}

/** Letters as Turkish Windows' console code page (857) prints them, read back byte for byte. */
const OEM: Record<string, string> = { ı: '\x8d', Ö: '\x99', ö: '\x94', ü: '\x81', ş: '\x9f', ç: '\x87', ğ: '\xa7', İ: '\x98' }
const oem = (s: string): string => s.replace(/[^\x00-\x7f]/g, (c) => OEM[c] ?? '?')

/** reg.exe query / delete over the fake keys. */
function regExe(keys: FakeKeys): RegRunner {
  return (args) => {
    keys.calls.push(`reg:${args.join(' ')}`)
    const [verb, key, , name] = args
    if (verb === 'query' && key === RUN_KEY) {
      const lines = [...keys.run].map(([n, v]) => oem(`    ${n}    ${v.type}    ${v.data}`))
      return ['', 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', ...lines, '', ''].join('\r\n')
    }
    if (verb === 'delete' && key === RUN_KEY) {
      const found = keys.find(name)
      if (!found) throw new Error('ERROR: The system was unable to find the specified registry key or value.')
      keys.run.delete(found)
      return 'The operation completed successfully.\r\n'
    }
    if (verb === 'delete' && key === STARTUP_APPROVED_KEY) {
      if (!keys.approved.delete(name)) throw new Error('ERROR: The system was unable to find the specified registry key or value.')
      return 'The operation completed successfully.\r\n'
    }
    throw new Error(`unexpected reg.exe call: ${args.join(' ')}`)
  }
}

function setup(values: Record<string, string | Value>, o: Partial<LoginItemOptions> & { execPath?: string; noList?: boolean; approved?: string[] } = {}) {
  const keys = new FakeKeys(values, o.approved)
  const execPath = o.execPath ?? EXE
  const warnings: string[] = []
  const options: LoginItemOptions = {
    platform: 'win32',
    packaged: true,
    testProfile: false,
    execPath,
    name: NAME,
    host: electron(keys, execPath, { noList: o.noList }),
    reg: regExe(keys),
    log: { info: () => {}, warn: (msg: unknown) => void warnings.push(String(msg)) },
    ...o
  }
  return { keys, warnings, item: createLoginItem(options) }
}

describe('autostart entry: who may touch it', () => {
  const values = { 'com.ornek.yakala': `${EXE} --hidden`, [NAME]: `${EXE} --hidden` }

  it('never for a YAKALA_USER_DATA test profile, a development run or another platform', () => {
    for (const o of [{ testProfile: true }, { packaged: false }, { platform: 'darwin' as const }]) {
      const { keys, item } = setup(values, o)
      item.start(true)
      item.apply(false)
      item.apply(true)
      expect(keys.calls, JSON.stringify(o)).toEqual([])
      expect(keys.names()).toEqual(['app.yakala.desktop', 'com.ornek.yakala'])
    }
  })

  it('an installed build writes "<exe> --hidden" under its own name, and removes it when the setting is off', () => {
    const { keys, item } = setup({})
    item.start(true)
    expect(keys.run.get(NAME)).toEqual({ type: 'REG_SZ', data: `${EXE} --hidden` })
    item.apply(false)
    expect(keys.names()).toEqual([])
    item.apply(true)
    expect(keys.names()).toEqual([NAME])
  })
})

describe('autostart entry: values left by an earlier app id (Electron lists them)', () => {
  it('removes the value that starts this exe under another name before writing its own', () => {
    const { keys, item } = setup(
      { 'com.ornek.yakala': `${EXE} --hidden`, OneDrive: ONEDRIVE, 'Eski Yakala': `${OTHER_INSTALL} --hidden` },
      { approved: ['com.ornek.yakala'] }
    )
    item.start(true)
    expect(keys.names()).toEqual(['Eski Yakala', 'OneDrive', NAME].sort())
    expect(keys.approved.size).toBe(0)
    expect(keys.calls).toEqual(['electron:list', 'electron:delete com.ornek.yakala', `electron:write ${NAME}`])
  })

  it('with the setting off, the old value goes as well: Yakala no longer starts at sign-in at all', () => {
    const { keys, item } = setup({ 'com.ornek.yakala': `${EXE} --hidden`, [NAME]: `${EXE} --hidden` })
    item.start(false)
    expect(keys.names()).toEqual([])
  })

  it('keeps its own value whatever the case of its name, and leaves machine-wide entries alone', () => {
    const keys = new FakeKeys({ 'APP.YAKALA.DESKTOP': `${EXE} --hidden` })
    const host = electron(keys, EXE, { machine: [{ name: 'Yakala', path: EXE }] })
    createLoginItem({ platform: 'win32', packaged: true, testProfile: false, execPath: EXE, name: NAME, host, reg: regExe(keys) }).start(true)
    expect(keys.calls).toEqual(['electron:list', `electron:write ${NAME}`])
    expect(keys.names()).toEqual([NAME])
  })
})

describe('autostart entry: reg.exe when Electron cannot list the values', () => {
  it('reads and deletes with reg.exe, matching the exe case-insensitively, quoted or not', () => {
    const { keys, item } = setup(
      {
        'com.ornek.yakala': `${EXE.toUpperCase()} --hidden`,
        'Yakala eski': `"${EXE}" --hidden`,
        OneDrive: ONEDRIVE,
        'Eski Yakala': `${OTHER_INSTALL} --hidden`,
        'Yakala2': `${EXE}2 --hidden`,
        Sayi: { type: 'REG_DWORD', data: '0x1' }
      },
      { noList: true, approved: ['Yakala eski'] }
    )
    item.start(true)
    expect(keys.names()).toEqual(['Eski Yakala', 'OneDrive', 'Sayi', 'Yakala2', NAME].sort())
    expect(keys.approved.size).toBe(0)
    expect(keys.calls).toEqual([
      'electron:list',
      `reg:query ${RUN_KEY}`,
      `reg:delete ${RUN_KEY} /v com.ornek.yakala /f`,
      `reg:delete ${STARTUP_APPROVED_KEY} /v com.ornek.yakala /f`,
      `reg:delete ${RUN_KEY} /v Yakala eski /f`,
      `reg:delete ${STARTUP_APPROVED_KEY} /v Yakala eski /f`,
      `electron:write ${NAME}`
    ])
  })

  it("an exe path with a space: Electron's list is cut at the space, so reg.exe decides, and other programs stay", () => {
    const neighbour = 'C:\\Users\\Kullanıcı Örnek\\AppData\\Local\\Diger\\Diger.exe --startup'
    const { keys, item } = setup({ 'com.ornek.yakala': `${SPACED} --hidden`, Diger: neighbour }, { execPath: SPACED })
    item.start(true)
    expect(keys.calls.slice(0, 2)).toEqual(['electron:list', `reg:query ${RUN_KEY}`])
    expect(keys.names()).toEqual(['Diger', NAME])
    expect(keys.run.get('Diger')?.data).toBe(neighbour)
    expect(keys.run.get(NAME)?.data).toBe(`${SPACED} --hidden`)
  })

  it('a failing reg.exe does not keep the setting from being applied', () => {
    const keys = new FakeKeys({ 'com.ornek.yakala': `${EXE} --hidden` })
    const warnings: string[] = []
    const reg: RegRunner = () => {
      throw new Error('reg.exe was not found')
    }
    const item = createLoginItem({
      platform: 'win32',
      packaged: true,
      testProfile: false,
      execPath: EXE,
      name: NAME,
      host: electron(keys, EXE, { noList: true }),
      reg,
      log: { info: () => {}, warn: (msg: unknown) => void warnings.push(String(msg)) }
    })
    item.start(true)
    expect(warnings).toEqual(['could not look for older autostart entries'])
    expect(keys.names()).toEqual([NAME, 'com.ornek.yakala'])
  })
})

describe('reading what reg.exe prints', () => {
  it('parseRegQuery: values with spaces in their names, empty data, no sub-keys', () => {
    const text = [
      '',
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
      `    OneDrive    REG_SZ    ${ONEDRIVE}`,
      '    Microsoft Edge Update    REG_SZ    "C:\\Program Files (x86)\\Microsoft\\EdgeUpdate\\MicrosoftEdgeUpdate.exe" /c',
      '    Bos    REG_SZ    ',
      '    Genis    REG_EXPAND_SZ    %LOCALAPPDATA%\\Programs\\yakala\\Yakala.exe',
      '',
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\\AutorunsDisabled',
      ''
    ].join('\r\n')
    expect(parseRegQuery(text)).toEqual([
      { name: 'OneDrive', type: 'REG_SZ', data: ONEDRIVE },
      { name: 'Microsoft Edge Update', type: 'REG_SZ', data: '"C:\\Program Files (x86)\\Microsoft\\EdgeUpdate\\MicrosoftEdgeUpdate.exe" /c' },
      { name: 'Bos', type: 'REG_SZ', data: '' },
      { name: 'Genis', type: 'REG_EXPAND_SZ', data: '%LOCALAPPDATA%\\Programs\\yakala\\Yakala.exe' }
    ])
  })

  it('startsExe: the exe itself, quoted or not, with or without arguments, and nothing else', () => {
    expect(startsExe(`${EXE} --hidden`, EXE)).toBe(true)
    expect(startsExe(`"${EXE}" --hidden`, EXE)).toBe(true)
    expect(startsExe(`  ${EXE.toLowerCase()}  `, EXE)).toBe(true)
    expect(startsExe(`${SPACED} --hidden`, SPACED)).toBe(true)
    expect(startsExe(`${EXE}2 --hidden`, EXE)).toBe(false)
    expect(startsExe(`"${EXE}2" --hidden`, EXE)).toBe(false)
    expect(startsExe(`${OTHER_INSTALL} --hidden`, EXE)).toBe(false)
    expect(startsExe('C:\\Users\\Kullanıcı --hidden', SPACED)).toBe(false)
  })

  it("startsExe, lossy: letters outside ASCII may arrive in the console's code page", () => {
    expect(startsExe(oem(`${SPACED} --hidden`), SPACED, true)).toBe(true)
    expect(startsExe(`${SPACED.replace(/[^\x00-\x7f]/g, '?')} --hidden`, SPACED, true)).toBe(true)
    expect(startsExe(oem(`${SPACED} --hidden`), SPACED)).toBe(false)
    expect(startsExe(oem('C:\\Users\\Kullanıcı Örnek\\AppData\\Local\\Diger\\Diger.exe'), SPACED, true)).toBe(false)
  })

  it('decodeRegOutput: UTF-8 when it is, otherwise byte for byte', () => {
    expect(decodeRegOutput(new TextEncoder().encode('Kullanıcı Örnek'))).toBe('Kullanıcı Örnek')
    expect(decodeRegOutput(Uint8Array.from([0x4b, 0x8d, 0x99, 0x41]))).toBe('K\x8d\x99A')
  })
})
