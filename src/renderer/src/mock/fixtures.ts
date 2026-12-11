/** Probe results the mock returns for different kinds of URLs. */
import type { AppError, FileInfo, MediaInfo, PlaylistInfo, ProbeResult, QualityOption, RawFormat } from '../../../shared/types'
import { hashString } from '../lib/text'
import { siteNameFromUrl } from '../lib/urls'
import { sceneThumb, type Scene } from './thumbs'

const MB = 1024 * 1024
const GB = 1024 * MB

function err(code: AppError['code'], message: string, detail?: string): ProbeResult {
  return { type: 'error', error: { code, message, detail } }
}

function youtubeFormats(duration: number): RawFormat[] {
  const size = (kbps: number): number => Math.round((kbps * 1000 * duration) / 8)
  const v = (id: string, ext: string, w: number, h: number, fps: number, vcodec: string, kbps: number, extra: Partial<RawFormat> = {}): RawFormat => ({
    id,
    ext,
    width: w,
    height: h,
    fps,
    vcodec,
    acodec: 'none',
    tbr: kbps,
    filesize: size(kbps),
    protocol: 'https',
    hasVideo: true,
    hasAudio: false,
    note: `${h}p${fps > 30 ? fps : ''}`,
    ...extra
  })
  const a = (id: string, ext: string, acodec: string, kbps: number, note: string): RawFormat => ({
    id,
    ext,
    acodec,
    vcodec: 'none',
    tbr: kbps,
    filesize: size(kbps),
    protocol: 'https',
    hasVideo: false,
    hasAudio: true,
    note
  })
  // yt-dlp order: worst → best.
  return [
    a('249', 'webm', 'opus', 52, 'low'),
    a('139', 'm4a', 'mp4a.40.5', 49, 'low'),
    a('250', 'webm', 'opus', 68, 'low'),
    a('140', 'm4a', 'mp4a.40.2', 130, 'medium'),
    a('251', 'webm', 'opus', 158, 'medium'),
    { ...v('18', 'mp4', 640, 360, 30, 'avc1.42001E', 520), acodec: 'mp4a.40.2', hasAudio: true, note: '360p' },
    v('160', 'mp4', 256, 144, 30, 'avc1.4d400c', 98),
    v('133', 'mp4', 426, 240, 30, 'avc1.4d4015', 210),
    v('134', 'mp4', 640, 360, 30, 'avc1.4d401e', 420),
    v('135', 'mp4', 854, 480, 30, 'avc1.4d401f', 780),
    v('397', 'mp4', 854, 480, 30, 'av01.0.04M.08', 560),
    v('298', 'mp4', 1280, 720, 60, 'avc1.4d4020', 2300),
    v('302', 'webm', 1280, 720, 60, 'vp09.00.40.08', 1900),
    v('398', 'mp4', 1280, 720, 60, 'av01.0.08M.08', 1500),
    v('299', 'mp4', 1920, 1080, 60, 'avc1.64002a', 4400),
    v('303', 'webm', 1920, 1080, 60, 'vp09.00.41.08', 3500),
    v('399', 'mp4', 1920, 1080, 60, 'av01.0.09M.08', 2800),
    v('308', 'webm', 2560, 1440, 60, 'vp09.00.50.08', 9600),
    v('400', 'mp4', 2560, 1440, 60, 'av01.0.12M.08', 7400),
    v('315', 'webm', 3840, 2160, 60, 'vp09.00.51.08', 19500),
    v('401', 'mp4', 3840, 2160, 60, 'av01.0.13M.08', 14800),
    v('701', 'mp4', 3840, 2160, 60, 'av01.0.13M.10.0.110.09.16.09.0', 16200, { hdr: true, note: '2160p60 HDR' })
  ]
}

function q(o: Omit<QualityOption, 'lossless'> & { lossless?: boolean }): QualityOption {
  return { lossless: true, ...o }
}

