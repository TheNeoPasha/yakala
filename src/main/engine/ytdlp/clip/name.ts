/** File names of a part: "Title (1.20-1.50)", or "Title - Chapter" when a whole chapter was picked. Pure. */
import { clipTimes } from '../../../../shared/clip'
import type { ClipRange } from '../../../../shared/types'
import { sanitizeFileName } from '../../../util/files'

/** `max`: the characters there is room for, 35 in the deepest folders: a long title and a long chapter share them. */
export function clipFileName(title: string, clip: ClipRange, duration: number | undefined, max: number): string {
  // A colon cannot be in a Windows file name; Turkish clocks write 1.20 anyway.
  const [start, end] = clipTimes(clip, duration, '.')
  // Of a title like "???" nothing is left: the times say more.
  const chapter = /[\p{L}\p{N}]/u.test(clip.chapter ?? '') ? sanitizeFileName(clip.chapter ?? '', Math.min(60, Math.floor(max / 2) - 3)) : ''
  const tail = chapter ? ` - ${chapter}` : ` (${start}${end === undefined ? '' : `-${end}`})`
  return `${sanitizeFileName(title || 'video', Math.max(8, max - tail.length))}${tail}`
}
