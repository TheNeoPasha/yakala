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
* System PATH as a fallback for ffmpeg/ffprobe/deno/node (the user has ffmpeg 9 from winget).
* Otherwise download on demand into `<userDataDir>/bin/` from the official sources; nothing is
  installed without a matching SHA-256 published by the same concrete release:
  * yt-dlp: the latest release's `yt-dlp_win.zip` (+ `SHA2-256SUMS` of that tag), unpacked by
    `unzipTree` into a scratch folder, started once, then renamed to `yt-dlp-<version>/`.
  * ffmpeg + ffprobe (+ DLLs): the pinned build of `engines.lock.json` — zip and
    `checksums.sha256` from its `buildTag` (never the moving `latest` tag). A checksum file that
    cannot be fetched, does not list the zip, or differs from the pinned SHA-256 refuses the
    install (`fetcher.ts` `publishedSha256`, `FFMPEG_RELEASE`).
  * deno: the latest release's zip (+ `.sha256sum` of that tag).
  Download to `*.tmp`, verify, then rename (atomic). Report progress through the status
  listener (`state: 'installing'`, `progress: {component, percent, message}`), follow redirects,
  timeouts, clear errors. These downloads and the updater's go through `netFetch` when the shell
  passes it (`createEngine({…, netFetch, proxy})`): Chromium's network, Electron's `net.request` on
  a session of its own (`binaries/chromium-net.ts`). The proxy is `settings.proxy` (the `proxy()`
  getter for setup, the update's own settings for an update; http, https, socks4, socks5, a password
  answers the proxy's 407 once), else `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY` (the first one set;
  none of them when `NO_PROXY` is `*`), else the Windows proxy settings (PAC and auto-detection
  too): the order yt-dlp itself uses for an https link. A host with a character other than letters,
  digits, `.`, `-` and `_` (an IPv6 address in brackets aside), or a scheme other than these, fails
  the download with an error instead of going direct: Chromium's rules read `=`, `;` and `,` as
  separators. `net.request`, not
  `net.fetch`: Electron's fetch rejects a manual redirect, which `resolveLatestTag` needs, and has no
  answer for a proxy's 407. A socks5 proxy with a user name goes through undici (Chromium has no
  SOCKS5 authentication). Without `netFetch` (tests, scripts) Node's `fetch` / undici's `ProxyAgent`
  are used, which know neither the Windows settings nor socks4. Checksums are required either way.
  Archives are unpacked by `binaries/unzip.mjs` (on `yauzl`) into a scratch folder first, regular
  files only: `unzipFlat`
  writes the wanted entries flat under their base names; `unzipTree` (the yt-dlp build) keeps the
  archive's folders, every name in a path a plain safe one, no device names, no two paths that are
  one on Windows, bounded files / depth / bytes. Never use a general-purpose extractor here: one that
  recreates link entries can be made to write outside the folder (`extract-zip` ≤ 2.0.1,
  GHSA-jmr9-qjv8-65gv / GHSA-7pqw-9j4j-h8q3).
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

Suggested files (all pure functions unit-tested, process code thin):

* `run.ts` — spawn helper: args array, `windowsHide: true`, env
  `{...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PATH: <our bin dirs>;<PATH>}` +
  JS-runtime env; line splitting that is safe across chunk boundaries (UTF-8); stderr ring
  buffer (last ~60 lines); timeout + AbortSignal; `killTree(pid)` via `taskkill /PID <pid> /T /F`.
* Always pass: `--ignore-config --no-color` (check the exact flag in `yt-dlp --help`; newer
  versions use `--color no_color`) `--ffmpeg-location <dir>` and the JS runtime flags.
  `--proxy` when `settings.proxy`. Cookies → Netscape `cookies.txt` temp file in `tempDir`
  (`cookies.ts`), deleted right after the process exits (also on error/kill). Headers →
  `--add-header "Name:Value"` (Referer, User-Agent, Origin …; drop hop-by-hop headers).
* `probe.ts` — `yt-dlp -J --flat-playlist [--no-playlist] … URL`, timeout ~45 s, abortable.
  * single video → `{type:'video', info}`
  * playlist → `{type:'playlist', playlist}` (flat entries: id/url/title/duration/thumbnail;
    entry url must be a full URL usable later; mark unavailable entries). If the URL also names
    one video (YouTube `watch?v=…&list=…`) run a second `--no-playlist` probe in parallel and
    return it as `video`.
  * live (`is_live`) → still return info with `isLive: true` (UI will warn); downloading a live
    stream may return `EngineError('live', …)` unless you implement it robustly.
