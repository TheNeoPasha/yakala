import { describe, expect, it } from 'vitest'
import { cleanErrorLine, errorDetail, isDrmHost, manifestHasDrm, mapYtDlpError, redactUrls } from '../../src/main/engine/ytdlp/errors'

const code = (stderr: string | string[]): string => mapYtDlpError(stderr, 1).code

describe('stderr → ErrorCode', () => {
  it.each([
    // spec list
    ['ERROR: Unsupported URL: https://example.com/', 'unsupported'],
    ['ERROR: [youtube] abc: This video is DRM protected', 'drm'],
    ['ERROR: [youtube] abc: Sign in to confirm your age. This video may be inappropriate for some users. Use --cookies-from-browser or --cookies for the authentication.', 'age-restricted'],
    ['ERROR: [youtube] abc: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.', 'rate-limited'],
    ["ERROR: [youtube] abc: Sign in to confirm you're not a bot.", 'rate-limited'],
    ['ERROR: [youtube] abc: Private video. Sign in if you\'ve been granted access to this video', 'private'],
    ['ERROR: [youtube] abc: Video unavailable', 'not-found'],
    ['ERROR: [youtube] abc: Join this channel to get access to members-only content like this video, and other exclusive perks.', 'private'],
    ["ERROR: [Instagram] abc: This content isn't available", 'private'],
    ['ERROR: [Instagram] abc: Requested content is not available, rate-limit reached or login required. Use --cookies…', 'login-required'],
    ['ERROR: unable to download video data: HTTP Error 404: Not Found', 'not-found'],
    ['ERROR: unable to download video data: HTTP Error 403: Forbidden', 'login-required'],
    ['ERROR: [generic] Got HTTP Error 403 caused by Cloudflare anti-bot challenge; try again with  --extractor-args "generic:impersonate"', 'browser-check'],
    ['ERROR: [youtube] abc: HTTP Error 429: Too Many Requests', 'rate-limited'],
    ['ERROR: [youtube] abc: Video unavailable. The uploader has not made this video available in your country', 'geo-blocked'],
    ['ERROR: [generic] Unable to download webpage: HTTP Error 451: Unavailable For Legal Reasons (caused by <HTTPError 451: Unavailable For Legal Reasons>)', 'geo-blocked'],
    ['ERROR: [BBC] abc: This video is not available in your country due to geo restriction', 'geo-blocked'],
    ['ERROR: [generic] Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>', 'network'],
    ['ERROR: [download] Got error: The read operation timed out', 'network'],
    ['ERROR: unable to write data: [Errno 28] No space left on device', 'disk-full'],
    ['ERROR: unable to open for writing: [Errno 13] Permission denied: \'C:\\\\x\\\\a.mp4.part\'', 'permission'],
    ["ERROR: EBUSY: resource busy or locked, open 'C:\\x\\a.mp4'", 'permission'],
    ['ERROR: [youtube] abc: This live event will begin in 3 hours.', 'live'],
    ['ERROR: [youtube] abc: Premieres in 2 days', 'live'],
    // captured from real sites on 2026-11-06
    ['ERROR: [vimeo] 76979871: The web client only works when logged-in. Use --cookies, --cookies-from-browser, --username and --password, --netrc-cmd, or --netrc (vimeo) to provide account credentials.', 'login-required'],
    ['ERROR: [Reddit] 6rrwyj: Account authentication is required. Use --cookies-from-browser or --cookies for the authentication.', 'login-required'],
    // Vimeo player: embed-only / domain-restricted videos play only on the page that embeds them (→ the extension)
    ['ERROR: [vimeo] 123: Cannot download embed-only video without embedding URL. Please call yt-dlp with the URL of the page that embeds this video.', 'login-required'],
    ['ERROR: [vimeo] 123: Because of its privacy settings, this video cannot be played here.', 'login-required'],
    ['ERROR: [vimeo] 123: This video is protected by a password, use the --video-password option', 'private'],
    ['ERROR: [TikTok] 6748451240264420610: Your IP address is blocked from accessing this post', 'geo-blocked'],
    ['ERROR: [Instagram] Chunk8-jurw: Instagram sent an empty media response. Check if this post is accessible in your browser without being logged-in. If it is not, then use --cookies-from-browser or --cookies for the authentication.', 'login-required'],
    ['ERROR: [twitter] 1853451215813865875: No video could be found in this tweet', 'unsupported'],
    ['ERROR: [twitter:amplify] 93ad3568-03d2-47b9-a57b-624b88693acd: Unable to download webpage: HTTP Error 500: Domain Not Found (caused by <HTTPError 500: Domain Not Found>)', 'not-found'],
    // Facebook hides the video data from logged-out visitors: yt-dlp only says it cannot parse the page
    ['ERROR: [facebook] 637842556329505: Cannot parse data; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U', 'login-required'],
    ['ERROR: [facebook:reel] 1234: Cannot parse data; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template.', 'login-required'],
    ['ERROR: [archive.org] BigBuckBunny_124: Unable to download webpage: HTTP Error 502: Bad Gateway (caused by <HTTPError 502: Bad Gateway>)', 'network'],
    ['ERROR: [RumbleEmbed] vb0ofn: Unable to download JSON metadata: HTTP Error 403: Forbidden (caused by <HTTPError 403: Forbidden>)', 'login-required'],
    ["ERROR: [generic] 7599694: Unable to download webpage: (<HTTPSConnection(host='www.izlesene.com', port=443) at 0x17a68d71550>, 'Connection to www.izlesene.com timed out. (connect timeout=20.0)')", 'network'],
    ['ERROR: You have requested merging of multiple formats but ffmpeg is not installed. Aborting due to --abort-on-error', 'engine-missing'],
    ['ERROR: [generic] \'notaurl\' is not a valid URL. Set --default-search "ytsearch" (or run  yt-dlp "ytsearch:notaurl" ) to search YouTube', 'invalid-url']
  ])('%s', (line, expected) => expect(code(line)).toBe(expected))

  it('the last ERROR line wins over earlier warnings', () => {
    expect(code(['WARNING: [youtube] HTTP Error 403: Forbidden. Retrying (1/3)...', 'ERROR: [youtube] abc: Private video'])).toBe('private')
  })

  it('warnings explain an otherwise generic error', () => {
    expect(code(['WARNING: [generic] HTTP Error 404: Not Found', 'ERROR: something odd happened'])).toBe('not-found')
  })

  it('"no formats" is a symptom: a sign-in / geo / age cause in the warnings wins', () => {
    // A rejected Authorization header: YouTube's API answers 401, yt-dlp then finds no formats.
    expect(code(['WARNING: [youtube] abc: HTTP Error 401: Unauthorized', 'ERROR: [youtube] abc: No video formats found!'])).toBe('login-required')
    expect(code(['WARNING: [youtube] abc: Sign in to confirm your age', 'ERROR: [youtube] abc: Requested format is not available'])).toBe('age-restricted')
    expect(code(['WARNING: [vimeo] The uploader has not made this video available in your country', 'ERROR: [vimeo] 1: No video formats found!'])).toBe('geo-blocked')
    // …but not an unrelated 404 (thumbnail, subtitle) or a network hiccup.
    expect(code(['WARNING: Unable to download thumbnail: HTTP Error 404: Not Found', 'ERROR: [x] 1: No video formats found!'])).toBe('unsupported')
    expect(code(['WARNING: [x] Connection reset by peer. Retrying', 'ERROR: [x] 1: No video formats found!'])).toBe('unsupported')
    // A definitive "Unsupported URL" is never overridden by warnings.
    expect(code(['WARNING: [generic] HTTP Error 403: Forbidden', 'ERROR: Unsupported URL: https://example.com/'])).toBe('unsupported')
  })

  it('unknown errors keep a cleaned message', () => {
    const r = mapYtDlpError(['ERROR: [foo] xyz: Something completely new broke'], 1)
    expect(r).toEqual({ code: 'unknown', message: 'Something completely new broke' })
    expect(mapYtDlpError([], null)).toEqual({ code: 'unknown', message: 'yt-dlp was terminated' })
    expect(mapYtDlpError([], 2).message).toBe('yt-dlp exited with code 2')
  })

  it('cleanErrorLine', () => {
    expect(cleanErrorLine('ERROR: [youtube] jNQXAC9IVRw: Private video. Sign in')).toBe('Private video. Sign in')
  })
})