export function youtubeVideo(url: string): MediaInfo {
  const duration = 754
  const sz = (kbps: number): number => Math.round((kbps * 1000 * duration) / 8)
  return {
    url,
    webpageUrl: url,
    id: 'kpd4k60hdr',
    title: 'Kapadokya Üzerinde Sıcak Hava Balonları — 4K HDR Drone Çekimi',
    extractor: 'Youtube',
    site: 'YouTube',
    uploader: 'Gökyüzü Günlükleri',
    duration,
    thumbnail: sceneThumb('cappadocia', 7),
    chapters: [
      { start: 0, end: 48, title: 'Giriş' },
      { start: 48, end: 80, title: 'Balonlar şişiriliyor' },
      { start: 80, end: 110, title: 'Kalkış' },
      { start: 110, end: 305, title: 'Vadinin üzerinde' },
      { start: 305, end: 521, title: 'Gün doğumu ve peribacaları: en güzel anlar' },
      { start: 521, end: 754, title: 'İniş ve kapanış' }
    ],
    qualities: [
      q({ id: 'best', kind: 'video', label: '4K60', detail: 'AV1 · Opus · HDR', width: 3840, height: 2160, fps: 60, hdr: true, vcodec: 'av1', acodec: 'opus', ext: 'mkv', filesize: sz(16200 + 158), filesizeApprox: true, recommended: true, formatSelector: '701+251/bv*+ba/b' }),
      q({ id: 'h1440', kind: 'video', label: '1440p60', detail: 'AV1 · Opus', width: 2560, height: 1440, fps: 60, vcodec: 'av1', acodec: 'opus', ext: 'mkv', filesize: sz(7400 + 158), filesizeApprox: true, formatSelector: '400+251/bv*[height<=1440]+ba/b[height<=1440]/bv*+ba/b' }),
      q({ id: 'h1080', kind: 'video', label: '1080p60', detail: 'AV1 · Opus', width: 1920, height: 1080, fps: 60, vcodec: 'av1', acodec: 'opus', ext: 'mkv', filesize: sz(2800 + 158), filesizeApprox: true, formatSelector: '399+251/bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b' }),
      q({ id: 'h720', kind: 'video', label: '720p60', detail: 'AV1 · Opus', width: 1280, height: 720, fps: 60, vcodec: 'av1', acodec: 'opus', ext: 'mkv', filesize: sz(1500 + 158), filesizeApprox: true, formatSelector: '398+251/bv*[height<=720]+ba/b[height<=720]/bv*+ba/b' }),
      q({ id: 'h480', kind: 'video', label: '480p', detail: 'AV1 · Opus', width: 854, height: 480, fps: 30, vcodec: 'av1', acodec: 'opus', ext: 'mkv', filesize: sz(560 + 158), filesizeApprox: true, formatSelector: '397+251/bv*[height<=480]+ba/b[height<=480]/bv*+ba/b' }),
      q({ id: 'compat-best', kind: 'video', label: '1080p60', detail: 'H.264 · AAC', width: 1920, height: 1080, fps: 60, vcodec: 'h264', acodec: 'aac', ext: 'mp4', filesize: sz(4400 + 130), filesizeApprox: true, compatible: true, formatSelector: '299+140/bv*[vcodec^=avc1]+ba[acodec^=mp4a]/b[ext=mp4]' }),
      q({ id: 'audio', kind: 'audio', label: 'Opus', detail: '160 kbps', acodec: 'opus', ext: 'opus', filesize: sz(158), filesizeApprox: true, formatSelector: '251/ba/b' }),
      q({ id: 'audio-m4a', kind: 'audio', label: 'AAC', detail: '128 kbps', acodec: 'aac', ext: 'm4a', filesize: sz(130), filesizeApprox: true, compatible: true, formatSelector: '140/ba[acodec^=mp4a]/ba/b' }),
      q({ id: 'audio-mp3', kind: 'audio', label: 'MP3', detail: '320 kbps', acodec: 'mp3', ext: 'mp3', filesize: sz(320), filesizeApprox: true, lossless: false, formatSelector: 'ba/b' })
    ],
    formats: youtubeFormats(duration),
    subtitles: [
      { lang: 'en', name: 'English', auto: false },
      { lang: 'tr', name: 'Türkçe', auto: false },
      { lang: 'de', name: 'Deutsch', auto: false },
      { lang: 'ja', name: '日本語', auto: false },
      { lang: 'en', auto: true },
      { lang: 'tr', auto: true }
    ]
  }
}