* `qualities.ts` — **pure** `buildMediaInfo(json, settings, hints)` → `MediaInfo` incl.
  `qualities`, `formats` (RawFormat rows for the advanced list), `subtitles`. Rules:
  * yt-dlp's `formats` array is sorted worst → best by its default sort; respect that order.
  * Group video formats by height (fall back to parsing `resolution`/`format_note`). For each
    distinct height (desc) pick the best video format (for `compat-*`: best `avc1`/H.264) and the
    best audio-only format (for compat: best AAC/`mp4a`). Progressive formats (video+audio) are
    candidates too (Instagram/Twitter/TikTok/Vimeo often only have those).
  * Options to emit (max ~7 video rows, keep it digestible):
    * `best` (recommended unless settings.defaultQuality says otherwise) + per-height ids
      (`h2160`, `h1440`, `h1080`, `h720`, `h480`, `h360` … only heights that exist; the top
      height's row *is* `best` — don't duplicate it).
    * one `compat-best` (H.264 + AAC → MP4) row if the best row is not already MP4/H.264.
    * audio: `audio` (original best, lossless, ext from codec: opus→`opus`, aac→`m4a`,
      vorbis→`ogg`…), `audio-m4a` if AAC exists and best audio isn't AAC, `audio-mp3`
      (`lossless: false`, detail like "320 kbps · dönüştürülür" — keep detail strings short and
      language-neutral if possible; the UI adds its own localized badge for lossy).
    * Sites with a single format → one `best` row (+ audio rows if separable).
  * `label`: 4320→"8K", 2160→"4K", 1440→"1440p", 1080→"1080p" … append fps when > 30
    ("1080p60"). Vertical videos: use the short side as the "p" value (a 1080×1920 short is
    "1080p"). `detail`: "AV1 · Opus", "VP9 · Opus · HDR", "H.264 · AAC".
  * Normalize codecs: `avc1*`→`h264`, `hev1/hvc1`→`h265`, `av01*`→`av1`, `vp09/vp9*`→`vp9`,
    `mp4a*`→`aac`, `opus`, `vorbis`, `ec-3`→`eac3`, `ac-3`→`ac3`, `mp3`, `flac`.
  * `ext` = container the download will really produce: with `settings.container`
    'auto' → `mp4` when video codec ∈ {h264, h265, av1} and audio ∈ {aac, mp3, ac3, eac3, none},
    else `mkv`; progressive single-file formats keep their own ext; 'mkv' → `mkv`; 'mp4' →
    build the rows from MP4-compatible streams only (mark them `compatible`).
    The prediction must match what yt-dlp really produces with the args below (test it!).
  * `filesize` = video + audio (`filesize` || `filesize_approx` || `tbr`×duration×125), set
    `filesizeApprox` when not exact.
  * `formatSelector`: exact ids first, then a rule fallback, e.g.
    `401+251/bv*[height<=2160]+ba/b[height<=2160]/bv*+ba/b`. Validate any selector received
    back from the UI/extension against `/^[\w\-+/\[\]<>=!*^$~.,:() '"]{1,400}$/` and fall
    back to the rule selector for `qualityId` if it fails.
  * `subtitles`: manual subtitles (`subtitles`) + auto captions (`automatic_captions`,
    `auto: true`; YouTube lists ~100 auto-translated languages — only keep the original-language
    auto captions + tr + en).
  * `site`: from `extractor_key`/`webpage_url_domain` → nice name (`siteNameFromUrl`).
