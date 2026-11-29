/**
 * The zip extractor behind the engine downloads (FFmpeg and deno archives), against hand-made hostile
 * archives: link entries, paths that climb out of the folder, names Windows treats specially, entries
 * that lie about their size. Whatever the archive says, nothing may be written outside the
 * destination, and a refused archive must leave the destination as it was.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { extractSelected } from '../../src/main/engine/binaries/fetcher'
import { unzipFlat, unzipTree } from '../../src/main/engine/binaries/unzip.mjs'
import { ROOT } from './helpers/media'

const TMP = join(ROOT, 'test-output', 'engine-unit-unzip')
afterAll(() => rmSync(TMP, { recursive: true, force: true }))

/* ------------------------------------------------------------------------------------ */
/* A zip writer that can also write what no honest tool would                             */
/* ------------------------------------------------------------------------------------ */

const REG = 0o100644
const LINK = 0o120777
const DIR = 0o040755

interface Spec {
  name: string
  data?: string | Buffer
  /** Unix mode (file type + permissions) stored in the external attributes. Default: a regular file. */
  mode?: number
  /** "Version made by" host: 3 = Unix (default), 0 = MS-DOS/Windows. */
  host?: number
  deflate?: boolean
  /** Sizes written to the headers instead of the real ones. */
  claimUncompressed?: number
  claimCompressed?: number
  /** Extra general purpose bits (1 = encrypted). */
  flags?: number
}

function makeZip(specs: Spec[]): Buffer {
  const files: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const s of specs) {
    const name = Buffer.from(s.name, 'utf8')
    const raw = Buffer.isBuffer(s.data) ? s.data : Buffer.from(s.data ?? '', 'utf8')
    const body = s.deflate ? deflateRawSync(raw) : raw
    const method = s.deflate ? 8 : 0
    const flags = 0x0800 | (s.flags ?? 0) // UTF-8 names
    const sizes = [crc32(raw), s.claimCompressed ?? body.length, s.claimUncompressed ?? raw.length]

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0x21, 12) // 1980-01-01
    sizes.forEach((v, i) => local.writeUInt32LE(v, 14 + i * 4))
    local.writeUInt16LE(name.length, 26)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(((s.host ?? 3) << 8) | 20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0x21, 14)
    sizes.forEach((v, i) => central.writeUInt32LE(v, 16 + i * 4))
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(((s.mode ?? REG) << 16) >>> 0, 38)
    central.writeUInt32LE(offset, 42)

    files.push(local, name, body)
    directory.push(central, name)
    offset += local.length + name.length + body.length
  }
  const cd = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(specs.length, 8)
  end.writeUInt16LE(specs.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...files, cd, end])
}

/* ------------------------------------------------------------------------------------ */
/* One folder per test: the archive, the destination, and a neighbour nothing may touch   */
/* ------------------------------------------------------------------------------------ */

interface Box {
  root: string
  zip: string
  dest: string
  outside: string
}

function box(name: string, specs: Spec[] | Buffer): Box {
  const root = join(TMP, name)
  for (const old of [root, `${root}.released`]) rmSync(old, { recursive: true, force: true })
  const b = { root, zip: join(root, 'archive.zip'), dest: join(root, 'dest'), outside: join(root, 'outside') }
  mkdirSync(b.dest, { recursive: true })
  mkdirSync(b.outside)
  writeFileSync(b.zip, Buffer.isBuffer(specs) ? specs : makeZip(specs))
  return b
}

/** Every path under the box, relative, with `/`. */
const tree = (b: Box): string[] => (readdirSync(b.root, { recursive: true }) as string[]).map((p) => p.replace(/\\/g, '/')).sort()

/**
 * Nothing landed next to the destination, and the archive is no longer held open: Windows refuses
 * to rename a folder while a file in it is open (the handle is closed a moment after the call returns).
 */
