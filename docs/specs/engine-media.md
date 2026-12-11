# Spec — engine-media (yt-dlp engine, binaries, engine facade)

Read `docs/ARCHITECTURE.md`, `src/shared/types.ts`, `src/shared/constants.ts`,
`src/main/contracts.ts`, `src/main/util/*.ts` first.

You own: `src/main/engine/index.ts`, `src/main/engine/ytdlp/**`, `src/main/engine/binaries/**`,
`scripts/fetch-binaries.mjs`, `scripts/lib/engines.mjs`, `engines.lock.json`, `tests/engine/**`,
`tests/fixtures/ytdlp/**`.

The HTTP file engine (`src/main/engine/http/index.ts`, `createHttpEngine`) is written **in
parallel by another agent**. Import it in the facade exactly as the contract says
(`import { createHttpEngine } from './http'`). Until it exists, typecheck errors for that import
are expected; for your own tests inject a fake `HttpEngine` (make the facade accept an optional
`httpEngine` override via a second internal factory, e.g. `createEngineWith(opts, deps)`).

## 1. Binaries (`src/main/engine/binaries/`)

Components: `yt-dlp` (required), `ffmpeg` + `ffprobe` (required for merging), `deno`
(JS runtime yt-dlp needs for full YouTube support — see yt-dlp README "EJS").

The shipped builds are pinned in **`engines.lock.json`** (repository root): per engine its
version, the official release, the SHA-256 of the release asset and of every file taken from it;
for FFmpeg also its commit, the FFmpeg-Builds `buildTag` and `buildCommit`. FFmpeg is a month-end
autobuild of yt-dlp/FFmpeg-Builds: upstream keeps daily builds about two weeks, the last build of
each month for good, so the lock can be installed again later.

Locations:
* **yt-dlp is the one-folder build** (`yt-dlp_win.zip`: `yt-dlp.exe` + `_internal/`), run in
  place. The one-file `yt-dlp.exe` unpacks Python into `%TEMP%\_MEIxxxx` on every start; measured
  here: one-file 1.46–1.63 s for `--version`, one-folder 0.37 s (first start after unpacking
  1.2 s while Defender scans it). The bundled build lives in `<resources>/bin/yt-dlp/`; builds the
  updater installs live in `<userDataDir>/bin/yt-dlp-<version>/`. On init the newest build that
  starts is chosen (a tie goes to the bundled one); the bundled version comes from
  `bin/manifest.json`, so nothing is started just to ask. Older builds, and the one-file
  `<userDataDir>/bin/yt-dlp.exe` that earlier versions copied there, are removed while no yt-dlp
  of ours runs and no other process has their interpreter loaded (`runtime.ts` `buildInUse`). An
  older one-file `<resources>/bin/yt-dlp.exe` still works.
* `bundledBinDir` (read-only, may be null) — ffmpeg/ffprobe/deno run directly from here when
  present (do not copy ~250 MB).
* System PATH as a fallback for ffmpeg/ffprobe/deno/node, so FFmpeg is not always the pinned build.
  Only full local folders of it (`locate.ts` `findOnPath()`): a relative entry means "wherever the
  app runs", and looking into `\\host\share` signs in to that host.
* Otherwise download on demand into `<userDataDir>/bin/` from the official sources; nothing is
  installed without a matching SHA-256 published by the same concrete release:
  * yt-dlp: the latest release's `yt-dlp_win.zip` (+ `SHA2-256SUMS` of that tag), unpacked by
    `unzipTree` into a scratch folder, started once, and once with Yakala's plugin (2), then renamed
    to `yt-dlp-<version>/`. One that does not take the plugin any more is not installed.
  * ffmpeg + ffprobe (+ DLLs): the pinned build of `engines.lock.json` — zip and
    `checksums.sha256` from its `buildTag` (never the moving `latest` tag). A checksum file that
    cannot be fetched, does not list the zip, or differs from the pinned SHA-256 refuses the
    install (`fetcher.ts` `publishedSha256`, `FFMPEG_RELEASE`).
  * deno: the latest release's zip (+ `.sha256sum` of that tag).
  Download to `*.tmp`, verify, then rename (atomic). Report progress through the status listener
  (`state: 'installing'`, `progress: {component, percent, message}`), timeouts, clear errors.
  **https only**: `fetcher.ts` follows redirects itself (at most 10), and what begins over https
  ends with an error when it is led anywhere else. A fetch, and Chromium too, goes on to plain http
  without a word, and the checksum file would come the same way. These downloads and the updater's
  go through `netFetch` when the shell passes it (`createEngine({…, netFetch, proxy})`): Chromium's
  network, Electron's `net.request` on a session of its own (`binaries/chromium-net.ts`). The proxy
  is `settings.proxy` (the `proxy()` getter for setup, the update's own settings for an update;
  http, https, socks4, socks5, a password answers the proxy's 407 once), else `HTTPS_PROXY`,
  `HTTP_PROXY`, `ALL_PROXY` (the first one set; none of them when `NO_PROXY` is `*`), else the
  Windows proxy settings (PAC and auto-detection too): the order yt-dlp itself uses for an https
  link. A host with a character other than letters, digits, `.`, `-` and `_` (an IPv6 address in
  brackets aside), or a scheme other than these, fails the download with an error instead of going
  direct: Chromium's rules read `=`, `;` and `,` as separators. `net.request`, not `net.fetch`:
  Electron's fetch rejects a manual redirect, which every request here asks for, and has no answer
  for a proxy's 407. A socks5 proxy with a user name goes through undici (Chromium has no SOCKS5
  authentication). Without `netFetch` (tests, scripts) Node's `fetch` / undici's `ProxyAgent` are
  used, which know neither the Windows settings nor socks4. Checksums are required either way.
  Archives are unpacked by `binaries/unzip.mjs` (on `yauzl`) into a scratch folder first, regular
  files only: `unzipFlat` writes the wanted entries flat under their base names; `unzipTree` (the
  yt-dlp build) keeps the archive's folders, every name in a path a plain safe one, no device names,
  no two paths that are one on Windows, bounded files / depth / bytes. Never use a general-purpose
  extractor here: one that recreates link entries can be made to write outside the folder.
* Versions: `yt-dlp --version`, first line of `ffmpeg -version`, `deno --version`.
* `update(settings)`: one-folder builds cannot update themselves (`--update-to` is for the one-file
  exe), so the updater is ours. It resolves the newest release of `settings.engineChannel`
  (`yt-dlp/yt-dlp` or `yt-dlp/yt-dlp-nightly-builds`, through `settings.proxy` as above), compares it with
  the running version, and installs a newer one as above while no yt-dlp runs; new runs read the
  path right before they spawn (`binaries.current()`), running ones keep theirs. Stores
  `lastUpdateCheck` (only for a check that reached the server) in `<userDataDir>/bin/state.json`.
  Never throws; return status with `error` set on failure. Don't run two updates at once.
* Processes a crashed session left behind are stopped at the next start: every probe and download
  passes `--cache-dir <userDataDir>\cache\yt-dlp`, so a yt-dlp.exe whose command line names this
  profile's cache folder is ours (the bundled build itself is shared by every profile).
* **JS runtime choice** — test for real which works and pick automatically:
  1. deno (bundled / downloaded / PATH) → `--js-runtimes deno:<path>`
  2. `EngineOptions.nodeRuntime` (the Electron binary run as Node with
     `ELECTRON_RUN_AS_NODE=1`; for testing use `node_modules/electron/dist/electron.exe`) →
     `--no-js-runtimes --js-runtimes node:<path>` and add its env to the yt-dlp process env
  3. system `node` on PATH
  Verify with a real YouTube probe using `-v` (look for the JS-challenge solver lines and that
  high formats such as 1080p+ are listed). Report what works.
`scripts/fetch-binaries.mjs` (plain Node ESM; the logic in `scripts/lib/engines.mjs`) installs
exactly the lock into `resources/bin/` for packaging (`yt-dlp/`, ffmpeg.exe, ffprobe.exe + DLLs,
deno.exe):
* `npm run fetch-bin` — present files are hash-checked; an engine is downloaded (to `*.tmp`) only
  when one of its files differs, the asset is checked against the lock, every unpacked file again,
  and only then moved into place. Stale engine files (DLLs of another FFmpeg build, ffplay, the
  one-file yt-dlp.exe of earlier versions, anything unlocked in `yt-dlp/`) are removed. Any
  mismatch is an error; there is no path that continues unverified. Writes `bin/manifest.json`
  (the shape `locate.ts` reads; `collect-licenses.mjs` takes the engines from the lock and checks
  this file against it), then refreshes the licence texts.
* `node scripts/fetch-binaries.mjs --verify` — checks `resources/bin` against the lock, exit 1
  with the differences; no network, writes nothing. `npm run dist` runs it first. Every file the
  lock does not name fails it, at any depth (`manifest.json` aside): electron-builder packages the
  whole folder, so `.fetch-*` scratch folders, `*.tmp`, folders moved aside as `*.old-*` and
  sub-folders count. `npm run fetch-bin` removes them.
* `npm run engines:update` (maintainers) — resolves the latest yt-dlp stable, deno stable and the
  newest month-end FFmpeg autobuild, checks each asset against its release's own checksum file,
  hashes every file, runs each binary once for its version line, rewrites the lock and installs
  it. Review the lock diff, run the tests, commit.

## 2. yt-dlp runner (`src/main/engine/ytdlp/`)

The main files (all pure functions unit-tested, process code thin). Those for a part of a video are
in 2c, those for videos in pieces and for the files' names in 2d.

