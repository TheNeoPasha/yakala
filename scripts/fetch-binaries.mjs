// Installs the engines Yakala ships into resources/bin/ (packaged as <resources>/bin), exactly as
// engines.lock.json pins them:
//   yt-dlp/ (yt-dlp.exe + _internal/)  github.com/yt-dlp/yt-dlp         one-folder build yt-dlp_win.zip
//   ffmpeg.exe, ffprobe.exe, *.dll      github.com/yt-dlp/FFmpeg-Builds  a month-end autobuild (kept upstream)
//   deno.exe                            github.com/denoland/deno
//
//   npm run fetch-bin                          install the lock: files that match are kept, an engine is
//                                              downloaded only when something differs, then verified
//   node scripts/fetch-binaries.mjs --verify   check resources/bin against the lock (exit 1 on any
//                                              difference, any file the lock does not name but
//                                              manifest.json too); no network, writes nothing
//   npm run engines:update                     maintainers: rewrite engines.lock.json from the latest
//                                              releases, then install it (review the lock diff, test, commit)
// Options: --force (download again), --only=yt-dlp,ffmpeg,deno, --dir=<bin folder>, --lock=<lock file>
//
// Every download goes to *.tmp and is checked against the SHA-256 in the lock; every file taken from
// an archive is checked too. There is no path that continues without a matching checksum. Writes
// resources/bin/manifest.json (versions, asset sizes and hashes), which the app reads;
// scripts/collect-licenses.mjs takes the engines from engines.lock.json and checks this file against it.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_BIN_DIR,
  ENGINE_NAMES,
  formatLock,
  installLock,
  LOCK_PATH,
  readLock,
  resolveLatestLock,
  root,
  verifyBin
} from './lib/engines.mjs'

const args = process.argv.slice(2)
const value = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const force = args.includes('--force')
const verifyOnly = args.includes('--verify')
const update = args.includes('--update')
const binDir = value('dir') ? resolve(value('dir')) : DEFAULT_BIN_DIR
const lockPath = value('lock') ? resolve(value('lock')) : LOCK_PATH
const onlyArg = value('only')
const only = onlyArg ? onlyArg.split(',').map((s) => s.trim()).filter(Boolean) : ENGINE_NAMES
for (const name of only) if (!ENGINE_NAMES.includes(name)) throw new Error(`--only: unknown engine ${name}`)

const log = (...a) => console.log('[fetch-bin]', ...a)
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`

function summary() {
  console.log('')
  console.log(`[fetch-bin] ${binDir}`)
  let total = 0
  const sizeOf = (p) => {
    const s = statSync(p)
    if (s.isFile()) return s.size
    return readdirSync(p).reduce((n, f) => n + sizeOf(join(p, f)), 0)
  }
  for (const f of readdirSync(binDir).sort()) {
    const p = join(binDir, f)
    const size = sizeOf(p)
    total += size
    if (/\.(exe|json)$/i.test(f) || statSync(p).isDirectory()) console.log(`  ${(statSync(p).isDirectory() ? `${f}/` : f).padEnd(16)} ${mb(size).padStart(10)}`)
  }
  const dlls = readdirSync(binDir).filter((f) => /\.dll$/i.test(f))
  if (dlls.length) console.log(`  ${(dlls.length + ' DLLs').padEnd(16)} ${mb(dlls.reduce((n, f) => n + statSync(join(binDir, f)).size, 0)).padStart(10)}`)
  console.log(`  ${'total'.padEnd(16)} ${mb(total).padStart(10)}`)
}

async function main() {
  if (verifyOnly) {
    const lock = readLock(lockPath)
    const problems = existsSync(binDir) ? await verifyBin(lock, binDir, only) : ['the folder does not exist']
    if (problems.length) {
      console.error(`[fetch-bin] ${binDir} does not match ${lockPath}:`)
      for (const p of problems) console.error(`  - ${p}`)
      console.error('[fetch-bin] run `npm run fetch-bin` to install the locked engines')
      process.exitCode = 1
      return
    }
    const e = lock.engines
    log(`verified: yt-dlp ${e['yt-dlp'].version}, ffmpeg ${e.ffmpeg.version}, deno ${e.deno.version}; every file matches the lock`)
    return
  }

  let lock
  let archives
  if (update) {
    // Outside resources/bin: the install below clears leftovers there before it uses these archives.
    const work = mkdtempSync(join(tmpdir(), 'yakala-engines-'))
    try {
      log('resolving the latest releases…')
      ;({ lock, archives } = await resolveLatestLock(work, log))
      writeFileSync(lockPath, formatLock(lock))
      const e = lock.engines
      log(`wrote ${lockPath}: yt-dlp ${e['yt-dlp'].version}, ffmpeg ${e.ffmpeg.version} (${e.ffmpeg.buildTag}), deno ${e.deno.version}`)
      mkdirSync(binDir, { recursive: true })
      await installLock(lock, binDir, { only, force, archives, log })
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  } else {
    lock = readLock(lockPath)
    await installLock(lock, binDir, { only, force, log })
  }

  summary()
  const e = lock.engines
  for (const [name, v] of [['yt-dlp', e['yt-dlp'].version], ['ffmpeg', e.ffmpeg.versionLine], ['deno', e.deno.versionLine]]) console.log(`  ${name}: ${v}`)
  if (binDir === DEFAULT_BIN_DIR) {
    // New engine builds need their own licence texts (resources/licenses ships with the installer).
    try {
      execFileSync(process.execPath, [join(root, 'scripts', 'collect-licenses.mjs')], { cwd: root, stdio: 'inherit' })
    } catch {
      console.error('[fetch-bin] licence texts could not be refreshed: after `npm run engines:update` run `npm run sources -- --update` first, then `npm run licenses` before `npm run dist`')
      process.exitCode = 1
    }
  }
}

main().catch((err) => {
  console.error(`[fetch-bin] FAILED: ${err?.message ?? err}`)
  process.exitCode = 1
})
