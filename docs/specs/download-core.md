# Spec — download-core (HTTP file engine, rate limiter, settings, store, download manager)

Read `docs/ARCHITECTURE.md`, `src/shared/types.ts`, `src/shared/constants.ts`,
`src/main/contracts.ts`, `src/main/util/*.ts` first.

You own: `src/main/engine/http/**`, `src/main/core/limiter.ts`, `src/main/core/settings.ts`,
`src/main/core/store.ts`, `src/main/core/manager.ts`, `tests/core/**`, `tests/http/**`.

The yt-dlp engine/facade (`createEngine`) is written in parallel by another agent — the manager
only depends on the `Engine` interface; test it with a **fake engine** you write in your tests.

## 1. HTTP file engine — `createHttpEngine({log, tempDir})` (IDM-class)

Use `undici` (`request()` / `Agent`, `ProxyAgent` when `settings.proxy` is set; SOCKS proxies
may be reported as unsupported for files). No electron imports.

`probe(url, opts)`:
* `GET` with `Range: bytes=0-0` (many servers mishandle HEAD), follow redirects (≤ 10), timeout
  (default 8 s), abort the body right after the headers.
* 206 + `Content-Range: bytes 0-0/N` → `resumable: true`, size N. 200 → size from
  `Content-Length`, resumable when `Accept-Ranges: bytes`.
* `contentType`; `isHtml` for `text/html`/`application/xhtml+xml`; `manifest: 'hls'` for
  `application/vnd.apple.mpegurl|application/x-mpegurl|audio/mpegurl` or a `.m3u8` path;
  `'dash'` for `application/dash+xml` or `.mpd`; `isFile = !isHtml && !manifest` (and status < 400).
* File name: `Content-Disposition` (RFC 6266 incl. `filename*=UTF-8''…`, quoted, Turkish
  characters), else the last path segment of the final URL (percent-decoded), else `download`
  + extension from the MIME type. Sanitize with `sanitizeFileName` (keep the extension).
* Headers: `opts.headers` (Referer, Origin, User-Agent …; default UA = a current desktop Chrome
  UA string) + `Cookie` built from `opts.cookies` that match the URL (domain incl. host-only,
  path prefix, secure, not expired).

`start(item, ctx, cb)` → `DownloadTask`:
* Target: `item.outputDir` + (`request.filename` + ext of the probed name, or the probed name),
  made unique with `uniqueBaseName`. Write to `<final>.part`; keep resume state in
  `engineState` via `cb.onEngineState` (`{partPath, finalPath, url, size, etag, lastModified,
  segments:[{start,end,pos}] }`) about every 2 s and on pause. If `engineState` exists and the
  `.part` file is there, resume: send `If-Range` (ETag or Last-Modified); if the server answers
  200 instead of 206 the file changed → restart from zero.
* **Multi-connection with dynamic segmentation** (the IDM trick): if resumable and size ≥ 2 MB,
  start `min(settings.connections, ceil(size / 1 MB))` connections over equal segments. When a
  connection finishes its segment it takes over **half of the largest remaining segment**
  (if that remainder ≥ 2 × 512 KB), so all connections stay busy to the end. Each connection
  writes with positional writes (`filehandle.write(buf, 0, len, position)`); preallocate with
  `truncate(size)`. Respect `ctx.limiter.take(bytes, signal)`.
* Non-resumable or unknown size → one streaming connection; pause = abort (resume restarts
  from zero; mark this in engineState so the UI could warn).
* Retries per connection: network errors / 5xx / 429 → up to 6 attempts with exponential
  backoff (1, 2, 4, 8, 15, 30 s, honour `Retry-After`); 401/403/404/410 → fail with
  `not-found`/`login-required`-style codes. Server that suddenly ignores ranges → fall back to
  fewer connections rather than failing.
* Disk: `fs.statfs` free space check before preallocation → `disk-full`; EACCES/EPERM →
  `permission`; ENOSPC while writing → `disk-full`.
* Progress via `cb.onProgress`: `downloadedBytes`, `totalBytes`, `percent`, `speed` (moving
  average over ~3 s, not instantaneous), `eta`, `connections`, `stage: 'file'`. Call
  `cb.onStatus('downloading')` once at start and `cb.onMeta({filePath, ext, title?})` as soon as
  the final name is known.
* Done: verify received bytes == size (when known), close, rename `.part` → final (re-check
  uniqueness at that moment), resolve `{filePath, size}`. `pause()` → abort sockets, flush
  state, reject `EngineError('paused')`. `cancel()` → abort, delete `.part`, reject 'canceled'.
