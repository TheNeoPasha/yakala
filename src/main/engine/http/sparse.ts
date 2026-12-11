/**
 * Sparse .part files (NTFS). Connections write at far offsets from the first second on, and Windows
 * fills an ordinary file with zeros from its written end up to each of them: a 4 GiB file over eight
 * connections cost 3.5 GiB of extra writes, during which the file system calls and DNS lookups of the
 * whole app wait (they share four threads). A sparse file needs none of that.
 * Node cannot set the flag; Windows' own fsutil can, without administrator rights. Best effort: FAT,
 * exFAT and most network drives have no sparse files, and then everything works as before.
 */
import { execFile } from 'node:child_process'
import { system32 } from '../../util/system32'

/** The switch for all of it: false, and every .part is an ordinary file again (one begun as a sparse file still ends as an ordinary one). */
export const SPARSE_PARTS: boolean = true

function run(args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(system32('fsutil.exe'), args, { windowsHide: true, timeout: 5000 }, (err) => resolve(!err))
  })
}

/** Before the file gets its size. False: not possible here. */
export function markSparse(path: string): Promise<boolean> {
  // A network path: the server's file system decides, and asking can take long.
  if (process.platform !== 'win32' || /^[\\/]{2}/.test(path)) return Promise.resolve(false)
  return run(['sparse', 'setflag', path])
}

/**
 * On a file that is complete: nothing has to be written then (with holes it would mean gigabytes of
 * zeros, so never on a paused part). Windows mounts no sparse .vhd/.vhdx, so it is cleared for every file.
 */
export function clearSparse(path: string): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false)
  return run(['sparse', 'setflag', path, '0'])
}
