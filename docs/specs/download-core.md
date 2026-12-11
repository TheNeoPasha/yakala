# Spec — download-core (HTTP file engine, rate limiter, settings, store, download manager)

Read `docs/ARCHITECTURE.md`, `src/shared/types.ts`, `src/shared/constants.ts`,
`src/main/contracts.ts`, `src/main/util/*.ts` first.

You own: `src/main/engine/http/**`, `src/main/core/limiter.ts`, `src/main/core/settings.ts`,
`src/main/core/store.ts`, `src/main/core/manager.ts`, `tests/core/**`, `tests/http/**`.

The yt-dlp engine/facade (`createEngine`) is written in parallel by another agent — the manager
only depends on the `Engine` interface; test it with a **fake engine** you write in your tests.

## 1. HTTP file engine — `createHttpEngine({log, tempDir})`

Use `undici` (`request()` / `Agent`, `ProxyAgent` when `settings.proxy` is set; SOCKS4 proxies are
reported as unsupported for files). No electron imports. The limits and times that tests have to
change are fields of `DEFAULT_HTTP_TUNING` (`task.ts`).

| File | What it holds |
| --- | --- |
| `task.ts` | one download: plan, connections, retries, finish, reporting |
| `segments.ts` | who brings which bytes (pure) |
| `checkpoint.ts` | when a resume state may be handed out |
| `state.ts` | the resume state and its checks |
| `links.ts` | what a link and an answer say about themselves (pure) |
| `net.ts`, `headers.ts` | requests, redirects, errors; which header and cookie may go where |
| `sparse.ts`, `fsops.ts`, `motw.ts` | Windows' files |
| `hostcaps.ts` | how many connections a host took (20 minutes, in memory) |

### 1.1 Probe

`probe(url, opts)`:
* `GET` with `Range: bytes=0-0` (many servers mishandle HEAD), follow redirects (≤ 10), timeout
  (default 8 s), abort the body right after the headers.
* 206 + `Content-Range: bytes 0-0/N` → `resumable: true`, size N. 200 → size from
  `Content-Length`, resumable when `Accept-Ranges: bytes`.
* `contentType`; `isHtml` for `text/html`/`application/xhtml+xml`; `manifest: 'hls'` for
  `application/vnd.apple.mpegurl|application/x-mpegurl|audio/mpegurl` or a `.m3u8` path;
  `'dash'` for `application/dash+xml` or `.mpd`; `isFile = !isHtml && !manifest` (and status < 400).
* An answer that only calls itself a page (no file name in `Content-Disposition`, a link that does
  not end like a page) is looked into: the first 4 KiB, with a second request on the same connection
  where the range brought one byte. Here it needs a byte that no text has (a control character) to
  count as a file: a page that begins in an unusual way has to stay a page, because yt-dlp reads
  pages. The download itself (1.3) is less strict.
* `refusal`: `browser-check` or `link-expired`, when a refusal (status ≥ 400) or a page says so
  (1.3).
* File name: `Content-Disposition` (RFC 6266 incl. `filename*=UTF-8''…`, quoted, Turkish
  characters), else the last path segment of the final URL (percent-decoded), else `download`
  + extension from the MIME type. Sanitize with `sanitizeFileName` (keep the extension).

### 1.2 Requests

* Headers: `opts.headers` (Referer, Origin, User-Agent …; default UA = a current desktop Chrome UA
  string) + `Cookie` built for each host from the `cookies` that match the URL (domain incl.
  host-only, path prefix, secure, not expired). Cookies travel as records only; a `Cookie` header is
  dropped.
* Redirects are followed by hand, and every hop gets what belongs to it. At another origin (scheme,
  host or port) only what a browser would send goes along (User-Agent, Accept, Accept-Language,
  Origin, Referer): no `Authorization`, no API key; of the Referer only its origin, and nothing from
  https to http.
* Extra connections go straight to where the first answer came from, with the headers that were sent
  **there**, and save the redirect. When that address gives no more (4xx except 429, or a web page),
  the link itself is asked again: it leads to a new one.
* `item.request.finalUrl` (memory only, never saved): where the link led when it was looked at
  moments ago. It is asked first; if it is refused, the link is. After a 429 nothing is asked twice.

### 1.3 What is the file, and why not

`200`, `203` and `206` bring a file. (202, 204 … are 2xx too, and have none.) An answer typed as a
web page is judged by its first 4 KiB, and so is one typed as plain text, JSON or XML when the
download goes by the name of something else (`.mp4`, `.zip` …; not `.ts`, which is TypeScript too).
Not when it names itself a download (`Content-Disposition` with `attachment` or a file name), or the
download goes by a name that ends like a page (`rapor.html`), or it comes out of a file of exactly
the known size:

| The first bytes | It is |
| --- | --- |
| nothing at all; tags that pages begin with; packed (`Content-Encoding`) although that was not asked for | a page |
| a short text (all of it within the 4 KiB, no control character), and no text file was asked for (`.txt`, `.srt`, `.json` …) | a message such as "one download at a time" |
| anything else | the file: scripts that send files often leave the type at `text/html` |

A page or a message ends the download as `browser-check` (Cloudflare and AWS WAF say so in a header,
others in the page's title) or `not-a-file`, and nothing has been created in the folder by then. A
**finished** file of at most 1 MiB under a binary type (`.mp4`, `.zip` …) that is an HTML page in
truth is deleted and reported as `not-a-file`, and the name in its state goes with it: the next
download may get that name.

| Refusal | Code |
| --- | --- |
| 401, 403 | `login-required` |
| 404, 410 | `not-found` |
| 4xx whose words say "expired", or of a link whose own date is over (signed S3, Google, Azure, CloudFront, Akamai links) | `link-expired`: "has expired" |
| 403, 404, 410 of a file that was there (bytes have come, or its size is known from when it was added) | `link-expired`: "no longer works"; whether the link ran out or the session ended is not known |
| a check for robots, with whatever status | `browser-check`, never retried |
| 429 | `rate-limited`, retried |
| 407; 451 | `network` (the proxy wants a password); `geo-blocked` |
| 408, 425, 5xx (not 501, 505), broken connections, time-outs | `network`, retried |
| 400, 403, 405, 406, 416, 501 to a request with a range | once more without a range; for a running download see 1.4 |
| 416 `bytes */0` to `bytes=0-` | an empty file |

The date in a link only explains a refusal. It never refuses or changes anything beforehand: a
computer whose clock is wrong loses nothing.

Retries: 1, 2, 4, 8, 15, 30 s, at least `Retry-After`. A `Retry-After` above 60 s is not waited out
in silence: the download fails with that wait, and the manager knows it (`retryAfterMs`). A
connection that brought 1 MiB before it broke counts its failures anew.

### 1.4 Connections

`start(item, ctx, cb)` → `DownloadTask`. Target: `item.outputDir` + (`request.filename` + ext of the
probed name, or the probed name), made unique with `uniqueBaseName`, written to `<final>.part`.

* **Dynamic segmentation**: if the server knows ranges and the size is ≥ 2 MB, start
  `min(settings.connections, what the host took lately, ceil(size / 1 MB))` connections over equal
  pieces. Each connection writes with positional writes; the file gets its size first. Respect
  `ctx.limiter.take(bytes, signal)`.
* **Ask first, divide afterwards.** A connection without work asks the server for the upper half of
  the largest running piece (if at least 2 × 512 KB are left of it). Only when the server has
  answered with those bytes is the piece divided; a refusal changes nothing for the connection that
  is downloading it. A connection that finds every large piece being divided waits for the outcome
  and looks again.
* **No stream is given up for a piece nobody brings.** An answer that goes on past the end of its
  piece is read on into the next one while that is untouched and nobody streams it (`joinNext`): a
  link that serves a single request is downloaded over that one.
* **While one connection streams, no answer to another one fails the download.** The connection that
  was refused ends. After 403, 429 or 503 the number that streamed at once becomes the host's cap
  for 20 minutes; after a refusal of another kind (expired, gone, a web page) the link is not asked
  for halves any more.
* When nothing streams: a range that is refused, or answered with other bytes than asked for, where
  ranges worked before is asked once more, then the whole file is fetched over one connection; what
  is there is thrown away only when the whole file really comes. A web page in place of the bytes:
  once more, then the download ends.
* An answer counts for a range only if its `Content-Range` covers the first byte asked for (up to 8
  MiB before it are skipped), its length fits that range, and the total is the known size. A 200
  with the whole file is read from the place that is needed if that is within the first 8 MiB.
* **Another file**: another total, or an ETag **and** a date that both differ (servers behind one
  address may spell the ETag of the same file differently). The download starts over under the same
  name (at most three times per run) and says so (`progress.restarted`).
* The last byte that is there ends every connection that still waits for an answer.
* Non-resumable or unknown size → one streaming connection; pause = abort, the next run starts from
  zero (`resumable: false` in the state).

### 1.5 Resume state

`cb.onEngineState({engine: 'http', v: 1, url, finalUrl, partPath, finalPath, size, etag,
lastModified, resumable, segments: [{start, end, pos}], downloaded, durable?, sparse?, since?})`;
`finalUrl` without its query (a signed address is nothing to keep).

**A `.part` has one owner.** When somebody deletes it in the folder, its name is free, the next
download with that name gets it, and the states of both name one file. It is the one's that made it
last (`since`; `belongsToLater()` in `state.ts`): the other one begins anew with a name of its own, and
neither a retry nor removing that row touches the file.

**A state never claims a byte that is not on the disk.** `write()` returns when Windows has the
bytes in memory; after a power cut the file has its full size, with zeros where bytes never arrived.
Therefore, always in this order:

1. take the state as of now,
2. flush the file (`datasync`),
3. hand **that** state out.

* Every 2 s; on a disk whose flush takes long less often, so that flushing takes at most a tenth of
  the time; the pause between two is never longer than 30 s. The flush runs on a second handle
  (opened for the first checkpoint only): Windows does one operation at a time per handle, and on
  the writing one every connection would wait for it.
* Pause and failure: one last checkpoint, waited for at most 3 s. On a slower disk the state of the
  last finished one stays: a little is fetched again, nothing wrong is ever claimed.
* A drive that cannot flush (some network drives): the state is handed out as it is, without
  `durable`. A flush the device refuses (disk full, I/O error) ends the download.
* Before a `.part` is emptied (the file changed, the whole file comes over one connection) a state
  that claims nothing is handed out, and `cb.saveNow()` brings it to the disk first (waited for at
  most 5 s).
* The finished file is flushed before it gets its name.

Resuming: the `.part` must have the full size, the ranges must fit. `If-Range` with the strong ETag
or the date; a 206 must come out of a file of the same size, with the same ETag (or the same date
where there is no ETag). Where the server cannot vouch for the file (no strong ETag, no date), or
the state has no `durable` (written by 1.0.5, or on a drive that cannot flush), the last 64 KiB
**before every resume point** are fetched again and compared with the file. 200, 416 or bytes that
differ → starts over under the same name. A state of 1.0.5 may claim more than those 64 KiB wrongly
after a power cut; that is not found (known limit).

### 1.6 Sparse `.part` files

Connections write at far offsets from the first second on, and Windows fills an ordinary file with
zeros up to each of them: a 4 GiB file over eight connections cost 3.5 GiB of extra writes. So a
file of at least 256 MiB that is to come over more than one connection is marked as sparse with
Windows' own `fsutil` (by its full path, no administrator rights) before it gets its size, and the
mark goes when it is complete. Best effort: FAT, exFAT and most network drives have no sparse files,
paths `\\server\…` are not asked, and then everything is as without.

* **The switch**: `SPARSE_PARTS` in `sparse.ts`. `false`, and every `.part` is an ordinary file
  again; one that was begun as a sparse file still ends as an ordinary one. The code and the tests
  work either way.
* Disk space: a sparse file takes its space only as it fills up. What the running ones still need on
  a drive is spoken for (`TaskDeps.space`): a new download is refused with `disk-full` when the rest
  is too small for it, and the message says how much running downloads need. Paused ones hold
  nothing: if the disk was filled meanwhile they end with `disk-full` and can go on later. Windows
  reports more free space than is really left for them.
* The finished file lies on the disk in more pieces than an ordinary one, in the order in which the
  bytes came. `tests/http/sparse-disk.bench.test.ts` measures what that means for a disk (2 GiB,
  eight connections; "ordinary → sparse"):

| | Full speed | 12 MiB/s (a line of 100 Mbit/s) |
| --- | --- | --- |
| NVMe SSD: time | 4.9 s → 3.5 s | the line decides |
| NVMe SSD: written | 3.7 GiB → 2.0 GiB | |
| NVMe SSD: the finished file read once | 0.9 s → 0.7 s (about 1300 pieces) | |
| Hard disk: time | 88 s → 23 s | 171 s → 171 s |
| Hard disk: written | 3.7 GiB → 2.0 GiB | 3.7 GiB → 2.1 GiB |
| Hard disk: the finished file read once | 12 s → 20 s | 32 s → 72 s (28 MiB/s) |

  A hard disk moves its head for every piece, so the file is read more slowly afterwards: 28 MiB/s
  are still far more than a video from the web needs, and a fast line is used fully instead of for a
  quarter. That is why the switch is on.

### 1.7 Disk, progress, end

* Disk: `fs.statfs` free space check before preallocation → `disk-full`; EACCES/EPERM →
  `permission`; ENOSPC while writing → `disk-full`. Disk errors are never retried.
* Progress via `cb.onProgress`: `downloadedBytes`, `totalBytes`, `percent`, `speed` (moving
  average over ~3 s, not instantaneous), `eta`, `connections`, `stage: 'file'`, `restarted`. Call
  `cb.onStatus('downloading')` once at start and `cb.onMeta({filePath, ext, title?})` as soon as
  the final name is known.
* Done: verify received bytes == size (when known), flush, close, rename `.part` → final (re-check
  uniqueness at that moment), mark it as downloaded from the internet, resolve `{filePath, size}`.
  `pause()` → abort sockets, flush state, reject `EngineError('paused')`. `cancel()` → abort, delete
  `.part`, reject 'canceled'.
* `discard(item, others)` deletes the `.part` of a non-running item: the one that its state names (only
  inside `item.outputDir`, see `isPathInside`), and only while it is this one's (1.5). Without a state
  nothing of it is there, and what lies beside `item.filePath` is another download's.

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
(~1 s), `flush()`. **Strip `request.cookies` and `request.finalUrl` before writing** (never persist
cookies or signed addresses). On load
validate the shape, drop garbage. An item whose `request.clip` (a part of a video) cannot be read
(`coerceClip`, `src/shared/clip.ts`) is dropped too: without it the item would come back as a
download of the whole video. Keep at most ~5000 finished items (oldest finished dropped).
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
    invalid ones become `failed` items with `invalid-url`, never throw for user input; a `clip` that
    is no usable part (`coerceClip`: seconds from the beginning, at least one second apart), or one
    for a file, is invalid as well: the whole video is not what was asked for;
  * duplicate guard: the same request as asked (link, `qualityId`, `formatSelector`, subtitles,
    file name, output folder as written and, for a part of a video, its start and end; kept as
    `dedupeKey`, which for whole videos is what it was in 1.0.5) already active (queued / probing /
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
  * a part of a video (`request.clip`): `request.duration` stays the length of the whole video,
    `item.duration` is the part's, and `expectedSize` is an estimate for the part (`clipBytes`,
    `progress.totalApprox`). After the probe the item fails with `unsupported` when less than a
    second of the video is left at the part's start, when the link is a file, and when it is a list
    without a video of its own;
  * missing `qualityId` → `settings.defaultQuality` (`ask` → `best`);
  * `startPaused` → `paused`; else `queued`;
  * returns the created items immediately (probing continues in the background).
* `engine.start(item, {settings, limiter, cookies, others}, callbacks)`: callbacks update the item
  (`progress`, `status`, `title`/`filePath`/`ext` …, `engineState`) and mark it dirty. `others()`
  gives the rows of the list, only to be read: what 1.0.5 left unfinished can be another row's
  (engine-media.md 2d). `done` resolves → `completed` (`completedAt`, `progress.percent = 100`,
  `filePath`, final size, and `missingPieces` when the site did not have all of the video) →
  `onCompleted`. Rejects: `paused` → `paused`; `canceled` → `canceled`; others → `failed` with
  `error`. **Auto-retry** transient failures (`network`, `rate-limited`, `pieces-refused`) up to 2
  times with 5 s / 20 s backoff before marking failed; not when the server asked for a longer wait,
  and counted anew once the download got on. **One rule for a site that complains** (`engine/session.ts`,
  `sessionAtRisk`): `rate-limited` together with the person's cookies is never tried again by
  itself, because that is how accounts get locked. The queue asks it for media (for a file 429 is
  about connections, and there the waits are kept to), the yt-dlp engine before every other way it
  knows (engine-media.md).
* `take(req)` (files only): a download the browser is running (docs/extension-protocol.md §3, mode
  `take`). It starts **at once, also when every place of the queue is taken** (`maxConcurrent` does
  not count it out: the browser's own download runs already), and answers when its first bytes have
  arrived and the size is the browser's, at most 8 s later. Only then does it enter the list, and
  the list is on the disk before the answer goes out, because the browser drops its download on it.
  Anything else (a refusal, a web page, another or an unknown size where the browser knows one, no
  answer in time, Yakala closing) → `{ok: false, error}`, and nothing is left: no row, no file, no
  part. The same offer twice gets the same answer. For a link that is in the list already: taken
  (`duplicate`) while that download brings bytes and has the same size, else refused, because one
  that waits or is paused may never get the file.
* `pause(ids)`: running → `task.pause()`; queued/probing → `paused`. `resume(ids)`: paused →
  queued. `retry(ids)`: failed/canceled → reset `error`, keep `engineState` only if the engine
  can resume, → queued. `cancel(ids)`: running → `task.cancel()`; paused/queued →
  `engine.discard(item, others)` → `canceled`. `remove(ids, {deleteFiles})`: cancel if active, delete the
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
  cookies) and `applyMedia` keeps what the engine matches on — the cookies, the headers
  (`info.headers` merged in) and the URL the probe returned (`info.url`); the original link becoming
  `pageUrl`, i.e. a Referer, is ignored by that match. The Add dialog's requests carry `info.url`
  and the row's exact-id selector the same way.
* `dispose()`: give up the offers being decided (`take`: the browser goes on), pause every running
  task (partials kept), flush store + settings.

## 6. Tests

* `tests/http/`: local `node:http` server with: range support + throttling; no-range server;
  `Content-Disposition` with `filename*=UTF-8''%C5%9Eark%C4%B1%20%C4%9F%C3%BC%C5%9F.mp4`;
  intermittent 503s (retry); ETag change between pause and resume (restart); redirect chain;
  HTML page (probe isHtml); m3u8 (probe manifest). Assert SHA-256 of the result equals the
  source for normal, paused+resumed, and dynamic-split downloads; >1 connection used; cancel
  leaves no files; speed limit roughly respected (±30 %).
  What can go wrong has files of its own:
  * `connections`: the connections of one download among each other; `segments`: dividing the work,
    with a seeded random run; `handles`: every file handle is closed, also when Windows takes its
    time to open one.
  * `checkpoint` (the order: take, flush, hand out), `powercut` (every byte whose flush had not
    ended is zeros afterwards, the real engine goes on from the last state), `crash-resume` (the app
    was killed), `resume-check` (nobody vouches for the file).
  * `refusals`, `links`: one-time links, links that run out, login and check pages, files typed as
    pages, for the download and the probe; `redirect-headers`: which header may go where;
    `politeness`: waits and caps.
  * `sparse`: the mark while a file grows and while it is paused, gone in the end. Skipped where
    `fsutil` refuses.
  * `chaos`: the real engine against a server that misbehaves at random (short answers, resets, 200
    instead of 206, a wrong `Content-Range`, late or no headers, refused connections, pages,
    addresses that run out), with pauses, frozen states as after a power cut and retries at random;
    whatever a saved state claims must be in the part, and the finished file must be the server's. A
    few seconds in the suite; `YAKALA_CHAOS=<minutes>` as long as you like,
    `YAKALA_CHAOS_SEED=<seed>` repeats a run.
  * Opt-in, offline: `ab-bench` (`YAKALA_AB=<folder of another version>`: is this one as fast?
    Every run is a process of its own, in random order; only what is surely slower fails),
    `sparse-disk.bench` (`YAKALA_DISK=<empty folder on the disk to measure>`: ordinary against
    sparse files; time, bytes written, pieces on the disk, time to read the file once). Their server
    runs in a process of its own (`bench-server.ts`).

    1.0.6 against 1.0.5 on an SSD, 15 rounds, in brackets where the difference surely lies: files of
    3 MiB −2 % (−7 to +4) and, measured once more, −6 % (−8 to −3); 256 MiB as fast as it goes −33 %
    (−41 to −25); 2 GiB −52 % (−65 to −32, 5 rounds); 32 MiB at 4 MiB/s per connection −2 % (−6 to
    +1); 48 MiB from far away, 120 ms to the headers, uneven connections +1 % (−1 to +2).

    The server writes 64 KB at a time there. With 256 KB the files of 3 MiB took +6 % (+3 to +9): in
    both versions most of them wait once or twice for a tick of Windows' timer (15.6 ms) in the middle
    of a connection on 127.0.0.1, in this one more often on the first connection. Why was not found;
    with smaller pieces hardly any file waits.
* `tests/core/`: limiter fairness/abort; settings validation + atomic persistence; store strips
  cookies; manager with a fake engine: queue order, concurrency limits incl. live change,
  pause/resume/cancel/retry/remove transitions, probing path (video / file / playlist expansion /
  error), duplicate guard, auto-retry, restart recovery (`init()` from a saved file), event
  throttling, stats. `manager-take`: taking over a browser's download, and that whatever goes wrong
  before the first bytes leaves no trace.
* `tests/engine/session-at-risk.test.ts`: a site that complains to a request with the person's
  session is not asked again, in no way, also through the real queue.

Report: what passed, measured speeds (e.g. 1 vs 8 connections against a throttled local
server), integration notes for the shell, any contract change you need.
