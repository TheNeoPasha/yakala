/** Version strings of the media binaries. Pure. */

/** `yt-dlp --version` → "2026.10.26" / "2026.11.04.232659" (nightly). */
export function parseYtDlpVersion(out: string): string | undefined {
  const m = /(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)/.exec(out)
  return m?.[1]
}

/** First line of `ffmpeg -version` → "N-128448-g0f3d20ebf6-20261105" / "9.0.1-full_build-www.gyan.dev". */
export function parseFfmpegVersion(out: string): string | undefined {
  const m = /ff(?:mpeg|probe) version (\S+)/i.exec(out)
  return m?.[1]
}

/** `deno --version` → "2.9.8". */
export function parseDenoVersion(out: string): string | undefined {
  return /deno (\d+\.\d+\.\d+)/i.exec(out)?.[1]
}

/** `node --version` → "24.22.2". */
export function parseNodeVersion(out: string): string | undefined {
  return /^v?(\d+\.\d+\.\d+)/m.exec(out.trim())?.[1]
}

/** Compares dotted numeric versions (yt-dlp dates compare correctly this way). */
export function compareVersions(a: string | undefined, b: string | undefined): number {
  if (!a && !b) return 0
  if (!a) return -1
  if (!b) return 1
  const pa = a.split(/[.\-]/).map((x) => Number.parseInt(x, 10))
  const pb = b.split(/[.\-]/).map((x) => Number.parseInt(x, 10))
  const n = Math.max(pa.length, pb.length)
  for (let i = 0; i < n; i++) {
    const x = Number.isFinite(pa[i]) ? pa[i] : 0
    const y = Number.isFinite(pb[i]) ? pb[i] : 0
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

export interface UpdateOutcome {
  updated: boolean
  upToDate: boolean
  version?: string
  channel?: string
  error?: string
}

/**
 * Parses `yt-dlp --update-to …` output, e.g.
 *   "Latest version: stable@2026.10.26 from yt-dlp/yt-dlp"
 *   "yt-dlp is up to date (stable@2026.10.26 from yt-dlp/yt-dlp)"
 *   "Updated yt-dlp to nightly@2026.11.04.232659 from yt-dlp/yt-dlp-nightly-builds"
 *   "ERROR: Unable to write to …; Try running as administrator"
 */
export function parseUpdateOutput(out: string): UpdateOutcome {
  const updated = /Updated yt-dlp to (\w+)@([\d.]+)/i.exec(out)
  if (updated) return { updated: true, upToDate: false, channel: updated[1], version: updated[2] }
  const upToDate = /yt-dlp is up to date \((\w+)@([\d.]+)/i.exec(out)
  if (upToDate) return { updated: false, upToDate: true, channel: upToDate[1], version: upToDate[2] }
  const err = /ERROR:\s*(.+)/.exec(out)
  if (err) return { updated: false, upToDate: false, error: err[1].trim().slice(0, 300) }
  return { updated: false, upToDate: false, error: out.trim() ? out.trim().split(/\r?\n/).pop()?.slice(0, 300) : 'no output' }
}