* `args.ts` — **pure** `buildDownloadArgs({item, settings, paths, limitBytesPerSec, cookieFile})`.
  * Format: `formatSelector` (validated) or the selector for `qualityId`
    (`best` → `bv*+ba/b`; `hNNN` → `bv*[height<=NNN]+ba/b[height<=NNN]/bv*+ba/b`;
    `compat-*` → `bv*[vcodec^=avc1][height<=NNN]+ba[acodec^=mp4a]/b[ext=mp4][height<=NNN]/…`;
    `audio` → `ba/b` + `-x --audio-format best` (no re-encode); `audio-m4a` →
    `ba[acodec^=mp4a]/ba/b` + `-x --audio-format m4a` only when the stream is already AAC
    (otherwise keep original); `audio-mp3` → `ba/b -x --audio-format mp3 --audio-quality 320K`;
    `fmt:<id>` → `<id>+ba/<id>` for video-only, `<id>` otherwise).
    Vertical videos: height filters must work for 1080×1920 (filter on the short side if needed,
    e.g. `[height<=1080]` fails for a 1920-tall short — handle it, test it).
  * `--merge-output-format mp4/mkv` ('auto'), `mkv` ('mkv'), `mp4/mkv` ('mp4' with compat
    selectors). **Never** `--recode-video`.
  * `--embed-metadata`, `--embed-chapters`, `--embed-thumbnail` (only where the container
    supports it — check yt-dlp behaviour for webm), subtitles per request/settings
    (`--write-subs [--write-auto-subs] --sub-langs <langs> --embed-subs`; when `embed` is false
    keep `.srt` next to the video with `--convert-subs srt`).
  * `--no-playlist`, `-N` (concurrent fragments: the connections setting; on YouTube
    `youtubeConnections()`, half of it, 1…8; 1 under a speed limit and after a fallback), `--limit-rate <n>`
    when limited, `--retries 10 --fragment-retries 10 --file-access-retries 5`, `--no-mtime`,
    `--windows-filenames`, `--continue`, `--newline`, `--progress`, progress templates and
    `--print` lines (below). Output: `-o <outputDir>\<escaped base>.%(ext)s` with the base from
    `request.filename` or the title → `sanitizeFileName` → `uniqueBaseName(dir, base)` (decided
    on the first start, then frozen in `engineState` so resume continues the same `.part` files).
    Use `escapeOutputTemplate`.
* `progress.ts` — **pure** parser. Use machine-readable output only, e.g.
  `--progress-template "download:YKP %(progress)j"` (verify `%(progress)j` and `%(info.…)s`
  work), `--progress-template "postprocess:YKPP %(progress.status)s %(progress.postprocessor)s"`,
  `--print "before_dl:YKF %(requested_formats.:.format_id)j …"` or similar to learn the parts
  and their sizes, `--print "after_move:YKDONE %(filepath)s"`. Produce **one overall progress**
  across video+audio parts (weighted by sizes when known, else equal weights), with speed, ETA,
  `stage`, `partIndex/partCount`, `fragments`. Status: 'downloading' → 'merging' (Merger) →
  'processing' (other PPs). Unit-test with captured real output.
* `errors.ts` — **pure** stderr → `ErrorCode` + short English message. Cover at least:
  `Unsupported URL`, `DRM protected`, `Sign in to confirm your age`, `Sign in to confirm you’re
  not a bot` (note the curly apostrophe), `Private video`, `Video unavailable`, `members-only`,
  `This content isn't available` (Instagram), `rate-limit reached or login required`,
  `HTTP Error 404/403/429`, `not available in your country`/geo, `getaddrinfo`/timeouts,
  `No space left on device`/`[Errno 28]`, `Permission denied`/`[Errno 13]`, live events.
* `download.ts` — the `DownloadTask` for media:
  * spawn, feed parsed progress/status/meta to the callbacks, `onEngineState({outputDir,
    base, …})` on start, resolve with the final path from `YKDONE` (verify it exists) and size.
  * `pause()` → kill tree → `done` rejects `EngineError('paused')`, partial files stay; next
    `start()` with the same engineState resumes (`--continue` + same output template).
  * `cancel()` → kill tree → delete only our partials in `outputDir`: `<base>.*.part`,
    `<base>.*.ytdl`, `<base>.f<id>.*` intermediates, `<base>.temp.*`, partial subtitle /
    thumbnail files. Never delete anything that does not start with our base. Reject 'canceled'.
  * non-zero exit → map stderr → reject `EngineError(code)`; delete the cookie file always.
  * Speed limit: `ctx.limiter.acquire()` → `--limit-rate share()` at spawn; release on exit.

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

