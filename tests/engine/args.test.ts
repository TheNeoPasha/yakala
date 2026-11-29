import { describe, expect, it } from 'vitest'
import type { Settings } from '../../src/shared/types'
import { DEFAULT_SETTINGS } from '../../src/shared/constants'
import { buildCommonArgs, buildDownloadArgs, extendedPath, EXTRACTOR_ARGS, isExtendedPath, outputTemplate, plainPath, resolveFormat, selectorIds, suffixRoom, type DownloadArgsInput } from '../../src/main/engine/ytdlp/args'
import { compatRule, heightRule, withExactIds } from '../../src/main/engine/ytdlp/selectors'

const S = (patch: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, downloadDir: 'C:\\Downloads', ...patch })
const base = (patch: Partial<DownloadArgsInput> = {}): DownloadArgsInput => ({
  url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
  settings: S(),
  outputDir: 'C:\\Users\\me\\Downloads\\Yakala',
  base: 'Me at the zoo',
  ffmpegDir: 'C:\\app\\bin',
  jsRuntimeArgs: ['--js-runtimes', 'deno:C:\\app\\bin\\deno.exe'],
  cacheDir: 'C:\\app\\cache',
  ...patch
})
/** Value following a flag (last occurrence). */
const flag = (args: string[], name: string): string | undefined => {
  const i = args.lastIndexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

describe('common args', () => {
  it('always isolated from user config, no color, UTF-8, ffmpeg + JS runtime, cache dir', () => {
    const a = buildCommonArgs({ ffmpegDir: 'C:\\b', jsRuntimeArgs: ['--js-runtimes', 'deno:C:\\b\\deno.exe'], cacheDir: 'C:\\c' })
    expect(a.slice(0, 7)).toEqual(['--ignore-config', '--no-plugin-dirs', '--color', 'never', '--encoding', 'utf-8', '--no-update'])
    expect(flag(a, '--ffmpeg-location')).toBe('C:\\b')
    expect(flag(a, '--js-runtimes')).toBe('deno:C:\\b\\deno.exe')
    expect(flag(a, '--cache-dir')).toBe('C:\\c')
  })
  it('proxy, cookies, headers', () => {
    const a = buildCommonArgs({ proxy: ' socks5://127.0.0.1:1080 ', cookieFile: 'C:\\t\\c.txt', headers: [['Referer', 'https://page/'], ['User-Agent', 'UA 1.0']] })
    expect(flag(a, '--proxy')).toBe('socks5://127.0.0.1:1080')
    expect(flag(a, '--cookies')).toBe('C:\\t\\c.txt')
    expect(a.filter((_x, i) => a[i - 1] === '--add-headers')).toEqual(['Referer:https://page/', 'User-Agent:UA 1.0'])
  })
  it('extractor arguments (YouTube’s formats as range fragments) and IPv4 only when asked', () => {
    expect(EXTRACTOR_ARGS).toEqual(['youtube:formats=dashy'])
    const a = buildCommonArgs({ extractorArgs: EXTRACTOR_ARGS, forceIpv4: true })
    expect(flag(a, '--extractor-args')).toBe('youtube:formats=dashy')
    expect(a).toContain('--force-ipv4')
    const plain = buildCommonArgs({})
    expect(plain).not.toContain('--extractor-args')
    expect(plain).not.toContain('--force-ipv4')
  })
})

describe('download args: no second extraction, YouTube', () => {
  it('with the probe’s info JSON: --load-info-json <file> instead of -- <url>; the selector still applies', () => {
    const a = buildDownloadArgs(base({ qualityId: 'best', formatSelector: '399+251/bv*+ba/b', infoJson: 'C:\\t\\yk-info-1.json' }))
    expect(flag(a, '--load-info-json')).toBe('C:\\t\\yk-info-1.json')
    expect(a).not.toContain('--')
    expect(a).not.toContain('https://www.youtube.com/watch?v=jNQXAC9IVRw')
    expect(flag(a, '-f')).toBe('399+251/bv*+ba/b')
    expect(a[a.length - 2]).toBe('--load-info-json')
  })

  it('-N: the given count (YouTube: half the setting), else the connections setting, 1 … 32', () => {
    expect(flag(buildDownloadArgs(base({ connections: 4 })), '-N')).toBe('4')
    expect(flag(buildDownloadArgs(base({ settings: S({ connections: 12 }) })), '-N')).toBe('12')
    expect(flag(buildDownloadArgs(base({ connections: 99 })), '-N')).toBe('32')
  })

  it('YouTube: a fragment that cannot be fetched fails the run; never --throttled-rate (checked per request, it re-extracts without end on a slow line)', () => {
    const yt = buildDownloadArgs(base({ youtube: true }))
    expect(yt).toContain('--abort-on-unavailable-fragments')
    const limited = buildDownloadArgs(base({ youtube: true, limitBytesPerSec: 100_000 }))
    expect(limited).toContain('--abort-on-unavailable-fragments')
    const fragments = buildDownloadArgs(base({ youtube: true, connections: 4, extractorArgs: EXTRACTOR_ARGS }))
    const other = buildDownloadArgs(base({ url: 'https://vimeo.com/1' }))
    expect(other).not.toContain('--abort-on-unavailable-fragments')
    for (const a of [yt, limited, fragments, other]) expect(a).not.toContain('--throttled-rate')
  })

  it('no aria2c, no external downloader, never a chunk size above YouTube’s 10 MiB', () => {
    const a = buildDownloadArgs(base({ youtube: true, extractorArgs: EXTRACTOR_ARGS })).join(' ')
    expect(a).not.toMatch(/--downloader|--external-downloader|aria2c|--http-chunk-size/)
  })
})

describe('download args', () => {
  it('best (auto): exact selector, mp4/mkv merge, embeds, retries, progress markers, -- before the URL', () => {
    const a = buildDownloadArgs(base({ qualityId: 'best', formatSelector: '395+251/bv*+ba/b' }))
    expect(flag(a, '-f')).toBe('395+251/bv*+ba/b')
    expect(flag(a, '--merge-output-format')).toBe('mp4/mkv')
    for (const f of ['--embed-metadata', '--embed-chapters', '--no-embed-info-json', '--no-playlist', '--no-mtime', '--windows-filenames', '--continue', '--newline', '--progress']) expect(a).toContain(f)
    expect(a).not.toContain('--embed-thumbnail') // the container (mp4 or mkv) is not known here
    expect(flag(a, '-N')).toBe('8')
    expect(flag(a, '--retries')).toBe('10')
    expect(flag(a, '--fragment-retries')).toBe('10')
    expect(flag(a, '--file-access-retries')).toBe('5')
    expect(a.slice(-2)).toEqual(['--', 'https://www.youtube.com/watch?v=jNQXAC9IVRw'])
    expect(flag(a, '-o')).toBe('C:\\Users\\me\\Downloads\\Yakala\\Me at the zoo.%(ext)s')
    expect(a.some((x) => /^download:YKP /.test(x))).toBe(true)
    expect(a.some((x) => /^after_move:YKDONE /.test(x))).toBe(true)
  })

  it('never re-encodes video', () => {
    for (const qualityId of ['best', 'h1080', 'compat-best', 'audio', 'audio-m4a', 'audio-mp3', 'fmt:137']) {
      for (const container of ['auto', 'mp4', 'mkv'] as const) {
        const a = buildDownloadArgs(base({ qualityId, settings: S({ container }) }))
        expect(a).not.toContain('--recode-video')
        expect(a.join(' ')).not.toMatch(/--postprocessor-args|--ppa|-c:v|libx26[45]/)
      }
    }
  })

  it('container: mkv → merge mkv + remux mkv; mp4 → merge mp4; plan merge overrides auto', () => {
    const mkv = buildDownloadArgs(base({ qualityId: 'best', settings: S({ container: 'mkv' }) }))
    expect(flag(mkv, '--merge-output-format')).toBe('mkv')
    expect(flag(mkv, '--remux-video')).toBe('mkv')
    expect(flag(buildDownloadArgs(base({ qualityId: 'best', settings: S({ container: 'mp4' }) })), '--merge-output-format')).toBe('mp4')
    expect(flag(buildDownloadArgs(base({ qualityId: 'best', plan: { ext: 'mp4', merge: 'mp4' } })), '--merge-output-format')).toBe('mp4')
    expect(flag(buildDownloadArgs(base({ qualityId: 'best', plan: { ext: 'mkv', merge: 'mkv' } })), '--merge-output-format')).toBe('mkv')
  })

  it('compat always produces MP4, even with the mkv setting', () => {
    const a = buildDownloadArgs(base({ qualityId: 'compat-best', settings: S({ container: 'mkv' }) }))
    expect(flag(a, '--merge-output-format')).toBe('mp4')
    expect(a).not.toContain('--remux-video')
    expect(flag(a, '-f')?.startsWith('bv*[vcodec^=avc]+ba[acodec^=mp4a]')).toBe(true)
  })

  it('audio: -x best (copy), mp3 is the only conversion', () => {
    const audio = buildDownloadArgs(base({ qualityId: 'audio' }))
    expect(flag(audio, '-f')).toBe('ba/b')
    expect(flag(audio, '--audio-format')).toBe('best')
    expect(audio).not.toContain('--audio-quality')
    expect(audio).not.toContain('--merge-output-format')
    const m4a = buildDownloadArgs(base({ qualityId: 'audio-m4a' }))
    expect(flag(m4a, '-f')).toBe('ba[acodec^=mp4a]/ba[acodec=aac]/ba/b')
    expect(flag(m4a, '--audio-format')).toBe('best') // never converts a non-AAC fallback
    const mp3 = buildDownloadArgs(base({ qualityId: 'audio-mp3' }))
    expect(flag(mp3, '--audio-format')).toBe('mp3')
    expect(flag(mp3, '--audio-quality')).toBe('320K')
    const exotic = buildDownloadArgs(base({ qualityId: 'audio', plan: { ext: 'mp4', extractAudio: false } }))
    expect(exotic).not.toContain('-x')
  })

  it('height ids map to short-side rules; invalid selectors fall back to the rule', () => {
    const a = buildDownloadArgs(base({ qualityId: 'h720' }))
    // without a probe the rule accepts the whole "720p" rung (up to 1047 lines, like the picker labels)
    expect(flag(a, '-f')?.split('/')[0]).toBe('bv*[width<=1047][aspect_ratio<1]+ba')
    const bad = buildDownloadArgs(base({ qualityId: 'h720', formatSelector: 'bv; del C:\\' }))
    expect(flag(bad, '-f')).toBe(flag(a, '-f'))
    expect(resolveFormat('fmt:137', undefined, 'auto').selector).toBe('137+ba/137')
  })

  it('cover image: audio files and MKV videos only; never into MP4/MOV video, never into unknown containers', () => {
    const has = (p: Partial<DownloadArgsInput>): boolean => buildDownloadArgs(base(p)).includes('--embed-thumbnail')
    expect(has({ qualityId: 'best', plan: { ext: 'webm' } })).toBe(false) // yt-dlp would fail the download
    expect(has({ qualityId: 'best', plan: { ext: 'mkv' } })).toBe(true) // attachment, not a stream
    // In MP4 the cover is an attached_pic video stream that NLEs can import as a second track.
    expect(has({ qualityId: 'best', plan: { ext: 'mp4' } })).toBe(false)
    expect(has({ qualityId: 'h480', plan: { ext: 'mp4', merge: 'mp4' } })).toBe(false)
    expect(has({ qualityId: 'best', plan: { ext: 'mov' } })).toBe(false)
    expect(has({ qualityId: 'best' })).toBe(false) // auto container without a probe: mp4 or mkv
    expect(has({ qualityId: 'best', settings: S({ container: 'mkv' }) })).toBe(true)
    expect(has({ qualityId: 'best', settings: S({ container: 'mp4' }) })).toBe(false)
    expect(has({ qualityId: 'fmt:251' })).toBe(false) // unknown single format
    expect(has({ qualityId: 'audio' })).toBe(true)
    expect(has({ qualityId: 'audio-m4a', plan: { ext: 'm4a' } })).toBe(true) // cover art in audio is fine
    expect(has({ qualityId: 'audio-mp3' })).toBe(true)
    expect(has({ qualityId: 'best', plan: { ext: 'mkv' }, settings: S({ embedThumbnail: false }) })).toBe(false)
    // The most compatible option ("En uyumlu") stays a clean 1 video + 1 audio file.
    expect(has({ qualityId: 'compat-best', plan: { ext: 'mp4' } })).toBe(false)
    expect(has({ qualityId: 'compat-h720' })).toBe(false)
    expect(has({ qualityId: 'compat-best', settings: S({ container: 'mkv' }) })).toBe(false)
  })

  it('metadata / chapters toggles', () => {
    const a = buildDownloadArgs(base({ settings: S({ embedMetadata: true, embedChapters: false }) }))
    expect(a).toContain('--embed-metadata')
    expect(a).toContain('--no-embed-chapters')
    const b = buildDownloadArgs(base({ settings: S({ embedMetadata: false, embedChapters: true }) }))
    expect(b).toContain('--no-embed-metadata')
    expect(b).toContain('--embed-chapters')
  })

  it('the most compatible MP4 ("En uyumlu") never gets a chapter track (it would be a 3rd stream); metadata stays', () => {
    const a = buildDownloadArgs(base({ qualityId: 'compat-best', settings: S({ embedMetadata: true, embedChapters: true }) }))
    expect(a).toContain('--no-embed-chapters')
    expect(a).not.toContain('--embed-chapters')
    expect(a).toContain('--embed-metadata')
    expect(buildDownloadArgs(base({ qualityId: 'compat-h1080', settings: S({ embedChapters: true }) }))).toContain('--no-embed-chapters')
  })

  it('subtitles: embed or keep .srt next to the video; auto captions on request; never for audio', () => {
    const embed = buildDownloadArgs(base({ subtitles: { enabled: true, langs: ['tr', 'en', 'bad lang;'], embed: true, auto: true } }))
    expect(embed).toContain('--write-subs')
    expect(embed).toContain('--write-auto-subs')
    expect(flag(embed, '--sub-langs')).toBe('tr,en')
    expect(embed).toContain('--embed-subs')
    const srt = buildDownloadArgs(base({ subtitles: { enabled: true, langs: ['en'], embed: false, auto: false } }))
    expect(flag(srt, '--convert-subs')).toBe('srt')
    expect(srt).not.toContain('--write-auto-subs')
    expect(buildDownloadArgs(base({ subtitles: { enabled: false, langs: ['en'], embed: true, auto: false } }))).not.toContain('--write-subs')
    expect(buildDownloadArgs(base({ qualityId: 'audio', subtitles: { enabled: true, langs: ['en'], embed: true, auto: false } }))).not.toContain('--write-subs')
  })

  it('embedded subtitles leave no .vtt next to the video (yt-dlp keeps them when --write-subs is given)', () => {
    // Seen for real: "Me at the zoo.en.vtt" stayed next to the MKV/MP4 that already had the track.
    const embed = buildDownloadArgs(base({ subtitles: { enabled: true, langs: ['en'], embed: true, auto: false } }))
    expect(flag(embed, '--compat-options')).toBe('no-keep-subs')
    const srt = buildDownloadArgs(base({ subtitles: { enabled: true, langs: ['en'], embed: false, auto: false } }))
    expect(srt).not.toContain('--compat-options') // the .srt files are what the user asked for
  })

  it('a subtitle that cannot be fetched (YouTube 429 on timedtext) does not fail the video', () => {
    // Seen for real: "ERROR: Unable to download video subtitles for 'tr': HTTP Error 429" aborted the download.
    const withSubs = buildDownloadArgs(base({ subtitles: { enabled: true, langs: ['tr', 'en'], embed: true, auto: true } }))
    expect(withSubs).toContain('--ignore-errors') // turns only that failure into a warning; real failures still exit 1
    expect(buildDownloadArgs(base())).not.toContain('--ignore-errors')
    expect(buildDownloadArgs(base({ qualityId: 'audio', subtitles: { enabled: true, langs: ['en'], embed: true, auto: false } }))).not.toContain('--ignore-errors')
  })

  it('speed limit and connections', () => {
    const a = buildDownloadArgs(base({ limitBytesPerSec: 512_000, settings: S({ connections: 40 }) }))
    expect(flag(a, '--limit-rate')).toBe('512000')
    expect(flag(a, '-N')).toBe('32')
    expect(buildDownloadArgs(base())).not.toContain('--limit-rate')
  })

  it('output template escapes % in folder and base (Turkish/emoji kept)', () => {
    expect(outputTemplate('C:\\İndirilenler\\%50 indirim', 'Çalışma %(title)s 🎬')).toBe('C:\\İndirilenler\\%%50 indirim\\Çalışma %%(title)s 🎬.%(ext)s')
    expect(outputTemplate('C:\\Videos\\', 'a')).toBe('C:\\Videos\\a.%(ext)s')
    expect(outputTemplate('/home/me/Videos', 'a')).toBe('/home/me/Videos/a.%(ext)s')
  })

  it('a folder deep enough for yt-dlp’s names to reach 260 characters gets the extended-length form; shorter ones do not', () => {
    const title = 'Çok uzun bir video başlığı – İstanbul’un' // 40 characters: what files.ts keeps at least
    const deep = `D:\\Kurgu\\${'Müşteri İşleri 2026\\'.repeat(9)}Son` // 192 characters
    const youtube = ['137', '251-drc']
    expect(outputTemplate(deep, title, youtube)).toBe(`\\\\?\\${deep}\\${title}.%(ext)s`)
    // The boundary, with YouTube's ids: the longest name, "<title>.f251-drc.webm.part-Frag123456.part",
    // still fits in 259 characters after a 183-character folder, not after 184.
    expect(`${deep.slice(0, 183)}\\${title}.f251-drc.webm.part-Frag123456.part`).toHaveLength(259)
    expect(outputTemplate(deep.slice(0, 183), title, youtube)).toBe(`${deep.slice(0, 183)}\\${title}.%(ext)s`)
    expect(outputTemplate(deep.slice(0, 184), title, youtube)).toBe(`\\\\?\\${deep.slice(0, 184)}\\${title}.%(ext)s`)
    // Spelled with forward slashes or a trailing separator: the prefixed form must be the canonical one.
    expect(outputTemplate(`${deep.replace(/\\/g, '/')}/`, title)).toBe(`\\\\?\\${deep}\\${title}.%(ext)s`)
    // A network folder, and one that already is in that form.
    const share = `\\\\nas\\Kurgu\\${'Müşteri İşleri 2026\\'.repeat(10)}Son`
    expect(outputTemplate(share, title)).toBe(`\\\\?\\UNC\\${share.slice(2)}\\${title}.%(ext)s`)
    expect(outputTemplate(`\\\\?\\${deep}`, title)).toBe(`\\\\?\\${deep}\\${title}.%(ext)s`)
    // A '%' in a deep folder is still escaped.
    expect(outputTemplate(`${deep}\\%50`, title)).toBe(`\\\\?\\${deep}\\%%50\\${title}.%(ext)s`)
  })

  it('long format ids (Vimeo’s) need more room: the boundary moves with the longest id', () => {
    const title = 'Çok uzun bir video başlığı – İstanbul’un'
    const deep = `D:\\Kurgu\\${'Müşteri İşleri 2026\\'.repeat(9)}Son`
    const vimeo = ['akfire_interconnect_quic_sep-video-6f4f6a76', 'akfire_interconnect_quic_sep-audio-1b2c3d4e'] // 43 characters
    expect(`${deep.slice(0, 147)}\\${title}.f${vimeo[0]}.webm.part-Frag123456.part`).toHaveLength(259)
    expect(outputTemplate(deep.slice(0, 147), title, vimeo)).toBe(`${deep.slice(0, 147)}\\${title}.%(ext)s`)
    expect(outputTemplate(deep.slice(0, 148), title, vimeo)).toBe(`\\\\?\\${deep.slice(0, 148)}\\${title}.%(ext)s`)
    // The review's case: a 178-character folder, which 40 characters of room left plain, and yt-dlp failed in.
    expect(isExtendedPath(outputTemplate(deep.slice(0, 178), title, vimeo))).toBe(true)
    // No id known yet (a rule selector): room for an id of 60 characters.
    expect(suffixRoom([])).toBe(suffixRoom(['x'.repeat(60)]))
    expect(outputTemplate(deep.slice(0, 130), title)).toBe(`${deep.slice(0, 130)}\\${title}.%(ext)s`)
    expect(isExtendedPath(outputTemplate(deep.slice(0, 131), title))).toBe(true)
    // Asked for (a plain path failed): the extended form even for a short folder.
    expect(outputTemplate('C:\\Videos', 'a', [], true)).toBe('\\\\?\\C:\\Videos\\a.%(ext)s')
  })

  it('the ids a selector names: the picker’s exact ids, none for a rule', () => {
    expect(selectorIds('616+251-drc/bv*+ba/b')).toEqual(['616', '251-drc'])
    expect(selectorIds(withExactIds(['dash-akfire_interconnect_quic_sep-video-6f4f6a76', 'hls-audio-128000-Audio'], 'bv*+ba/b'))).toEqual(['dash-akfire_interconnect_quic_sep-video-6f4f6a76', 'hls-audio-128000-Audio'])
    expect(selectorIds(resolveFormat('fmt:137', undefined, 'auto').selector)).toEqual(['137'])
    for (const rule of ['bv*+ba/b', heightRule(1080), heightRule(720, 'mp4'), compatRule(), compatRule(480), 'ba[acodec^=mp4a]/ba[acodec=aac]/ba/b', 'bestvideo.2+bestaudio/best', 'mergeall', 'bv*[format_id!*=a/b+c]+ba'])
      expect(selectorIds(rule), rule).toEqual([])
  })

  it('the -o template is sized from the selector’s ids and the ids an earlier run reported', () => {
    const title = 'Çok uzun bir video başlığı – İstanbul’un'
    const dir = `D:\\Kurgu\\${'Müşteri İşleri 2026\\'.repeat(9)}Son`.slice(0, 160)
    const out = (patch: Partial<DownloadArgsInput>): string => flag(buildDownloadArgs(base({ outputDir: dir, base: title, ...patch })), '-o') ?? ''
    const vimeo = 'akfire_interconnect_quic_sep-video-6f4f6a76+akfire_interconnect_quic_sep-audio-1b2c3d4e/bv*+ba/b'
    expect(out({ qualityId: 'best', formatSelector: '137+251/bv*+ba/b' })).toBe(`${dir}\\${title}.%(ext)s`)
    expect(isExtendedPath(out({ qualityId: 'best', formatSelector: vimeo }))).toBe(true)
    // A selector of other (short) ids, but yt-dlp reported long ones in the run before.
    expect(isExtendedPath(out({ qualityId: 'best', formatSelector: '137+251/bv*+ba/b', formatIds: ['akfire_interconnect_quic_sep-video-6f4f6a76'] }))).toBe(true)
    expect(isExtendedPath(out({ qualityId: 'best', formatSelector: '137+251/bv*+ba/b', extendedPaths: true }))).toBe(true)
    // The default folder and an ordinary title: unchanged, whatever the selector.
    for (const formatSelector of [undefined, '137+251/bv*+ba/b', vimeo])
      expect(flag(buildDownloadArgs(base({ qualityId: 'best', formatSelector })), '-o')).toBe('C:\\Users\\me\\Downloads\\Yakala\\Me at the zoo.%(ext)s')
  })

  it('paths reported in the extended-length form get their ordinary spelling back', () => {
    expect(plainPath('\\\\?\\D:\\Kurgu\\Klip.mp4')).toBe('D:\\Kurgu\\Klip.mp4')
    expect(plainPath('\\\\?\\UNC\\nas\\Kurgu\\Klip.mp4')).toBe('\\\\nas\\Kurgu\\Klip.mp4')
    expect(plainPath('D:\\Kurgu\\Klip.mp4')).toBe('D:\\Kurgu\\Klip.mp4')
    expect(plainPath('\\\\nas\\Kurgu\\Klip.mp4')).toBe('\\\\nas\\Kurgu\\Klip.mp4')
    expect(extendedPath('D:/Kurgu/./a/../Klip')).toBe('\\\\?\\D:\\Kurgu\\Klip')
    expect(extendedPath('/home/me')).toBe('/home/me')
    expect(extendedPath('\\\\.\\pipe\\x')).toBe('\\\\.\\pipe\\x')
  })
})
