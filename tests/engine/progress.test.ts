/** Progress parsing against output captured from real yt-dlp runs (tests/fixtures/ytdlp/progress-*.txt). */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseLine, ProgressTracker, type TrackerUpdate } from '../../src/main/engine/ytdlp/progress'

const FIX = join(__dirname, '..', 'fixtures', 'ytdlp')

function replay(name: string): { updates: TrackerUpdate[]; tracker: ProgressTracker } {
  const tracker = new ProgressTracker()
  const updates: TrackerUpdate[] = []
  for (const raw of readFileSync(join(FIX, `progress-${name}.txt`), 'utf8').split(/\r?\n/)) {
    if (!raw) continue
    const line = raw.slice(4) // "out " / "err "
    const u = tracker.handle(parseLine(line))
    if (u) updates.push(u)
  }
  return { updates, tracker }
}

const monotonic = (xs: number[]): boolean => xs.every((x, i) => i === 0 || x >= xs[i - 1] - 0.0001)

describe('parseLine', () => {
  it('markers', () => {
    expect(parseLine('YKP "251" {"status": "downloading", "downloaded_bytes": 10, "total_bytes": 100}')).toEqual({
      type: 'progress',
      formatId: '251',
      p: { status: 'downloading', downloaded_bytes: 10, total_bytes: 100 }
    })
    expect(parseLine('YKP NA {"status": "finished"}')).toMatchObject({ type: 'progress', formatId: null })
    expect(parseLine('YKPP {"status": "started", "postprocessor": "Merger"}')).toEqual({ type: 'postprocess', status: 'started', pp: 'Merger' })
    expect(parseLine('YKRF []')).toEqual({ type: 'parts', parts: [] })
    expect(parseLine('YKRF NA')).toEqual({ type: 'parts', parts: [] })
    expect(parseLine('YKDONE "C:\\\\V\\\\\\u00c7al\\u0131\\u015fma \\ud83c\\udfac.mkv"')).toEqual({ type: 'done', path: 'C:\\V\\Çalışma 🎬.mkv' })
    expect(parseLine('2: YKP "1" {"status": "downloading"}')).toMatchObject({ type: 'progress', formatId: '1' })
    expect(parseLine('WARNING: something')).toEqual({ type: 'line', line: 'WARNING: something' })
    expect(parseLine('YKP "1" {broken')).toMatchObject({ type: 'line' })
  })
})

describe('tracker on captured output', () => {
  it('YouTube HLS (VP9 Premium) + Opus merge: video then audio, weighted, then merging', () => {
    const { updates, tracker } = replay('youtube-hls-merge')
    const dl = updates.filter((u) => u.status === 'downloading')
    expect(dl.length).toBeGreaterThan(5)
    expect(monotonic(dl.map((u) => u.progress.percent ?? 0))).toBe(true)
    expect(dl[0].progress).toMatchObject({ stage: 'video', partIndex: 1, partCount: 2 })
    expect(dl[dl.length - 1].progress).toMatchObject({ stage: 'audio', partIndex: 2 })
    // the first fragment line claims "total = 712 bytes": the metadata estimate (tbr × duration) must win
    expect(dl[0].progress.percent ?? 0).toBeLessThan(5)
    const merging = updates.find((u) => u.status === 'merging')
    expect(merging?.progress).toMatchObject({ percent: 100, stage: 'merge' })
    expect(updates.some((u) => u.status === 'processing')).toBe(true) // Metadata / EmbedThumbnail
    expect(tracker.finalPath).toBe('C:\\Users\\me\\Downloads\\Yakala\\capture.mkv')
    expect(tracker.info).toMatchObject({ id: 'wXLv8UL0mpA', ext: 'mkv', format_id: '616+251' })
  })

  it('YouTube HTTPS DASH AV1 + Opus: exact totals, speed, ETA', () => {
    const { updates } = replay('youtube-https-merge')
    const dl = updates.filter((u) => u.status === 'downloading')
    expect(monotonic(dl.map((u) => u.progress.percent ?? 0))).toBe(true)
    const total = 16519855 + 846074
    expect(dl[1].progress.totalBytes).toBe(total)
    expect(dl[1].progress.totalApprox).toBeUndefined()
    expect(dl[1].progress.speed).toBeGreaterThan(1_000_000)
    expect(dl[1].progress.eta).toBeGreaterThanOrEqual(0)
    // the video part is ~95 % of the bytes: when it finishes we are at ~95 %, not 50 %
    const videoDone = dl.find((u) => u.progress.partIndex === 2)!
    expect(videoDone.progress.percent).toBeGreaterThan(94)
    const last = updates[updates.length - 1]
    expect(last.progress.percent).toBe(100)
    expect(last.progress.downloadedBytes).toBe(total)
  })

  it('audio extraction: one part, then processing (ExtractAudio)', () => {
    const { updates, tracker } = replay('youtube-audio')
    expect(updates[0].progress).toMatchObject({ stage: 'audio', partCount: 1 })
    expect(updates.some((u) => u.status === 'processing' && u.progress.stage === 'post')).toBe(true)
    expect(updates.some((u) => u.status === 'merging')).toBe(false)
    expect(tracker.finalPath?.endsWith('.opus')).toBe(true)
  })
})

