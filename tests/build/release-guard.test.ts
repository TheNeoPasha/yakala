/**
 * Release guards and the installer's own NSIS additions.
 *
 * A release says where Yakala's source is: the uninstall entry links to package.json's homepage, and
 * the licence notes and KURULUM.txt give the address. scripts/dist.mjs refuses a release while that
 * address still has the OWNER placeholder (a local test build may have it and then carries no links),
 * and scripts/make-packages.mjs never packs one. Both scripts run here as copies in a temporary
 * folder, with every program they start replaced by a stand-in: nothing is built or packed.
 *
 * A release also needs an update key (update-keys.json): an installer without one can never update itself.
 *
 * build/installer.nsh removes the copy of the installer that electron-builder keeps for
 * electron-updater, and on a real uninstall what Yakala writes itself while it runs. The NSIS code
 * is checked as text: running it would need the real registry.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { RUN_KEY, STARTUP_APPROVED_KEY } from '../../src/main/core/login-item'
import { PROTOCOL } from '../../src/shared/constants'

const root = resolve(__dirname, '..', '..')
const read = (...p: string[]): string => readFileSync(join(root, ...p), 'utf8')
/** Built in pieces, so that putting the real address in place of the placeholder never reaches it. */
const PLACEHOLDER = ['https://github.com', 'OWNER', 'yakala'].join('/')
const REAL = 'https://github.com/ornek-hesap/yakala'

const packageFor = (url: string): object => ({
  name: 'yakala',
  version: '1.2.3',
  homepage: `${url}#readme`,
  repository: { type: 'git', url: `git+${url}.git` },
  bugs: { url: `${url}/issues` }
})

const sandboxes: string[] = []
afterAll(() => {
  for (const dir of sandboxes) rmSync(dir, { recursive: true, force: true })
})

/** What update-keys.json says in a project whose maintainer has made the keys. */
const KEYS = '{ "keys": [{ "id": "0123456789abcdef", "use": "release", "publicKey": "" }] }'

function sandbox(url: string, updateKeys: string | null = KEYS): string {
  const dir = mkdtempSync(join(tmpdir(), 'yakala-release-'))
  sandboxes.push(dir)
  put(join(dir, 'package.json'), JSON.stringify(packageFor(url)))
  if (updateKeys !== null) put(join(dir, 'update-keys.json'), updateKeys)
  return dir
}

function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

/** A program that only notes its name and arguments in $CALLS, one JSON line per run. */
const standIn = (name: string, esm: boolean): string =>
  `${esm ? "import { appendFileSync } from 'node:fs'" : "const { appendFileSync } = require('node:fs')"}\n` +
  `appendFileSync(process.env.CALLS, JSON.stringify(['${name}', ...process.argv.slice(2)]) + '\\n')\n`

interface Run {
  status: number | null
  stderr: string
  calls: string[][]
  /** dist/build.json. */
  stamp?: unknown
}

function runDist(url: string, args: string[], updateKeys?: string | null, prepare?: (dir: string) => void): Run {
  const dir = sandbox(url, updateKeys)
  put(join(dir, 'scripts', 'dist.mjs'), read('scripts', 'dist.mjs'))
  put(join(dir, 'scripts', 'lib', 'source-archive.mjs'), read('scripts', 'lib', 'source-archive.mjs'))
  put(join(dir, 'scripts', 'fetch-binaries.mjs'), standIn('fetch-binaries', true))
  put(join(dir, 'scripts', 'collect-licenses.mjs'), standIn('collect-licenses', true))
  put(join(dir, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), standIn('electron-vite', false))
  put(join(dir, 'node_modules', 'electron-builder', 'cli.js'), standIn('electron-builder', false))
  const calls = join(dir, 'calls.jsonl')
  const stamp = join(dir, 'dist', 'build.json')
  prepare?.(dir)
  const r = spawnSync(process.execPath, [join(dir, 'scripts', 'dist.mjs'), ...args], {
    cwd: dir,
    env: { ...process.env, CALLS: calls },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000
  })
  const lines = existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter(Boolean) : []
  return {
    ...{ status: r.status, stderr: r.stderr, calls: lines.map((l) => JSON.parse(l) as string[]) },
    stamp: existsSync(stamp) ? (JSON.parse(readFileSync(stamp, 'utf8')) as unknown) : undefined
  }
}

