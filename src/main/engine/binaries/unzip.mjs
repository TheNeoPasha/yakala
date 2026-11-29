/**
 * Zip extraction for the engine downloads (the yt-dlp, FFmpeg and deno archives from GitHub). Plain
 * JavaScript so that scripts/fetch-binaries.mjs runs the very same code; the types are in unzip.d.mts.
 *
 * Deliberately narrow: only the entries the caller asks for, only regular files. unzipFlat writes
 * each under its own base name and creates no folder at all; unzipTree (for yt-dlp's one-folder
 * build) keeps the archive's folders, but every name in a path must be a plain safe one. No link is
 * ever made, so an archive cannot place anything outside the destination. General-purpose
 * extractors that recreate link entries can be led outside it (extract-zip <= 2.0.1:
 * GHSA-jmr9-qjv8-65gv, GHSA-7pqw-9j4j-h8q3), which is why this one does not use them.
 */
import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl'

/**
 * Base names this module creates: letters, digits and `._+-`, starting with a letter or digit and
 * not ending with a dot. That leaves out separators, `:` (NTFS streams), `~` (8.3 short names),
 * spaces and anything Windows would silently rewrite.
 */
const SAFE_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._+-]*[A-Za-z0-9_+-])?$/
/** Windows device names, with or without an extension (CON, NUL.dll, COM1.exe ...). */
const DEVICE_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i

/** File type bits of the Unix mode a zip entry may carry in the upper half of its external attributes. */
const S_IFMT = 0o170000
const S_IFREG = 0o100000

/**
 * Extracts the entries `want` accepts into `destDir` as `destDir/<base name>` and returns the names
 * written. `destDir` should be a new scratch folder: nothing that exists there is overwritten, and
 * after an error it holds whatever was written before the error.
 *
 * Throws on an unsafe or repeated base name, on a wanted entry that is not a regular file (link,
 * folder, device ...) and on whatever yauzl rejects: `..` or absolute paths anywhere in the
 * archive, sizes that do not match the data, encryption, unknown compression methods.
 *
 * @param {string} zipPath
 * @param {string} destDir
 * @param {(relPath: string) => boolean} want  called with the entry's path in the archive (`/` separators)
 * @returns {Promise<string[]>}
 */
export async function unzipFlat(zipPath, destDir, want) {
  await mkdir(destDir, { recursive: true })
  const zip = await yauzl.openPromise(zipPath, { lazyEntries: true, autoClose: false })
  const written = []
  const seen = new Set()
  try {
    for await (const entry of zip.eachEntry()) {
      const rel = entry.fileName
      if (rel.endsWith('/') || !want(rel)) continue
      const name = rel.slice(rel.lastIndexOf('/') + 1)
      if (!SAFE_NAME.test(name) || DEVICE_NAME.test(name)) throw new Error(`unsafe file name in the archive: ${rel}`)
      const type = (entry.externalFileAttributes >>> 16) & S_IFMT
      if (type !== 0 && type !== S_IFREG) throw new Error(`not a regular file in the archive: ${rel}`)
      // Windows file names are case-insensitive: bin/X.dll and lib/x.dll would be the same file.
      const key = name.toLowerCase()
      if (seen.has(key)) throw new Error(`the archive has more than one ${name}: ${rel}`)
      seen.add(key)
      const source = await zip.openReadStreamPromise(entry)
      // 'wx': create the file, never write into something that already has that name.
      await pipeline(source, createWriteStream(join(destDir, name), { flags: 'wx' }))
      written.push(name)
    }
    return written
  } finally {
    zip.close()
  }
}

/**
 * A folder or file name inside a kept tree (yt-dlp's one-folder build: `_internal/_ssl.pyd`,
 * `curl_cffi-0.17.0.dist-info/RECORD` ...): SAFE_NAME, except that it may start with an underscore.
 */
const TREE_NAME = /^[A-Za-z0-9_](?:[A-Za-z0-9._+-]*[A-Za-z0-9_+-])?$/

/**
 * Extracts the regular files `want` accepts into `destDir`, keeping the archive's folders below it
 * (for programs that need their tree, such as yt-dlp's one-folder build). `destDir` should be a new
 * scratch folder; nothing that exists there is overwritten. Returns the paths written, relative to
 * `destDir` with `/` separators.
 *
 * Every component of a wanted path must be a TREE_NAME and no Windows device name; links, folders
 * named as files, two paths that are one on Windows (case), a file where a folder must go, more than
 * `maxFiles` files, `maxDepth` levels or `maxBytes` bytes are refused, and so is whatever yauzl
 * rejects (`..`, absolute paths, sizes that do not match the data ...). Folders are only made for the
 * files in them, never from an archive's folder entries.
 *
 * @param {string} zipPath
 * @param {string} destDir
 * @param {{ want?: (relPath: string) => boolean, maxFiles?: number, maxDepth?: number, maxBytes?: number }} [opts]
 * @returns {Promise<string[]>}
 */
export async function unzipTree(zipPath, destDir, opts = {}) {
  const want = opts.want ?? (() => true)
  const maxFiles = opts.maxFiles ?? 2000
  const maxDepth = opts.maxDepth ?? 8
  const maxBytes = opts.maxBytes ?? 1024 ** 3
  await mkdir(destDir, { recursive: true })
  const zip = await yauzl.openPromise(zipPath, { lazyEntries: true, autoClose: false })
  const written = []
  const files = new Set()
  const folders = new Set()
  let bytes = 0
  try {
    for await (const entry of zip.eachEntry()) {
      const rel = entry.fileName
      if (rel.endsWith('/') || !want(rel)) continue
      const parts = rel.split('/')
      if (parts.length > maxDepth) throw new Error(`too deep a path in the archive: ${rel}`)
      for (const part of parts) if (!TREE_NAME.test(part) || DEVICE_NAME.test(part)) throw new Error(`unsafe file name in the archive: ${rel}`)
      const type = (entry.externalFileAttributes >>> 16) & S_IFMT
      if (type !== 0 && type !== S_IFREG) throw new Error(`not a regular file in the archive: ${rel}`)
      // Windows compares names without case: A/x.dll and a/X.DLL are one file, and a file cannot also be a folder.
      const key = rel.toLowerCase()
      if (files.has(key) || folders.has(key)) throw new Error(`the archive has more than one ${rel}`)
      for (let i = 1; i < parts.length; i++) {
        const folder = parts.slice(0, i).join('/').toLowerCase()
        if (files.has(folder)) throw new Error(`the archive has a file where a folder must go: ${rel}`)
        folders.add(folder)
      }
      files.add(key)
      if (files.size > maxFiles) throw new Error(`the archive has more than ${maxFiles} files`)
      bytes += entry.uncompressedSize
      if (bytes > maxBytes) throw new Error(`the archive unpacks to more than ${maxBytes} bytes`)
      const target = join(destDir, ...parts)
      await mkdir(dirname(target), { recursive: true })
      const source = await zip.openReadStreamPromise(entry)
      await pipeline(source, createWriteStream(target, { flags: 'wx' }))
      written.push(rel)
    }
    return written
  } finally {
    zip.close()
  }
}
