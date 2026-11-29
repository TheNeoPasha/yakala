/**
 * Files and folders as Windows sees them: one folder written in different ways, two rows that
 * name one file, and a drive that is not there.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { DownloadItem, DownloadRequest } from '../../src/shared/types'
import { filesToDelete, normalizeDir, pathKey, unavailableDrive } from '../../src/main/core/manager'
import { makeHarness, makeTempDir, removeDir, sleep, waitFor, type Harness } from './fakes'

let base: string
const open: Harness[] = []

beforeAll(async () => {
  base = await makeTempDir('manager-paths')
})

afterEach(async () => {
  for (const h of open.splice(0)) await h.manager.dispose()
})

afterAll(async () => {
  await removeDir(base)
})

async function harness(opts: Parameters<typeof makeHarness>[1] = {}): Promise<Harness> {
  const dir = join(base, randomBytes(3).toString('hex'))
  await mkdir(dir, { recursive: true })
  const h = await makeHarness(dir, opts)
  open.push(h)
  return h
}

const fileReq = (n: number, extra: Partial<DownloadRequest> = {}): DownloadRequest => ({
  url: `https://files.example/f${n}.bin`,
  kind: 'file',
  source: 'app',
  ...extra
})

/** A drive letter this computer does not have (Q: in the hunter's report). */
function missingDrive(): string {
  for (const letter of 'QZYXWVUTSRPONMLKJIHGF') if (!existsSync(`${letter}:\\`)) return `${letter}:`
  throw new Error('every drive letter is in use')
}

describe('one folder, written in different ways', () => {
  it('normalizeDir / pathKey give one spelling', () => {
    expect(normalizeDir('d:/Videolar/./Kurgu/../Kurgu/')).toBe('D:\\Videolar\\Kurgu')
    expect(normalizeDir('D:\\Videolar\\\\Kurgu\\')).toBe('D:\\Videolar\\Kurgu')
    expect(normalizeDir('E:\\')).toBe('E:\\')
    expect(pathKey('d:/videolar/KURGU/şiş.MP4')).toBe(pathKey('D:\\Videolar\\Kurgu\\ŞIŞ.mp4'))
    expect(pathKey('D:\\Videolar\\a.mp4')).not.toBe(pathKey('D:\\Videolar\\b.mp4'))
  })

  it('pathKey keeps apart what NTFS keeps apart: the dotless ı is not I, the dotted İ is not i', async () => {
    // Asked of the disk itself: one file, looked up under other spellings.
    const dir = join(base, 'ntfs-' + randomBytes(3).toString('hex'))
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'Işık İzmir.txt'), 'x')
    const names = ['Işık İzmir.txt', 'IŞıK İZMIR.TXT', 'işık İzmir.txt', 'ışık İzmir.txt', 'IŞIK İZMIR.txt', 'Işık izmir.txt', 'IŞıK İZMİR.txt']
    expect(names.filter((n) => existsSync(join(dir, n)))).toEqual(['Işık İzmir.txt', 'IŞıK İZMIR.TXT', 'işık İzmir.txt'])
    for (const name of names) {
      const same = existsSync(join(dir, name))
      expect(pathKey(join(dir, name)) === pathKey(join(dir, 'Işık İzmir.txt')), name).toBe(same)
    }
  })

  it('is one download: the duplicate guard sees it, and the request keeps one spelling', async () => {
    const h = await harness({ settings: { maxConcurrent: 3 } })
    const folder = join(h.dir, 'Kurgu Klasörü')
    const req = { url: 'https://example.com/watch?v=1', kind: 'media' as const, qualityId: 'h1080', source: 'api' as const }
    const spellings = [
      // The first one creates the download: what is stored must be the one spelling.
      `${folder[0].toLowerCase()}${folder.slice(1).replace(/\\/g, '/')}/./`,
      folder,
      `${folder}\\`,
      folder.replace(/\\/g, '/'),
      join(folder, '.') + '\\.',
      `${folder}\\..\\Kurgu Klasörü`,
      folder.replace('Kurgu Klasörü', 'KURGU KLASÖRÜ'),
      folder[0].toLowerCase() + folder.slice(1)
    ]
    const items = await h.manager.add(spellings.map((outputDir) => ({ ...req, outputDir })))
    expect(new Set(items.map((i) => i.id)).size).toBe(1)
    expect(items[0].request.outputDir).toBe(folder)
    expect(items[0].outputDir).toBe(folder)
    expect(h.engine.last(items[0].id)?.item.outputDir).toBe(folder)
    await sleep(30)
    expect(h.engine.running()).toHaveLength(1)
  })

  it('a request without a folder and one naming the download folder are the same download too', async () => {
    const h = await harness()
    const req = { url: 'https://example.com/watch?v=2', kind: 'media' as const, qualityId: 'best', source: 'app' as const }
    const [a] = await h.manager.add([req])
    const [b] = await h.manager.add([{ ...req, outputDir: `${h.settings.get().downloadDir}\\` }])
    expect(b.id).toBe(a.id)
  })
})