describe('tracker edge cases', () => {
  const feed = (t: ProgressTracker, lines: string[]): TrackerUpdate[] => lines.map((l) => t.handle(parseLine(l))).filter((u): u is TrackerUpdate => !!u)

  it('a before_dl post-processor (SubtitlesConvertor) does not end the download phase', () => {
    const t = new ProgressTracker()
    const ups = feed(t, [
      'YKF {"format_id": "137+140", "ext": "mp4", "duration": 10}',
      'YKRF [{"format_id": "137", "vcodec": "avc1", "acodec": "none", "filesize": 1000}, {"format_id": "140", "vcodec": "none", "acodec": "mp4a", "filesize": 100}]',
      'YKP NA {"status": "finished", "downloaded_bytes": 50, "total_bytes": 50}',
      'YKPP {"status": "started", "postprocessor": "SubtitlesConvertor"}',
      'YKP "137" {"status": "downloading", "downloaded_bytes": 500, "total_bytes": 1000, "speed": 100}'
    ])
    expect(ups).toHaveLength(1)
    expect(ups[0].status).toBe('downloading')
    expect(ups[0].progress.percent).toBeCloseTo((500 / 1100) * 100, 0)
    expect(ups[0].progress.eta).toBe(6) // (1100 - 500) / 100
  })

  it('resume after the merge finished: "<v>+<a>" finished counts as everything done', () => {
    const t = new ProgressTracker()
    const ups = feed(t, [
      'YKRF [{"format_id": "137", "vcodec": "avc1", "acodec": "none", "filesize": 1000}, {"format_id": "140", "vcodec": "none", "acodec": "mp4a", "filesize": 100}]',
      'YKP "137+140" {"status": "finished", "downloaded_bytes": 1100, "total_bytes": 1100}'
    ])
    expect(ups[0].progress.percent).toBe(100)
  })

  it('unknown sizes: fragments drive the fraction, audio rendition assumed ~128 kbps', () => {
    const t = new ProgressTracker()
    const ups = feed(t, [
      'YKF {"format_id": "v+a", "duration": 60}',
      'YKRF [{"format_id": "v", "vcodec": "avc1", "acodec": "none"}, {"format_id": "a", "vcodec": "none"}]',
      'YKP "v" {"status": "downloading", "downloaded_bytes": 1000, "fragment_index": 5, "fragment_count": 10}'
    ])
    expect(ups[0].progress.fragments).toEqual({ done: 5, total: 10 })
    expect(ups[0].progress.percent).toBeGreaterThan(0)
    expect(ups[0].progress.totalApprox).toBe(true)
  })

  it('single-format downloads without YKRF parts still work', () => {
    const t = new ProgressTracker()
    const ups = feed(t, [
      'YKF {"format_id": "18", "ext": "mp4", "filesize_approx": 1000, "vcodec": "avc1", "acodec": "mp4a"}',
      'YKRF []',
      'YKP "18" {"status": "downloading", "downloaded_bytes": 250, "total_bytes": 1000}',
      'YKP "18" {"status": "finished", "downloaded_bytes": 1000, "total_bytes": 1000}',
      'YKDONE "C:\\\\x\\\\a.mp4"'
    ])
    expect(ups.map((u) => u.progress.percent)).toEqual([25, 100])
    expect(ups[0].progress).toMatchObject({ partIndex: 1, partCount: 1, stage: 'video' })
    expect(t.finalPath).toBe('C:\\x\\a.mp4')
  })
})