**YouTube: range fragments, then fallbacks** (`download.ts` `YouTubeTransport`). YouTube serves
plain files, which yt-dlp fetches over one connection, video then audio. Probe and download pass
`--extractor-args youtube:formats=dashy` (`EXTRACTOR_ARGS`): every format with a known size becomes
10 MiB `range=` fragments under the same format id, so `-N` (`youtubeConnections()`: 4 for the
default 8) fetches one format over several connections. YouTube downloads also get
`--abort-on-unavailable-fragments` (a skipped fragment would be 10 MiB missing from the video), but
no `--throttled-rate`: yt-dlp compares it with the average speed of each single HTTP request, so
with `-N 4` every fragment connection carries a quarter of the line, and on a line under about
400 KiB/s it re-extracted the page every few seconds without end (a fragment run it broke off kept
its `.part` open, so the finished file could not be renamed). On HTTP 403, 429 or fragments that
could not be fetched — only once the run got past extraction, and only in its ERROR lines (a
subtitle refused with 429 is a warning), never for a full disk, a folder it cannot write or a
missing ffmpeg — the download goes on once with whole formats over one connection, the page
extracted again (`plain`), then once more over IPv4 (`ipv4`, `--force-ipv4`). The mode is kept in `engineState.yt`;
a resume goes on the way it went, and a state written before dashy existed goes on `plain`:
fragments appended to a `.part` a plain download wrote would corrupt it (the other way round is
safe: fragments are appended in order, so a fragment run's `.part` is a prefix). After a fallback
the fragment run's `.ytdl` / `-Frag` files are removed. No aria2c.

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
fragment concurrency for HLS/DASH (16 vs 8 needs two runs of the 170 MB stream), no `+faststart`
on intermediate ffmpeg passes (about 0.3 s per GB per MP4 pass, nothing on these sizes), sparse
`.part` files (matter on hard disks, not on NVMe), the HLS DRM peek in parallel with queuing
(about 0.5 s per HLS probe, and a DRM video could start before it is refused), a shorter HTTP
pre-probe timeout (only changes how long an unanswering host is waited for).

## 3. Engine facade (`src/main/engine/index.ts`)

`createEngine(opts)` implements `Engine`:
* `init` → binaries; status listener; never throws (state 'error' + AppError).
* `probe(req, settings, signal)`:
  1. invalid URL → `{type:'error', error:{code:'invalid-url'}}`.
  2. `req.force === 'file'` → HttpEngine probe → `{type:'file'}`.
  3. known media host (`isKnownMediaHost`) → yt-dlp directly.
  4. otherwise HttpEngine.probe (short timeout ~8 s): `isFile` → `{type:'file'}`; `manifest` →
     yt-dlp on the URL (with headers/cookies) and use `titleHint` as title when yt-dlp's title is
     generic (`master`, `index`, `playlist`, `chunklist`, `manifest`, `videoplayback`, the id …);
     HTML / HTTP error → yt-dlp.
  5. yt-dlp `unsupported`/nothing found and `req.candidates` present → try candidates in order
     (HLS/DASH master first, then the largest `video`), via yt-dlp or HttpEngine; merge useful
     info (title from `titleHint`, `headers` incl. Referer = pageUrl) into the result.
  6. DRM (yt-dlp says so, or manifest has Widevine/PlayReady/FairPlay key systems) → `drm`.
* `start(item, ctx, cb)` → `item.kind === 'file'` → HttpEngine.start; else yt-dlp task.
* `discard(item)` → kind file → HttpEngine.discard; media → delete partials (same rules as cancel).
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
* Live (`YAKALA_LIVE=1`): YouTube `https://www.youtube.com/watch?v=jNQXAC9IVRw` (19 s) probe +
  download best + ffprobe equality vs the chosen format; probe a modern YouTube video and a
  Short (find candidates with `yt-dlp "ytsearch5:…" --flat-playlist -J`, keep downloads small
  — prefer ≤ 60 s videos); a YouTube playlist probe; and try a few other public sites (Vimeo,
  Dailymotion, Reddit, TikTok, SoundCloud) — record which work. Put downloads under
  `test-output/engine-live/` and delete large files afterwards.

Report: what you verified for real (with numbers: probe times, download speed, ffprobe
comparisons), what you could not, JS-runtime decision, integration notes for the shell
(how to construct `createEngine`, what `nodeRuntime` to pass, when to call `update`).