describe('two rows that name one file', () => {
  it('a download finishing at a path an older row names takes the file over; deleting the older row with its file keeps it', async () => {
    const h = await harness()
    const out = h.settings.get().downloadDir
    const file = join(out, 'klip.mp4')
    const [a] = await h.manager.add([fileReq(1)])
    await waitFor(() => h.engine.tasks.length === 1)
    await writeFile(file, 'old')
    h.engine.last(a.id)!.complete(file, 3)
    await waitFor(() => h.manager.get(a.id)?.status === 'completed')
    // The user deletes the file in Explorer; the name is free again.
    await rm(file)
    await h.manager.refreshFiles()
    expect(h.manager.get(a.id)?.fileMissing).toBe(true)
    // The same link again (or any other): the engine picks the freed name. Spelled another way here.
    const [b] = await h.manager.add([fileReq(1)])
    expect(b.id).not.toBe(a.id)
    await waitFor(() => !!h.engine.last(b.id))
    await writeFile(file, 'new')
    h.engine.last(b.id)!.complete(`${out.replace(/\\/g, '/')}/KLIP.mp4`, 3)
    await waitFor(() => h.manager.get(b.id)?.status === 'completed')

    const older = h.manager.get(a.id)!
    expect(older).toMatchObject({ status: 'completed', fileMissing: true })
    expect(older.filePath).toBeUndefined()
    await h.manager.refreshFiles()
    expect(h.manager.get(a.id)?.fileMissing).toBe(true) // never taken back
    expect(h.manager.get(b.id)?.fileMissing).toBeUndefined()

    await h.manager.remove([a.id], { deleteFiles: true })
    expect(await readFile(file, 'utf8')).toBe('new')
    expect(h.manager.get(b.id)?.status).toBe('completed')
    // Deleting the newer row with its file still deletes it.
    await h.manager.remove([b.id], { deleteFiles: true })
    expect(existsSync(file)).toBe(false)
  })

  it('deleting an older row with its file keeps that file while a running download claims it (its .part renamed into place)', async () => {
    const h = await harness()
    const out = h.settings.get().downloadDir
    const file = join(out, 'klip.mp4')
    const [x] = await h.manager.add([fileReq(1)])
    await waitFor(() => !!h.engine.last(x.id))
    await writeFile(file, 'old')
    h.engine.last(x.id)!.complete(file, 3)
    await waitFor(() => h.manager.get(x.id)?.status === 'completed')
    await rm(file)
    await h.manager.refreshFiles()
    expect(h.manager.get(x.id)).toMatchObject({ fileMissing: true, filePath: file })
    // A newer download took the freed name: it announced it and has already renamed its .part into
    // place, but is not marked completed yet.
    const [y] = await h.manager.add([fileReq(2)])
    await waitFor(() => !!h.engine.last(y.id))
    h.engine.last(y.id)!.cb.onMeta({ filePath: file })
    await writeFile(file, 'new')
    await waitFor(() => h.manager.get(y.id)?.filePath === file)
    expect(h.manager.get(y.id)?.status).toBe('downloading')

    await h.manager.remove([x.id], { deleteFiles: true })
    expect(h.manager.get(x.id)).toBeUndefined()
    expect(await readFile(file, 'utf8')).toBe('new')
    h.engine.last(y.id)!.complete(file, 3)
    await waitFor(() => h.manager.get(y.id)?.status === 'completed')
    expect(h.manager.get(y.id)).toMatchObject({ filePath: file })
    expect(h.manager.get(y.id)?.fileMissing).toBeUndefined()
  })

  it('a list saved before this check: the row finished last keeps the file, the others let go of it', async () => {
    const dir = join(base, 'saved-' + randomBytes(3).toString('hex'))
    const out = join(dir, 'Yakala')
    await mkdir(out, { recursive: true })
    const file = join(out, 'klip.mp4')
    await writeFile(file, 'new')
    const mk = (id: string, filePath: string, completedAt: number): DownloadItem => ({
      id,
      kind: 'file',
      status: 'completed',
      request: { url: `https://files.example/${id}`, kind: 'file', source: 'app', qualityId: 'file' },
      title: 'klip.mp4',
      outputDir: out,
      filePath,
      progress: { downloadedBytes: 3, totalBytes: 3, percent: 100 },
      createdAt: completedAt - 10,
      updatedAt: completedAt,
      completedAt
    })
    const storePath = join(dir, 'downloads.json')
    await writeFile(storePath, JSON.stringify({ version: 1, items: [mk('old', file, 1000), mk('new', file.toUpperCase(), 2000), mk('other', join(out, 'başka.mp4'), 1500)] }))
    const h = await makeHarness(dir, { storePath })
    open.push(h)
    expect(h.manager.get('old')).toMatchObject({ fileMissing: true })
    expect(h.manager.get('old')?.filePath).toBeUndefined()
    expect(h.manager.get('new')?.filePath).toBe(file.toUpperCase())
    expect(h.manager.get('new')?.fileMissing).toBeUndefined()
    await h.manager.remove(['old'], { deleteFiles: true })
    expect(await readFile(file, 'utf8')).toBe('new')
  })

  it('filesToDelete: only files no row staying in the list names, inside their folder, once each', () => {
    const dir = 'D:\\Videolar\\İndirilenler'
    const row = (id: string, filePath: string | undefined, status: DownloadItem['status'] = 'completed'): DownloadItem => ({
      id,
      kind: 'file',
      status,
      request: { url: `https://x/${id}`, source: 'app' },
      title: id,
      outputDir: dir,
      filePath,
      progress: { downloadedBytes: 0 },
      createdAt: 1,
      updatedAt: 1
    })
    const items = [
      row('a', `${dir}\\klip.mp4`),
      // The same file as Windows sees it (İ stays İ, i becomes I).
      row('b', 'd:/videolar/İNDIRILENLER/KLIP.MP4'),
      row('c', `${dir}\\başka.mp4`),
      row('d', 'C:\\Windows\\win.ini'),
      row('e', `${dir}\\yarım.mp4`, 'paused'),
      row('f', undefined),
      // A canceled run once announced the name that c's download took later.
      row('g', `${dir}\\başka.mp4`, 'canceled'),
      // h has just renamed its .part into place but is not marked completed yet; i is an older row.
      row('h', `${dir}\\yeni.mp4`, 'downloading'),
      row('i', `${dir}\\yeni.mp4`)
    ]
    expect(filesToDelete(items, ['a'])).toEqual([]) // b still names it
    expect(filesToDelete(items, ['a', 'b'])).toEqual([`${dir}\\klip.mp4`])
    expect(filesToDelete(items, ['c', 'd', 'e', 'f'])).toEqual([`${dir}\\başka.mp4`])
    expect(filesToDelete(items, ['i'])).toEqual([])
  })
})

describe('a drive that is not there', () => {
  it('unavailableDrive names the missing drive, and nothing for one that exists', async () => {
    const drive = missingDrive()
    expect(await unavailableDrive(`${drive}\\Yakala Videoları`)).toBe(drive)
    expect(await unavailableDrive(base)).toBeUndefined()
  })

  it('a download into it says the drive is not available (not a permission problem)', async () => {
    const h = await harness()
    const drive = missingDrive()
    // Paused, so the manager's own folder check (not the engine) reports it.
    const [a] = await h.manager.add([fileReq(7, { outputDir: `${drive}\\Yakala Videoları`, startPaused: true })])
    await waitFor(() => h.manager.get(a.id)?.status === 'failed')
    expect(h.manager.get(a.id)?.error).toMatchObject({ code: 'permission', message: `The drive ${drive} is not available` })
  })
})