/** What electron-builder was given, without the project folder at the end. */
function builderArgs(run: Run): string[] | undefined {
  const call = run.calls.find((c) => c[0] === 'electron-builder')
  return call?.slice(1, call.indexOf('--projectDir'))
}

describe('scripts/dist.mjs', () => {
  it('refuses a release while the address has the placeholder, before it runs anything', () => {
    const run = runDist(PLACEHOLDER, [])
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('[dist] the source address in package.json still has the OWNER placeholder')
    expect(run.stderr).toContain('npm run dist:local')
    expect(run.calls).toEqual([])
  })

  it('--local builds a test installer with the placeholder, and its uninstall entry gets no links', () => {
    const run = runDist(PLACEHOLDER, ['--local'])
    expect(run.status, run.stderr).toBe(0)
    expect(run.calls.map((c) => c[0])).toEqual(['fetch-binaries', 'collect-licenses', 'electron-vite', 'electron-builder'])
    expect(run.calls[0]).toEqual(['fetch-binaries', '--verify'])
    expect(builderArgs(run)).toEqual(['--win', 'nsis', '--publish', 'never', '-c.extraMetadata.homepage=null'])
  })

  it('--dir (the unpacked app, no installer) is not a release either', () => {
    const run = runDist(PLACEHOLDER, ['--dir'])
    expect(run.status, run.stderr).toBe(0)
    expect(builderArgs(run)).toEqual(['--win', '--dir', '--publish', 'never'])
  })

  it('with a real address a release is built as before, and a local build keeps the links', () => {
    for (const args of [[], ['--local']]) {
      const run = runDist(REAL, args)
      expect(run.status, run.stderr).toBe(0)
      expect(builderArgs(run), args.join(' ')).toEqual(['--win', 'nsis', '--publish', 'never'])
    }
  })

  it('a release says which commit it was built from; a build for this computer does not, and an old note goes', () => {
    let head = ''
    const git = (dir: string, ...args: string[]): string => {
      const r = spawnSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.com', ...args], { cwd: dir, encoding: 'utf8', windowsHide: true })
      if (r.status !== 0) throw new Error(r.stderr)
      return r.stdout.trim()
    }
    const checkout = (dir: string): void => {
      put(join(dir, '.gitignore'), 'calls.jsonl\nnode_modules\ndist\n')
      put(join(dir, 'dist', 'build.json'), '{"commit":"old"}')
      git(dir, 'init', '-q')
      git(dir, 'add', '.')
      git(dir, 'commit', '-q', '-m', 'x')
      head = git(dir, 'rev-parse', 'HEAD')
    }
    expect(runDist(REAL, [], undefined, checkout).stamp).toEqual({ version: '1.2.3', commit: head, clean: true })
    const changed = runDist(REAL, [], undefined, (dir) => {
      checkout(dir)
      put(join(dir, 'src', 'new.ts'), '')
    })
    expect(changed.stamp).toEqual({ version: '1.2.3', commit: head, clean: false })
    expect(runDist(REAL, ['--local'], undefined, checkout).stamp).toBeUndefined()
  })

  it('refuses a release without an update key, before it runs anything: nobody could ever update it', () => {
    for (const keys of ['{ "keys": [] }', '{}', 'broken', null]) {
      const run = runDist(REAL, [], keys)
      expect(run.status, String(keys)).toBe(1)
      expect(run.stderr).toContain('npm run update:key')
      expect(run.calls).toEqual([])
    }
  })

  it('a build for this computer needs none, and neither does a fork that says it wants no updates', () => {
    for (const [args, keys] of [
      [['--local'], '{ "keys": [] }'],
      [['--dir'], '{ "keys": [] }'],
      [[], '{ "updates": "off", "keys": [] }']
    ] as [string[], string][]) {
      const run = runDist(REAL, args, keys)
      expect(run.status, run.stderr).toBe(0)
      expect(builderArgs(run)).toBeDefined()
    }
  })

  it("the uninstall entry's links come from homepage only, and electron-builder reads null as none", () => {
    const hint = 'electron-builder changed: check that a local build still writes no links into the uninstall entry'
    const target = read('node_modules', 'app-builder-lib', 'out', 'targets', 'nsis', 'NsisTarget.js')
    expect(target, hint).toContain('const { homepage } = this.packager.info.metadata;')
    for (const name of ['UNINSTALL_URL_HELP', 'UNINSTALL_URL_INFO_ABOUT', 'UNINSTALL_URL_UPDATE_INFO', 'UNINSTALL_URL_README']) {
      expect(target, hint).toMatch(new RegExp(`\\(options\\.uninstallUrl\\w+ \\|\\| homepage, it => \\(defines\\.${name} = it\\)\\)`))
    }
    expect(read('node_modules', 'electron-builder', 'out', 'builder.js'), hint).toContain('coerceTypes(config.extraMetadata);')
    expect(read('electron-builder.yml')).not.toMatch(/uninstallUrl/)
  })

  it('npm run dist:local is that local build', () => {
    const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts
    expect(scripts['dist']).toBe('node scripts/dist.mjs')
    expect(scripts['dist:local']).toBe('node scripts/dist.mjs --local')
  })
})

