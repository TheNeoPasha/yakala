/**
 * Everything of a piece, or of a file that comes in one go, has been fetched, and it has not got its name yet: it was stopped just
 * then, or another program had the file open, so that Windows refused the new name ("Unable to rename file"). Nothing is left to be
 * fetched. yt-dlp asks for what comes after the last byte all the same, and a server of files answers that with HTTP 416; then it
 * asks "without the range", but with the same headers (networking/common.py keeps them by reference), and gets 416 again.
 *
 * YAKALA_TIMES=n: so many videos are stopped at random moments, with 8 connections and with 4 (4).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { begin, called, Chance, difference, end, openLab, PIECES, SEED, silence, sizeIn, until, wait, type Lab, type Running, type Video } from './helpers/hands'
import { Other } from './helpers/hands-shell'
import { haveBinaries } from './helpers/media'

const TIMES = Number(process.env.YAKALA_TIMES) || 4
const AT_ONCE = Number(process.env.YAKALA_AT_ONCE) || 4

describe.skipIf(!haveBinaries()).concurrent(`all of it is there, only not its name (real yt-dlp, seed ${SEED})`, () => {
  let lab: Lab
  const other = new Other()
  beforeAll(async () => {
    lab = await openLab('hands-all-there')
  }, 120_000)
  afterAll(async () => {
    await other.close()
    await lab?.close()
  })

  /** A file's pieces: how it is called in the folder, and its data. */
  const PIECES_OF: Record<string, (n: number) => Buffer> = {
    'parca.mp4': (n) => lab.media.ts[n - 1],
    'parca.f0.mp4': (n) => lab.media.dash[`0-${n - 1}`]
  }
  const says = (r: Awaited<ReturnType<typeof end>>): string => (r.result ? `finished${r.result.missingPieces ? `, says that ${r.result.missingPieces} pieces are missing` : ''}` : `${r.error?.code}: ${r.error?.message} (${(r.error?.detail ?? '').replace(/\s+/g, ' ').slice(-160)})`)

  it.each([
    ['HLS', 'x.m3u8', 'parca.mp4'],
    ['HLS, with the settings of everybody', 'page-x.m3u8.html', 'parca.mp4'],
    ['DASH, apart', 'av.mpd', 'parca.f0.mp4']
  ])('a piece that was stopped between its last byte and its name: %s', async (_, list, file) => {
    const right = (await end(begin(lab, lab.video({ list })))).result!.filePath
    const v = lab.video({ list, rules: { ms: () => 150 } })
    const run = begin(lab, v, { settings: { connections: 4 } })
    expect(await until(run, () => (sizeIn(v.dir, `${called(run, file)}.part`) ?? 0) > 0 && v.asked.length > 12)).toBe(true)
    silence(v)
    await run.task.pause()
    await end(run)
    // The piece that was on its way, as it is a moment later: with all of its bytes.
    const names = readdirSync(v.dir)
    const its = called(run, file)
    const { n } = (v.item.engineState as { joined: { files: Record<string, { n: number }> } }).joined.files[its]
    let piece = n + 1
    while (names.includes(`${its}.part-Frag${piece}`)) piece++
    writeFileSync(join(v.dir, `${its}.part-Frag${piece}.part`), PIECES_OF[file](piece))
    v.rules.ms = () => 10
    const r = await end(begin(lab, v))
    const is = r.result && (await difference(r.result.filePath, right))
    console.log(`piece ${piece} was there but for its name: ${says(r)}; ${is ?? 'the same video'}; asked for it ${v.asked.filter((a) => a.endsWith(` ${piece}`)).length} times`)
    expect(r.result?.filePath && { is, missing: r.result.missingPieces }).toEqual({ is: undefined, missing: undefined })
  }, 120_000)

  it.each([
    ['HLS', 'page-x.m3u8.html', 'parca.mp4', 4000],
    ['DASH, apart', 'page-av.mpd.html', 'parca.f0.mp4', 4000],
    ['DASH, apart, until yt-dlp gives up', 'page-av.mpd.html', 'parca.f0.mp4', 60_000]
  ])('a piece that another program has open when its last byte comes: %s', async (_, list, file, held) => {
    const right = (await end(begin(lab, lab.video({ list })))).result!.filePath
    // The second half of one piece comes after two seconds: until then the other program has opened it.
    const v = lab.video({ list, rules: { ms: () => 30, half: (_, piece) => (piece === 20 ? 2000 : 5) } })
    const tries: string[] = []
    let r = { ms: 0 } as Awaited<ReturnType<typeof end>>
    for (let i = 0; i < 6 && !r.result; i++) {
      const run = begin(lab, v, { settings: { connections: 4 } })
      const name = (): string => `${called(run, file)}.part-Frag20.part`
      const free = i === 0 && (await until(run, () => readdirSync(v.dir).includes(name()))) && (await other.hold(join(v.dir, name()), 'ReadWrite'))
      if (free) await Promise.race([wait(held), run.task.done.catch(() => {})]).then(free)
      if (i === 0) tries.push(free ? 'it was held' : 'it could not be held')
      r = await end(run)
      tries.push(says(r))
    }
    const is = r.result && (await difference(r.result.filePath, right))
    console.log(`${tries.join(' | ')}; ${is ?? 'the same video'}; asked for it ${v.asked.filter((a) => a.endsWith(' 20')).length} times`)
    expect(tries[0]).toBe('it was held')
    // For some seconds it is waited for.
    if (held < 5000) expect(tries.length).toBe(2)
    expect(r.result?.filePath && { is, missing: r.result.missingPieces }).toEqual({ is: undefined, missing: undefined })
  }, 120_000)

  const part = (run: Running): string => `${called(run, 'parca.mp4')}.part`
  const GO: Array<[string, (v: Video) => Promise<unknown>]> = [
    [
      'it was stopped between the last byte and the name',
      async (v) => {
        const run = begin(lab, v)
        await until(run, () => (sizeIn(v.dir, part(run)) ?? 0) > 100_000)
        silence(v)
        await run.task.pause()
        await end(run)
        writeFileSync(join(v.dir, part(run)), lab.media.whole)
        v.rules.speed = undefined
      }
    ],
    [
      'it is being watched in a player when its last byte comes',
      async (v) => {
        const run = begin(lab, v)
        await until(run, () => (sizeIn(v.dir, part(run)) ?? 0) > 100_000)
        const free = await other.hold(join(v.dir, part(run)), 'ReadWrite')
        const r = await end(run)
        console.log(`with the file open in another program: ${says(r)}; in the folder: ${readdirSync(v.dir).join(', ')}, ${sizeIn(v.dir, part(run))} of ${lab.media.whole.length} bytes`)
        if (free) await free()
      }
    ]
  ]
  it.each(GO)('a file that comes in one go: %s', async (_, go) => {
    const right = (await end(begin(lab, lab.video({ list: 'whole.mp4' })))).result!.filePath
    const v = lab.video({ list: 'whole.mp4', rules: { speed: 6e6 } })
    await go(v)
    const tries: string[] = []
    let r = { ms: 0 } as Awaited<ReturnType<typeof end>>
    for (let i = 0; i < 4 && !r.result; i++) {
      r = await end(begin(lab, v))
      tries.push(says(r))
      await wait(200)
    }
    console.log(`gone on with: ${tries.join(' | ')}; in the folder: ${readdirSync(v.dir).join(', ')}`)
    expect(r.result && (await difference(r.result.filePath, right)), tries.join(' | ')).toBeUndefined()
    expect(r.result, tries.join(' | ')).toBeDefined()
  }, 120_000)

  it.each([
    ['8 connections', 'x.m3u8', 8],
    ['4 connections', 'av.mpd', 4]
  ])('how often a pause leaves such a piece: %s', async (kind, list, connections) => {
    const chance = new Chance(SEED)
    const right = (await end(begin(lab, lab.video({ list })))).result!.filePath
    let stops = 0
    let left = 0
    let begun = 0
    let next = 0
    const wrong: string[] = []
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        while (next++ < TIMES) {
          const v = lab.video({ list, chance })
          // All of it takes about two seconds.
          v.rules.ms = () => (2000 / PIECES) * connections * (0.5 + chance.next())
          const its: number[] = []
          let r = { ms: 0 } as Awaited<ReturnType<typeof end>>
          for (let start = 0; start < 6 && !r.result; start++) {
            if (start >= 4) v.rules.ms = () => 10
            const run = begin(lab, v, { settings: { connections } })
            if (start < 4) {
              const at = chance.next() * 1500
              let t0 = 0
              if (await until(run, () => (t0 ||= v.asked.length ? Date.now() : 0) > 0 && Date.now() - t0 >= at)) {
                await run.task.pause()
                stops++
              }
            }
            r = await end(run)
            for (const name of readdirSync(v.dir)) {
              const m = /^(.+)\.part-Frag(\d+)\.part$/.exec(name)
              const its_ = m && PIECES_OF[m[1].replace(/\.yakala-[\da-f]{6}/, '')]?.(Number(m[2]))
              if (its_) begun++
              if (!its_ || sizeIn(v.dir, name) !== its_.length) continue
              left++
              its.push(Number(m[2]))
            }
          }
          const is = r.result ? ((await difference(r.result.filePath, right)) ?? (r.result.missingPieces && says(r))) : says(r)
          if (its.length) console.log(`${v.id}: ${its.length} pieces without their name (${its.join(', ')}): ${says(r)}; ${is ?? 'the same video'}`)
          if (is) wrong.push(`${v.id}: ${is}`)
        }
      })
    )
    console.log(`${kind}: ${stops} stops, after them ${begun} pieces had begun, and ${left} of those were there but for their names; ${wrong.length} of ${TIMES} videos wrong (seed ${SEED})`)
    expect(wrong).toEqual([])
  }, 60_000 + TIMES * 20_000)
})