async function finish(b: Box): Promise<void> {
  expect(readdirSync(b.outside)).toEqual([])
  expect(tree(b).filter((p) => !p.startsWith('dest/') && !['archive.zip', 'dest', 'outside'].includes(p))).toEqual([])
  const released = `${b.root}.released`
  const rename = (): boolean => {
    try {
      renameSync(b.root, released)
      return true
    } catch {
      return false
    }
  }
  await expect.poll(rename, { timeout: 5_000, message: 'the archive is still open' }).toBe(true)
  rmSync(released, { recursive: true, force: true })
}

const BIN = (rel: string): boolean => /(^|\/)bin\/(ffmpeg\.exe|ffprobe\.exe|deno\.exe|[^/]+\.dll)$/i.test(rel)
const ANY = (): boolean => true

describe('unzipFlat', () => {
  it('writes the wanted files flat, whatever tool made the archive, and ignores the rest', async () => {
    const big = Buffer.from('yakala '.repeat(40_000))
    const b = box('plain', [
      { name: 'pkg/', mode: DIR },
      { name: 'pkg/bin/', mode: DIR },
      { name: 'pkg/bin/ffmpeg.exe', data: 'ffmpeg', mode: 0o100755 },
      { name: 'pkg/bin/avcodec-63.dll', data: big, deflate: true },
      { name: 'pkg/bin/libstdc++-6.dll', data: 'cxx' },
      { name: 'pkg/bin/deno.exe', data: 'deno', host: 0, mode: 0 }, // made on Windows: no Unix mode at all
      { name: 'pkg/bin/ffplay.exe', data: 'not wanted' },
      { name: 'pkg/doc/readme.txt', data: 'not wanted' },
      { name: 'pkg/lib/avcodec.dll', data: 'not in bin/' }
    ])
    const written = await unzipFlat(b.zip, b.dest, BIN)
    expect(written).toEqual(['ffmpeg.exe', 'avcodec-63.dll', 'libstdc++-6.dll', 'deno.exe'])
    expect(readdirSync(b.dest).sort()).toEqual(['avcodec-63.dll', 'deno.exe', 'ffmpeg.exe', 'libstdc++-6.dll'])
    expect(readFileSync(join(b.dest, 'avcodec-63.dll')).equals(big)).toBe(true)
    expect(readFileSync(join(b.dest, 'deno.exe'), 'utf8')).toBe('deno')
    await finish(b)
  })

  it('never overwrites: an existing file with the same name is an error', async () => {
    const b = box('exists', [{ name: 'pkg/bin/ffmpeg.exe', data: 'new' }])
    writeFileSync(join(b.dest, 'ffmpeg.exe'), 'old')
    await expect(unzipFlat(b.zip, b.dest, BIN)).rejects.toThrow(/EEXIST/)
    expect(readFileSync(join(b.dest, 'ffmpeg.exe'), 'utf8')).toBe('old')
    await finish(b)
  })

  it('a link entry cannot redirect the files "inside" it (GHSA-7pqw-9j4j-h8q3, GHSA-jmr9-qjv8-65gv)', async () => {
    const b = box('link-dir', [])
    // pkg/bin is a link to a folder outside; a general-purpose extractor that recreates it would then
    // write pkg/bin/ffmpeg.exe through the link.
    writeFileSync(
      b.zip,
      makeZip([
        { name: 'pkg/bin', mode: LINK, data: b.outside.replace(/\\/g, '/') },
        { name: 'pkg/bin/ffmpeg.exe', data: 'payload' },
        { name: 'pkg/bin/ffprobe.exe', data: 'payload' },
        { name: 'pkg/escape', mode: LINK, data: '../../outside' },
        { name: 'pkg/escape/evil.dll', data: 'payload' }
      ])
    )
    expect(await unzipFlat(b.zip, b.dest, BIN)).toEqual(['ffmpeg.exe', 'ffprobe.exe'])
    // Only two regular files, flat: no link and no folder was made from the archive.
    expect(tree(b).filter((p) => p.startsWith('dest/'))).toEqual(['dest/ffmpeg.exe', 'dest/ffprobe.exe'])
    for (const f of readdirSync(b.dest)) expect(lstatSync(join(b.dest, f)).isFile(), f).toBe(true)
    await finish(b)
  })

  it('refuses a wanted entry that is a link, a folder or a device', async () => {
    const types = { link: LINK, folder: DIR, 'character device': 0o020666, 'block device': 0o060666, pipe: 0o010666, socket: 0o140666 }
    for (const [what, mode] of Object.entries(types)) {
      const b = box(`type-${mode.toString(8)}`, [{ name: 'pkg/bin/ffmpeg.exe', mode, data: '../../outside/target.exe' }])
      await expect(unzipFlat(b.zip, b.dest, BIN), what).rejects.toThrow(/not a regular file in the archive: pkg\/bin\/ffmpeg\.exe/)
      expect(readdirSync(b.dest), what).toEqual([])
      await finish(b)
    }
  })

  it('refuses the whole archive when any path in it climbs out of the folder', async () => {
    const paths = ['../evil.dll', 'pkg/bin/../../../outside/evil.dll', '/bin/evil.dll', 'C:/Windows/bin/evil.dll', 'pkg\\..\\..\\outside\\bin\\evil.dll', '..\\bin\\evil.dll']
    for (const [i, name] of paths.entries()) {
      // Not even a wanted entry: an archive that contains such a path is not trusted at all.
      const b = box(`climb-${i}`, [{ name: 'pkg/bin/ffmpeg.exe', data: 'x' }, { name, data: 'payload' }, { name: 'pkg/bin/ffprobe.exe', data: 'x' }])
      await expect(unzipFlat(b.zip, b.dest, BIN), name).rejects.toThrow(/invalid relative path|absolute path|invalid characters/)
      expect(tree(b).filter((p) => /evil/.test(p)), name).toEqual([])
      await finish(b)
    }
  })

  it('refuses base names that Windows treats specially', async () => {
    const names = ['ffmpeg.exe:evil.dll', 'a b.dll', 'AVCODE~1.DLL', 'x.dll.', 'x.dll ', '.hidden.dll', '-x.dll', 'nul.dll', 'NUL', 'COM1', 'lpt9.exe', 'aux.dll', 'ünï.dll', 'a%b.dll', 'a$b.dll']
    for (const [i, name] of names.entries()) {
      const b = box(`name-${i}`, [{ name: `pkg/bin/${name}`, data: 'x' }])
      await expect(unzipFlat(b.zip, b.dest, ANY), name).rejects.toThrow(/unsafe file name in the archive/)
      expect(readdirSync(b.dest), name).toEqual([])
      await finish(b)
    }
  })

  it('refuses two entries that would be the same file on Windows', async () => {
    const b = box('twice', [{ name: 'a/bin/avutil-61.dll', data: 'one' }, { name: 'b/bin/AVUTIL-61.DLL', data: 'two' }])
    await expect(unzipFlat(b.zip, b.dest, BIN)).rejects.toThrow(/more than one AVUTIL-61\.DLL/)
    await finish(b)
  })

  it('refuses entries that lie about their size, encrypted entries and files that are not zip archives', async () => {
    const data = Buffer.from('0123456789'.repeat(500))
    const cases: Record<string, [Spec[] | Buffer, RegExp]> = {
      'more data than declared': [[{ name: 'pkg/bin/ffmpeg.exe', data, deflate: true, claimUncompressed: data.length - 1 }], /too many bytes in the stream/],
      'less data than declared': [[{ name: 'pkg/bin/ffmpeg.exe', data, deflate: true, claimUncompressed: data.length + 1000 }], /not enough bytes in the stream/],
      'stored with two sizes': [[{ name: 'pkg/bin/ffmpeg.exe', data, claimUncompressed: data.length * 100 }], /size mismatch for stored file/],
      encrypted: [[{ name: 'pkg/bin/ffmpeg.exe', data, deflate: true, flags: 1 }], /encrypted/],
      'not a zip': [Buffer.from('MZ this is an executable, not an archive'.repeat(50)), /end of central directory record signature not found/i]
    }
    for (const [i, [what, [specs, message]]] of Object.entries(cases).entries()) {
      const b = box(`bad-${i}`, specs)
      await expect(unzipFlat(b.zip, b.dest, BIN), what).rejects.toThrow(message)
      await finish(b)
    }
  })
})