* `run.ts` — spawn helper: args array, `windowsHide: true`, env
  `{...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PATH: <our bin dirs>;<PATH>}` +
  JS-runtime env; line splitting that is safe across chunk boundaries (UTF-8); stderr ring buffer
  (last 60 to 80 lines); timeout + AbortSignal; `killTree(pid)` via `taskkill /PID <pid> /T /F`.
  `done` settles whatever happens, also when a handler throws on the last line: whoever waits for a
  run would wait for ever.
  * **Nothing is started from the current folder.** A run works in the program's own folder, not in
    the one Yakala was started in: Windows looks for programs (yt-dlp's `rtmpdump`, say) and for
    libraries in the current folder first, and that may be the Downloads folder. For the same reason
    the environment has `NoDefaultCurrentDirectoryInExePath=1` (`binaries.processEnv()`; not all of
    Yakala, or everything the person opens from it would inherit it), and `taskkill.exe` and
    `tasklist.exe` are named by their full path (`src/main/util/system32.ts`).
  * **Limits of a run.** A manifest of a few hundred bytes can list millions of parts, which yt-dlp
    keeps in memory and prints. The probe stops it at 64 MiB of output (`maxStdoutBytes`), and the
    probe, and a download until its bytes flow, at 2 GiB of memory (`memoryLimit`, `YTDLP_MEMORY`:
    the working set as `tasklist` gives it, looked at after 8 s and then every 4 s, so an ordinary
    run is hardly ever asked about). Both end as `unsupported`, "The page lists far too many parts
    to read". Measured peaks: a YouTube video 96 MiB, with 0.6 MiB of JSON; an HLS film of 24 hours
    73 MiB; a DASH film of 24 hours in seven qualities 237 MiB, with 17 MiB of JSON. A hostile page
    was stopped after 7 to 13 s at about 2.6 GiB, Yakala itself at 201 MiB.
  * **What a page sends and ffmpeg gets.** ffmpeg and ffprobe go by what is in a file, whatever it is
    called, and open what a DASH manifest names. So a "video", a cover or subtitles could name
    `\\server\share\x`, and Windows signed in there with the person's name and password hash; or a file
    of this computer. yt-dlp gives them every file as soon as it is there, and has no option that
    keeps both ffmpeg and ffprobe from it. So Yakala has a small plugin for yt-dlp
    (`resources/plugins/yakala/`, in the installed app `<resources>/plugins`; `checkArgs()`:
    `--plugin-dirs`, and `--use-postprocessor YakalaCheck:when=before_dl`). It looks at the first 2 MiB
    of every file that has come, before anything else gets it: in `before_dl` at the covers and
    subtitles, in a progress hook at what the video is made of. One that has the words by which ffmpeg
    tells DASH, HLS, IMF or ffconcat is deleted. The video comes without such a cover or such
    subtitles, and ends as `unsupported` when it is one itself. Every run after which ffmpeg gets
    files has the plugin; probes, looks (2d) and the reads of 2c have not. `YTDLP_NO_PLUGINS` is taken
    out of their environment.
* Every probe and every run of a download has (`buildCommonArgs()`): `--ignore-config
  --no-plugin-dirs --color never --encoding utf-8 --no-update`, `--ffmpeg-location <dir>`, the JS
  runtime flags, `--cache-dir`, and `--proxy` when there is `settings.proxy`. Cookies → a Netscape
  `cookies.txt` in `tempDir` (`cookies.ts`), deleted when the probe is over, or this start of the
  download with all its runs, however it ends. Headers → `--add-headers Name:Value` (`headers.ts`;
  Referer, User-Agent, Origin …), without those that yt-dlp manages itself (hop-by-hop ones, Range,
  Accept-Encoding, Cookie …) and without Authorization: yt-dlp sends them to every host that a page
  leads to.
* `probe.ts` — `yt-dlp -J --flat-playlist --playlist-items 1:1000 [--no-playlist] … URL`, abortable,
  for at most 45 s, or 120 s when the link looks like a list (`looksLikeList()`). A YouTube channel
  without a tab is asked for its `/videos` (`youtubeChannelTab()`). `vimeo.com/<id>` wants a login,
  its public player does not: without cookies the player is asked first, with cookies only when the
  page wants the login all the same (`sites.ts`, `probeVimeo()`).
  * single video → `{type:'video', info}`
  * playlist → `{type:'playlist', playlist}` (flat entries: id/url/title/duration/thumbnail;
    entry url must be a full URL usable later; mark unavailable entries). If the URL also names
    one video (YouTube `watch?v=…&list=…`) run a second `--no-playlist` probe in parallel and
    return it as `video`.
  * a post with several videos (Instagram, X; two players in an article): its entries are complete videos,
    and their only address is often the page's own. Such a row gets that one with its place in the list
    and its id behind it, `#yakala-video=<playlist_index>:<id>` (`playlist.ts`: `withItem()`, `itemOf()`;
    an id that is not `[A-Za-z0-9_-]{1,80}` is left out). For the queue, the extension and the AI connection
    it is a link like any other, with a key of its own (`linkKey()`), and no server sees that part, also not
    in a Referer (`withReferer()`, `sanitizeHeaders()`). The engine takes it off before it asks anybody, and
    yt-dlp gets `--playlist-items <n>` instead of `--no-playlist`, and `--match-filter id='<id>'`, in probes,
    looks (2d) and downloads. Such a probe answers with a list of one: that entry is the video, also in the
    info JSON that is kept. A post can change after its list was read: when the place is past the end, or
    has another video, or the page has become one video with another id, the row ends with `not-found`,
    "This video is not on the page any more", and nothing is downloaded. The generic extractor's ids are
    places themselves (`<page>-1`, `<page>-2`): there only a shorter list is noticed. Rows that 1.0.5 left
    unfinished keep the page's address: their `playlist.index` is our place, not yt-dlp's.
  * a live stream that is running (`is_live`) → the error `live`, "This is a live stream; it can be
    downloaded once it has ended". `isLive: true` is only left for one that is announced
    (`is_upcoming`). A download that turns out to be live (its `YKF` line says so) ends with `live`
    too.
* `qualities.ts` — **pure** `buildMediaInfo(json, settings, hints)` → `MediaInfo` incl.
  `qualities`, `formats` (RawFormat rows for the advanced list), `subtitles`. Rules:
  * yt-dlp's `formats` array is sorted worst → best by its default sort; respect that order.
  * Group video formats by their "p" value (`rungOf()`): the short side, or 9/16 of the long one
    when the frame is wider than 16:9 (1920×804 is 1080), taken down to a standard height with 3 %
    tolerance (1072 is 1080, 608 is 480). Without width and height: what `resolution`, `format_note`
    or the format id says. For each of them (desc) pick the best video format and the best
    audio-only format. Progressive formats (video+audio) are candidates too
    (Instagram/Twitter/TikTok/Vimeo often only have those).
  * Options to emit (max ~7 video rows, keep it digestible):
    * `best` (recommended unless settings.defaultQuality says otherwise) + per-height ids
      (`h2160`, `h1440`, `h1080`, `h720`, `h480`, `h360` … only heights that exist; the top
      height's row *is* `best` — don't duplicate it).
    * one `compat-best` row (the best H.264 and the best AAC of all → MP4) if the best row is not
      that already.
    * audio: `audio` (original best, lossless, ext from codec: opus→`opus`, aac→`m4a`,
      vorbis→`ogg`…), `audio-m4a` if AAC exists and best audio isn't AAC, `audio-mp3` if it isn't
      MP3 (`lossless: false`, detail "320 kbps"; the UI adds its own localized badge for lossy).
    * Sites with a single format → one `best` row (+ audio rows if separable).
  * `label`: 4320→"8K", 2160→"4K", 1440→"1440p", 1080→"1080p" … append fps when > 30
    ("1080p60"). Vertical videos: use the short side as the "p" value (a 1080×1920 short is
    "1080p"). `detail`: "AV1 · Opus", "VP9 · Opus · HDR", "H.264 · AAC".
  * Normalize codecs: `avc1*`→`h264`, `hev1/hvc1`→`h265`, `av01*`→`av1`, `vp09/vp9*`→`vp9`,
    `mp4a*`→`aac` (but `mp4a.6B`, `.69` and `.40.34` are `mp3`), `opus`, `vorbis`, `ec-3`→`eac3`,
    `ac-3`→`ac3`, `mp3`, `flac`.
  * `ext` = container the download will really produce: with `settings.container` 'auto' → `mp4`
    when video codec ∈ {h264, h265, av1} and audio ∈ {aac, mp3, ac3, eac3, none}, else `mkv` (a
    codec that the site does not name counts by its container, `mp4Compatible()`); progressive
    single-file formats keep their own ext; 'mkv' → `mkv`; 'mp4' → the rows are built from streams
    that fit MP4 where there are any (no VP8 or VP9, AAC sound), and every merge is an MP4.
    `compatible` is only H.264 + AAC in MP4. The prediction must match what yt-dlp really produces
    with the args below (test it!).
  * `filesize` = video + audio (`filesize` || `filesize_approx` || `tbr`×duration×125), set
    `filesizeApprox` when not exact.
  * `formatSelector`: exact ids first, then the row's rule (below), e.g. `401+251/bv*+ba/b`
    (`withExactIds()`). Validate any selector received back from the UI/extension against
    `/^[\w\-+/\[\]<>=!*^$~.,:() '"]{1,400}$/` and fall back to the rule for `qualityId` if it fails.
  * `subtitles`: manual subtitles (`subtitles`) + auto captions (`automatic_captions`,
    `auto: true`; YouTube lists ~150 auto-translated languages, under plain codes such as `pt` while
    probing — only keep the original-language auto captions (`-orig`, the video's `language`) and the
    subtitle languages of the interface's language (`subtitleLangsOf` in `src/shared/languages.ts`:
    `de` + `en` for German, `pt-br` + `pt` + `en` for Brazilian Portuguese …) plus the ones picked
    in Settings › Subtitles. Turkish and English interfaces keep tr + en only, as before 1.0.7).
    Manual first, then the interface's languages (`subtitleOrderOf`), then alphabetical.
  * `site`: the nice name or the host of the page's address (`siteNameFromUrl()`), else
    `webpage_url_domain`, else the extractor's name.
* `args.ts` — **pure** `buildDownloadArgs(DownloadArgsInput)`.
  * Format: `formatSelector` (validated) or the rule for `qualityId` (`selectors.ts`):
    * `best` → `bv*+ba/b`. `hNNN` and `compat-*` end like that too, so they always find something.
    * `hNNN` → `bv*[width<=S][aspect_ratio<1]+ba/bv*[height<=S][width<=W]+ba/bv*[height<=S]+ba/…`,
      then `b` in the same way. Vertical videos come first, by their width: a 1080×1920 Short is
      1080p, and `[height<=1080]` alone would leave it out. `S` is the largest short side that is
      still called NNN (`rungCeiling()`: 1047 for `h720`), in a row of the picker the largest that
      the video has there. `W` is the width of a 16:9 frame of that height, or of NNN when that is
      more.
    * `compat-*` → H.264 (`vcodec^=avc`) with AAC first, then one file with H.264, then an MP4.
    * `audio` → `ba/b`, `audio-m4a` → `ba[acodec^=mp4a]/ba[acodec=aac]/ba/b`, both with
      `-x --audio-format best`: a copy. Sound that yt-dlp could only convert is left as it is,
      without `-x` (`plan.extractAudio`).
    * `audio-mp3` → `ba/b -x --audio-format mp3 --audio-quality 320K`: the only one that converts.
    * `fmt:<id>` → `<id>+ba/<id>`.
    * With `settings.container` 'mp4' `best` and `hNNN` ask for streams that fit MP4 first.
  * `--merge-output-format`: `mp4` for `compat-*` and with 'mp4', `mkv` with 'mkv' (and
    `--remux-video mkv` for what needs no merge), with 'auto' what the picker has shown
    (`plan.merge`), or `mp4/mkv` when that is not known. **Never** `--recode-video`.
  * `--embed-metadata`, `--embed-chapters`, `--embed-thumbnail`, as the settings say. No chapters in
    `compat-*` (in MP4 they are one more track, of text) nor in the sound of a part (2c). The cover
    goes into sound and into MKV videos, not into MP4 and MOV ones, where it is a second picture
    track, and not into a video of which nobody knows the container: where yt-dlp cannot put it the
    whole download would end with an error (`thumbnailAllowed()`).
  * Subtitles per request/settings, for videos only: `--write-subs [--write-auto-subs] --sub-langs
    <langs> --embed-subs --compat-options no-keep-subs`; when `embed` is false `--convert-subs srt`
    instead of the last two, and the `.srt` stays next to the video. Always with `--ignore-errors`:
    one that does not come is a warning and not the end of the video.
  * `--no-playlist`, or `--playlist-items <n>` for a row of a post with several videos (1). Such a page is a
    list all the same, also when it is asked for without a place: `--max-downloads 1` ends yt-dlp after the first one
    that it could take, with exit code 101. Without it yt-dlp went on with the next, whose formats are
    others, and that began the first one anew (2d), without end.
  * `-N` (concurrent fragments: the connections setting; on YouTube
    `youtubeConnections()`, half of it, 1…8; 1 under a speed limit and after a fallback), `--limit-rate <n>`
    when limited, `--retries 10 --fragment-retries 10 --file-access-retries 10` with waits between the
    tries (`--retry-sleep`): `http:exp=0.5:2`, 17 s in all, for no connection and a server's own
    errors; `fragment:exp=1:4`, 35 s, for a piece that is refused (fewer tries in 2c and 2d);
    `file_access:exp=0.05:1`, about 6 s, for a file that another program has open when it gets its
    name or when yt-dlp goes on in it (`FILE_ACCESS`; without these waits the tries were over after
    50 ms, and the piece was lost). `--abort-on-unavailable-fragments` and `--keep-fragments` (2d),
    `--no-mtime`, `--windows-filenames`, `--continue`, `--newline`, `--progress`, progress templates
    and `--print` lines (below).
  * Output: `-o <outputDir>\<escaped name>.%(ext)s` (`escapeOutputTemplate`). Where yt-dlp's names
    could reach Windows' 260 characters `<outputDir>` is written as `\\?\E:\…`, which has no such
    limit (`outputTemplate()`), and for the rest of a start in which they did all the same
    (`pathTooLong()`). The name is not the video's, but the one that its files have until it is
    finished (2d). It stays the same, so a resume continues the same `.part` files. What the
    finished file is to be called is decided on the first start, from `request.filename` or the
    title (`decideBase()`: `sanitizeFileName`, and free in the folder), and kept in
    `engineState.base`.
* `progress.ts` — **pure** parser of the lines that yt-dlp is told to print (`PROGRESS_ARGS`), each
  a word and JSON (`%(…)j`, which is ASCII, so no console code page can spoil a name): `YKP`, how far
  the format with this id is, every 0.25 s; `YKPP`, a post-processor begins or ends; `YKF` and
  `YKRF`, before the download: the format, and those it is made of when there are several, with
  sizes, codecs, `protocol` and `manifest_url` (2d); `YKDONE`, the finished file. Produce **one
  overall progress** across video+audio parts (weighted by sizes when known, else equal weights),
  with speed, ETA, `stage`, `partIndex/partCount`, `fragments`. Status: 'downloading' → 'merging'
  (Merger) → 'processing' (other PPs). Unit-test with captured real output.
* `errors.ts` — **pure** stderr → `ErrorCode` + short English message. Cover at least:
  `Unsupported URL`, `DRM protected`, `Sign in to confirm your age`, `Sign in to confirm you’re
  not a bot` (note the curly apostrophe), `Private video`, `Video unavailable`, `members-only`,
  `This content isn't available` (Instagram), `rate-limit reached or login required`,
  `HTTP Error 404/403/429`, `not available in your country`/geo, `getaddrinfo`/timeouts,
  `No space left on device`/`[Errno 28]`, `Permission denied`/`[Errno 13]`, live events.
* `download.ts` — the `DownloadTask` for media:
  * spawn, feed parsed progress/status/meta to the callbacks, `onEngineState()` on start, whenever
    something is decided, and whenever more is on the disk for certain (2d). yt-dlp is done when it
    ends with 0, or when it has printed `YKDONE`, said nothing against the video and was not ended
    by Yakala; but never when a page came instead of a piece (2d). (Subtitles that do not come are
    no reason to call it a failure, nor is a note that another program has open, so that yt-dlp
    cannot delete it: `LEAVES_BEHIND`. And when only the cover could not be put in, the video is kept
    without one: `THUMB_EMBED_FAILED`.) The file is the one that `YKDONE` names, else the largest
    video or sound called `<work>` (`findFinalFile()`). What it has no use for is deleted
    (`tidyUp()`: pieces, notes, `.part` files, the formats it was put together from). Then it is
    flushed and gets its name (2d), and `done` resolves with the path and the size.
  * `pause()` → kill tree → `done` rejects `EngineError('paused')`, partial files stay; next
    `start()` with the same engineState puts them in order (2d) and resumes (`--continue` + same
    output template).
  * `cancel()` → kill tree → delete what is the download's own in `outputDir`: every file whose name
    begins with `<work>.` (2d), and what 1.0.5 left of it. Nothing else is ever deleted. Reject
    'canceled'.
  * any other end → map stderr → reject `EngineError(code)`, unless there is another way on (2b, 2c,
    2d).
  * Speed limit: `ctx.limiter.acquire()` when the download starts, released when it ends. Under a
    limit every run has `--limit-rate <share()>`, and yt-dlp takes it on its command line only. So
    for a new share (another limit, or more or fewer downloads) it is ended and started again, and
    goes on: when the share has differed by 5 % for 1.5 s, and not before bytes have come for 5 s
    (`ShareFollower`).
  * `item.engineState` is a `MediaEngineState`. `parseMediaState()` leaves out what is damaged;
    without `v`, `engine`, `outputDir`, `base` or `selector` there is no state, and the download
    begins anew:

| Field | What it says |
| --- | --- |
| `v`, `engine`, `outputDir`, `createdAt` | `1`, `'ytdlp'`, where the files are, and since when |
| `base` | what the finished file is to be called, without its ending |
| `work` | what its files are called until then (2d). Absent in a state of 1.0.5, there it was `base` |
| `adopting` | not all the files that 1.0.5 left have that name yet |
| `selector`, `qualityId`, `plan` | what was asked for; what the probe knew of it: the ending, the container of a merge, `-x` or not |
| `formatIds`, `chosen` | the ids of the formats that yt-dlp downloads (of several, its files have them in their names); what the files are of (2d) |
| `others` | yt-dlp cannot go on in the files, mostly because they are of something else than the site gives now: they go before anything else happens (2d) |
| `fromFirst` | yt-dlp cannot go on in this video's list, and begins with the first piece at every start (2d) |
| `ext`, `covering` | the last steps (2d): the ending of what it downloads, before an MP3 or an MKV is made of that; it is writing the cover into the finished file |
| `made` | the video is finished, and about to get its name (2d) |
| `yt` | the way to fetch from YouTube (2b) |
| `part` | a part of the video (2c) |
| `joined`, `refused` | which pieces are in the files; at which ones the last runs ended (2d) |

## 2b. Fetching fast

**No second extraction** (`ytdlp/infojson.ts`). The probe's `-J` output is kept with the facade's
probe cache, under the probed link, the video's own URL and its page (the quick flow rewrites
`youtu.be/…` to `youtube.com/watch?v=…` and still finds it). On an item's first start (a retry or a
resume reads the page), each run of the download starts with `--load-info-json <file> -f <selector>`
instead of `-- <url>` when:
* the JSON is younger than `ENGINE_DEFAULTS.infoJsonMaxAgeMs` (1 h; YouTube's URLs live ~6 h) and
  its signed URLs (`expire=` / `expires=`) stay valid at least another 15 min;
* the download asks the way the probe did: `requestFingerprint()` of the cookies (values too),
  the headers except Referer (the queue adds the original link as one after a rewrite), the proxy
  and the extractor arguments;
* every format id the selector names is in it (a row from another probe falls back to the page).

yt-dlp does not go back to the page when the stored URLs fail: on the command line a download
error is reported, not raised (`ignoreerrors` is `only_download`), so `download_with_info_file`
never tries `webpage_url`. A run from the JSON that fails by itself (not paused, canceled or
restarted for the speed limit, and not for a full disk, a folder it cannot write or a missing
ffmpeg) therefore drops the entry and runs once more from the page; on YouTube this comes before
the transport fallbacks below. The cause is usually outside the app: URLs bound to an IP that
changed, short-lived tokens, a cookie the site set while the probe read the page.

The file holds the video's details and its signed URLs, never cookies: yt-dlp copies the cookies
that apply to a format URL into the JSON (`cookies` per format and, for the chosen formats, at the
top level), and `put()` takes them out (`withoutCookies`, Cookie headers in `http_headers` too); the
download passes the browser's cookies in its own cookie file. It is written like the cookie file
(engine temp folder, unguessable `yk-info-*.json`, mode 0600), never logged, swept at start, and
deleted when its entry is an hour old or its URLs near expiry (a timer at that moment), is evicted
(12 entries), at quit, at a Windows session end (`engine.disposeSync()`, the cookie files too),
when a run from it failed, and — when the probe had the browser's cookies —
as soon as the run that used it has read it (its `YKF` line). A run holds the entry only that
long. Both the Add dialog (probe → chosen row) and the quick flow (the manager probes, applies the
result, queues) end up here; nothing new crosses the IPC boundary.

**A site that complains is not asked again with the person's session.** `src/main/engine/session.ts`
has the one rule for the queue and the engines: `sessionAtRisk(code, cookies)`, "too many requests"
to a request that carried the browser's cookies. Then nothing is tried again by itself, because that
is how accounts get locked: no second run from the page, no other way of fetching from YouTube (it
is only noted in `engineState.yt`, for the person's own next try), in the probe no sniffed stream
that would get one of these cookies, no automatic retry by the queue, and for a part no second look
at the page and no whole video (2c). The person decides. Without cookies everything is as described
here.

**YouTube: range fragments, then fallbacks** (`download.ts` `YouTubeTransport`). YouTube serves
plain files, which yt-dlp fetches over one connection, video then audio. Probe and download pass
`--extractor-args youtube:formats=dashy` (`EXTRACTOR_ARGS`): every format with a known size becomes
10 MiB `range=` fragments under the same format id, so `-N` (`youtubeConnections()`: 4 for the
default 8) fetches one format over several connections. A fragment that cannot be fetched ends the
run, as for every site (2d); skipped it would be 10 MiB missing from the video. There is no
`--throttled-rate`: yt-dlp compares it with the average speed of each single HTTP request, so
with `-N 4` every fragment connection carries a quarter of the line, and on a line under about
400 KiB/s it re-extracted the page every few seconds without end (a fragment run it broke off kept
its `.part` open, so the finished file could not be renamed). On HTTP 403, 429 or fragments that
could not be fetched — only once the run got past extraction, and only in its ERROR lines (a
subtitle refused with 429 is a warning), never for a full disk, a folder it cannot write or a
missing ffmpeg — the download goes on once with whole formats over one connection, the page
extracted again (`plain`), then once more over IPv4 (`ipv4`, `--force-ipv4`). The mode is kept in `engineState.yt`;
a resume goes on the way it went, and a state written before dashy existed goes on `plain`:
fragments appended to a `.part` a plain download wrote would corrupt it. The other way round is
safe: before a fallback `settle()` (2d) cuts the fragment run's `.part` back to its first whole
fragments, so it is the beginning of the file. Then the fragments that wait and the notes are
removed, and nothing is said about fragments any more (`forget()`). No aria2c.

Why it matters more than the extraction time: every YouTube format carries `available_at`, about
5 s after its extraction (the pre-roll ad wait). yt-dlp's plain HTTP downloader sleeps until then;
the fragment downloader does not, and YouTube releases the rest of the file around that time
anyway. A second extraction restarts that clock.

Measured on this computer (about 200 Mbit/s), quick flow, yt-dlp 2026.11.23 one-folder unless
said, `yt-1080` = CHARGE 1080p AV1 + Opus 28.4 MB, `yt-compat` = Agent 327 1080p H.264 + AAC 38.4 MB:

| build | yt-1080 | yt-compat |
|---|---|---|
| 1.0.4 (yt-dlp 2026.10.26 one-file, two extractions) | 14.0 s | 17.5 s |
| same engines as now, old behaviour (one-file, two extractions, no dashy) | 16.7 s | – |
| one-folder + dashy, two extractions | 14.5 s | – |
| one-folder + info JSON, no dashy | 10.9 s | 11.4 s |
| **one-folder + info JSON + dashy (shipped)**, 3 / 2 runs | **8.5 · 10.4 · 14.4 s** | **9.1 · 10.0 s** |

One run each, on a computer where other test suites ran at the same time; the probe alone varied
from 3.5 to 9.1 s. Of the fastest run (8.5 s): probe 3.5 s, start to first byte 1.0 s, transfer
3.3 s, post-processing 0.5 s. YouTube sometimes sends the first 20 MB at once and holds the rest
until `available_at`, sometimes holds everything until then (the 10.4 s run: first byte 5.1 s
after the start, then 0.8 s of transfer): in the quick flow the floor is the probe plus about 5 s.
In the Add dialog the user's choosing time already counts towards that wait.

Not done, because nothing here could show a gain within the test-download budget: a separate
fragment concurrency for HLS/DASH (16 vs 8 needs two runs of the 170 MB stream), no `+faststart` on
intermediate ffmpeg passes (about 0.3 s per GB per MP4 pass, nothing on these sizes), the HLS DRM
peek in parallel with queuing (about 0.5 s per HLS probe, and a DRM video could start before it is
refused), a shorter HTTP pre-probe timeout (only changes how long an unanswering host is waited
for). Sparse `.part` files are something for the file engine, which has them (download-core.md 1.6)
and gains by them on an NVMe disk too; yt-dlp writes its files from front to back and needs none.

## 2c. A part of a video (`ytdlp/clip/`)

`DownloadRequest.clip` is `{start, end?}` in seconds from the beginning of the video, at least one
second apart; without `end` the part goes to the video's end. `chapter` is the title it was picked
from (for the file name), `whole` says that the person was told that everything is fetched first.
What comes out is a copy, never a re-encoding: the picture begins with the keyframe at or before
`start`, the sound begins with it, both at 0, and nothing is hidden behind an MP4 edit list. Sound
alone begins at `start` itself. `request.duration` stays the length of the video, `item.duration` is
the part's, and `request.expectedSize` an estimate of the part (`src/shared/clip.ts`).

**Never `--download-sections`.** It hands the addresses to one ffmpeg process. Measured with the
pinned builds: no progress, no speed limit, no resume, at most three connections; a SOCKS proxy is
skipped with a warning and the requests go straight to the server; in an MP4 picture and sound begin
1.2 to 4.5 s apart for a program that ignores edit lists; an MKV began with 8.8 s of sound without a
picture. Never `--force-keyframes-at-cuts` either: it re-encodes. Instead:

1. `plan.ts` finds out which pieces of the chosen formats hold the part and makes an info JSON whose
   formats have only their header, their first piece and those.
2. yt-dlp's own fragment downloaders fetch them from it (`--load-info-json`), with the progress, the
   connections, the speed limit, the resume, the cookies and the proxy of every download.
3. `cut.ts` cuts the part out of that file with one ffmpeg command and compares the two.

Where a site serves no pieces, yt-dlp fetches the whole video in step 2, and step 3 is the same.

| File | What it holds |
| --- | --- |
| `part.ts` | from the decision to the finished file. `download.ts` runs yt-dlp and asks it before and after each run: `resume`, `prepare`, `finish`, `otherWay` |
| `plan.ts` | which pieces, and the info JSON that names only those; `pieceKind()` also tells the dialog |
| `pieces.ts`, `playlist.ts` | the index of an MP4 or WebM file; HLS media playlists (pure) |
| `fetch.ts` | the small reads before the download |
| `cut.ts` | the ffmpeg command, the check of what came out, subtitle files next to the video |
| `name.ts` | "Title (1.20-1.50)", or "Title - Chapter" |

**What is fetched** (`planPart()`; the log says which, and why):

| The video | Fetched |
| --- | --- |
| its length is known, every chosen format can be had in pieces, and that saves at least 8 MiB (an unknown size counts as enough) | only the pieces |
| …but it would save less | the whole, whatever its size: it is hardly more than what was asked for |
| anything else: one plain file without an index at its front, no length, timestamps that start anew on the way, not finished yet … | the whole, up to a limit; the large file goes once the part has its name |
| the same, above the limit | nothing: `no-parts` |

The limit (`WHOLE_LIMITS` in `part.ts`) is for somebody who asked for a little and was not told that
it means a lot. A program (`source: 'api'`): 300 MiB, or 20 minutes where no size is known. The
window and the browser: 1 GiB, or one hour. With `clip.whole` there is none: the window sets it when
the chosen row has `wholeFirst` (`qualities.ts`: not surely in pieces, and not known to be 30 MiB or
less), because then it says so below the times. The local API takes the field out of what a program
sends. Where neither size nor length is known, yt-dlp gets the limit as `--max-filesize` and ends
without a file when the server says it is more (`no-parts` again); a server that does not say how
much it sends is not stopped by that.

**How a format is fetched in pieces** (`PieceKind`):

| Kind | Where its pieces are listed | What yt-dlp gets |
| --- | --- | --- |
| `bytes`, YouTube | an index at the front of the file: `sidx` (MP4), Cues (WebM) | `http_dash_segments` with `fragments` whose addresses end in `range=a-b`, as "dashy" makes them (2b) |
| `bytes`, other sites | the same, if the file has one: only a look at its front tells | `m3u8_native` with a made-up playlist of byte ranges (`hls_media_playlist_data`). yt-dlp's DASH downloader has no ranges, its HLS downloader sends them as `Range` headers and joins the answers |
| `fragments` | the info JSON: `http_dash_segments` with their durations, after one header | fewer `fragments` |
| `segments` | the media playlist (`m3u8_native`) | the playlist with fewer segments, the same way |

* A look at a front asks for 64 KiB and 8 bytes more for each second of the video; when the index is
  longer, again for at least twice as much, up to 4 MiB. The media come in requests of a sixteenth
  of what a format needs, at least 2 MiB and at most 10. (`PART_TUNING`, which the tests make
  small.)
* A server wrote all of this. An index whose pieces are out of order, outside the file or no
  numbers, a playlist with more than 200 000 segments or an address that is not http(s): no index,
  or no playlist that can be shortened, never an exception. An MP4 whose `moov` is longer than 64
  KiB has the tables of a whole video there and no index of pieces.
* A playlist is not shortened when the timestamps start anew on the way (a discontinuity: its first
  segment no longer says where the part is), when it is not finished, when it has a second header,
  an encryption other than AES-128, or the ad markers by which yt-dlp leaves segments out. The
  shortened one has absolute addresses (one that was absolute stays as it is written, it may be
  signed), byte ranges always with their offset, and the IV of every segment written out, because
  its sequence numbers begin anew.

**Why the first piece always comes along.** Every tool shifts a file to its own first timestamp: a
merge moves each input so that it begins at 0. A picture whose pieces begin at 79.5 s and sound
whose pieces begin at 80.06 s would be moved by different amounts. With the first piece of each,
both begin at 0 and the part stays where it is in the video: merge, embedded subtitles, chapters and
metadata are right without knowing about the part. It costs about 1 MB. The picture is planned
first, then the sound from where the picture's first piece begins; of sound that is over before the
part, the last piece is taken. MPEG-TS needs `--ppa "ffmpeg:-dts_delta_threshold 1000000"`: there
ffmpeg closes every jump of more than 10 s.

HLS pieces of raw sound (`.aac`, `.mp3`, `.ac3`) have no times at all. A gap before them closes,
whatever ffmpeg is told, and the sound of another moment would come with the picture. So of sound on
its own every piece is fetched unless the names of the pieces, or a header, say that they are MPEG-TS
or fragmented MP4 (`isUntimed()`). And an MP4 has 31 bits for the time from one frame to the next:
6.6 hours with the 90,000 ticks a second of MPEG-TS. A part that begins after 20,000 s gets
`-video_track_timescale 30000` as well. (From 12.4 hours on sound of 48,000 Hz does not fit either.)

**The small reads** (`fetch.ts`: fronts of files, playlists) are made by yt-dlp, as the download is:
the same proxy, cookie file, headers and address family, and not before YouTube hands the file out
(`available_at`; until then it answers 403). There is no second way into the network. So a part
cannot go past a proxy, not even past one that only Windows or the environment names; `clip.test.ts`
looks that nothing in `clip/` brings a network of its own. All reads of a plan go into one run,
because starting yt-dlp is what takes the time: measured with a local server 563 ms for the start
alone, 602 ms with one read, 601 ms with two. **So a part costs about 0.6 s** before its download,
and again when an index is longer than the first look and after a pause (a resume plans anew).
Formats that are listed in fragments cost nothing, they need no look.

* A selector that names no ids (a rule, as for a program's "most compatible") is put to yt-dlp
  first, with `--simulate --print %(format_id)s` and the same info JSON: one more start.
* The answers are files in the engine's temp folder, named like the info JSONs (`yk-info-*`, swept
  at the next start), and deleted once they are read. A run has 60 s. A front that is longer than
  was asked for means that the server sends only whole files; `--max-filesize` stops it when the
  server says how much it sends, a look at the file every 100 ms when it does not. A playlist may
  have 32 MiB.
* `--print-traffic` is on only when a playlist is read: the addresses in it count from where the
  request was redirected to. Those lines hold cookies, so they are read there and go nowhere else.

**The cut** (`cutArgs()`):

```
ffmpeg -itsoffset <inside - key> -ss <inside> -i IN   -ss <key> -i IN   [-f ffmetadata -i CHAPTERS]
  -map 0:<picture> -map 1:a? -map 1:s? -map_metadata 0 -map_chapters <2, or -1> [-t <end - key>]
  -c copy -copypriorss:a 0 -copypriorss:s 0 [-attach COVER …] [-movflags +faststart] TEMP
```

What looks as if it could be simpler, and cannot:

* The picture is sought *inside* the group of its keyframe (`inside`: half way to the next keyframe,
  at most 0.5 s after `key`), and `-itsoffset` puts the keyframe back to 0. A seek to the keyframe
  itself lands on the one before it: ffmpeg seeks three frames earlier where there are B-frames, and
  rounding does the rest. `-ss` behind the input would begin with the *next* keyframe.
* The rest comes from the same file a second time, sought at the keyframe's time; `-copypriorss 0`
  drops what begins before it.
* The chapters are written anew, those that reach into the part, when at least two are left: ffmpeg
  would keep one that ends where the part begins, 0 s long.
* The cover of an MKV is an attachment and not a stream that a cut takes along: it is taken out and
  attached again.
* A file that yt-dlp put together from the pieces of one format, and that no ffmpeg step has
  rewritten (`raw`), still has the index of the whole file. It is copied once, read from the front.
* In MPEG-TS, MPEG-PS, FLV and WMV ffmpeg does not land on the keyframe it is asked for:
  `--remux-video` (`REMUX_FOR_CUT` in `args.ts`) copies them into MKV first, so a part of such a
  video is an `.mkv`.
* Sound alone is sought at `start`. What ExtractAudio rewrites is cut in that step, after its input
  (`--ppa "ExtractAudio+ffmpeg_o:-ss <start> -t <length>"`): an `.opus` or `.mp3` cannot hold the
  gap between the first piece and the part, and a WebM made of pieces can only be read from the
  front. It gets no `--embed-chapters`, they would be the whole video's. FLAC is written anew, which
  loses nothing: copied frames keep their numbers, and the file the length of the whole.

**The check** (`faults()`, `checkSound()`). FFmpeg is not always the build this was measured with: a
later download, one on PATH. So the packets at both ends of every cut are compared with those of the
file it was cut from (ffprobe, a few seconds at each end, however long the part is, and more only of
a stream that is not seen there):

* The picture: the first packet is a keyframe that is shown, the first picture is at 0 within half a
  frame, the last one where it is in the source within 0.5 s or nine frames.
* Every sound track that is in the part is there, with its codec, and begins and ends with the
  packets it has there, seen from the picture's keyframe, within 0.1 s or the length of one longer
  packet. Subtitle tracks are there.
* Sound that ExtractAudio cut, whose source is gone by then: at 0 within 0.1 s, and not longer than
  asked.

("Every stream within 0.1 s of the picture" would be simpler and wrong: in the video itself the
sound may begin later or be over, HEVC may show pictures before the keyframe that is decoded first,
and some packets are longer than that.) What is not right is an error, never a file: `unknown`, "The
part could not be cut out", with the numbers in the details. What was fetched stays, and the next
start only cuts.

Measured with the pinned build: 248 cuts out of files of all common codecs and containers pass, 13
that were made wrong on purpose are noticed (`clip-cut.test.ts` has these and the most telling of
the others); cut and check take 0.35 to 0.7 s together. A program that ignores edit lists has
picture and sound less than two AAC packets (46 ms) further apart than in a download of everything;
in HEVC with open groups also one picture more at the beginning. MP3 loses its first frame (24 ms);
FLAC is the same samples. In DaVinci Resolve 21.2 the first picture was the right one, each came
once, and the sound was at most 0.1 ms off from the first to the last second (parts at 25 and 29.97
fps, made when this was designed; the command for a part with a picture has not changed since).

**Pieces that do not have all of the part.** Some sites cut by time and not at keyframes, and some
playlists say whole seconds where the pieces are longer, so that the times drift. That is seen
before the cut (`lacking()`): the pieces are fetched again with 12 s more on both sides, then with
40 s or a twentieth of `start`, whichever is more, then the whole.

**When the site refuses** (`otherWay()`, and in `prepare()` for the small reads):

| What the run ended with | What follows |
| --- | --- |
| "too many requests" with the person's cookies (`sessionAtRisk()`, 2b) | the error; the person decides |
| the network, a full disk, no right to write, no engine | the error; what is there stays, and the queue comes back to a broken network |
| anything else, the first time, or again after 10 minutes (addresses run out on the way) | the page is read once more and the same pieces are asked for at their new addresses |
| anything else, the second time | the whole, within the limits above; on YouTube over one connection (`plain`, 2b) |
| the whole is too large | the error the pieces ended with |

A small read that fails goes from the kept info JSON to the page, and from the page to the whole.
yt-dlp's last word about a piece it did not get is "fragment 7 not found"; the reason is in the line
before it, and `mapPartError()` reads that: a status is the site's answer, not a broken network.
A run for pieces ends at one that does not come, as every run does: left out it would be a hole in
the part. What follows is the table above, not the look of 2d. And it has `--fragment-retries 3`
instead of 10: about 7 s instead of 35 for a piece that is refused, and there are better ways on
than asking again. The whole that is fetched for a part is a video like any other, so for that 2d
says what follows.

**What is kept** (`engineState.part`: `how`, `what`, `margin`, `fetched`, and `cut`, a `Made` (2d);
`request.clip` is the only truth about the range). A resume plans anew from fresh addresses. If the
plan comes to the same bytes (`what`: format ids, sizes and ranges, no addresses), yt-dlp continues
the partial files (2d says what of them is believed), else they are deleted first. Two things are on
the disk (`cb.saveNow()`, waited for at most 5 s) before anything goes on:

* what is fetched, before the first file of it is begun. The queue is saved only every few seconds:
  a crash in between could continue partial files with other pieces, a hole in the middle that no
  look at both ends sees;
* that a file is cut and checked, before it gets its name. A crash then finds it finished.

The files themselves are flushed first (`toDisk()`, 2d): the one that yt-dlp made before `fetched`
says that there is something to cut, the cut and the subtitles beside it before `cut` says that it is
done.

**Names.** Everything has the name that a download has until it is finished (`<work>`, 2d). yt-dlp
writes `<work>.*`; the cut is `<work>.temp.<ext>`, beside it `.temp.temp.<ext>` (the copy of a `raw`
file), `.temp.info` (chapters), `.temp.jpg|png|webp` (cover) and `.temp.<lang>.srt|vtt` (subtitles,
`shiftCues()`). The finished part gets its name as every video does (`giveName()`, 2d), and the
subtitles after it. Only then everything that is left of `<work>` goes, what yt-dlp fetched too. The
name is "Title (1.20-1.50)", or "Title - Chapter" when a whole chapter was picked; in a deep folder
title and chapter share the room, and what makes the part another file than the whole video is never
cut off.

Measured when this was designed, a 30 s part of a 10 minute 720p video (122.5 MB) from a local
server behind a line of that speed, until the file is finished. The small reads were direct requests
then: the middle column is about 0.4 s more today.

| Line | `--download-sections` | Pieces and cut | Whole and cut |
| --- | --- | --- | --- |
| 16 Mbit/s | 7.5 s, 13.1 MB | **5.8 s, 8.9 MB** | 63 s |
| 50 Mbit/s | 3.0 s | **2.7 s** | 21.2 s |
| 200 Mbit/s | 1.4 s | **1.5 s** | 6.5 s |

Not done: ordinary MP4 files fetched in part (their index names single frames, so it would need an
MP4 writer of our own), several parts in one download, parts of playlists, of live streams and of
direct links to files.

## 2d. Videos in pieces, and the names of a download's files

HLS, DASH and YouTube's ranges (2b) come in pieces. yt-dlp fetches them over `-N` connections, each
into a file of its own (`<file>.part-Frag12`, while it comes `<file>.part-Frag12.part`), writes the
finished ones one after another into `<file>.part`, and notes the number of the last one beside it
(`<file>.ytdl`). **With several connections neither this note nor exit code 0 can be believed.**
Measured with yt-dlp 2026.11.23 and a server on this computer, and the same in 1.0.5: of 60 videos
that were paused at a random moment and went on later 9 were broken. A piece that the site refuses
is left out, and when it refused all the others too, three seconds came of a video of one minute.
Nothing said so.

| What happened | What is in the video |
| --- | --- |
| the note names a later piece than the file has | the pieces between are missing |
| yt-dlp was ended between writing a piece and noting it | that piece twice |
| it was ended while it wrote the note | everything that was there twice |
| a piece was refused while one before it was being written | that one is missing, and the note has it |

| File in `ytdlp/` | What it knows |
| --- | --- |
| `joined.ts` | which pieces are in a file (`JoinedPieces`) |
| `missing.ts` | what follows when a piece does not come |
| `chosen.ts` | whether the site still gives the same format |
| `ending.ts` | whether the last piece of a DASH video is one |
| `files.ts`, `finish.ts` | which files are a download's own; how the finished one gets its name |
| `download.ts` | the runs of yt-dlp, one after another: it uses all of these |

**Names.** Until it is finished a download's files have a name that nobody else's have:
`<title>.yakala-3f9c2a` (`newWorkName()`, six random hex digits; `engineState.work`), so
`<work>.f137.mp4.part-Frag12`, `<work>.tr.vtt`, `<work>.mp4`. It is in the saved list before the
first file is written (`cb.saveNow()`, waited for at most 5 s, as everywhere below). Whatever begins
with `<work>.` is the download's own (`isOwnedName()`) and can be believed, changed and deleted.
Nothing else in the folder is touched. With the title as the name that was not so. Every Reel of an
account has the same title, and one that was refused, or paused in its first second, had no file yet
when the next one looked for a free name. And a file of the person's own can get that name while a
download is paused.

The finished file gets the video's name at the very end (`named()` in `download.ts`, and `finish.ts`):

1. The video is flushed, and so are the subtitles that stay beside it (`toDisk()`).
2. `engineState.made` (`Made`: `from`, `name`, `size`) is saved, and waited for. After a crash the
   next start does the rest by it, without the network.
3. A pause or a cancel counts up to here: a file with its name is a finished download.
4. `giveName()` renames the video. In a folder that happens one after another (`inTurn()`): two can
   be done in the same moment, and a rename replaces. When something has the name by now, whatever
   its ending, the video gets the next one that is free and that no running download wants
   (`freeBase()`: "Title (2)"; files with a `.yakala-` name do not count). That one is saved first.
5. The subtitles get the same name, and what is left of `<work>` is deleted.

**Is it still the same format?** (`chosen.ts`) The site can offer another one at the next start.
Without the person's session, which is not kept when Yakala ends, many give only a lower quality; a
new video gets its highest one an hour later; a list is longer when an advertisement comes first. Of
several formats each has its id in its file's name, a video's only one has not. So one quality came
up to the pause and another one after it, and nothing said so (in 1.0.5 too). Now `engineState.chosen`
says what the files are of, for each format:

| `Chosen` | What it says |
| --- | --- |
| `id`, `apart` | its id; it is one of several, so its file has the id in its name |
| `is` | ending, width, height, codecs, bytes, as far as the site says them |
| `hls` | it is HLS (its `protocol`): there yt-dlp goes on in another way (below) |
| `pieces`, `bytes` | it comes in so many pieces, or in one go with so many bytes. That is heard only while it comes (`withLength()`) |

Every later run asks for the same ids first (`sameAgain()`). What yt-dlp says before it downloads
(its `YKF` and `YKRF` lines), and of the length while it does, is compared with that, as far as both
are known (`goesOnWith()`; what was known stays, `withKnown()`). When something differs yt-dlp is
ended and `engineState.others` is saved. Before anything else happens all files of `<work>` go, and
the video begins again as the site offers it now (`startOver()`). When that happens more than five
times in one start, the site gives something else every time, and it is an error (`pieces-refused`,
`MOST_ANEW`). In a run for the pieces of a part nothing is compared, there `what` decides (2c).

**What is believed, and why.** The sizes: the file's first `bytes` bytes are the first `n` pieces
(`joined()`). Nothing else is believed. So yt-dlp leaves every piece in the folder
(`--keep-fragments`), and Yakala deletes those that are in the file once that is on the disk and
saved.

* The sum has to be right to the byte, for exactly one number of pieces. An encrypted piece (AES-128)
  is 1 to 16 bytes (`PADDING`) longer than what of it is in the file. So where no sum is right to the
  byte, exactly one number has to fit that, and while yt-dlp runs the file has to stand still for
  30 ms (`still()`).
* Where a sum was once right to the byte (`plain`) no other is accepted any more, unless the file
  does not go on with the next piece as it came (`hasAsItCame()`): some videos begin clear and go on
  encrypted.
* A video in fMP4 begins with a header, which is its first piece. In HLS yt-dlp asks for it at every
  start and writes it into the file once more where it goes on there. That does no harm, but it
  counts (`header()`). So the first piece stays in the folder until the file is finished, whatever it
  is: yt-dlp would look for it in vain if it went in that very moment.
* While yt-dlp runs the folder is checked every second (`everyMs`); every 100 ms in a look (below)
  and once a piece has failed. The sizes are taken first and the pieces listed after that, so that
  what is in a file by then is among them. What fits is believed at the next check, because the last
  piece may still be being written. When yt-dlp is gone it is believed at once. A size that fits
  nothing changes nothing.
* The note is only written, never read, except for what 1.0.5 left (below).
* Only "there is no such file" means that one is gone (`statOf()`). What Windows refuses because
  something holds the file (a process that was just ended, a virus scanner) is tried again for about
  3 s (`stubborn()`), and then it is an error: a file that only seems to be gone would begin anew.

**Before every run** `settle()` cuts the file back to what is believed and writes the note anew;
when nothing is, it deletes both. The pieces after that are still there, and yt-dlp takes them as
they are. So hardly anything is fetched twice, however the last run ended.

A begun piece, and a `.part` that comes in one go, lose their last byte then (`oneLess()`). Ended
between the last byte of a file and its name, yt-dlp has everything but the name. When it goes on it
asks for what comes after the last byte, and the server says that there is no such thing (HTTP 416).
It means to ask again without the range then, but the second request shares its headers with the
first, so it gets 416 again: the piece would count as one that the site does not have, and a file in
one go would never be finished. Now there is always a byte that is still to come. When a file in one
go ends with 416 all the same, it is longer than the site's and of something else: the video begins
again, once in a start (`beyond`).

The first 416 can also have been a mistake (a server with several copies of a file, one of them not
whole), and the rest comes to the second request. yt-dlp writes that into an empty file and calls it
finished. What it says at the end tells it: the file has less than the site said while it came
(`onlyItsRest()` in `chosen.ts`). Then the video begins again as well, and the second time in one start
it is an error (`network`), for a server that always does it (`rests`).

**A list in which yt-dlp cannot go on.** In HLS all pieces can be in one file on the server
(`EXT-X-BYTERANGE`), and only the first says where it begins: each of the others follows the one
before. yt-dlp does not count the lengths of those that it skips, so when it goes on it asks for the
beginning once more, and nothing says so. Therefore, in HLS, the first piece after a start that goes
on is always fetched anew and compared with the beginning, up to 1 MiB (`resumesRight()`), until one
was not the beginning. If it is, yt-dlp is ended and the video comes again from nothing. From then
on (`engineState.fromFirst`) all pieces stay until the file is finished, yt-dlp begins with the first
one at every start and takes those that are there, and a piece that the site does not give is an
error, because there is no going on after it.

**A yt-dlp that does not take the note.** Yakala writes the `.ytdl` file itself, in the form that yt-dlp
has today, and fetches every new yt-dlp. One that reads the note differently would put all pieces
after those that are in the file, and call that finished. What shows it is that pieces come which were
in the file before this run (`againFromFirst()`). Then it is as with a list in which yt-dlp cannot go
on. (That the finished file does not add up is no sign: yt-dlp may have put the formats together and
deleted them between the look at the folder and the one at the file.)

**A page instead of a piece.** A site may say "200 OK" and send a page ("please wait", "sign in")
where a piece should be. yt-dlp takes it for the piece, ffmpeg reads fMP4 only up to there, and
nothing says so. So the first 32 bytes of each piece of at most 1 MiB (`MOST_OF_A_PAGE`) are read
before it counts, but not of subtitles (`noPages()`, `isPage()`). No kind of video begins with 32
bytes of text, and encrypted ones do not either. A text is deleted and yt-dlp is ended (only a look,
below, goes on): it is a piece that did not come. `files` names the file before the first of its pages
goes: one that had nothing else would look like a file that came in one go, and stay. A piece that is
deleted so that yt-dlp asks for it once more (`fetchAnew()`) is read again when it has come.

The same happens to a file that has no pieces (a Reel, or one file for the picture and one for the
sound). It was the "video" then, or ffmpeg could not read it, at every start. So when a run is over, a
file of at most 1 MiB that has its name and no pieces goes if it begins like a page, or like what sites
answer to programs (`wholePages()`, `MARKUP`). That counts as a piece that did not come, and how long
the page was is forgotten in `chosen`.

**The saved state** is `engineState.joined`. `parseJoined()` leaves out what is damaged; without
`files`, `at` and `up` there is no state.

| Field | What it says |
| --- | --- |
| `files` | for each file in pieces, by its name without `.part`, a `Joined` (below) |
| `parts` | for each `.part` that comes in one go (a plain file, YouTube's fallbacks): so many bytes of it had been flushed |
| `at`, `up` | when that was so (ms), and for how long Windows had been running then (s) |
| `open` | yt-dlp was running, there was more than this says. Without it everything that was there had been flushed |
| `look` | a look (below) writes to this file: with its own name it is not whole either |
| `failed` | a piece did not come while yt-dlp was running. Saved at once: a video that it has made in that run is not right, and goes before the next one |

| `Joined` | What it says |
| --- | --- |
| `n`, `bytes` | the first `n` pieces are the first `bytes` bytes, and the header of fMP4 for each time that it went on. No pieces have no bytes |
| `plain` | their sizes add up to the byte: they are in the file as they came |
| `head` | the CRC-32 of its first 4096 bytes (`SAMPLE`): while that is the same nothing has rewritten the file |
| `out`, `noLast` | so many of the `n`, and never all, are left out because the site does not have them; one of those is the last piece of a DASH video, and maybe there is none |
| `resumes` | `true`: yt-dlp can go on in its list. Until that is known the number of the piece that will tell |
| `whole`, `from` | it has all its pieces and its own name; what of it had been flushed before that |

`engineState.refused` has for each file the piece at which its last runs ended, and how many in a
row (`{piece, times}`).

**The order** is that of files (download-core.md 1.5): take the state as of now, flush the `.part`
files, hand **that** state out. The pieces that it covers go at the next check.

* A new state every 2 s, on a slow disk less often (`Checkpointer`: flushing takes at most a tenth
  of the time, and at most 30 s lie between two). When nothing is new the old one is said again
  after 30 s (`SAY_AGAIN_MS`), because `at` tells what Windows has written to the disk by itself.
* Of a file that the flush did not reach, because another program holds it or because it got its name
  in between, the state repeats what it said before. And `whole` is not taken back by a state that was
  on its way when the file was finished.
* `settle()` flushes too, hands out a state with `open`, waits until it is saved, and only then
  deletes the pieces that are in the files. After a pause the list still says that everything is on
  the disk, and that is over once yt-dlp starts. A file that cannot be opened to be flushed ends the
  start with that error, a drive that cannot flush does not.
* The end of a run, unless it was canceled or the video begins again: the folder is checked once more
  (`asItIs()`), everything of this download is flushed, and the state has no `open`, unless a file was
  not reached. That is waited for at most 2 s (`finish()`); on a slower disk the state before it stays.
* A file that has just got its name, with all its pieces (`fileDone()`): `whole` is saved, and
  waited for, before the pieces go. A crash must not find them gone and nothing that says where they
  are.
* `toDisk()`, which flushes what is finished (above), waits at most 60 s for each file. A full or
  broken disk is an error (`ENOSPC`, `EDQUOT`, `EIO`). A drive that cannot flush is none, and
  neither is another program that holds the file for too long.

**A file that has its own name already** need not be whole. When a piece fails, yt-dlp may write an
earlier one in its place and finish the file. And its last step for a video in one file (MPEG-TS
into MP4) comes only when it has finished the file itself in the same run. So `settle()` asks what
it is (`judge()`):

| The file | What follows |
| --- | --- |
| one of several formats, with all its pieces; one that was `whole` and has another size by now, so the last step has rewritten it; one that has no pieces; one of 1.0.5 | it stays, what is left of its pieces goes |
| the video in one file, as its pieces make it | it is `<file>.part` again, with all of them: yt-dlp has nothing to fetch and makes its last step |
| it lacks some, a look wrote to it, or nobody knows | it is `<file>.part` again: as far as it is the same as the pieces that are there (`goesOn()` compares the first and the last 4096 bytes of each), or else as far as it was known, if nothing but yt-dlp's downloader has written to it (`asJoined()`: a format, the file of a look, or one that still begins as it did, `head`). Otherwise it is deleted, and begins anew with the pieces that are there |

While yt-dlp runs a finished file is not opened, and asked for its size only once: ffmpeg's result
replaces it, and Windows refuses that while anybody has it open. If it is not whole and a piece has
failed in this run, yt-dlp is ended before it makes use of it. That takes some tenths of a second, and
longer on a busy computer. A video that it has put together from such a file all the same is deleted,
at the next start if the download was paused just then or Yakala was gone (`failed`). Formats are gone
once they have been put together, though some of their pieces may still be there; how many pieces they
lack (`out`) stays in the state until that has been said.

**The last steps.** Most of them write `<work>.temp.<ext>` first. But sound that gets another ending
(an MP3, Opus out of a WebM) and a video that goes into another container have the last name at
once, beside what they are made of, and the cover goes into the finished sound itself. Ended in the
middle of that yt-dlp would take what is there for finished. So `dropHalfMade()` deletes before
every run:

* every `<work>.temp.*`;
* of two videos or sounds the one that is not what was downloaded (`engineState.ext`);
* what a cover was being written into (`engineState.covering`), if its kind is written where it lies
  (`COVER_IN_PLACE`: m4a, mp4, m4v, mov, opus, ogg, flac).

A cover that cannot be put in does not keep the file from being finished, it stays without one
(`coverFailed()`). yt-dlp has words of its own for that. Of a cover that is no picture, but a page or
nothing, it only says that ffmpeg has failed: that counts when it was just at the cover. A full disk and
a file that cannot be written to are errors, and at the next start the file gets its cover.

When Yakala or yt-dlp is gone in the middle of such a step (a crash, "End task"), the ffmpeg that
yt-dlp had started goes on, and another one would write to the same file. Windows lets nobody delete
what it writes. So that is tried every 300 ms until it is done, for at most 15 min (`removeOnceDone()`,
`LEFT_OVER_MS`), with the status `processing`, and a pause or a cancel ends the waiting. After a
cancel such a file is deleted later, in the background. Windows ends yt-dlp with all that it has
started, but not what it starts in that very moment. Such an ffmpeg begins its own file while the ones
that it reads cannot be deleted yet, so the folder is looked at until nothing new is there
(`deleteOwnedFiles()`).

**After a power cut** a file can have its full size, and zeros where the end never arrived.
`wentDown()`: the state has `open`, and Windows was not started when it says, but more than 5 s
before or after (a clock that was changed looks the same, and costs a few pieces). Then only that is
believed which had been flushed, or had not been touched for a minute when the state was taken: by
then Windows has written it by itself (`WRITTEN_MS`). So in `doubt()`:

* Files in pieces end where `files` says, those that come in one go where `parts` says.
* Younger pieces are deleted, and so are this download's other younger files (subtitles, a cover, the
  video that was just being put together).
* A younger file in pieces that has its own name goes back to what of it had been flushed (`from`).
* What says how old a file is is the later of two times (`young()`): when it was written, and when it
  was changed last. yt-dlp gives what it makes the age of what it is made of, and only the second time
  is set by nobody. Drives without that one (exFAT) leave it open: there only formats, pieces and
  `.part` files are believed by their age, and everything else counts as young.

**A piece that the site does not give** (`missing.ts`). Every run for a video ends at it
(`--abort-on-unavailable-fragments`), only a look (below) does not. What follows depends on what the
site did (`answerOf()`, from yt-dlp's ERROR lines) and on how many runs in a row have ended at this
piece:

| What the site did | What follows |
| --- | --- |
| 401, 407, 408, 425, 429, 451 or 511 (`NOT_THE_PIECE`) on any connection: that is about us, or about now | the error that this status is; the next try goes on at this piece |
| another 4xx, an answer without content, or a page | a look, at once |
| 5xx | a look after the third run |
| no answer | a look after the fourth |
| any of these to the first piece of a file (`Gap.first`), or to the second when there is only a header before it | the error: without its beginning nothing plays, or the sound is in another place than the picture |

Counted are the files whose format lacked a piece in that run: another one may only have been in the
middle of one when the run was over. The first start makes two runs when it has the probe's details
(2b), and the queue tries twice by itself (download-core.md 5). So when a server has a fault with one
piece, the look comes before the person sees an error. YouTube has its fallbacks instead of a look
(2b), the pieces of a part their own ways on (2c), and with `fromFirst` there is none.

yt-dlp's words for a piece that is refused are about the video ("not found") or the person ("sign
in"). When the site has given others (`gaveSome()`) it is neither, and the error is `pieces-refused`:
"The site does not give all pieces of the video (HTTP 404)", or "an empty answer", or "a web page
instead" (`whyNotAll()`; a page is always that). The queue tries it again by itself, as it does with
`network`. (A 5xx and no answer are `network`, also when others came.) What ended a look is told when
it was no piece: the page wants a login by now, the disk is full.

**A look** (`lookArgs()`) finds out whether it is the piece, or us. It is one more run with new
addresses from the page, for this format alone and over one connection. It asks for the piece again
and then for those after it, goes on without the ones that do not come (about 1 s each:
`--fragment-retries 2`, 0.5 s apart), puts nothing together and rewrites nothing.

* If the site said no to the piece, what there is of it goes first (`Look.anew`): it may be of
  something else. The next piece that is there already is asked for once more (`Look.after`): what has
  come before does not show that the site gives us something now.
* It ends when a later piece has come in this run; after more than 10 pages (`MOST_PAGES`); when the
  folder has not changed for 30 s since yt-dlp began to ask (`LOOK_STALL_MS`: by then it has asked for
  about 20 pieces; a computer that slept did not wait); or at the end of the video.
* `Heard` listens to what yt-dlp says with `--no-quiet`: how many pieces there are, and for each that
  it goes on without what the site did.
* What it wrote to the file is cut off again, the pieces it brought stay.

Then `lastMissing()` decides. What the site did in the look counts; what it did in the run before only
when the look heard nothing of this piece. A fault of the server and no answer still need their number
of runs.

| What the look brought | What follows |
| --- | --- |
| this piece | the download goes on |
| a later one | the site does not have this piece. It is left out, and so are those directly after it that did not come either, if they are `alike()`: refused with any "no" (another 4xx, empty, a page), or with the same kind of fault as this one |
| none; but it has asked for all up to the end, and at most `fewMissing()` are missing | they are left out in the same way, for the last ones have none after them that could prove it. But first the beginning of the file is asked for once more, into a file of its own (`givesUs()`, `<work>.temp.…`): a site that gives us nothing for a minute gives us no end either, and that is the error. `fewMissing()` is 3, or a twentieth of all pieces if that is more, and never more than a quarter; but one may always be missing where it is not HLS (below) |
| none | the error, and nothing is left out: the site refuses the video, or us |

**Once more, before anything is left out** (`upTo`): another run asks for the piece and ends at it. A
site that refuses us for a minute may give everything again in the middle of a look. When the piece
comes the download goes on. When something else is the matter with it now, nothing is left out and
that is told. When it is the same, all that comes before the gap is in the file by then, and
`leaveOut()` lets the file go on behind it: `n` counts these pieces, `out` says how many they are. In
all a file may lack `mostMissing()` pieces (10, or a quarter of them if that is more), and one start
looks at most 60 times (`MOST_LOOKS`).

The next runs read the page and have `--fragment-retries 3` instead of 10 (7 s instead of 35), as more
may be missing, and `-dts_delta_threshold` with 30 s for each piece that is (`keepGap()`): ffmpeg
closes every jump of more than 10 s in MPEG-TS, and after it the sound, when it is a file of its own,
and the subtitles would no longer belong to the picture. Pieces are hardly ever longer than 10 s, and
never 30. The result says how many are missing: `missingPieces` in `TaskResult`, in the saved list and
in the local API's `items`.

**The last piece of a DASH video may be none** (`ending.ts`). Many manifests do not name the pieces.
yt-dlp divides the length of the video by that of a piece and rounds up, as players do. The sound
mostly goes on for some milliseconds after the picture: a video of 60.02 s in pieces of 1 s has a 61st
piece then, and no site has that. So when the last one is left out of a file that is not HLS
(`noLast`), the finished file says what is told: do picture and sound both go on to the end, but for
0.55 s (`NEAR`)? Then there is no such piece, and nobody is told that one is missing
(`lastIsNone()`). The end is what the manifest names (`mediaPresentationDuration`, which yt-dlp reads
once more: `lengthInManifest()`), or else the length that the site names. When a part ends before
that, the piece does not count either. When nobody knows the length, it counts as missing.

**Subtitles in pieces** come before the video. yt-dlp rewrites them while it puts them together, so
their sizes say nothing (`isSubtitles()`, by their endings). What is not finished of them is deleted
before every run, they are there again in a moment. A piece of them that does not come would end the
run with the video, so it is stopped as soon as yt-dlp says so (`SUBTITLE_PIECE_FAILED`). They get a
run of their own, which goes on without such pieces (`subtitlesFirst: 'alone'`: `--skip-download`,
`--fragment-retries 2`, 0.5 s apart, ended when more than 10 are missing, which is `mostMissing()`
without a number), and the run after it has the languages that came (`'there'`, `--no-overwrites`).
Subtitles that do not come at all are no reason to call the video a failure. yt-dlp reads their pieces,
so one that is a page ends it with "Parse error at position 0": that counts as one that did not come.

What there is of them when a run begins can be of other settings: they were switched off while the
download waited, or into the video, or to another language. It would get the video's name in the end, so
what is not wanted any more goes first (`unwanted()`). A language counts as the same however it is
written (`isIn()`): the settings have "pt-br", and the file is called as the site writes it, "pt-BR".
When another program has a `.vtt` open that yt-dlp has put into the video, or made an `.srt` of, yt-dlp
only says "Unable to delete file …" (`CANNOT_DELETE`). Such a file gets no name and goes with the others
(`useless`).

**What 1.0.5 left** has the video's name from the start, and only yt-dlp's note. Before anything else
`adopt()` gives these files a name of their own (`adopting`, until all have it):

* Its own are those whose name goes on after the title with nothing but what yt-dlp writes: the ids of
  its formats, `temp`, `part`, `part-Frag12`, `ytdl`, endings, a language before that of a subtitle
  (`unfinishedOf105()`). `<title>.mp4` is finished, so it may be anybody's, and so may the subtitles
  and the picture beside it. `<title>.mp4.part` can be a plain file's that another row fetches. After
  the ending of a video or a sound only `part`, `part-Frag12` and `ytdl` may follow: `<title>.mp4.mp4`
  and `<title>.mp4.srt` are of another video, which is called `<title>.mp4`.
* Another row of the list may have the same title (`leftBy105()`, which is what `ctx.others` is for).
  Then they belong to the one that was begun last. If the other one has got something too, it may have
  written into them: they are deleted, and the video begins anew.

What is in them (`noted()`): yt-dlp deleted a piece once it was in the file and noted, so those that
are still there say something about the note.

* When the lowest piece that waits is the end of the file, the file goes up to that one.
* When its length is a multiple of 10 MiB (`RANGE`: YouTube's pieces, all but the last one) and not
  more than the numbers allow, that says how many it has.
* Otherwise the smallest of three numbers is believed: that of the note, the one before the lowest
  piece that waits, and the one before the lowest that has begun. But only when the note's number less
  those that wait is not smaller than that. If it is, or the note cannot be read, the file begins
  anew, with the pieces that wait.
* Finished files are believed.

**Known limits:**

* The pieces are known by their numbers. A list that has as many as before, but other ones, gives a
  wrong video, as with yt-dlp alone.
* A video that always begins with its first piece (`fromFirst`) takes twice its space until it is
  finished.
* An encrypted video with a page in the place of a piece at every try ends with `pieces-refused`:
  yt-dlp cannot decrypt the page and ends there, so no look gets past it.
* More than about 20 missing pieces in a row are an error: a look does not get past them in 30 s.
* When the last piece of a DASH video lacks, and after it one that never existed, two are told instead
  of one.
* Pieces that are on their way when a download is stopped can be asked for twice afterwards, and what a
  person deletes or changes while it is paused is fetched again.
* The languages that stand behind a broken one in the list of subtitles are not asked for in that run.
* A note that another program holds to the very end stays in the folder.
* `mostMissing()` lets 10 of 12 pieces be missing too. The result says so.
* For a part that was cut out of the whole `missingPieces` counts what the whole video lacks. The
  window and the bridge for AI apps say that (ui.md; extension-protocol.md §7).
* On a drive that cannot flush the state is believed as it is, so a power cut can leave zeros there.
* A file of 1.0.5 that lacks a piece which its note has goes on as it is when no piece waits: nothing
  shows it.

## 3. Engine facade (`src/main/engine/index.ts`)

`createEngine(opts)` implements `Engine`; `createEngineWith(opts, deps)` is the same with parts that
tests replace (the file engine, the binaries, `partTuning`: sizes and waits of parts of videos,
`retrySleep`, `joinedEveryMs` and `lookStallMs`: the waits of 2d, `shareTiming`: when a new share of
the speed limit starts yt-dlp again):
* `init` → binaries; status listener; never throws (state 'error' + AppError).
* `probe(req, settings, signal)`:
  1. invalid URL → `{type:'error', error:{code:'invalid-url'}}`.
  2. `req.force === 'file'` → HttpEngine probe → `{type:'file'}`, or why it is none (`refusal`; a web
     page: `not-a-file`).
  3. known media host (`isKnownMediaHost`) → yt-dlp directly.
  4. otherwise HttpEngine.probe (short timeout ~8 s): `isFile` → `{type:'file'}`; `manifest` →
     yt-dlp on the URL (with headers/cookies) and use `titleHint` as title when yt-dlp's title is
     generic (`master`, `index`, `playlist`, `chunklist`, `manifest`, `videoplayback`, the id …);
     HTML / HTTP error → yt-dlp. When the answer says why it is no file (`refusal`, download-core.md
     1.3), that is kept. A link whose own time is over (`link-expired`) is the result at once,
     whoever asks; a check for robots (`browser-check`) wins when yt-dlp has only something vague to
     say (`VAGUE_REFUSALS`: login-required, not-found, unsupported, network, unknown).
  5. yt-dlp `unsupported`/nothing found and `req.candidates` present → try candidates in order
     (HLS/DASH master first, then the largest `video`), via yt-dlp or HttpEngine; merge useful
     info (title from `titleHint`, `headers` incl. Referer = pageUrl) into the result.
  6. DRM (yt-dlp says so, or manifest has Widevine/PlayReady/FairPlay key systems) → `drm`. The keys
     of an HLS stream often stand only in its media playlist: `hlsMediaHasDrm()` looks at the
     beginning of at most two of them (up to the first `#EXTINF`, 256 KiB, 5 s), through
     `settings.proxy`. With a proxy that Yakala's own requests cannot use (socks4) the look is left
     out and the download tells: asked around the proxy the server would see the person's address.
* `start(item, ctx, cb)` → `item.kind === 'file'` → HttpEngine.start; else yt-dlp task. For a part
  of a video it gets `part: {readPage, writeInfo, tuning}`: the page's details read anew (they go
  into the probe's store as well, without cookies), and an info JSON made here, written and deleted
  like the probe's. `ctx.others()` gives the rows of the list, only to be read: what 1.0.5 left can be
  another row's (2d).
* `discard(item, others)` → kind file → HttpEngine.discard; media → what the download has in its
  folder is deleted (`deleteFilesOf()`, the same as after a cancel), but nothing of a finished one.
* `dispose()` → kill all running yt-dlp trees (keep partials) + HttpEngine.dispose.
* `disposeSync()` (`AppEngine`, what `createEngine` returns) → for a Windows session end, when
  `dispose()` never runs: deletes every `yk-info-*` and `yk-cookies-*` file in the engine temp
  folder at once, synchronously, also those still in use; nothing else stops. The shell calls it on
  `session-end` and after the quit's 6 s race.

## 4. Tests (`tests/engine/`)

* Unit: qualities (fixtures for at least: YouTube DASH av1/vp9/avc1 + opus/aac incl. a vertical
  Short, a progressive-only site, an HLS-only site, an audio-only site, a playlist), args,
  progress parser, errors, cookies writer, filename/base handling. Capture fixtures from real
  `yt-dlp -J` output (trim huge fields like `heatmap`, signed URLs may stay) into
  `tests/fixtures/ytdlp/`.
* Offline end-to-end (always runs, needs the binaries): make a 6-second 1280×720@30 H.264+AAC
  test clip and a VP9+Opus one with ffmpeg (`-f lavfi testsrc2` + `sine`), turn them into local
  **HLS** (`-c copy -f hls`) and **DASH** (`-f dash`) streams plus a plain mp4, serve them from a
  local `node:http` server, then run probe + download through the facade and assert with
  ffprobe that codec, width, height, fps (and audio codec) of the output **equal the source**
  (proof of no re-encode), and that the container matches the predicted `ext`.
  Also test pause → resume (same output, valid file) and cancel (no leftovers).
* A part of a video (2c):
  * `clip.test.ts`: everything that is pure. Indexes and playlists, also hostile ones; what is
    fetched; the ffmpeg command; what is wrong with a cut, in numbers; names, saved state,
    arguments, errors. And that nothing in `clip/` asks the network itself.
  * `clip-ways.test.ts`: the real task with stand-ins for yt-dlp and ffmpeg. Every way when a site
    refuses, with and without cookies; the limits for a whole; that nothing is called fetched, cut
    or finished before the disk has it. And a pause and a cancel at each of its more than 60 waits,
    a crash and a power cut before each of those that change the folder: the next start has to
    finish the part, and after a cancel nothing may be left. A whole video, and one that 1.0.5 left,
    are stopped in the same way, but for the power cut.
  * `clip-cut.test.ts`: the real ffmpeg. Twenty files in the usual codecs and containers (B-frames,
    HEVC with open groups, HDR, AV1, variable frame rate, a picture every 5 s, sound that begins
    late or is over early, two sounds, subtitles, covers) are cut, and every packet (of FLAC, which
    is written anew, every sample) is compared with its source by its hash, with MP4 edit lists read
    and ignored. And thirteen cuts made wrong on purpose, which the check has to notice. About 8 s.
  * `clip-offline.test.ts`: the real yt-dlp and ffmpeg and a server that counts what it sends:
    YouTube's indexed files, HLS in four ways, DASH, another site's indexed and plain files; pause,
    speed limit, cancel, a broken network, refusals, addresses that ran out, proxies, a crash after
    the cut. Every case has a server and folders of its own and several run at once: about 25 s.
    `partTuning` makes sizes and waits fit files of 1 MB; https goes to a dead proxy, so no case can
    ever reach YouTube.
  * `tests/core/clip.test.ts` (times, the saved list, the queue), `tests/api/clip.test.ts`,
    `tests/mcp/clip.test.ts`, `tests/ui/clip.test.ts`, and the panel in `tests/ui/e2e.test.ts`.
  * Their media (`helpers/clip-media.ts`) are made once, 27 MB in `test-output/engine-media`: small
    pictures, but no keyframe and no packet of sound like another.
* Videos in pieces, and the names of their files (2d), without yt-dlp:
  * `joined.test.ts`: files as yt-dlp leaves them, and a stand-in for its downloader that goes on
    from there. The sums; the saved state, a damaged one too; the four faults; what 1.0.5 left;
    files that have their own name; a power cut; a look; pages; the header of fMP4; a list in which
    yt-dlp cannot go on; files that another program holds; the order of flushing, saving and
    deleting. And Yakala or Windows ends at every moment of a download, whichever state was saved
    last: none may say more than had been flushed by then, and in the end the video is the one that
    the site has. About 10 s.
  * `names.test.ts`: the real task with a stand-in for yt-dlp. The name that a video has while it is
    made, and the one in the end; two videos of one name, and a file of the person's own that gets it
    meanwhile; a crash while the name is given; an MP3, an MKV or a cover that was made half; an
    ffmpeg that is still writing; HTTP 416; what 1.0.5 left. About 10 s.
  * `missing.test.ts`: yt-dlp's words, from its source, and what follows from them, row by row, with
    the limits. `chosen.test.ts` and `ending.test.ts`: whether it is still the same format, and
    whether a video goes on to its end. `args.test.ts`: the command lines. `files-lines.test.ts`:
    which files belong to a download, and `toDisk()`.
* `disguised-offline.test.ts`: a page whose video, sound, cover or subtitles are a DASH manifest, in every
  way in which yt-dlp gives them to ffmpeg and ffprobe. The manifest names a pipe of the test, which
  counts who opens it: nobody may.
* `several-offline.test.ts`: a page with two videos and no address for each. The first one comes, once.
* Videos in pieces with the real yt-dlp and a server on this computer. Each of these files starts many of them
  at once. So they come after all the others, three files at a time (`vitest.config.ts`, the project
  `yt-dlp`; about 20 min). What depends on the moment is done between once and 24 times.
  `YAKALA_TIMES=<n>` changes that:
  * `joined-offline.test.ts`: videos that were paused, ended and cut off at random moments have to be
    the same to the byte, and their pieces do not take up the space of the video a second time.
    (Here it is `YAKALA_PAUSES=300` that lets 300 videos through instead of 6.)
  * `missing-offline.test.ts`: pieces of the video or of its subtitles do not come, for every reason
    in 2d but a page (that is in the next one), also under a speed limit; and a look is paused.
  * `strange-offline.test.ts` (`helpers/strange.ts`): lists and servers as some sites have them. fMP4;
    clear first, then encrypted; byte ranges of which only the first says where it begins; a gap of
    ten seconds; a site that refuses everything for a while; a last piece that is none; pages; after a
    pause another quality, or a list that is cut differently. Every packet is compared with what
    ffmpeg makes of the pieces that the site has. `YAKALA_OLD=<src>` tries the engine of another
    version, to see what is new.
  * `hands-*.test.ts` (`helpers/hands*.ts`): something comes in between while a video is fetched, put
    together and finished. `YAKALA_ENGINE=<src>` tries the engine of another version.
    * `calibrate`: nothing does. What nobody disturbs is right, and the same thing twice is the same:
      the measure of the others.
    * `105`: the engine of 1.0.5 begins and is paused, and this one goes on. Left out where the
      checkout does not have that commit.
    * `chaos`, and `whole` for files that come in one go: everything that can go wrong, one after the
      other and at random, for a download that is started up to four times. `clip`: the same stops for
      a part of a video.
    * `away`: the site gives nothing for a while, in the middle or just before the end. No piece is
      called missing.
    * `all-there`: everything of a piece or a file has come, and it has not got its name yet.
    * `changes`: at the next start the site has another quality or another list. Or it is paused while
      the formats are put together or the details and the cover are written, and at the next start
      the settings are others.
    * `cancel`: canceled at any moment. Nothing of it is in the folder afterwards.
    * `gone`: the folder is not there for a while, as with a stick that is pulled out.
    * `held`: other programs open, rename and delete the files, and writing fails for a while.
    * `instead`: yt-dlp has put the video together without a piece, and it is stopped just then.
    * `long`: a folder in which yt-dlp's names are longer than Windows allows.
    * `last-step`: it is paused while the sound becomes an MP3 or the video an MKV, or ffmpeg ends in
      the middle of the MP3.
    * `later`: a yt-dlp that does not take the note which Yakala writes for it.
    * `missing-lost`: the site does not have a piece, and the last step is interrupted. The list says so
      all the same.
    * `note-held`: another program has the note open when a format is done.
    * `orphan`: Yakala is gone, or only yt-dlp, and the ffmpeg that it had started goes on, as slow as
      with a film of some gigabytes (`hands-slow.ts`).
    * `others`: a file of the person's own gets the name of a paused video, and others with a similar
      name lie beside one that is finished or canceled. They stay as they are.
    * `pages`: "200 OK", and a page or nothing instead of all pieces, a whole file or the cover; and
      only the rest of a file after an HTTP 416.
    * `power-cut`: every flush is seen. What had not been flushed, and was written in the last minute,
      may be zeros afterwards.
    * `same-title`: two videos with one title, with the real list.
    * `subtitles`: they are switched on, off, into the video or beside it while the download waits.
    * `youtube`: YouTube's three ways (2b), with a server on this computer.
  * `strange-offline` and those of `hands-*` that have random moments print a number. With
    `YAKALA_SEED=<n>` the same moments come again.
* `whole-video.test.ts`: downloading parts of videos has changed nothing about whole ones. Eighteen
  cases (YouTube and other sites, each kind of quality, subtitles, speed limit, resume, fallbacks)
  are compared, arguments, file names and saved state, with
  `tests/fixtures/ytdlp/whole-downloads.json`. The same file wrote it in a checkout of the released
  code (1.0.5), with `YAKALA_WRITE_WHOLE=<the fixture>`. An argument that changes on purpose is
  changed in the fixture by hand, as those of 2d were. Newer, and not compared: the name that a video
  has while it is made, and what the state says about that name, the formats and the pieces (`work`,
  `made`, `chosen`, `joined`).
* Live (`YAKALA_LIVE=1`): YouTube `https://www.youtube.com/watch?v=jNQXAC9IVRw` (19 s) probe +
  download best + ffprobe equality vs the chosen format; probe a modern YouTube video and a
  Short (find candidates with `yt-dlp "ytsearch5:…" --flat-playlist -J`, keep downloads small
  — prefer ≤ 60 s videos); 30 s out of a longer YouTube video, which have to come in pieces (2c); a
  film that is paused three times on the way has the same pictures and the same sound (`framemd5`) as
  one that is not (2d); a YouTube playlist probe; and try a few other public sites (Vimeo,
  Dailymotion, Reddit, TikTok, SoundCloud), and record which work. Put downloads under
  `test-output/engine-live/` and delete large files afterwards.

Report: what you verified for real (with numbers: probe times, download speed, ffprobe
comparisons), what you could not, JS-runtime decision, integration notes for the shell
(how to construct `createEngine`, what `nodeRuntime` to pass, when to call `update`).
