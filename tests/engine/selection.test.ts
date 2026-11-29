/**
 * The quality picker vs yt-dlp's REAL format selection, offline: `yt-dlp --load-info-json <fixture>
 * --simulate -f "(sel1),(sel2),…"` runs yt-dlp's own selector on captured site JSON.
 *
 *  1. Every row's rule (the part after the exact ids) selects exactly the formats the row shows —
 *     so the row is honest even when its exact ids are gone at download time.
 *  2. Rule-only presets (playlist downloads, quick downloads: no probe, no exact ids) land in the
 *     rung their label promises — e.g. "240p" on Vimeo's 480×272 file, not the 720p one.
 */
import { describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Settings } from '../../src/shared/types'
import { buildMedia, rungOf } from '../../src/main/engine/ytdlp/qualities'
import { ruleSelector, rungCeiling } from '../../src/main/engine/ytdlp/selectors'
import type { YtInfo } from '../../src/main/engine/ytdlp/types'
import { bundledYtDlp } from './helpers/media'
import { settings } from './helpers/engine'

const pexec = promisify(execFile)
// The one-folder build (resources/bin/yt-dlp/yt-dlp.exe) since 1.0.5; without engines the suite skips.
const YTDLP = bundledYtDlp() ?? ''
const FIX = join(__dirname, '..', 'fixtures', 'ytdlp')
const d = YTDLP ? describe : describe.skip

/** yt-dlp's choice for each selector (format ids joined by '+'), in order. */
async function ytdlpSelect(fixture: string, selectors: string[]): Promise<string[]> {
  const { stdout } = await pexec(
    YTDLP,
    ['--ignore-config', '--no-plugin-dirs', '--no-update', '--load-info-json', join(FIX, `${fixture}.json`), '--simulate', '--print', '%(format_id)s', '-f', selectors.map((s) => `(${s})`).join(',')],
    { windowsHide: true, timeout: 60_000 }
  )
  return stdout.split(/\r?\n/).filter(Boolean)
}

const load = (name: string): YtInfo => JSON.parse(readFileSync(join(FIX, `${name}.json`), 'utf8')) as YtInfo
const S = (patch: Partial<Settings> = {}): Settings => settings(patch)

/** "701+251/bv*+ba/b" → { exact: "701+251", rule: "bv*+ba/b" } */
function split(selector: string): { exact: string; rule: string } {
  const i = selector.indexOf('/')
  return { exact: selector.slice(0, i), rule: selector.slice(i + 1) }
}

const VIDEO_FIXTURES = [
  'youtube-4k-hdr',
  'youtube-short',
  'youtube-zoo',
  'vimeo',
  'vimeo-player-bbb',
  'dailymotion-hls',
  'twitch-clip',
  'ted-subs',
  'streamable-progressive',
  '9gag-webm',
  'soundcloud-audio'
]

d('picker rows = yt-dlp selection (offline, real yt-dlp)', () => {
  for (const container of ['auto', 'mp4'] as const) {
    it.each(VIDEO_FIXTURES)(`%s (${container})`, async (name) => {
      const { info } = buildMedia(load(name), S({ container }))
      const rows = info.qualities.filter((q) => q.formatSelector && q.formatSelector.includes('/'))
      expect(rows.length).toBeGreaterThan(0)
      const parts = rows.map((q) => split(q.formatSelector!))
      const picked = await ytdlpSelect(name, parts.map((p) => p.rule))
      expect(picked.length).toBe(rows.length)
      rows.forEach((q, i) => expect(`${q.id} → ${picked[i]}`).toBe(`${q.id} → ${parts[i].exact}`))
    }, 90_000)
  }
})

d('rule-only presets land in the labelled rung (no probe, no exact ids)', () => {
  const rungOfIds = (json: YtInfo, ids: string): number | undefined => {
    const v = ids
      .split('+')
      .map((id) => json.formats?.find((f) => f.format_id === id))
      .find((f) => f && f.vcodec !== 'none')
    return v ? rungOf(v.width ?? undefined, v.height ?? undefined)?.rung : undefined
  }

  it.each(['youtube-4k-hdr', 'youtube-short', 'vimeo-player-bbb', 'dailymotion-hls', 'ted-subs'])('%s', async (name) => {
    const json = load(name)
    const rungs = new Set(
      (json.formats ?? []).filter((f) => f.vcodec !== 'none' && (f.height || f.width)).map((f) => rungOf(f.width ?? undefined, f.height ?? undefined)?.rung)
    )
    const presets = [2160, 1440, 1080, 720, 480, 360, 240]
    const picked = await ytdlpSelect(
      name,
      presets.map((h) => ruleSelector({ type: 'height', height: h }))
    )
    presets.forEach((h, i) => {
      const got = rungOfIds(json, picked[i])
      // never above the label; exactly the label when the video has that rung
      if (got !== undefined && [...rungs].some((r) => r !== undefined && r <= h)) expect(`${h}: ${got}`).toBe(`${h}: ${rungs.has(h) ? h : Math.max(...[...rungs].filter((r): r is number => !!r && r <= h))}`)
    })
  }, 90_000)

  it('Vimeo BBB: "240p" picks the 480×272 file (the old [height<=240] rule fell through to 1280×720)', async () => {
    const [h240] = await ytdlpSelect('vimeo-player-bbb', [ruleSelector({ type: 'height', height: 240 })])
    expect(h240).toBe('http-240p')
    const [old] = await ytdlpSelect('vimeo-player-bbb', [
      'bv*[width<=240][aspect_ratio<1]+ba/bv*[height<=240][width<=427]+ba/bv*[height<=240]+ba/b[width<=240][aspect_ratio<1]/b[height<=240]/bv*+ba/b'
    ])
    expect(old).toBe('http-720p')
  }, 60_000)

  it('rung ceilings match the labels (floor to the ladder, 3 % tolerance)', () => {
    expect(rungCeiling(240)).toBe(349)
    expect(rungCeiling(720)).toBe(1047)
    expect(rungCeiling(1080)).toBe(1396)
    expect(rungCeiling(4320)).toBe(4320)
    for (const p of [144, 240, 360, 480, 720, 1080, 1440, 2160]) {
      expect(rungOf(undefined, rungCeiling(p))?.rung).toBe(p)
      expect(rungOf(undefined, rungCeiling(p) + 1)?.rung).toBeGreaterThan(p)
    }
  })
})