describe('scripts/make-packages.mjs', () => {
  const script = read('scripts', 'make-packages.mjs')

  /** The copy runs with stand-ins for its own modules: none of their exports may run before the checks. */
  function runPaket(url: string): Run {
    const dir = sandbox(url)
    put(join(dir, 'scripts', 'make-packages.mjs'), script)
    for (const m of script.matchAll(/^import \{([^}]*)\} from '(\.{1,2}\/[^']+)'/gm)) {
      const names = m[1]
        .split(',')
        .map((n) => n.trim().split(/\s+as\s+/)[0])
        .filter(Boolean)
      put(join(dir, 'scripts', m[2]), names.map((n) => `export const ${n} = () => { throw new Error('${n} ran') }`).join('\n') + '\n')
    }
    const r = spawnSync(process.execPath, [join(dir, 'scripts', 'make-packages.mjs')], { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 60_000 })
    return { status: r.status, stderr: r.stderr, calls: [] }
  }

  it('never packs while the address has the placeholder', () => {
    const run = runPaket(PLACEHOLDER)
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('[paket] the source address in package.json still has the OWNER placeholder')
  })

  it('with a real address it goes on to its other checks (here: no installer was built)', () => {
    const run = runPaket(REAL)
    expect(run.status).toBe(1)
    expect(run.stderr).toMatch(/\[paket\] (dist\\Yakala-Setup-1\.2\.3\.exe not found|needs Windows' tar\.exe)/)
    expect(run.stderr).not.toContain('placeholder')
  })

  it('checks the address first, before the licences, the source tree and any download', () => {
    const first = script.indexOf('if (placeholderSource(pkg))')
    expect(first).toBeGreaterThan(-1)
    for (const later of ["fail(`needs Windows' tar.exe", "'collect-licenses.mjs'), '--check'", 'sourceTreeProblem(git, version)', 'await gplSources()']) {
      expect(script.indexOf(later), later).toBeGreaterThan(first)
    }
  })
})

describe('the placeholder check', () => {
  const source = (file: string): string | undefined => /^function placeholderSource\(pkg\) \{\r?\n[\s\S]*?\r?\n\}$/m.exec(read('scripts', file))?.[0]

  it('is the same function in both scripts', () => {
    expect(source('dist.mjs')).toBeDefined()
    expect(source('make-packages.mjs')).toBe(source('dist.mjs'))
  })

  it('finds the placeholder in any of the three fields, in any form, and nothing else', () => {
    const placeholderSource = new Function(`${source('dist.mjs')}\nreturn placeholderSource`)() as (pkg: object) => boolean
    expect(placeholderSource(packageFor(PLACEHOLDER))).toBe(true)
    expect(placeholderSource({ ...packageFor(REAL), homepage: `${PLACEHOLDER}#readme` })).toBe(true)
    expect(placeholderSource({ ...packageFor(REAL), repository: 'git@github.com:OWNER/yakala.git' })).toBe(true)
    expect(placeholderSource({ ...packageFor(REAL), bugs: `${PLACEHOLDER}/issues` })).toBe(true)
    expect(placeholderSource(packageFor(REAL))).toBe(false)
    expect(placeholderSource({ name: 'yakala' })).toBe(false)
    expect(placeholderSource(packageFor('https://github.com/OWNERS-club/yakala'))).toBe(false)
  })
})