function genericVideo(url: string): MediaInfo {
  const site = siteNameFromUrl(url) || 'web'
  const seed = hashString(url)
  const scenes: Scene[] = ['sailing', 'forest', 'desert', 'aurora', 'mountains']
  const vertical = /instagram|tiktok|reel|shorts/i.test(url)
  const duration = vertical ? 28 : 95 + (seed % 900)
  const sz = (kbps: number): number => Math.round((kbps * 1000 * duration) / 8)
  // A link with "whole" in it: a site that serves one file, so a part may need all of it first.
  const whole = /whole/i.test(url) ? { wholeFirst: true as const } : {}
  return {
    url,
    webpageUrl: url,
    id: `gen${seed % 10_000}`,
    title: vertical ? 'Ege’de gün batımı 🌅 #reels' : `Örnek video · ${site}`,
    extractor: 'Generic',
    site,
    uploader: vertical ? '@gezgin.ruhlar' : undefined,
    duration,
    thumbnail: sceneThumb(vertical ? 'reel' : scenes[seed % scenes.length], seed),
    qualities: [
      q({ id: 'best', kind: 'video', label: '1080p', detail: 'H.264 · AAC', width: vertical ? 1080 : 1920, height: vertical ? 1920 : 1080, fps: 30, vcodec: 'h264', acodec: 'aac', ext: 'mp4', filesize: sz(5200), filesizeApprox: true, compatible: true, recommended: true, ...whole }),
      q({ id: 'h720', kind: 'video', label: '720p', detail: 'H.264 · AAC', width: vertical ? 720 : 1280, height: vertical ? 1280 : 720, fps: 30, vcodec: 'h264', acodec: 'aac', ext: 'mp4', filesize: sz(2600), filesizeApprox: true, compatible: true, ...whole }),
      q({ id: 'h480', kind: 'video', label: '480p', detail: 'H.264 · AAC', ext: 'mp4', vcodec: 'h264', acodec: 'aac', filesize: sz(1100), filesizeApprox: true, compatible: true }),
      q({ id: 'audio', kind: 'audio', label: 'AAC', detail: '128 kbps', acodec: 'aac', ext: 'm4a', filesize: sz(128), filesizeApprox: true }),
      q({ id: 'audio-mp3', kind: 'audio', label: 'MP3', detail: '320 kbps', acodec: 'mp3', ext: 'mp3', filesize: sz(320), filesizeApprox: true, lossless: false })
    ],
    formats: [
      { id: 'hls-480', ext: 'mp4', width: 854, height: 480, fps: 30, vcodec: 'avc1.4d401f', acodec: 'mp4a.40.2', tbr: 1100, protocol: 'm3u8_native', hasVideo: true, hasAudio: true, filesize: sz(1100), filesizeApprox: true },
      { id: 'hls-720', ext: 'mp4', width: 1280, height: 720, fps: 30, vcodec: 'avc1.4d401f', acodec: 'mp4a.40.2', tbr: 2600, protocol: 'm3u8_native', hasVideo: true, hasAudio: true, filesize: sz(2600), filesizeApprox: true },
      { id: 'hls-1080', ext: 'mp4', width: 1920, height: 1080, fps: 30, vcodec: 'avc1.640028', acodec: 'mp4a.40.2', tbr: 5200, protocol: 'm3u8_native', hasVideo: true, hasAudio: true, filesize: sz(5200), filesizeApprox: true }
    ],
    subtitles: []
  }
}

const PLAYLIST_TITLES = [
  'Kaçkar Dağları’nda Yayla Sabahı',
  'Salda Gölü: Türkiye’nin Maldivleri',
  'Uzungöl’de Sisli Bir Gün',
  'Likya Yolu — Kabak Koyu',
  'Ani Harabeleri ve İpek Yolu',
  'Nemrut Dağı’nda Gün Doğumu',
  'Özel video',
  'Pamukkale Travertenleri',
  'Saklıkent Kanyonu Yürüyüşü',
  'Bozcaada’da Bağ Bozumu',
  'Safranbolu Konakları',
  'Van Gölü ve Akdamar Adası'
]
const PLAYLIST_SCENES: Scene[] = ['mountains', 'sailing', 'forest', 'mountains', 'desert', 'aurora', 'archive', 'mountains', 'forest', 'sailing', 'desert', 'aurora']

export function playlist(url: string): PlaylistInfo {
  const entries = PLAYLIST_TITLES.map((title, i) => ({
    id: `pl-${i + 1}`,
    url: `https://www.youtube.com/watch?v=saklicennet${String(i + 1).padStart(2, '0')}`,
    title,
    index: i + 1,
    duration: 480 + ((i * 397) % 1100),
    thumbnail: i === 6 ? undefined : sceneThumb(PLAYLIST_SCENES[i], 40 + i * 13),
    uploader: 'Gezi Rehberi',
    unavailable: i === 6
  }))
  return {
    id: 'PLsaklicennetler',
    url,
    title: 'Türkiye’nin Saklı Cennetleri — Tüm Bölümler',
    site: 'YouTube',
    uploader: 'Gezi Rehberi',
    thumbnail: sceneThumb('mountains', 40),
    count: entries.length,
    entries
  }
}