* `discard(item)` deletes `.part`/state for a non-running item (only paths inside
  `item.outputDir`, see `isPathInside`).

## 2. Rate limiter — `createRateLimiter(bytesPerSec = 0): RateLimiter`

Token bucket shared by every download. `take(bytes, signal)` resolves immediately when
unlimited, otherwise waits fairly (FIFO, chunks larger than the bucket are split); rejects on
abort. `acquire()` registers a consumer (e.g. a yt-dlp process) and `share()` returns
`limit / consumers` (0 = unlimited) so yt-dlp processes get `--limit-rate`. `setLimit` applies
immediately to waiting takers. yt-dlp applies `--limit-rate` per fragment thread, so a limited
yt-dlp run uses `-N 1`. No yt-dlp run gets `--throttled-rate` (engine-media.md §2b).

## 3. Settings store — `createSettingsStore({filePath, defaults, log, onProblem?})`

Load JSON (missing file → defaults). The same rules hold for the download list (`downloads.json`,
store.ts): a corrupt or wrong-shape file is moved to `<file>.corrupt-YYYYMMDD-HHMMSS` (the newest 5
kept) and the app starts from the defaults / an empty list; a file that cannot be read (EBUSY,
EPERM, EACCES, EAGAIN: another program holds it) is retried for about 1.5 s, then left alone, and
the first save writes the new file to its temp file, moves the old one to
`<file>.unreadable-<time>` and renames the new one into place; unreadable copies are never deleted.
A read-only target has its R attribute cleared when it is saved. Each of these is reported through
the optional `onProblem(kind, detail)` (`SavedFileProblemKind` in contracts.ts), which the shell
shows as a Windows notification. Then deep-merge with
defaults (`subtitles` is nested), **validate and clamp** every field (`maxConcurrent` 1..10,
`connections` 1..32, `speedLimitKBps` 0..10_000_000, `apiPort` 1024..65535, enums
`language/theme/defaultQuality/container/engineChannel`, `downloadDir` non-empty string,
`proxy` '' or `http|https|socks4|socks5://host:port`, `subtitles.langs` string[] ≤ 20). Atomic
write (temp file + rename), debounced ~300 ms, `flush()`. `update(patch)` returns the new
object; `onChange(cb)` fires with `(next, prev)` only when something actually changed.

## 4. Store — persistence of the download list (`store.ts`)

`<userData>/downloads.json` → `{ version: 2, items: DownloadItem[] }`. Atomic write, debounced
(~1 s), `flush()`. **Strip `request.cookies` before writing** (never persist cookies). On load
validate the shape, drop garbage. Keep at most ~5000 finished items (oldest finished dropped).
A file with no version or a version below 2 was written before the local key (1.0.3 or older), when
every program on the computer got `source: 'api'`: each such item is marked `preKey: true` on load,
and the mark is kept and written back. A `preKey` item is never an AI app's: not in an AI
connection's `status`/`items`, not answered by `reuse` or by the duplicate guard, and "Tekrar indir"
queues it as the person's (docs/extension-protocol.md §7).

## 5. Download manager — `createDownloadManager({engine, settings, limiter, storePath, log})`

* `init()`: load the store; items that were `probing/downloading/merging/processing` come
  back as `paused`; `queued` stay queued; then start the queue.
  Apply `settings.speedLimitKBps` to the limiter and keep it in sync with `settings.onChange`.
* Ordering: list newest first (UI), but start queued items oldest first (FIFO).
* Concurrency: `settings.maxConcurrent` downloads at once (changes apply live: start more
  when raised, let running ones finish when lowered). Probing (`status: 'probing'`) runs in a
  separate small pool (≤ 3) and does not take a download slot.
* `add(reqs)`:
  * validate each request (http/https URL, string lengths, header count/size, cookies ≤ 1000) →
    invalid ones become `failed` items with `invalid-url`, never throw for user input;
  * duplicate guard: the same request as asked (link, `qualityId`, `formatSelector`, subtitles,
    file name, output folder as written; kept as `dedupeKey`) already active (queued / probing /
    downloading / merging / processing / paused) → return that existing item. A `source: 'api'`
    request (a program with the local key) only gets an active `'api'` item that is not `preKey`,
    else a new one; any other request may get any active item;
  * `outputDir` = request.outputDir ‖ settings.downloadDir (+ sanitized playlist sub-folder when
    `request.playlist` and `settings.playlistSubfolder`); create the folder (`mkdir -p`);
  * playlist items: `request.filename` = `"<NN> - <title>"` (NN zero-padded to the count width)
    unless given;
  * no `kind` → item in `probing`; `engine.probe({url, pageUrl, headers, cookies, titleHint:
    title, noPlaylist: request.noPlaylist ?? true})` → video: fill title/thumbnail/site/
    duration/qualityLabel (label of the chosen QualityOption), `kind: 'media'`; file:
    `kind: 'file'`, title = file name, expectedSize; playlist: replace the placeholder item with
    one item per available entry (cap 1000, log the rest); error: `failed` with that error;
  * missing `qualityId` → `settings.defaultQuality` (`ask` → `best`);
  * `startPaused` → `paused`; else `queued`;
  * returns the created items immediately (probing continues in the background).