describe("the installer's NSIS additions (build/installer.nsh)", () => {
  const nsh = read('build', 'installer.nsh')
  const templates = join('node_modules', 'app-builder-lib', 'templates', 'nsis')
  const hint = 'electron-builder changed: check build/installer.nsh against its NSIS templates again'
  /** The lines of a macro, trimmed, without comments and blank lines. */
  const macro = (name: string): string[] =>
    (new RegExp(`^!macro ${name}\\b.*\\r?\\n([\\s\\S]*?)^!macroend`, 'm').exec(nsh)?.[1] ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))

  it('electron-builder adds it by default and still keeps a copy of the installer for electron-updater', () => {
    expect(read('electron-builder.yml')).toMatch(/^ {2}buildResources: build$/m)
    const target = read('node_modules', 'app-builder-lib', 'out', 'targets', 'nsis', 'NsisTarget.js')
    expect(target, hint).toContain('packager.getResource(this.options.include, "installer.nsh")')
    expect(target, hint).toContain('defines.APP_INSTALLER_STORE_FILE = `${appInfo.updaterCacheDirName}\\\\${builder_util_runtime_1.CURRENT_APP_INSTALLER_FILE_NAME}`;')
    expect(read('node_modules', 'app-builder-lib', 'out', 'appInfo.js'), hint).toContain('return this.sanitizedName.toLowerCase() + "-updater";')
    expect(read(templates, 'include', 'installer.nsh'), hint).toContain('!insertmacro copyFile "$EXEPATH" "$LOCALAPPDATA\\${APP_INSTALLER_STORE_FILE}"')
    const section = read(templates, 'installSection.nsh')
    expect(section.indexOf('!insertmacro installApplicationFiles'), hint).toBeGreaterThan(-1)
    expect(section.indexOf('!insertmacro customInstall'), hint).toBeGreaterThan(section.indexOf('!insertmacro installApplicationFiles'))
  })

  it('customInstall deletes that copy, and its folder when nothing else is in it', () => {
    const name = (JSON.parse(read('package.json')) as { name: string }).name
    expect(nsh).toContain(`!define YAKALA_UPDATER_DIR "$LOCALAPPDATA\\${name}-updater"`)
    expect(macro('customInstall').slice(0, 3)).toEqual(['Delete "$LOCALAPPDATA\\${APP_INSTALLER_STORE_FILE}"', 'RMDir "${YAKALA_UPDATER_DIR}"', 'Push $R0'])
  })

  // Tried with the template's functions and real programs on two drives: without it the old Yakala was gone, and the new one was not there.
  it('the old version is moved away on its own drive, where one that an AI app still runs can be moved', () => {
    // It is the old one's uninstaller that does it, into its own folder in %TEMP%, with the environment that it is started with.
    expect(read(templates, 'uninstaller.nsh'), hint).toContain('Rename "$INSTDIR$R0\\$R2" "$PLUGINSDIR\\old-install$R0\\$R2"')
    expect(read(templates, 'include', 'installUtil.nsh'), hint).toContain(`ExecWait '"$uninstallerFileNameTemp" /S /KEEP_APP_DATA $0 _?=$installationDir' $R0`)
    const init = macro('customInit')
    expect(init.indexOf('!insertmacro yakalaStaysOnDrive')).toBeGreaterThan(init.indexOf('${Loop}'))
    expect(init.indexOf('Pop $R6')).toBeGreaterThan(init.indexOf('!insertmacro yakalaStaysOnDrive'))
    const body = macro('yakalaStaysOnDrive')
    expect(body[0]).toBe('${If} ${FileExists} "$INSTDIR\\${APP_EXECUTABLE_FILENAME}"')
    const at = (line: string): number => body.indexOf(line)
    // Only when a folder cannot be moved there, and the other place can be written to.
    expect(at('Rename "$PLUGINSDIR\\yakala-drive" "$INSTDIR\\yakala-drive"')).toBeGreaterThan(0)
    expect(body[at('Rename "$PLUGINSDIR\\yakala-drive" "$INSTDIR\\yakala-drive"') + 1]).toBe('${If} ${Errors}')
    expect(body.slice(at('${GetParent} "$INSTDIR" $R0'), at('${Else}'))).toEqual([
      '${GetParent} "$INSTDIR" $R0',
      'ClearErrors',
      'GetTempFileName $R1 $R0',
      '${IfNot} ${Errors}',
      'Delete $R1',
      `System::Call 'kernel32::SetEnvironmentVariable(t "TMP", t R0)'`,
      '${EndIf}'
    ])
    expect(new Set(body.join('\n').match(/\$R\d\b/g))).toEqual(new Set(['$R0', '$R1']))
    // Before Yakala is started it is as it was.
    expect(macro('customInstall').slice(2)).toEqual([
      'Push $R0',
      'Push $R1',
      '${GetParent} "$INSTDIR" $R0',
      'ReadEnvStr $R1 TMP',
      '${If} $R1 == $R0',
      `System::Call 'kernel32::SetEnvironmentVariable(t "TMP", t "$TEMP")'`,
      '${EndIf}',
      'Pop $R1',
      'Pop $R0'
    ])
    const section = read(templates, 'installSection.nsh')
    expect(section.lastIndexOf('!insertmacro doStartApp'), hint).toBeGreaterThan(section.indexOf('!insertmacro customInstall'))
  })

  it('customUnInstall runs on a real uninstall only, before the files go', () => {
    const uninstaller = read(templates, 'uninstaller.nsh')
    expect(uninstaller.indexOf('!insertmacro customUnInstall'), hint).toBeGreaterThan(-1)
    expect(uninstaller.indexOf('RMDir /r $INSTDIR'), hint).toBeGreaterThan(uninstaller.indexOf('!insertmacro customUnInstall'))
    // An upgrade runs the old uninstaller with --updated.
    expect(read(templates, 'include', 'installUtil.nsh'), hint).toContain('StrCpy $0 "$0 --updated"')
    const body = macro('customUnInstall')
    expect(body[0]).toBe('${IfNot} ${isUpdated}')
    // That ${IfNot} is closed only by the last line: everything else is inside it.
    let depth = 0
    body.forEach((line, i) => {
      if (/^\$\{If(Not)?\}/.test(line)) depth++
      if (line === '${EndIf}') depth--
      if (i < body.length - 1) expect(depth, line).toBeGreaterThan(0)
    })
    expect(depth).toBe(0)
  })

  it('it removes the autostart values and the yakala:// handler that Yakala writes, from HKCU only', () => {
    expect(nsh).toContain(`!define YAKALA_RUN_KEY "${RUN_KEY.replace(/^HKCU\\/, '')}"`)
    expect(nsh).toContain(`!define YAKALA_APPROVED_KEY "${STARTUP_APPROVED_KEY.replace(/^HKCU\\/, '')}"`)
    expect(nsh).toContain(`!define YAKALA_PROTOCOL_KEY "Software\\Classes\\${PROTOCOL}"`)
    const body = macro('customUnInstall')
    // The values named after this build's app id, whatever they start.
    expect(body).toContain('DeleteRegValue HKCU "${YAKALA_RUN_KEY}" "${APP_ID}"')
    expect(body).toContain('DeleteRegValue HKCU "${YAKALA_APPROVED_KEY}" "${APP_ID}"')
    // Any other Run value, and the handler, only when they start a program in this install folder.
    const at = (line: string): number => body.indexOf(line)
    expect(at('DeleteRegValue HKCU "${YAKALA_RUN_KEY}" $R1')).toBeGreaterThan(at('!insertmacro yakalaStartsInInstDir $R2 $R3'))
    expect(body.filter((l) => l.startsWith('DeleteRegKey'))).toEqual(['DeleteRegKey HKCU "${YAKALA_PROTOCOL_KEY}"'])
    expect(body[at('DeleteRegKey HKCU "${YAKALA_PROTOCOL_KEY}"') - 1]).toBe('${If} $R3 == 1')
    expect(body[at('DeleteRegKey HKCU "${YAKALA_PROTOCOL_KEY}"') - 2]).toBe('!insertmacro yakalaStartsInInstDir $R2 $R3')
    expect(nsh).not.toMatch(/\bHKLM\b|HKEY_LOCAL_MACHINE|SHELL_CONTEXT|RMDir \/r|Delete \/REBOOTOK/)
  })

  it('a value counts as this install only when it starts with the install folder and a backslash', () => {
    expect(macro('yakalaStartsInInstDir')).toEqual([
      'StrCpy ${OUT} ${CMD} 1',
      `\${If} \${OUT} == '"'`,
      'StrCpy ${CMD} ${CMD} "" 1',
      '${EndIf}',
      'StrLen ${OUT} "$INSTDIR\\"',
      'StrCpy ${CMD} ${CMD} ${OUT}',
      '${If} ${CMD} == "$INSTDIR\\"',
      'StrCpy ${OUT} 1',
      '${Else}',
      'StrCpy ${OUT} 0',
      '${EndIf}'
    ])
  })

  it('customInit asks for the room before anything is closed or removed, and asks nothing else', () => {
    const script = read(templates, 'installer.nsi')
    const section = read(templates, 'installSection.nsh')
    // In .onInit, when the install folder is known; everything else comes in the section after it.
    expect(script.indexOf('!insertmacro customInit'), hint).toBeGreaterThan(script.indexOf('!insertmacro initMultiUser'))
    expect(script.indexOf('Section "install"'), hint).toBeGreaterThan(script.indexOf('!insertmacro customInit'))
    expect(section, hint).toContain('!insertmacro CHECK_APP_RUNNING')
    expect(section, hint).toContain('!insertmacro uninstallOldVersion SHELL_CONTEXT')
    expect(read(templates, 'multiUser.nsh'), hint).toContain('!include FileFunc.nsh')
    expect(read('node_modules', 'app-builder-lib', 'out', 'targets', 'nsis', 'NsisTarget.js'), hint).toContain('_UNPACKED_SIZE`')
    const body = macro('customInit')
    // A silent installation says nothing and ends; without an answer from Windows nothing is in the way.
    expect(body.filter((l) => l.startsWith('MessageBox'))).toEqual(['MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION|MB_SETFOREGROUND "$R5" /SD IDCANCEL IDRETRY +3'])
    expect(body.slice(body.findIndex((l) => l.startsWith('MessageBox')) + 1).slice(0, 3)).toEqual(['SetErrorLevel 112', 'Quit', '${Loop}'])
    expect(macro('yakalaLacks')[0]).toBe('StrCpy ${FREE} ""')
    expect(body.join('\n')).not.toMatch(/\b(Delete|RMDir|WriteReg\w+|DeleteReg\w+|Exec\w*|nsExec)\b/)
    const used = new Set([...body, ...macro('yakalaLacks')].join('\n').match(/\$R\d\b/g))
    const pushed = body.filter((l) => l.startsWith('Push ')).map((l) => l.slice(5))
    expect(pushed).toEqual([...used].sort())
    expect(body.filter((l) => l.startsWith('Pop ')).map((l) => l.slice(4))).toEqual([...pushed].reverse())
  })

  it('built-in NSIS commands only: no plug-in but System, no program started, the registers it uses restored', () => {
    expect([...new Set(nsh.match(/\b\w+(?=::\w)/g))]).toEqual(['System', 'kernel32'])
    expect(read(templates, 'include', 'allowOnlyOneInstallerInstance.nsh'), hint).toContain('System::Call')
    expect(nsh).not.toMatch(/^\s*(Exec|ExecWait|ExecShell|ExecShellWait|File|Function|Var|!addplugindir|!system|!execute)\b/m)
    const body = macro('customUnInstall')
    const pushed = body.filter((l) => l.startsWith('Push ')).map((l) => l.slice(5))
    const popped = body.filter((l) => l.startsWith('Pop ')).map((l) => l.slice(4))
    expect(pushed).toEqual(['$R0', '$R1', '$R2', '$R3'])
    expect(popped).toEqual([...pushed].reverse())
    expect(body.join('\n').match(/\$(R?\d)\b/g)?.every((r) => pushed.includes(r))).toBe(true)
  })
})