describe('details / redaction', () => {
  it('drops query strings (tokens, IPs) from URLs', () => {
    expect(redactUrls('GET https://rr1---sn.googlevideo.com/videoplayback?expire=1&ip=1.2.3.4&sig=abc failed')).toBe('GET https://rr1---sn.googlevideo.com/videoplayback?… failed')
    const d = errorDetail(['YKP "1" {}', 'WARNING: a https://x.com/a?token=1', 'ERROR: b'])
    expect(d).toBe('WARNING: a https://x.com/a?…\nERROR: b')
    expect(errorDetail([])).toBeUndefined()
  })
})

describe('DRM detection helpers', () => {
  it('DRM-only services', () => {
    expect(isDrmHost('https://www.netflix.com/watch/81234567')).toBe(true)
    expect(isDrmHost('https://www.disneyplus.com/video/abc')).toBe(true)
    expect(isDrmHost('https://www.blutv.com/izle/abc')).toBe(true)
    expect(isDrmHost('https://www.exxen.com/abc')).toBe(true)
    expect(isDrmHost('https://open.spotify.com/track/abc')).toBe(true)
    expect(isDrmHost('https://www.amazon.com.tr/gp/video/detail/B0')).toBe(true)
    expect(isDrmHost('https://www.amazon.com.tr/dp/B0')).toBe(false)
    expect(isDrmHost('https://www.youtube.com/watch?v=x')).toBe(false)
  })
  it('manifest key systems (AES-128 is not DRM)', () => {
    expect(manifestHasDrm('<ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>')).toBe(true)
    expect(manifestHasDrm('<ContentProtection schemeIdUri="urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95"/>')).toBe(true)
    expect(manifestHasDrm('#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"')).toBe(true)
    expect(manifestHasDrm('#EXT-X-KEY:METHOD=AES-128,URI="https://x/key"')).toBe(false)
    expect(manifestHasDrm('#EXTM3U\n#EXTINF:4,\nseg.ts')).toBe(false)
  })
})