describe('unzipTree (yt-dlp’s one-folder build)', () => {
  it('keeps the archive’s folders, names starting with _ included; folder entries make nothing themselves', async () => {
    const b = box('tree-plain', [
      { name: '_internal/', mode: DIR },
      { name: 'yt-dlp.exe', data: 'exe', mode: 0o100755 },
      { name: '_internal/python314.dll', data: Buffer.from('dll '.repeat(5000)), deflate: true },
      { name: '_internal/yt_dlp_ejs/yt/solver/lib.min.js', data: 'js' },
      { name: '_internal/curl_cffi-0.17.0.dist-info/RECORD', data: 'record', host: 0, mode: 0 },
      { name: 'empty-folder/', mode: DIR }
    ])
    const written = await unzipTree(b.zip, b.dest)
    expect(written).toEqual(['yt-dlp.exe', '_internal/python314.dll', '_internal/yt_dlp_ejs/yt/solver/lib.min.js', '_internal/curl_cffi-0.17.0.dist-info/RECORD'])
    expect(tree(b).filter((p) => p.startsWith('dest/')).sort()).toEqual(
      [
        'dest/_internal',
        'dest/_internal/curl_cffi-0.17.0.dist-info',
        'dest/_internal/curl_cffi-0.17.0.dist-info/RECORD',
        'dest/_internal/python314.dll',
        'dest/_internal/yt_dlp_ejs',
        'dest/_internal/yt_dlp_ejs/yt',
        'dest/_internal/yt_dlp_ejs/yt/solver',
        'dest/_internal/yt_dlp_ejs/yt/solver/lib.min.js',
        'dest/yt-dlp.exe'
      ].sort()
    )
    expect(readFileSync(join(b.dest, '_internal', 'yt_dlp_ejs', 'yt', 'solver', 'lib.min.js'), 'utf8')).toBe('js')
    await finish(b)
  })

  it('refuses links, unsafe names anywhere in the path, one file twice, a file where a folder goes', async () => {
    const cases: Array<[string, Spec[], RegExp]> = [
      ['link', [{ name: '_internal/python314.dll', mode: LINK, data: '../../outside/x.dll' }], /not a regular file/],
      ['stream', [{ name: '_internal/python314.dll:evil', data: 'x' }], /unsafe file name/],
      ['device folder', [{ name: 'CON/x.dll', data: 'x' }], /unsafe file name/],
      ['trailing dot', [{ name: '_internal./x.dll', data: 'x' }], /unsafe file name/],
      ['hidden', [{ name: '.git/config', data: 'x' }], /unsafe file name/],
      ['space', [{ name: 'a b/x.dll', data: 'x' }], /unsafe file name/],
      ['8.3', [{ name: 'PROGRA~1/x.dll', data: 'x' }], /unsafe file name/],
      ['case twice', [{ name: '_internal/X.dll', data: '1' }, { name: '_Internal/x.DLL', data: '2' }], /more than one/],
      ['file then folder', [{ name: '_internal', data: 'a file' }, { name: '_internal/x.dll', data: 'x' }], /a file where a folder must go/],
      ['folder then file', [{ name: '_internal/x.dll', data: 'x' }, { name: '_internal', data: 'a file' }], /more than one/]
    ]
    for (const [i, [what, specs, message]] of cases.entries()) {
      const b = box(`tree-bad-${i}`, specs)
      await expect(unzipTree(b.zip, b.dest), what).rejects.toThrow(message)
      await finish(b)
    }
  })

  it('refuses paths that climb out, too deep a tree, too many files, too many bytes', async () => {
    const b1 = box('tree-climb', [{ name: 'yt-dlp.exe', data: 'x' }, { name: '_internal/../../outside/evil.dll', data: 'payload' }])
    await expect(unzipTree(b1.zip, b1.dest)).rejects.toThrow(/invalid relative path/)
    expect(tree(b1).filter((p) => /evil/.test(p))).toEqual([])
    await finish(b1)
    const b2 = box('tree-deep', [{ name: 'a/b/c/d/e/f/g/h/i.dll', data: 'x' }])
    await expect(unzipTree(b2.zip, b2.dest)).rejects.toThrow(/too deep/)
    await finish(b2)
    const b3 = box('tree-many', [{ name: 'a.dll', data: 'x' }, { name: 'b.dll', data: 'x' }, { name: 'c.dll', data: 'x' }])
    await expect(unzipTree(b3.zip, b3.dest, { maxFiles: 2 })).rejects.toThrow(/more than 2 files/)
    await finish(b3)
    const b4 = box('tree-bytes', [{ name: 'a.dll', data: 'x'.repeat(600) }, { name: 'b.dll', data: 'x'.repeat(600) }])
    await expect(unzipTree(b4.zip, b4.dest, { maxBytes: 1000 })).rejects.toThrow(/more than 1000 bytes/)
    await finish(b4)
  })
})