* `engine.start(item, {settings, limiter, cookies}, callbacks)`: callbacks update the item
  (`progress`, `status`, `title`/`filePath`/`ext` …, `engineState`) and mark it dirty.
  `done` resolves → `completed` (`completedAt`, `progress.percent = 100`, `filePath`, final
  size) → `onCompleted`. Rejects: `paused` → `paused`; `canceled` → `canceled`; others →
  `failed` with `error`. **Auto-retry** transient failures (`network`, `rate-limited`) up to 2
  times with 5 s / 20 s backoff before marking failed.
* `pause(ids)`: running → `task.pause()`; queued/probing → `paused`. `resume(ids)`: paused →
  queued. `retry(ids)`: failed/canceled → reset `error`, keep `engineState` only if the engine
  can resume, → queued. `cancel(ids)`: running → `task.cancel()`; paused/queued →
  `engine.discard(item)` → `canceled`. `remove(ids, {deleteFiles})`: cancel if active, delete the
  completed file when `deleteFiles` and it is inside `outputDir` (ignore if already gone; the
  shell may already have moved it to the recycle bin), drop the item, emit `onRemoved`.
  `pauseAll/resumeAll/clearFinished` as named. `refreshFiles()` sets `fileMissing` for completed
  items whose file no longer exists (call it in `init()` too).
* Cookies live only in memory (a `Map<id, CookieRecord[]>`), passed via `StartContext`.
* Events: `onItems` emits batches of changed items — progress changes throttled to ≤ 4/s per
  item, status changes flushed immediately (next tick). `onStats` after each batch
  (`ManagerStats`: counts, total speed, overall percent of active items with known size).
  `onCompleted`/`onFailed` exactly once per transition.
* Probe cache: `probe(req)` caches successful results ~10 min, de-duplicates concurrent identical
  probes and never caches errors. The key is `(url, noPlaylist, force)`, a hash of who asks (cookie
  names, never values; headers; `pageUrl`; the offered `candidates`; `titleHint`) and the settings
  that shape a result (container, default quality, proxy). A result read from the page itself (not
  `fromCandidates`) is also kept under the key without the offered candidates, which a probe that
  offers candidates looks at second; one built from offered candidates answers only the same offer.
* No second extraction: the engine keeps each successful probe's yt-dlp info JSON, without cookies
  (see `docs/specs/engine-media.md` §2b), and starts a media download from it on the item's first
  start when the item asks the way the probe did; a resume and the retry of a failed item hand over
  its `engineState`, so they read the page again. The manager hands nothing extra through: in the
  quick flow it probes with the item's own request (url, page, headers, titleHint, the in-memory
  cookies) and `applyMedia` keeps
  what the engine matches on — the cookies, the headers (`info.headers` merged in) and the URL the
  probe returned (`info.url`); the original link becoming `pageUrl`, i.e. a Referer, is ignored by
  that match. The Add dialog's requests carry `info.url` and the row's exact-id selector the same way.
* `dispose()`: pause every running task (partials kept), flush store + settings.

## 6. Tests

* `tests/http/`: local `node:http` server with: range support + throttling; no-range server;
  `Content-Disposition` with `filename*=UTF-8''%C5%9Eark%C4%B1%20%C4%9F%C3%BC%C5%9F.mp4`;
  intermittent 503s (retry); ETag change between pause and resume (restart); redirect chain;
  HTML page (probe isHtml); m3u8 (probe manifest). Assert SHA-256 of the result equals the
  source for normal, paused+resumed, and dynamic-split downloads; >1 connection used; cancel
  leaves no files; speed limit roughly respected (±30 %).
* `tests/core/`: limiter fairness/abort; settings validation + atomic persistence; store strips
  cookies; manager with a fake engine: queue order, concurrency limits incl. live change,
  pause/resume/cancel/retry/remove transitions, probing path (video / file / playlist expansion
  / error), duplicate guard, auto-retry, restart recovery (`init()` from a saved file), event
  throttling, stats.

Report: what passed, measured speeds (e.g. 1 vs 8 connections against a throttled local
server), integration notes for the shell, any contract change you need.
