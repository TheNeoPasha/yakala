/**
 * The last step of a download: the finished file gets the video's name, and the subtitles beside it get it too.
 *
 * Until then nothing has that name (files.ts, newWorkName). What is about to happen is in engineState first, so after a
 * crash in the middle of it the rest is done without the network.
 */
import { rename } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { folderKey, freeBase, sizeOf, stubborn } from './files'

/** The finished file `from`, of `size` bytes, gets the name `name`. */
export interface Made {
  from: string
  name: string
  size: number
}

export interface Naming {
  dir: string
  made: Made
  /** Its files that stay beside the video, and what their names end on: ".tr.srt". */
  besides(): Promise<Array<[path: string, end: string]>>
  /** What the downloads that are running in this folder want to be called. */
  reserved: ReadonlySet<string>
  /** Somebody else's file has the name by now: this is the other one, to be saved before anything is called that. */
  keep(made: Made): Promise<void>
}

export const move = (from: string, to: string): Promise<void> => stubborn(() => rename(from, to))

async function name({ dir, made, besides, reserved, keep }: Naming): Promise<string | undefined> {
  const from = join(dir, made.from)
  const ext = extname(made.name)
  let base = made.name.slice(0, made.name.length - ext.length)
  if ((await sizeOf(from)) === made.size) {
    const free = freeBase(dir, base, reserved)
    if (free !== base) await keep({ ...made, name: `${free}${ext}` })
    base = free
    await move(from, join(dir, `${base}${ext}`))
  } else if ((await sizeOf(join(dir, made.name))) !== made.size) return undefined
  for (const [path, end] of await besides()) {
    const to = join(dir, `${base}${end}`)
    if ((await sizeOf(to)) === undefined) await move(path, to)
  }
  return join(dir, `${base}${ext}`)
}

const turns = new Map<string, Promise<unknown>>()

/** Names are given one after the other in a folder: two videos of one name can be done in the same moment, and a rename replaces. */
export function inTurn<T>(dir: string, act: () => Promise<T>): Promise<T> {
  const key = folderKey(dir)
  const mine = (turns.get(key) ?? Promise.resolve()).then(act)
  const over = mine.then(
    () => {},
    () => {}
  ).then(() => {
    if (turns.get(key) === over) turns.delete(key)
  })
  turns.set(key, over)
  return mine
}

/** The path of the finished file. Undefined: it is not there (any more). */
export const giveName = (o: Naming): Promise<string | undefined> => inTurn(o.dir, () => name(o))