const FILE_SIZES: Record<string, { size: number; resumable: boolean; mime: string; fallback: string }> = {
  zip: { size: 2.38 * GB, resumable: true, mime: 'application/zip', fallback: 'Tatil_Fotograflari_2026.zip' },
  exe: { size: 312 * MB, resumable: true, mime: 'application/vnd.microsoft.portable-executable', fallback: 'setup.exe' },
  pdf: { size: 4.8 * MB, resumable: false, mime: 'application/pdf', fallback: 'kullanim-kilavuzu.pdf' },
  mp4: { size: 845 * MB, resumable: true, mime: 'video/mp4', fallback: 'video.mp4' },
  iso: { size: 6.1 * GB, resumable: true, mime: 'application/x-iso9660-image', fallback: 'windows.iso' },
  msi: { size: 96 * MB, resumable: true, mime: 'application/x-msi', fallback: 'installer.msi' }
}

export function fileExt(url: string): string | null {
  try {
    const m = /\.([a-z0-9]{2,4})$/i.exec(new URL(url).pathname)
    const ext = m?.[1].toLowerCase()
    return ext && ext in FILE_SIZES ? ext : null
  } catch {
    return null
  }
}

function file(url: string, ext: string): FileInfo {
  const spec = FILE_SIZES[ext]
  let name = spec.fallback
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '')
    if (last && last.includes('.')) name = last
  } catch {
    /* keep fallback */
  }
  return { url, finalUrl: url, filename: name, size: Math.round(spec.size), mime: spec.mime, resumable: spec.resumable }
}

/** Words in a link's path that bring one of the errors: for the tests and for looking at them. */
function askedError(host: string, path: string): ProbeResult | undefined {
  if (path.includes('private')) return err('private', 'Private video', 'ERROR: [youtube] Private video. Sign in if you’ve been granted access to this video.')
  if (path.includes('geo')) return err('geo-blocked', 'Not available in your country', 'ERROR: The uploader has not made this video available in your country.')
  if (path.includes('check')) return err('browser-check', 'The site wants to check the browser first (HTTP 403)')
  if (path.includes('expired')) return err('link-expired', 'The link has expired (HTTP 403)')
  if (path.includes('webpage')) return err('not-a-file', 'The server sent a web page instead of the file')
  if (path.includes('offline') || host.endsWith('.invalid')) return err('network', 'Unable to connect', 'ERROR: Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>')
  return undefined
}

/** The mock's whole "engine": decide what a URL is. `errorWords`: false for links of people who do not know the words above ("@george" has "geo"). */
export function probeFixture(url: string, errorWords = true): ProbeResult {
  let u: URL
  try {
    u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol')
  } catch {
    return err('invalid-url', 'Not an http(s) URL')
  }
  const host = u.hostname.toLowerCase()
  const path = u.pathname.toLowerCase()
  if (/(^|\.)netflix\.com$|(^|\.)disneyplus\.com$|(^|\.)spotify\.com$|(^|\.)blutv\.com$|(^|\.)exxen\.com$/.test(host))
    return err('drm', 'This video is DRM protected', '[generic] Extracting URL: …\nERROR: [Netflix] This video is DRM protected and cannot be downloaded.')
  if (/(^|\.)example\.(com|org|net)$/.test(host)) return err('unsupported', 'Unsupported URL', `ERROR: Unsupported URL: ${url}`)
  if (/(^|\.)instagram\.com$/.test(host) && path.startsWith('/stories/')) return err('login-required', 'Login required', 'ERROR: [Instagram] This content is only available for registered users who follow this account.')
  const asked = errorWords ? askedError(host, path) : undefined
  if (asked) return asked
  const ext = fileExt(url)
  if (ext) return { type: 'file', file: file(url, ext) }
  if (u.searchParams.has('list')) {
    const pl = playlist(url)
    return u.searchParams.has('v') ? { type: 'playlist', playlist: pl, video: youtubeVideo(`https://www.youtube.com/watch?v=${u.searchParams.get('v')}`) } : { type: 'playlist', playlist: pl }
  }
  if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(host)) {
    const info = youtubeVideo(url)
    if (path.startsWith('/live')) {
      // As the engine answers (src/main/engine/ytdlp/probe.ts): there is no file to finish while it runs.
      return err('live', 'This is a live stream; it can be downloaded once it has ended')
    }
    return { type: 'video', info }
  }
  return { type: 'video', info: genericVideo(url) }
}