describe('extractSelected', () => {
  it('replaces the files in place, libraries before executables', async () => {
    const b = box('replace', [
      { name: 'pkg/bin/ffmpeg.exe', data: 'new ffmpeg' },
      { name: 'pkg/bin/avcodec-63.dll', data: 'new dll', deflate: true },
      { name: 'pkg/bin/ffprobe.exe', data: 'new ffprobe' },
      { name: 'pkg/bin/avutil-61.dll', data: 'new dll 2' }
    ])
    writeFileSync(join(b.dest, 'ffmpeg.exe'), 'old')
    writeFileSync(join(b.dest, 'yt-dlp.exe'), 'not in the archive')
    expect(await extractSelected(b.zip, b.dest, BIN)).toEqual(['avcodec-63.dll', 'avutil-61.dll', 'ffmpeg.exe', 'ffprobe.exe'])
    expect(readdirSync(b.dest).sort()).toEqual(['avcodec-63.dll', 'avutil-61.dll', 'ffmpeg.exe', 'ffprobe.exe', 'yt-dlp.exe'])
    expect(readFileSync(join(b.dest, 'ffmpeg.exe'), 'utf8')).toBe('new ffmpeg')
    expect(readFileSync(join(b.dest, 'yt-dlp.exe'), 'utf8')).toBe('not in the archive')
    await finish(b)
  })

  it('changes nothing when the archive is refused half-way', async () => {
    const bad: Record<string, Spec> = {
      link: { name: 'pkg/bin/ffprobe.exe', mode: LINK, data: '../../outside/x.exe' },
      climb: { name: '../../outside/evil.dll', data: 'payload' },
      name: { name: 'pkg/bin/ffmpeg.exe:x.dll', data: 'payload' },
      size: { name: 'pkg/bin/ffprobe.exe', data: 'payload'.repeat(100), deflate: true, claimUncompressed: 5 }
    }
    for (const [what, spec] of Object.entries(bad)) {
      const b = box(`refused-${what}`, [{ name: 'pkg/bin/ffmpeg.exe', data: 'new' }, { name: 'pkg/bin/avcodec-63.dll', data: 'new' }, spec])
      writeFileSync(join(b.dest, 'ffmpeg.exe'), 'old')
      writeFileSync(join(b.dest, 'avcodec-63.dll'), 'old')
      await expect(extractSelected(b.zip, b.dest, BIN), what).rejects.toThrow()
      // the old files are untouched, and no scratch folder or temporary file is left
      expect(readdirSync(b.dest).sort(), what).toEqual(['avcodec-63.dll', 'ffmpeg.exe'])
      expect(readFileSync(join(b.dest, 'ffmpeg.exe'), 'utf8'), what).toBe('old')
      expect(readFileSync(join(b.dest, 'avcodec-63.dll'), 'utf8'), what).toBe('old')
      await finish(b)
    }
  })
})

describe('dependencies', () => {
  it('the app does not ship extract-zip, whose handling of link entries unzip.mjs replaces', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(Object.keys(pkg.dependencies)).not.toContain('extract-zip')
    const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, { dev?: boolean }> }
    const shipped = Object.entries(lock.packages).filter(([path, p]) => /(^|\/)node_modules\/extract-zip$/.test(path) && !p.dev)
    expect(shipped.map(([path]) => path)).toEqual([])
  })
})
