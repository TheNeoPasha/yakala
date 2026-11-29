/** Types of unzip.mjs (plain JavaScript, shared with scripts/fetch-binaries.mjs). */

/**
 * Extracts the entries `want` accepts into `destDir` as `destDir/<base name>`: regular files only,
 * flat, never outside `destDir`. Returns the names written; throws on anything unsafe.
 */
export function unzipFlat(zipPath: string, destDir: string, want: (relPath: string) => boolean): Promise<string[]>

/**
 * Extracts the regular files `want` accepts into `destDir`, keeping the archive's folders (never
 * outside `destDir`). Returns the paths written, relative, with `/`; throws on anything unsafe.
 */
export function unzipTree(
  zipPath: string,
  destDir: string,
  opts?: { want?: (relPath: string) => boolean; maxFiles?: number; maxDepth?: number; maxBytes?: number }
): Promise<string[]>
