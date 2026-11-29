/**
 * Which file names are media: video, audio, image or subtitle files. Shared by the main process
 * (src/main/engine/filetypes.ts: what a program with the local key may save) and the window (what
 * "Tekrar indir" may keep as a program's download). No Node or DOM imports.
 */

/**
 * Left out on purpose: .ts and .mts (also TypeScript, which build tools load from a project
 * folder), .svg (can carry scripts) and playlists. A name without an extension is no media file either.
 */
export const MEDIA_EXTENSIONS: ReadonlySet<string> = new Set([
  // video
  'mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'wmv', 'flv', 'f4v', 'm2ts', 'mxf', '3gp', '3g2', 'ogv', 'mpg', 'mpeg', 'm2v', 'vob',
  // audio
  'm4a', 'mp3', 'aac', 'opus', 'ogg', 'oga', 'wav', 'flac', 'aif', 'aiff', 'wma', 'weba', 'mka', 'ac3', 'eac3', 'mp2', 'amr',
  // image (thumbnails, image posts)
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'jxl',
  // subtitles
  'srt', 'vtt', 'ass', 'ssa', 'lrc', 'ttml'
])

/**
 * The extension Windows goes by, lower case: the last one of the name (not of a folder), without the
 * trailing dots and spaces Windows drops (`setup.exe.` is `setup.exe`). '' for none, and for a name
 * that only starts with a dot (".mp4"), as path.extname has it.
 */
export function extensionOf(fileName: string): string {
  const name = fileName.replace(/[. ]+$/, '').split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** A video, audio, image or subtitle file, by the extension Windows goes by. */
export function isMediaFileName(fileName: string): boolean {
  return MEDIA_EXTENSIONS.has(extensionOf(fileName))
}
