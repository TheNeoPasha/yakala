# Yakala — browser extension ↔ app protocol (v1)

The browser extension (`extension/`) talks to the desktop app through a small HTTP API that the
app serves on the loopback interface (`src/main/core/api-server.ts`). The same files run in every
Chromium browser (Chrome, Edge, Brave, Opera, Opera GX, Opera Air, Vivaldi, Yandex, Chromium,
Thorium, Comet, Naver Whale, Cốc Cốc: loaded unpacked, with the pinned id) and in Firefox and its
forks (LibreWolf, Waterfox, Zen, Floorp: the Mozilla-signed `.xpi` that `scripts/build-firefox.mjs`
makes, which pairs with the app first, §2). This document is the contract between the two. Types
(`ProbeRequest`, `ProbeResult`, `DownloadRequest`, `CookieRecord`, `MediaCandidate`,
`ManagerStats`, …) are the ones in `src/shared/types.ts`.

## 1. Transport

| | |
|---|---|
| Base URL | `http://127.0.0.1:<port>/v1/<endpoint>` — always the IP literal, never `localhost` (no IPv6 / DNS detour) |
| Port | `settings.apiPort`, default **47821**. If it is taken (`EADDRINUSE`, or `EACCES` for Windows-reserved ranges) the app tries the next ports of the window: **47821 … 47830** for the default; for a custom port `P` it tries `P … P+9`. |
| Method | `POST` only (plus CORS preflight `OPTIONS`) |
| Request headers | `Content-Type: application/json` (charset, if given, must be UTF-8) and `X-Yakala-Client: extension/<manifest version> (<instance id>)` — the instance id since 1.1, 1.0.x sends `extension/<version>` alone (the MCP bridge sends `mcp/<bridge version>`, see §7). A paired add-on (Firefox, §2) also sends `X-Yakala-Pair: <secret>` |
| Body | one JSON **object**, UTF-8, ≤ **4 MB**; an empty body counts as `{}` |
| Response | JSON, `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Vary: Origin` |

### Envelope

```jsonc
{ "ok": true, ... }                                      // success (HTTP 200)
{ "ok": false, "error": { "code": "forbidden", "message": "Origin not allowed" } }
```

API-level error codes (HTTP status → `error.code`):

| HTTP | code | when |
|---|---|---|
| 400 | `bad-request` | invalid JSON / not an object / invalid UTF-8 / a field fails validation (message names the field, never echoes its value) |
| 403 | `forbidden` | bad `Host`, foreign `Origin`, missing/invalid `X-Yakala-Client`, preflight without an allowed `Origin`, `items` or `download` with `mode: "reuse"` asked by the extension, `download` with `mode: "take"` asked by anybody else |
| 403 | `key-required` | a program without the local key asks for something that needs it: `items`, or `download` with an `outputDir` or with `mode: "reuse"`; and an AI connection (`mcp/…`) without the key on `download` or `items` (§7) |
| 403 | `invalid-key` | an `X-Yakala-Token` that is not this app's local key, or any `X-Yakala-Token` on a request that carries an `Origin` (§7). Checked before the endpoint, so it answers every path |
| 403 | `not-paired` | an add-on whose origin is not pinned (`moz-extension://…`) that is not paired calls anything but `ping` and `pair` (also its preflight), or shows an `X-Yakala-Pair` that is not its secret (on every endpoint). The error names this Yakala (`error.store`, §3). The extension shows it as "Yakala'ya bağlan", never as "Yakala çalışmıyor" (§2) |
| 404 | `not-found` | unknown path (anything but `/v1/{ping,probe,download,open,status,items,pair}`, query string and one trailing `/` tolerated) |
| 405 | `method-not-allowed` | anything but `POST`/`OPTIONS` (response carries `Allow: POST, OPTIONS`) |
| 413 | `payload-too-large` | body > 4 MB (declared or streamed). Bodies up to 64 MB are drained first so the client gets a clean 413; beyond that the connection is closed |
| 415 | `unsupported-media-type` | `Content-Type` is not `application/json` |
| 409 | `pair-busy` | `pair`: another add-on's pairing request is waiting for the person (`Retry-After`) |
| 409 | `pair-hold` | `pair`: a pairing request was answered (**Bağla** or **Reddet**) less than 3 seconds ago; nothing is waiting, ask again after `Retry-After` (the extension does so once by itself) |
| 429 | `pair-denied` | `pair`: the person refused this add-on less than a minute ago (`Retry-After`) |
| 429 | `rate-limited` | `pair`: more than 3 pairing requests in 10 minutes from this add-on, or 10 from all add-ons together (`Retry-After`) |
| 500 | `internal` | unexpected failure (message is always just `Internal error` — no stack, no detail) |
| 503 | `busy` | more than 4 probes running *and* 32 waiting |
| 503 | `pair-unknown` | an `X-Yakala-Pair` while the app cannot read its paired browsers (§2, `paired-browsers.json`): the secret may still count, ask again (`Retry-After: 2`). The error names this Yakala (`error.store`, §3). The extension says "Yakala bağlantıyı şu an doğrulayamıyor" |

Probe problems at the *media* level (DRM, login, unsupported …) are **not** API errors: they come
back as `{ ok: true, result: { type: "error", error: AppError } }` (see `probe`).

## 2. Security model

Any web page can make the browser send requests to `127.0.0.1`, and a DNS-rebinding page can make
them look same-origin. The server checks, **in this order**, for every request:

1. **Method** — `POST`, or `OPTIONS` (preflight) → else 405.
2. **Host** — must be exactly `127.0.0.1:<bound port>` or `localhost:<bound port>` (case-insensitive) → else 403. Defeats DNS rebinding (`Host: evil.example:47821`).
3. **Origin** — if present, must be in `allowedOrigins` (`chrome-extension://ofpkeioflbiakhjbmbpbnlipfndfddgd`, from `EXTENSION_ORIGINS`), or be an origin that may pair (`moz-extension://<uuid>`, `PAIRABLE_ORIGIN`, only while the app has a pairing store: `deps.pairing`) → else 403. Browsers always send `Origin` on cross-origin POSTs, so web pages are refused here. Requests *without* `Origin` (local tools, tests) pass to step 4.
4. **`X-Yakala-Client`** — required, ≤ 200 chars, no control characters → else 403. A page cannot add a custom header without a CORS preflight, and preflights from foreign origins are refused → CSRF-proof even if a browser omitted `Origin`.
   **`X-Yakala-Token`** — optional. When present it must be the app's local key (§7) and the request must have **no** `Origin` → else 403 `invalid-key`, whatever the endpoint. Compared in constant time; never logged, never echoed.
   **`X-Yakala-Pair`** — only for an origin that may pair. When present it must be that origin's secret → else 403 `not-paired`, whatever the endpoint (503 `pair-unknown` while the app cannot read its paired browsers). Without it such an origin may call `ping` and `pair` only → else 403 `not-paired`. With the right secret it is the extension from here on (`source: 'extension'`, the same powers, CORS answers). Compared in constant time (SHA-256 digests, `timingSafeEqual`); never logged, never echoed.
5. **Body** — `Content-Type` → 415; size → 413; UTF-8 JSON object → 400.
6. **Validation** — every endpoint copies the fields it knows into a fresh object; unknown fields are dropped; wrong types/lengths → 400. Never trusted blindly.

The Chromium extension's id is pinned by the `key` in `extension/manifest.json`, so the
allow-listed origin is the same in every Chromium browser and for unpacked installs, too: it never
pairs. Never is a `moz-extension://` origin accepted without a pairing.

### Pairing (Firefox, and any extension whose origin cannot be pinned)

Firefox gives every add-on install a random origin, `moz-extension://<uuid>` (per profile, new
after a reinstall), so it cannot be written into `EXTENSION_ORIGINS`. Accepting any such origin
would let every other Firefox add-on, even one without permissions, queue downloads, make yt-dlp
probe addresses in the home network, open Yakala's dialogs and read the recent downloads. So the
person approves the add-on once in Yakala's window (`src/main/core/pairing.ts`,
`extension/lib/pairing.js`):

1. The add-on makes a short random code, `K7Q-2M9` (six symbols of `A–Z 2–9` without `I`, `O`, `0`,
   `1`), and sends `POST /v1/pair {ext: {version, browser, instance}, code}`. Only once the app took
   the request does the add-on show the code, in its popup and its in-page panel: another add-on
   that reads the page cannot get a request of its own in with that code.
2. Yakala's window comes to the front with "Firefox'taki Yakala eklentisi bağlanmak istiyor.
   Tarayıcıdaki kod: K7Q-2M9" and the request to press **Bağla** only when the code is the one the
   add-on shows in the browser — **Bağla** / **Reddet** (Esc refuses too; Reddet has the focus).
   When the window was hidden a Windows notification appears as well ("İncelemek için tıkla": the
   click only shows the window).
3. **Bağla**: a 32-byte random secret is made. The app keeps
   `{origin, sha256(secret), browser, instance, pairedAt, lastSeen}` in
   `<userData>/paired-browsers.json` (mode 0600, never logged) and hands the secret out exactly once,
   as the answer to the add-on's next `pair` poll, together with this Yakala's id (`store`, §3). The
   add-on keeps both in `storage.local` (`pairSecret`, `pairStore`) and sends the secret in
   `X-Yakala-Pair` on every request. A secret is shown only to ports that answered the discovery
   scan as Yakala, one at a time: to the Yakala with that id alone when it answers, else to the
   others (§4); never to every port of the scan.
4. A wrong or unknown secret → 403 `not-paired`, which names the Yakala that refused it. The add-on
   drops the secret only when the Yakala that gave it (its id) says so (§4), and then offers
   **Yeniden bağlan**; another Windows user's Yakala that does not know it changes nothing.
   **Settings › Bağlantılar › Bağlantıyı kaldır** deletes a pairing (the secret stops working at
   once); pairings unused for 90 days are forgotten.

Limits: one request waits at a time (another add-on → 409 `pair-busy`), it is void after 2 minutes,
and for 3 seconds after **Bağla** or **Reddet** no new request is taken (409 `pair-hold`: the add-on
asks once more after them), while the window keeps **Bağla** disabled for a second whenever the
request it shows changes: a second click meant for one dialog never answers another add-on's request. **Reddet** blocks that origin for a
minute (429 `pair-denied`). At most 3 requests per add-on and 10 from all add-ons together are
accepted per 10 minutes (429 `rate-limited`; a program can send any `Origin`): no add-on can keep
popping the window up, nor use up the requests of the others. A request that is refused never brings
the window up or shows a notification. Logs say `pair requested/approved/denied/removed (Firefox
161)` and, once per waiting request, `pair busy` when another add-on asked meanwhile — never the
code, the secret or the origin.

`paired-browsers.json` is read and written like the other saved files (`core/store.ts`): a busy file
is read again for about 1.5 s at start, writes are atomic and retried. A file that is there but
cannot be read is not taken for "no pairings" at once, and never written over: an add-on that shows
a secret is answered 503 `pair-unknown` and keeps it, the file is read again (at most once a second)
when an add-on asks, and a pairing approved meanwhile is saved with the others once it can be. While
another program holds the file (antivirus, backup or sync software: `EBUSY`) this lasts until that
program lets go. When it cannot be read for another reason (no permission: `EPERM`, `EACCES` …) it
lasts 90 seconds from the first failed read of that run (`PAIR_UNREADABLE_MS`); then Yakala does what
it does for its settings and its download list: it carries on without the file, moves it aside as
`paired-browsers.json.unreadable-<time>` (kept, never deleted; when it cannot be moved, nothing is
written over it) and says so in a Windows notification. The add-ons are then told `not-paired` and
pair again. A file without JSON, or a folder of that name, is damaged: it is moved aside as
`paired-browsers.json.corrupt-<time>` (the newest 5 stay), with a notification, and the add-ons pair
again. **Bağlantıyı kaldır** that cannot be saved is refused ("Bağlantı kaldırılamadı"): the pairing
stays, in memory and on disk, and so does the browser's install record (§3); it can be removed again.

What pairing does not change: an add-on with access to 127.0.0.1 that strips the `Origin` of its own
requests is a program without the key (see "What these checks do not prove" below), exactly as in
Chrome. Pairing closes the door for every other add-on.

### Firefox

The Firefox add-on is the same code (`npm run firefox:build`, `scripts/build-firefox.mjs`); only the
generated manifest differs: `background: {scripts: ['background.js'], type: 'module'}` (an event
page, without Chromium's `background-<version>.js`), no `key` and no `minimum_chrome_version`, `browser_specific_settings.gecko` with the fixed
id `yakala@yakala-project` (`FIREFOX_ADDON_ID`; never to be changed), `strict_min_version: '153.0'`
(world MAIN 128, data collection consent 140, `Location.ancestorOrigins` 148, adoptedStyleSheets in
content scripts 153), `data_collection_permissions: {required: ['browsingActivity',
'websiteContent'], optional: ['websiteActivity']}` and, once package.json names the real GitHub
repository, `update_url` (`resources/extension-firefox/updates.json` on its main branch, through
raw.githubusercontent.com; `npm run firefox:update` adds each signed version, and signing refuses
without it); `host_permissions` add `http://127.0.0.1/*`
(no port: Firefox match patterns with a port never match) so the connection to Yakala survives
when the user switches "all websites" off. Release Firefox keeps only add-ons Mozilla signed:
`npm run firefox:sign` (owner only, `resources/extension-firefox/README.md`) puts the signed file at
`resources/extension-firefox/yakala-firefox.xpi`, which builds ship as
`<resources>\extension-firefox\yakala-firefox.xpi`. The guide opens it with the chosen Gecko
browser (`firefox.exe <file>`), which asks to add it.

**What these checks do not prove.** They keep web pages out. They do not tell Yakala's extension
from *another extension installed in the same browser*: an extension with access to `127.0.0.1` can
rewrite the `Origin` of its own requests (`declarativeNetRequest` header rules), so it can show
Yakala's origin, or none (measured against the shipped 1.0.3 in Playwright's Chromium). The API is
therefore built so that the extension's own powers are harmless in anyone's hands: a download goes
into Yakala's folder under a sanitised name, appears in the list, and programs, archives and
documents get the Mark of the Web like a browser download; the folder is never the caller's choice
and no file path ever goes back. Everything beyond that needs the local key (§7), which nothing in
a browser can read. Known and accepted: a caller may point `probe` and `download` at addresses in
the local network (the user's NAS, a media server); only `yakala://` links ask first there.

### CORS

* Preflight (`OPTIONS`) from an allowed origin → **204** with
  `Access-Control-Allow-Origin: <origin>`, `Vary: Origin`,
  `Access-Control-Allow-Methods: POST, OPTIONS`,
  `Access-Control-Allow-Headers: content-type, x-yakala-client`,
  `Access-Control-Allow-Private-Network: true`, `Access-Control-Max-Age: 600`.
* An origin that may pair gets the same, with
  `Access-Control-Allow-Headers: content-type, x-yakala-client, x-yakala-pair`: a paired one for
  every endpoint (a preflight shows no secret; the request itself must), one that is not paired
  only for `ping` and `pair` (else 403 `not-paired`).
* Normal responses (including errors) to an allowed origin carry `Access-Control-Allow-Origin` + `Vary: Origin`;
  so do all answers to an origin that may pair, so that the add-on can read "pair first" too.
* Foreign origins get **no** CORS headers at all (preflight → 403).
* With host permissions (`<all_urls>`) the extension's background is not subject to CORS, so in
  practice there is no preflight; the CORS answers matter when the user restricts the extension's
  site access (Firefox shows that switch prominently).

### Validation rules (summary)

| Field | Rule |
|---|---|
| URLs (`url`, `pageUrl`) | string, trimmed, ≤ 16 384 chars, no control chars, `http:`/`https:` with a host → else 400 |
| `thumbnail`, candidate `url` | same rule, but an unusable value (`data:`, `blob:` …) is **dropped**, not an error |
| `headers` | object, ≤ 64 entries; names = RFC 7230 tokens ≤ 128 chars (`__proto__`/`constructor`/`prototype` rejected); values strings ≤ 8 192 chars without CR/LF/NUL/C0 (HTAB allowed). `Host`, `Connection`, `Content-Length`, `Transfer-Encoding`, `Keep-Alive`, `Upgrade`, `TE`, `Trailer`, `Expect`, `Proxy-*`, `HTTP2-Settings` and **`Cookie`** are silently dropped (cookies travel only as `CookieRecord[]`) |
| `cookies` | array ≤ 1 000 of `CookieRecord` (`name`, `value`, `domain` required strings; `path` defaults to `/`; booleans; `expirationDate` number; `sameSite` enum). A cookie containing control characters or a whitespace domain (cannot be written to `cookies.txt`) is dropped |
| `candidates` | array ≤ 100 of `MediaCandidate`; unknown `kind` → `other`; `size`/`width`/`height` numbers ≥ 0 |
| text (`titleHint`, `title`, `site`, `qualityLabel`, labels) | strings ≤ 2 000 (title) / 200 / 100; control characters collapse to a space; bidi embeddings/overrides/isolates (U+202A–U+202E, U+2066–U+2069) are removed — titles become file names, and `"Tatil" + U+202E + "gpj.exe"` + `.mp4` would show in Explorer as `Tatil4pm.exe.jpg`; trimmed |
| `qualityId` | `^[\w.:+\-=/,~@]{1,200}$` |
| `formatSelector` | string ≤ 1 000, no control chars (the engine validates the selector itself) |
| `filename` | text ≤ 400, run through `sanitizeFileName` (no path separators survive) |
| `outputDir` | from the extension: **ignored** — a browser never decides where files are written. From a trusted local program (§7): an absolute path with a drive letter (`C:\…`, ≤ 1 000 chars, no control chars) of a folder that **exists** → else 400; network and device paths (`\\server\share`, `\\?\…`, `\\.\…`) → 400 before anything looks at them; a blank string means Yakala's own folder. From a program without the local key: 403 `key-required` |
| `clip` | only a part of the video: `{ start, end?, chapter? }`, in seconds from the beginning of the video, 0 … 864 000, at least one second apart; without `end` to the end of the video. `chapter` is text, cut at 200 characters (for the file name and the list). Anything else → 400, and so does `clip` together with `kind: "file"`: the whole video is not what was asked for. Other fields are dropped (`whole`, which says that a person was told about a large download, is only the window's). The extension sends none |
| `source` | **forced**: `"api"` for a program with the local key (§7), else `"extension"` (also for a program without the key) |

### Privacy

* Cookies are passed to the manager in memory only; the API never echoes them (probe results have
  `Cookie`/`Set-Cookie` removed from `info.headers` and from a direct file's `file.headers`;
  `download` answers only `{id,title,status}`). For a yt-dlp run the engine writes them to a
  short-lived cookies file in `%TEMP%\yakala` (unguessable name, deleted when that process exits
  and at a Windows session end, leftovers swept at start); they are never persisted with the
  download list or logged.
* Logs contain the endpoint, the HTTP status, the **target URL's host** and the duration — never
  paths, query strings, header values, cookies or bodies. Rejections (403/405) are logged without
  their offending values and rate-limited (≥ 1 s apart, with a "+N similar" counter).
* `ping`/`status` are logged at debug level.

## 3. Endpoints

Every authorised request **from the extension** (after step 4, including `ping`; not `pair`) calls
`deps.onExtensionSeen({ connected: true, lastSeen: Date.now(), version?, browser?, instance?,
origin?, paired?, family? })` (`ExtensionSeen`, `src/main/contracts.ts`). "From the extension"
means the pinned `Origin`, a paired add-on's origin with its secret, or (without an `Origin`) an
`X-Yakala-Client: extension/<ver>` header: any other local program may `ping` to see whether
Yakala runs, but that never makes the setup guide say "Eklenti bağlandı", and neither does an
add-on that is not paired. `version` comes from `ping`'s `ext.version` or the header; `browser`
from the last `ping` of that install (`"Chrome 158"`, `"Edge 156"`, `"Opera GX 124"`,
`"Firefox 161"` …); `instance` from `ext.instance` or the header; `origin`/`paired` for a paired
add-on; `family` from the origin (`chromium` / `gecko`), and none without an `Origin`.

The app keeps one record per browser install (`src/main/core/ext-status.ts`, `extension.json`):
keyed by the extension's random `instance` id (since 1.1, in `storage.local`), so two browsers that
both call themselves "Chrome" (Vivaldi masks its brand, Arc reports Chrome) or two profiles are two
installs. Only a request with the pinned `Origin` or a paired add-on's origin (one with a `family`)
makes or changes a record: a request without an `Origin` that calls itself the extension is reported
but records nothing. A local program that sends the pinned `Origin`, though, cannot be told apart from
the extension (§2, "What these checks do not prove"; it has the extension's powers anyway): it can
make records of its own, and on a profile without a Chromium install its first one brings "Eklenti
bağlandı". What it cannot do is push the real installs out of the list: at most 20 are kept, and
while all of them were seen in the last 14 days a new install is not recorded; otherwise it takes the
place of the one seen longest ago. A 1.0.x record (no id) loads as the "legacy" install, which the
first 1.1 install of the same family takes over (an update is not a new browser). The one-time
Windows notification "Eklenti bağlandı" appears for the first install of each family (Chromium,
Firefox) on this profile only: after an update from 1.0.x a second Chromium browser was set up long
ago. The guide is told at once about every new install, and its "set up another browser" is done
when an install that was not there before connects. Installs not seen for 90 days are forgotten.
**Bağlantıyı kaldır** removes a paired add-on's record only once its pairing is removed: when that
cannot be saved, both stay, so the add-on (which still works) is not taken for a new browser.

### `POST /v1/ping`

```jsonc
// request
{ "ext": { "version": "1.1.0", "browser": "Chrome 158",      // ext optional
           "instance": "Zx9-aBcDeFgHiJkLmNoPqR" },            // 16-64 of [A-Za-z0-9_-]; anything else is left out
  "nonce": "…",                                               // optional, 32-128 hex characters (§7)
  "store": true }                                             // optional (a boolean): which Yakala is this? (below)
// response
{ "ok": true, "app": "yakala", "version": "1.0.6", "apiVersion": "v1",
  "language": "tr", "defaultQuality": "best",
  "extension": "1.2.0",                                       // the extension in this app's install folder (since 1.0.6; §4)
  "features": ["clip"],                                       // only for programs: what this app understands (below)
  "paired": true,                                             // only for a paired add-on (Firefox)
  "store": "…",                                               // only for an add-on that may pair and asked for it
  "proof": "…" }                                              // only when a nonce was sent: for this port and that nonce (§7)
// response to an add-on that may pair but is not paired (no secret, or none sent): nothing else
{ "ok": true, "app": "yakala", "apiVersion": "v1", "language": "tr", "paired": false,
  "store": "…" }                                              // only when asked
```

Used for discovery and the popup's "Bağlı" pill. `language` drives the extension's UI language (one of
`src/shared/languages.ts`; an extension that does not know it speaks the browser's language).
`paired: false` means Yakala runs and this add-on has to pair first: every other call would be
403 `not-paired`, so the extension answers `pair-required` itself (§2). `ping` answers at once;
every other endpoint but `pair` waits until the app has loaded its saved download list
(`deps.ready`), so that a program that has just started Yakala is not told "not found" for a known
id, or given a second copy of a finished download.

`features` is for programs, which may be older or newer than the app they find. `"clip"`: the app
understands `request.clip` (§2). An app before 1.0.6 sends no `features`. It would ignore `clip` and
download the whole video, so a program asks for a part only when `"clip"` is there. The extension
gets no `features`.

`store` is the id a paired add-on knows this user's Yakala by: HMAC-SHA256 of the text
`yakala-pairing-store`, keyed with the local key (§7), in base64url, the first 22 characters
(`pairingStoreId`). It stays the same as long as the key does (restarts, updates, reinstalls, and
whatever happens to `paired-browsers.json`), it is different for every Windows user, and it reveals
nothing about the key; it can never pass for a key proof either, whose text starts with
`yakala-key-proof:`. It is no secret and proves nothing: it only lets the add-on tell its own
Yakala's "not paired" from another user's (§4). Only an origin
that may pair gets it: in `ping` when it sends `store: true`, in the `approved` answer of `pair`, and
in the 403 `not-paired` and 503 `pair-unknown` errors (`error.store`). The pinned extension and
programs never do.

### `POST /v1/pair`

Only for an add-on whose origin may pair (the pinned extension and programs → 403 `forbidden`).

```jsonc
// ask: the code the add-on shows
{ "ext": { "version": "1.1.0", "browser": "Firefox 161", "instance": "…" }, "code": "K7Q-2M9" }
→ { "ok": true, "status": "pending", "request": "<id>", "expiresIn": 120000 }
// a code that is not one → 400; another add-on waiting → 409 pair-busy; one answered less than 3 s ago
// → 409 pair-hold; refused a moment ago → 429 pair-denied; too many requests (3 per add-on, 10 in all,
// per 10 minutes) → 429 rate-limited (all with Retry-After)

// the answer: waits up to 8 s for the person, then answers "pending" (ask again)
{ "request": "<id>" }
→ { "ok": true, "status": "pending" }
→ { "ok": true, "status": "approved", "secret": "<43 base64url characters>", "store": "…" }   // exactly once; store: this Yakala's id (ping)
→ { "ok": true, "status": "denied" }
→ { "ok": true, "status": "expired" }        // void after 2 minutes, replaced, already fetched, or not this origin's
```

A paired add-on that shows its secret gets `{ "ok": true, "status": "paired" }`. Logged at debug
level as `pair <status> <ms>` only.

### `POST /v1/probe`

```jsonc
// request
{ "request": ProbeRequest }
// response
{ "ok": true, "result": ProbeResult }
```

* Calls `manager.probe(request)` (cached in the manager).
* `result.info.formats` (and `result.video.formats` for playlists) is replaced by `[]` — the
  extension only shows `qualities`/`subtitles`; the full format table stays in the app.
* A thrown `EngineError` becomes `{ type: "error", error: e.toAppError() }`; any other throw → 500.
* At most 4 probes run at once; up to 32 more wait their turn, beyond that → 503 `busy`.

The extension sends: `url` (resolved for the hovered video — see §5), `pageUrl` (top page),
`titleHint`, `candidates` (sniffed streams of that frame + the element's `currentSrc` when it is
http(s)), `cookies` (for `url`, `pageUrl` and the first candidates — a URL of another site than the
page gets no `SameSite=Strict` cookies, like the browser's own cross-site requests and link clicks;
the hand-off judges by the download's referrer), optionally `headers` and
`noPlaylist`. `headers` are the Referer/Origin/User-Agent the browser itself sent for that stream —
for a stream picked in the popup's list, or for the hovered element's own `src` when the page
loaded it (hot-link protected CDNs refuse the same URL without them).

### `POST /v1/download`

```jsonc
// request
{ "request": DownloadRequest, "mode": "quick" | "ask" | "reuse" | "take", "candidates"?: MediaCandidate[] }
// response — queued
{ "ok": true, "action": "queued",
  "items": [ { "id": "…", "title": "…", "status": "queued", "duplicate": false } ] }
// response — handed to the app's dialog
{ "ok": true, "action": "opened" }
// response — mode "reuse", nothing downloaded already
{ "ok": true, "action": "none" }
// response — mode "take": Yakala has the file's first bytes, or it does not and nothing of it is left
{ "ok": true, "action": "taken",
  "items": [ { "id": "…", "title": "…", "status": "…", "duplicate": false } ] }
{ "ok": true, "action": "refused", "reason": "<ErrorCode>" }
```

* `request.source` is forced to `"extension"`, and so is a program's without the local key: whatever it calls itself, it can do no more than the extension, and what it queues counts as the extension's. The extension's `outputDir` is ignored; a program without the key that sends one gets 403 `key-required` instead, so that it learns its file would not land where it asked (§7). (A program with the key gets `"api"` and may choose an existing folder, see §7. It sends no `pageUrl`: one it sends is dropped, because for its download the manager keeps the link it asked for there. A Referer goes in `headers`.)
* `mode` defaults to `"quick"`.
* `mode: "reuse"` is for a trusted program (§7; the extension → 403 `forbidden`, a program without the key → 403 `key-required`). It answers only a finished download of the request (*Already downloaded*, §7), in the `queued` shape with `duplicate: true`, else `action: "none"`. Nothing is queued and no dialog opens, whatever `defaultQuality` says. A folder that a download would be refused for (missing, may not be looked at, a folder Windows starts things from) is answered `action: "none"` as well, never with that 400: nothing can have finished there, and a question that changes nothing must not tell which folders exist.
* `mode: "take"` offers a download that the browser is running (§6). Only for the extension (anybody else: 403 `forbidden`) and only for `kind: "file"` (else 400). Yakala asks the link itself, at once, also when all places of its queue are taken, and answers within about 8 s: `taken` once it has the first bytes of a file of `expectedSize` and its list is saved, else `refused` with the reason, and then nothing of it is left. The same link offered again while that is decided, or while its download brings bytes, gets `taken` with `duplicate: true`; when its download waits or is paused the answer is `refused`, because it may never get the file. `request.finalUrl` is the address the browser ended on: it is asked first, its query is never saved, and it counts only from the extension and for files.
* **Opens the dialog** (`emitIntent({type:'add', request: ProbeRequest, autoProbe: true, source})` with `source: 'extension'`, or `'app'` for a program with the key: the person confirms it in the window, §7; answer `action: "opened"`) when `mode === "ask"`, **or** when the request has neither `qualityId` nor `formatSelector`, is not `kind: "file"`, and `settings.defaultQuality === "ask"`. The ProbeRequest is built from the download request: `url`, `pageUrl`, `titleHint ← title`, `headers`, `cookies`, `noPlaylist`, the optional top-level `candidates`, and `force: "file"` for file requests. (A direct file has no quality to choose, so "always ask" does not apply to it.) `clip` is not handed on: the person chooses in the window.
* Otherwise `manager.add([request])` → `action: "queued"`. `duplicate: true` marks an item that already existed (the manager's duplicate guard returned it), so the UI can say "Zaten Yakala'da". For a program with the key that guard answers only with a download of a program with the key (§7).

What the extension sends for a click on a quality row: `url` (= `info.url`), `kind: "media"`,
`qualityId`, `formatSelector`, `title`, `thumbnail`, `site`, `duration`, `qualityLabel`,
`expectedSize`, `pageUrl`, `headers` (from the probe result, plus `Referer: pageUrl` if it had
none), `cookies`, `noPlaylist: true`. For a direct file result: `kind: "file"`,
`qualityId: "file"`, `title`, `expectedSize`, `headers` (the browser's own request headers for the
file, then `file.headers` of the probe result — merged case-insensitively, later wins — plus
`Referer: pageUrl` if none), `thumbnail` (the `<video>`'s poster), and `filename` = page title
when the server's file name is generic (`video.mp4`, `master`, a hash …).

The menu shows a direct file's resolution only when the page's `<video>` plays exactly that URL
(its decoded `videoWidth/videoHeight`; the short side, so vertical 1080×1920 is "1080p") — never a
guess.

### `POST /v1/open`

```jsonc
{ "request"?: ProbeRequest, "view"?: "downloads" | "settings" | "extension" }
→ { "ok": true, "action": "opened" }
```

* With `request` → `emitIntent({type:'add', request, autoProbe: true, source: 'extension'})` — the
  app's rich add dialog (all formats, subtitles, folder).
* Without → `emitIntent({type:'show'})`, or `{type:'show', view}` when `view` is given.
* If the shell throws while delivering the intent → 500 `internal`.

### `POST /v1/status`

```jsonc
{} → { "ok": true, "stats": ManagerStats, "recent": RecentItem[] }
```

`recent` (≤ 5, for the popup's "İndirmeler" strip): running/probing/merging/processing first,
then queued, paused, then items finished in the last 30 minutes. Each:
`{ id, title, status, kind, site?, qualityLabel?, thumbnail?, percent?, speed?, eta?,
downloadedBytes, totalBytes?, missingPieces?, errorCode? }` — no request, no paths, no cookies.
`missingPieces` is there only for a finished download whose site did not have so many of its pieces: the
popup says "Tamamlandı, 2 parçası eksik" then. An app before 1.0.6 never sends it, and an extension
before 1.2.0 does not look at it.

## 4. Discovery, retries and launching the app (extension side, `extension/lib/api.js`)

* The working port is cached in `chrome.storage.session.apiPort`. Discovery pings the cached port
  first, then **all of 47821…47830 in parallel** (800 ms timeout each — a refused localhost
  connection can take ~2 s on Windows, so a sequential scan would be slow); the first answer with
  `app: "yakala"` wins, except for a Firefox add-on that knows the Yakala it was paired with (below).
* The extension announces itself: `chrome.runtime.onInstalled` (install, update, "Load unpacked")
  and `chrome.runtime.onStartup` run a fresh discovery, so the app's setup guide turns to
  "Eklenti bağlandı" right after loading, not only on first use. Silent when the app is not running.
* `call(endpoint)` re-discovers once and retries when the connection fails (the app restarted on
  another port), and also when the Yakala it talks to answers `not-paired` to the secret.
  Timeouts: ping 0.8 s, probe 180 s, download 30 s, open 10 s, status 3 s, pair 15 s.
* An add-on that has to pair (`ping` → `paired: false`, or 403 `not-paired`) gets the error
  `pair-required` — the popup shows its pairing card, the in-page panel the same, a menu or the
  shortcut a toast — never `app-offline`. A 403 `forbidden` from a Yakala that answered (an older
  one that knows no Firefox) is `forbidden` ("Yakala bağlantıyı kabul etmedi"), not offline either.
  A 503 `pair-unknown` from the add-on's own Yakala is `pair-unknown` ("Yakala bağlantıyı şu an
  doğrulayamıyor"), not offline, and the secret is kept.
* **Which Yakala gave the secret.** Every ping of the extension asks `store: true`, and a paired
  add-on keeps the id of the Yakala that approved it (`pairStore`, §3) next to its secret. The scan
  pings without the secret, then:
  * When its own Yakala (that id) answered, the secret is shown to it alone. It accepts it, or says
    `not-paired`: then the secret is dropped (**Yeniden bağlan**, `pairLost`), the id stays, and
    pairing again goes to that same Yakala, also when another one answers faster.
  * When it did not answer (closed, starting, slower than the 0.8 s of the scan, or the user's data
    was reset), the secret is shown to the Yakalas that did, the first answer first, one at a time:
    one whose id changed with its local key accepts it, and its id is kept from then on. Their
    `not-paired` changes nothing: the secret is kept, and the add-on reports Yakala as not running.
    No such Yakala is kept as the connection, and none is paired with.
  * An add-on paired before Yakala named itself (no id stored) keeps the old rule: the secret is
    dropped only when every Yakala that answered says `not-paired` and none could not tell (503
    `pair-unknown`, gone meanwhile, or a scan ping that timed out). It learns the id from the first
    Yakala that accepts the secret.
  The cached port goes through the same: a `not-paired` from it starts a scan, and drops the secret
  only when it names the add-on's own Yakala. A port that refused the secret is not cached while the
  secret is kept: the next look scans again.
* **Yakala'yı başlat** waits for the add-on's own Yakala, not for the first one that answers. When
  the 30 s are over and only Yakalas with other ids answered, the Yakala it was paired with seems
  gone (its data was reset, or it does not start here): the add-on forgets that id and the old rule
  above decides, so the user can pair again instead of reading "Yakala çalışmıyor" forever.
* **Several Windows accounts on one computer.** Every signed-in user's Yakala listens on
  `127.0.0.1`, and so can any program another account runs. The Chromium extension cannot tell them
  apart: it talks to the first Yakala that answers and sends it what a download needs, the page's
  cookies included. A paired Firefox add-on talks to the Yakala it was paired with when that one
  answers, but its id is no secret: a program that answers like Yakala could give the same id. And
  an add-on that is not paired (yet) sends its pairing request to the first Yakala that answers.
  So another account's Yakala, or a program there that answers like Yakala, could receive this
  user's cookies and downloads. Do not run Yakala next to Windows accounts you do not trust. (The
  MCP bridge does not have this problem: it shows the local key only to a Yakala that proves it has
  the key, §7.)
* The default test run never touches 47821…47830: `tests/extension/harness.ts` runs the fake app
  on a free private window and loads a copy of the extension whose `DEFAULT_PORTS` is that window,
  so a Yakala the developer runs on the same machine never sees the test extension. The opt-in
  `YAKALA_REAL_APP=1` suites do use 47821 (their own build in `.r/bridge`); they refuse to start
  while another Yakala answers anywhere in 47821…47830 (quit it from the tray first).
* **Moving to a new version** (`lib/self-update.js`, Chromium browsers only). They read an unpacked
  extension from its folder only when they load it, so after an update of Yakala the old files go on
  running. The answer to every ping says which version the app ships (`extension`, §3). When that is
  newer than the one that runs, the extension calls `chrome.runtime.reload()`: at most once per version
  (`storage.local.reloadedFor`), and only when the manifest in its own folder says exactly that
  version, everything the browser needs to load it is there and readable, the browser is new enough,
  and nobody has used the extension for two minutes. By itself it asks at most every 15 minutes
  (`storage.session.lastLook`): when its background starts, and by a timer while that never sleeps. The
  browser's next start loads the new files in any case, the background too, because its file has a new
  name with every version (`background-<version>.js`, §6). When the extension cannot help itself, the
  popup says what to do. All conditions: docs/specs/app-update.md. Firefox updates the signed add-on
  itself (`update_url`).
* While a request is in flight the service worker calls a trivial extension API every 20 s so
  Chrome does not suspend it during a long yt-dlp probe.
* App not running → the UI offers **"Yakala'yı başlat"**: the active tab is pointed at
  `yakala://open` (the OS asks once to allow the protocol; the page itself stays), then the
  extension polls discovery for up to 30 s (a first start = reading Chrome's prompt + a cold start)
  and continues the original action automatically; after that, "Yakala açılamadı" offers a retry. The app also
  understands `yakala://download?url=<enc>&title=<enc>&page=<enc>` (see `src/main/core/protocol.ts`).
* Developer override (no UI): `chrome.storage.local.set({ apiPortsOverride: [12345] })` makes the
  extension scan only those ports (the E2E tests also set it to the fake app's port).

## 5. What the extension sends as `url`

Resolved per hovered `<video>` by `extension/content/sites.js`:

| Site | URL |
|---|---|
| YouTube | watch / Shorts / live URL of the page (main player, incl. the mini-player via `ytd-watch-flexy[video-id]`); for feed hover previews the thumbnail link (`a#thumbnail`, `a[href*="/watch?v="]`, `/shorts/`) found around or *under* the preview; embeds → `watch?v=ID` (keeps `list=`) |
| Instagram | `/p/…`, `/reel/…` page; in feeds the closest `article`'s permalink (the link wrapping `<time>`) |
| X / Twitter | the `/status/` link wrapping the `<time>` of the closest `article`; `platform.twitter.com` embeds → `x.com/i/status/ID` |
| TikTok | `/video/ID` page or the nearest `/video/` link |
| Facebook | `/videos/`, `/reel/`, `watch?v=` page or the post's permalink (tracking params stripped) |
| Reddit | `shreddit-post[permalink]` / old Reddit `data-permalink` (shadow DOM aware) |
| Vimeo, Dailymotion, Twitch, Kick, Streamable, Rumble, Bilibili, OK, VK, İzlesene, puhutv, Bluesky, Threads … | the page / frame URL (embeds such as `player.vimeo.com/video/ID` work with yt-dlp) |
| any other site | an `article`'s time/bookmark permalink (Mastodon-style feeds); else the element's direct http(s) `src`; else the page / frame URL |

`blob:`/`data:`/`mediastream:` sources are never sent; the sniffed streams go in `candidates`.

## 6. Extension internals (for maintainers)

* **Manifest V3**, plain JS, no build step. Permissions and why: `storage` (settings, per-tab
  media list in `storage.session`), `webRequest` (sniffing), `webNavigation` (reset lists on
  navigation, and tell SPA history changes from real navigations — `tabs.onUpdated` reports both
  the same way), `cookies` (only on click), `scripting` (inject into tabs open at install; find the
  main video across frames), `contextMenus`, `activeTab` (no warning; keeps the popup working when
  the user limits site access to "on click"), host `<all_urls>`. **Optional:** `downloads`, asked for
  by the popup's hand-off switch only. No `tabs`: host access already exposes http(s) tab URLs/titles.
* **Install warnings** (checked in Playwright's Chromium and in Edge 156): "Read and change all your
  data on all websites" and "Read your browsing history" (`webNavigation`). "Manage your downloads"
  appears only if the user turns the hand-off on.
* **Service worker** (`background.js`, an ES module; Chromium starts it through `background-<version>.js`, a new file name
  with every version: app-update.md says why): `lib/api.js` (client), `lib/sniff.js`
  (webRequest → candidates, HLS/DASH manifest inspection: best resolution, variants, duration,
  live, DRM key systems; variant playlists are hidden behind their master), `lib/context.js`
  (requests + cookies), `lib/menus.js`, `lib/handoff.js`. Badge = sniffed streams of the page
  (violet `#7547FF`), or the number of big `<video>` elements when nothing was sniffed.
* **Content scripts** (all frames, classic scripts sharing the isolated world): `lib/i18n.js`,
  `lib/util.js`, `lib/menu-view.js` (shared with the popup), `content/sites.js`, `content/ui.js`
  (closed Shadow DOM host shown as a manual popover → top layer, above fullscreen players),
  `content/content.js`. `content/main-world.js` (MAIN world, `document_start`) marks elements that
  receive real DRM MediaKeys with `data-yakala-eme` (Clear Key ignored) so the menu can say
  "DRM korumalı" immediately.
* **Messages** (`chrome.runtime.sendMessage`, all answered `{ok, …}` / `{ok:false, error:{code}}`):
  `yk:probe {ctx | mediaId, tabId?, frameId?}`, `yk:download {ctx, request, mediaId?}`,
  `yk:open {ctx?, view?, noPlaylist?}`, `yk:launch`, `yk:videos {count, sources}`,
  `yk:app-status` (→ `connected`, `paired`, `refused`), `yk:tab-media {tabId}`, `yk:main-context {tabId}`, `yk:recent`,
  `yk:pair-start` and `yk:pair-state` (→ `pair: {status: idle | requesting | pending | paired | denied |
  expired | busy | hold | wait | offline | error, code?, lost?}`, Firefox).
  Service worker → page: `yk:toast {text, tone}`, `yk:context-target {linkUrl?, srcUrl?, mediaType?}`.
  Content scripts can only act on their own tab; the popup names `tabId` explicitly.
* **Settings** (`chrome.storage.local`): `showButton` (default true), `disabledSites` (hostnames),
  `handoff` (default false), `appLang` (mirrors the app), `apiPortsOverride` (dev only),
  `instanceId` (the random id of this browser install), `buttonSpots` (where the person dropped the
  in-page button, per site), `reloadedFor` (the version the extension has reloaded itself for, §4), and
  in Firefox `pairSecret` (the pairing secret), `pairStore` (the id of the Yakala that gave it, §3)
  and `pairLost` (a pairing the app refused since: "Yeniden bağlan"). `storage.session`
  keeps `pairState` (a request still waiting survives a restart of the event page), and for the move
  to a new version `lastLook`, `lastUse` and `updateHint` (what the popup says when the extension
  cannot reload itself).
* **Browser differences** (same files, detected at run time): `webRequest` gets `extraHeaders` only
  where `OnSendHeadersOptions` lists it (Firefox throws on it and shows Referer/Origin anyway);
  cookies come from the tab's own store (`tab.cookieStoreId`: Firefox containers), in Firefox also
  from the page's partition for an embedded player of another site, and with `firstPartyDomain`
  under first-party isolation; closed shadow roots through `chrome.dom.openOrClosedShadowRoot` or
  Firefox's `element.openOrClosedShadowRoot`; no `injectIntoOpenTabs` in Firefox (it injects by
  itself); the browser's name from UA client hints (the vendor's own brand, Vivaldi behind its
  Chrome mask by its tabs' `vivExtData`) or Firefox's `runtime.getBrowserInfo()`; the Firefox popup
  asks for all-sites access when it was taken away (`activeTab` does not let `webRequest` see the
  tab there); `yakala://open` is opened only from a web page in Firefox.
* **Download hand-off** (opt-in): turning the switch on calls `chrome.permissions.request({permissions:
  ['downloads']})` inside the click, in Firefox with `data_collection: ['websiteActivity']` too (the
  optional data collection its manifest declares for this; about:addons can grant or withdraw either
  part on its own). The setting only counts while all of it is granted, and the background checks
  that before every hand-off (`HANDOFF_PERMISSIONS` in `lib/handoff.js`): `permissions.onAdded` turns
  it on once all of it is granted (also when the popup closed during the browser's prompt),
  `permissions.onRemoved` turns it off when either part goes; turning it off gives both back.
  Then every http(s) download of at least 2 MB and a common archive, installer, video or audio type is
  offered to Yakala (`mode: "take"`, §3), never a private window's and never one an extension started.
  The browser's own download is never paused, and it is canceled and erased only after Yakala answered
  `taken`; on anything else nothing happens to it. Chromium: `downloads.onDeterminingFilename`, where
  `suggest()` is called at the end and only for a download that still goes on (for one that is over the
  browser would list an error on the extension's card); the browser stops waiting by itself after 15 s.
  Firefox has that event in name only: `downloads.onCreated`, then the download is looked up until its
  size is known. Every order of events: docs/specs/browser-bridge.md §2.8.

## 7. Local programs: the MCP bridge for AI apps (`mcp/yakala-mcp.mjs`)

A request **without an `Origin` header** that does not call itself the extension (no
`X-Yakala-Client: extension/…`) comes from a *local program*; the MCP bridge is one and sends
`X-Yakala-Client: mcp/<bridge version>`. Local programs never count as "the extension is connected".
Without anything more a program can do what the extension can, and its downloads are the
extension's (`source: "extension"`): `ping`, `probe`, `status`, `open`, and `download` into Yakala's own folder. An *AI
connection* (client `mcp/…`, the MCP bridge in any AI app) without the key is the exception: `download` and `items` answer 403
`key-required` with a message to reconnect. Such a connection was started by an older Yakala and
could never learn where its file went, so nothing is queued for it.

Two things go further, and for them "no `Origin`" is **not** proof enough. A web page cannot drop
that header (§2, steps 3–4), but another browser extension can strip it from its own requests
(`declarativeNetRequest` header rules), and such an extension must not be able to save a file of
its choice into, say, the Startup folder, or learn the paths of the user's files. So these need the
**local key**:

* The app creates it on first start: 32 random bytes as 64 hex characters in the file `api-token`
  of its data folder (`%APPDATA%\Yakala`; `src/main/core/api-token.ts`). It stays the same across
  restarts, updates and reinstalls; only a profile or key file that is deleted gets a new one. Only
  something that can read the user's files knows it: not a web page, and not an extension, unless the
  user explicitly allowed that extension to read local files.
* A program shows it in the header **`X-Yakala-Token`**. A request is *trusted* when the key is
  right, there is no `Origin`, and it does not call itself the extension. A wrong key, or any key
  together with an `Origin`, is refused on every endpoint with 403 `invalid-key`; the CORS
  preflight never allows the header, so not even the allow-listed extension origin can send it from a
  page context.
* Other Windows users of the same computer reach the same `127.0.0.1` ports, and so does anything
  that listens there first. Before a program shows the key it asks `ping` with a random `nonce`; the
  app answers `proof` = HMAC-SHA256 of `yakala-key-proof:<port>:<nonce>` keyed with the local key,
  in hex (`keyProof`), where `<port>` is the port the app listens on. The program checks it against
  the port it asked. A listener on another port that hands the nonce on to the app gets back a
  proof for the app's port, which is no proof for its own: only an app with the same key can answer
  for the port it is asked on, and the answer reveals nothing of the key. The proof without the port
  (1.0.4) is gone on both sides: a bridge of 1.0.4 still running in an AI app's session does not
  find a 1.0.5 Yakala until the AI app starts the bridge again.
* When the key file cannot be written the app still runs with a key for that session and logs the
  problem: the browser side is unaffected, AI connections are refused until it can be saved.

What a trusted program gets:

* **`download`** — `request.outputDir` is honoured (rules in §2). Without the key an `outputDir`
  is answered with 403 `key-required` instead of being silently dropped: a program should learn that
  its file would not land where it asked. A download a program leaves to the person (`mode: "ask"`)
  opens Yakala's dialog; what the person confirms there is theirs (`source: "app"`), and the limits
  below do not apply to it.
  *Already downloaded.* A completed download that a program with the key asked for before
  (`source: "api"`: in practice an AI app's) is answered as it is (`duplicate: true`, `status:
  "completed"`) instead of being downloaded again when all of this holds: a program may repeat a
  call whose answer it lost, and should not get `Video (2).mp4`. The user's own downloads are
  never answered this way, and neither is anything a caller without the key queued (it is
  `"extension"` and may carry a stream, a format or a title of that caller's choice), nor a
  program's download saved before the key (`preKey`: in a list written by 1.0.3 or older, any
  program on this computer got `"api"`).
  * The same link: the download's own `url`, or the link the program asked for, which the manager
    keeps in `pageUrl` when the site reports another address (a program with the key sends no
    `pageUrl` of its own, §3). Never a playlist's page for its videos.
  * The same `qualityId` (not compared for a link that is a file itself). Without a `qualityId`
    nothing is reused.
  * The same part of the video (`clip.start` and `clip.end` as they were asked for; the chapter's
    name does not count), or all of it on both sides.
  * The same folder, compared where Windows really finds it on both sides: slashes, `.`, `..`,
    case, and links, junctions, substituted and mapped drives resolved (as written when that
    fails). A folder named in a request is stored resolved, a download without one in Yakala's own
    folder as the settings write it. (The manager's guard for a download still in progress compares
    folders as written: a program that names Yakala's own folder through a link once and leaves it
    out the next time gets a second download while the first one runs.)
  * Its file is still on disk, with the size it had when it was finished, and is a media file
    (`isMediaFile`, as every download of a program with the key is since 1.0.4).
  A mark that the file was gone (`fileMissing`: Yakala started before its drive was connected) is
  refreshed then, for that download only, so `items` does not report the file as missing.
  A download that is still in progress or paused is found by the manager's own guard when the
  program asks the same way again (the same link as asked, quality, selector, subtitles, file name,
  part and folder as written), and only among downloads of programs with the key (not `preKey`): a
  download of the user's, or one a caller without the key queued (paused, with a title of its
  choice), is never the answer, and the program gets a download of its own. "Tekrar indir" in
  Yakala's window asks a program's download again the way the program asked it, so that guard
  finds it too; for a link that was a file itself the quality it was asked with is not kept
  (the manager stores `"file"`), so there it is found only once it has finished.
  `mode: "reuse"` asks only this and queues nothing: the bridge asks it before it reads the page, so
  that a video the AI app was given before is handed over at once, also when the page cannot be read any
  more (a video taken down, no connection, a site that limits requests).
  Two limits hold even with the key. An AI connection acts on what an assistant was told, and
  an assistant can be told things by the pages it reads:
  * `outputDir` may not be, or be inside, a folder that Windows or Office start things from (the
    Startup folder of the user or of all users, Word's `STARTUP`, Excel's `XLSTART`) → 400. Judged
    on the real path, links and 8.3 short names resolved (`isAutoStartFolder`), and that real path is
    what the download is given, so a link changed afterwards cannot move it.
  * a download with `source: "api"` (a program with the key) is saved only as a video, audio, image or subtitle file
    (`isMediaFile` in `src/main/engine/filetypes.ts`, an allow-list: a list of what is dangerous is
    never complete, a git hook has no extension and a plug-in folder runs what lands in it). The HTTP
    file engine judges the name the file would really get, the server's `Content-Disposition`
    included, before anything is created, and again when it resumes a name chosen earlier; the yt-dlp
    engine stops yt-dlp as soon as it announces another kind of file and removes what it wrote. The
    item fails with `blocked-type`. Programs, archives and documents still come through Yakala's
    window and the extension, with the Mark of the Web. ("Tekrar indir" in the window keeps a
    program's download the program's only while its file is a media file: a document a program saved
    with 1.0.3 is queued again as the person's own.)

  A third limit is about size. Where a site serves a video only as a whole, all of it has to be
  downloaded for a part. For a program that is done up to 300 MiB, or 20 minutes when no size is known
  (`WHOLE_LIMITS`, docs/specs/engine-media.md §2c). A larger one fails with `no-parts`. In the window a
  person is told the size beforehand and decides; behind a program nobody was asked.
* **What an AI connection sees.** `status` (its `recent` list) and `items` cover only the
  downloads of programs with the key (`source: "api"` and not `preKey`: the AI apps', which "Tekrar
  indir" in Yakala's window keeps). The user's downloads, everything a caller without the key
  queued, and what programs saved before the key stay hidden from a model that a web page may be
  steering. (Ids handed to it in an answer are remembered too, in memory, the last 1000; every
  answer is now such a download anyway.)
* **`POST /v1/items`** — where a download stands and, once it is complete, where its file is:

```jsonc
// request: 1..50 ids from `download`'s answer
{ "ids": ["…", "…"] }
// response
{ "ok": true,
  "items": [ { "id": "…", "title": "…", "status": "completed", "kind": "media",
               "outputDir": "D:\Videolar", "filePath": "D:\Videolar\Video.mp4",
               "qualityLabel": "1080p", "qualityDetail": "H.264 · AAC", "downloadedBytes": 0 } ],
  "missing": ["…"] }           // ids the manager does not know (removed, or a playlist placeholder);
                               // for an AI connection also the ones it may not see (above)
```

  Each item: `{ id, title, status, kind, outputDir, downloadedBytes, filePath?, fileMissing?,
  missingPieces?, site?, duration?, clip?: { start, end? }, qualityLabel?, qualityDetail?, percent?,
  speed?, eta?, totalBytes?, error?: { code, message } }`. `filePath` is present **only when `status` is
  `"completed"`** (before that the path is not final and the file is not whole). `missingPieces`, also
  only then: the site did not have so many pieces of the video, and the file was finished without them
  (it is there only when some are missing, and no version before 1.0.6 has it). With `clip` only that
  part of the video was asked for, and `duration` is the part's length; `end` is missing only while the
  length of the video is not known. `missingPieces` are counted in the whole video that the part was cut
  out of. No request, no URLs, no headers, no cookies, no error `detail`. Asked with the extension's
  `Origin` or client name → **403** `forbidden`; asked by a program without the local key → **403**
  `key-required`.

The bridge itself is plain JavaScript without dependencies and speaks MCP over stdio (JSON-RPC 2.0,
one message per line; tools only). The installed app runs it with its own executable as Node:
`Yakala.exe <install>\resources\mcp\yakala-mcp.mjs` with `ELECTRON_RUN_AS_NODE=1`. Its tools:

| Tool | What it does | API calls |
|---|---|---|
| `download {url, quality?, folder?, start?, end?, wait_seconds?}` | one video (`quality`: `compatible` = `compat-best` (default; `edit`, `kurgu`, `uyumlu` and `compat` mean the same), `best`, `audio`, `m4a` = `audio-m4a`, `mp3` = `audio-mp3`, `4k` = `h2160`, a height like `1080p` = `h1080`, or an id from `info`; other words are refused, never sent as "best"). `start` and `end` ask for only that part: `"1:20"`, `"1:02:03"` or seconds, either one alone is enough, and `"1.20"` is refused with a hint because it can be read in two ways. An app without `"clip"` in `features` is not asked for a part (it would download everything). A part that is exactly a chapter gets the chapter's name. A finished download of it (same link, quality, part and folder, file unchanged) is answered at once; otherwise the page is read first and a playlist or channel is refused with how to go on (`info`, then one call per video), then it is queued (`noPlaylist: true`, `mode: "quick"`). Waits up to `wait_seconds` (default 45, max 55) and returns the file path, or the id to follow | `items` once (may I learn file paths? asked before anything is queued), `download` with `mode: "reuse"`, `probe`, `download`, then `items` once a second |
| `status {ids?, wait_seconds?}` | state and file path of the given downloads (up to 500, 50 per `items` request); without ids, of the ones `status` lists as recent. Never starts the app | `status`, `items` |
| `info {url}` | title, length, chapters (at most 100, with the `start` and `end` that `download` takes) and qualities without downloading; for a playlist or channel its first 30 videos with their links | `probe` |

For a part the answers of `download` and `status` have `part` (`"1:20-1:50"`, or `"1:20-end"`), and
`duration_seconds` is the part's.

A finished download whose site did not have all of the video has `missing_pieces` there (how many; not
once its file is gone), and the answer's `note` says what that means: picture or sound may jump at those
places, the AI app should tell the user, another `quality` may be whole, and the same one again gives
this same file (`mode: "reuse"` finds it). When one of them is a part, the note says a sentence more: the
pieces are counted in the whole video, so some or all of them may lie outside of that part.

It finds the app like the extension does (ping 47821…47830, without the key), but every ping
carries a random `nonce`: the Yakala whose `proof` for the port it was asked on matches one of this
Windows user's keys is the one used, and only that key is ever shown, to it alone (§7: another
user's Yakala, or anything else that answers there, never sees it, also when it passes the ping on
to this user's Yakala). The keys are read again for every look, so a profile that was
made anew (a new key) is found: from `%APPDATA%\Yakala`, then `%APPDATA%\Yakala-dev` (a development
build), or from the folder in `YAKALA_USER_DATA` when that is set. An app that proves no key is used
only while this user has no key file: one from before the key (1.0.3) wants none and still works
(the bridge does not ask it for `mode: "reuse"`, which it does not know). A port that takes the
connection but answers late is asked again, more patiently: a busy Yakala is not a closed one, and
`status` says it is busy instead of starting another. When nothing of this user's answers,
`download` and `info` start Yakala through `explorer.exe` (so the app is not a child of the AI app's
process tree; calls that come meanwhile share that one start) and wait up to 30 s. Explorer gets the
program's real path, always in quotes (a bare comma is its own syntax), and only when the file is there
at that very moment: for a path that leads nowhere it opens the Documents folder. While Yakala updates
itself nothing is started, and the answer is that it is being updated and to try again in a minute. The
bridge knows that from `pending` in `update.json` of Yakala's data folder, which Yakala writes right
before it closes for the installer; a note older than ten minutes, or from the future, is not believed.
A bridge that finds no program (its own `Yakala.exe` is gone, or it runs in another program and there is
no `%LOCALAPPDATA%\Programs\yakala\Yakala.exe`) starts nothing: it answers that Yakala is not
installed and where the user gets it (`HOME_URL`). An `invalid-key` answer means that nothing was done
and that the app's key changed after it proved it: the bridge looks again and asks once more. Every tool
call answers within 55 s (`CALL_MS`;
queueing and the first look at what was queued may run 3 s past it). A page that is still being
read then is answered with a request to call again: the app goes on reading it and keeps the
result for the next call. The bridge never prints the key. `YAKALA_API_PORT` pins one port and
`YAKALA_MCP_AUTOSTART=0` disables starting (tests). Tests: `tests/mcp/yakala-mcp.test.ts`,
`tests/mcp/clip.test.ts` and `tests/api/clip.test.ts` (parts of a video), the
`trusted local programs` block of `tests/api/api-server.test.ts`, and
`tests/api/other-extensions.e2e.test.ts`: a second extension in a real Chromium that removes or
forges its `Origin`, the request 1.0.3 trusted.

The texts the model reads (tool descriptions, server instructions, notes, errors) name no AI app:
every MCP client gets the same bridge. The download tool repeats that only content the user has
the right to use may be downloaded, because many clients ignore the server instructions. The few
words of Yakala's own window that an answer quotes for the user (the tray's "Çıkış", the
extension's "İndir", "Sürdür", "Ayarlar › Motor") follow the window's language, which every `ping`
answer carries (`language`: `tr`, `en`, `de`, `es`, `id`, `it`, `pt-BR` or `ru`): the words of that language, the
Turkish ones while it is not known, the English ones for a language the bridge does not know. `info` marks
the H.264 + AAC qualities with `compatible` and, for clients and prompts that know it, the older
`edit_friendly`.

### The bundle (`Yakala.mcpb`)

AI apps that install MCP Bundles (a zip with a `manifest.json`, made by `scripts/make-mcpb.mjs`) can
have the bridge as one file. The AI app starts `server/index.mjs` (`mcpb/server/index.mjs`) with its own
Node. That imports, into the same process, the bridge of the installed app
(`%LOCALAPPDATA%\Programs\yakala\resources\mcp\yakala-mcp.mjs`) when it loads and exports
`serveStdio` (1.0.6 and later), and otherwise the copy in the bundle: also when that file is away, cut
short or damaged, as it is for a moment while Yakala updates itself. So the app and the bridge that talks
to it come from the same install, the local key is found the same way, and updating Yakala updates the
tools. On a computer without Yakala the tools are listed and say that it is not installed. A person who
pressed "Bağla" in Yakala does not need the bundle; with both, the same three tools appear twice.

### Setting the bridge up in AI apps (Settings › Bağlantılar › Yapay zekâ bağlantısı)

Every client starts the bridge the same way, with this install's real absolute paths (clients do not
expand `%VARIABLES%`): command `<install>\Yakala.exe`, one argument
`<install>\resources\mcp\yakala-mcp.mjs`, and the variable `ELECTRON_RUN_AS_NODE=1` (without it
Yakala.exe opens its window instead). The server's name is `yakala`. A development run is not
packaged and has no such paths: there the card only says so. `src/main/core/ai-link` finds the AI
apps by folders that exist and by their programs on PATH (full local folders only, `.exe` before
`.cmd`, never a `.ps1` shim); it never starts an app to find it and never changes anything at
start-up. Apps that are not found are not listed, and nothing is created for them.

| App | Found by | Connected through | Status from |
|---|---|---|---|
| Claude Code | its program (`claude-link.ts`), or its `.claude.json` / `.claude` | `claude mcp add --scope user yakala -e ELECTRON_RUN_AS_NODE=1 -- <exe> <mjs>` / `claude mcp remove yakala -s user` (never the file) | `mcpServers.yakala` of `<CLAUDE_CONFIG_DIR or home>\.claude.json` |
| Claude Desktop | its live settings folder (below) | `mcpServers.yakala` in `claude_desktop_config.json` (no CLI), only while Claude Desktop is quit | the same file |
| ChatGPT desktop app and Codex | `%CODEX_HOME%` or `%USERPROFILE%\.codex`, or the `codex` program | `codex mcp add yakala --env ELECTRON_RUN_AS_NODE=1 -- <exe> <mjs>` / `codex mcp remove yakala`; without the program the `[mcp_servers.yakala]` table (and `[mcp_servers.yakala.env]`) of `config.toml` | `config.toml` |
| Cursor | `%USERPROFILE%\.cursor` | `mcpServers.yakala` with `"type": "stdio"` in `.cursor\mcp.json` | the same file |
| VS Code (GitHub Copilot) | `%APPDATA%\Code\User`, or `code.cmd` | `code --add-mcp <json>`; removal and, without the program, adding in `%APPDATA%\Code\User\mcp.json` (`servers`, JSONC) | the same file |
| Gemini CLI | the `gemini` program or `%USERPROFILE%\.gemini\settings.json` (the folder alone may be Antigravity's) | `gemini mcp add -e ELECTRON_RUN_AS_NODE=1 -s user yakala <exe> <mjs>` / `gemini mcp remove -s user yakala`; without the program `settings.json` (JSONC) | `settings.json` |
| GitHub Copilot CLI | the `copilot` program | `copilot mcp add yakala --env ELECTRON_RUN_AS_NODE=1 --timeout 600000 -- <exe> <mjs>` / `copilot mcp remove yakala` | `%COPILOT_HOME% or %USERPROFILE%\.copilot\mcp-config.json` |
| LM Studio | `%USERPROFILE%\.lmstudio` | `mcpServers.yakala` in `.lmstudio\mcp.json` | the same file |
| Windsurf / Devin Desktop | `%APPDATA%\devin`, else the older `%USERPROFILE%\.codeium\windsurf` | `mcpServers.yakala` in `mcp_config.json` there | the same file |

`gemini mcp add` gets `-e` before `-s`: should `-e` take several values, the next option ends them.
`code --add-mcp` runs through `code.cmd`, so its JSON argument goes through `cmd.exe`: every inner
quote is written as `\"` for the program, and anything `cmd.exe` would read (`% ! ^ & | < >`, line
breaks) refuses the program; Yakala then changes the file itself. When a program's `add` would meet
another install's entry, that entry is removed first (VS Code's from the file). What counts is what
the settings say afterwards, not what the program printed: an exit code of 0 with an unchanged file
is `not-applied`.

Changing a settings file itself (`settings-file.ts`, `toml-file.ts`), only on the user's click:

* At most 4 MB are read, as UTF-8. JSON may have comments and trailing commas (jsonc-parser); a file
  that does not parse, is not an object, or repeats the container or our name is `unreadable` and
  is never written: the card points to the manual setup.
* Only our entry is added, replaced or removed (`mcpServers` / `servers` / `mcp_servers` →
  `yakala`); the container key always stays. Our property gets lines of its own in the file's
  indentation; a comma is added after the property before it, and taken away again with it. The
  byte order mark, the line endings, the final newline, the comments and the other lines stay as they
  were; a file without trailing commas never gets one. `config.toml` is changed as text, only the
  `[mcp_servers.yakala]` tables; smol-toml checks it before and after, and an entry written another
  way (inline, dotted keys) is never edited. Every edit is checked by parsing the result: only our
  entry may differ.
* Before the first change one copy of the file is kept next to it (`<name>.yakala-yedek`): the very
  bytes the change is made to, written only once the file is known not to have changed since it was
  read; a later change keeps that first copy. The file is written atomically (a temporary file in
  its folder, renamed over it, tried again while Windows says it is busy), and a link is followed to
  the file it points at; a file with more than one name (a hard link) is written over in place
  instead, so that every name keeps the change. A file that changed while it was being edited is
  read and edited again.
* A file (and its folder) is created only for an app that was found.
* An entry counts as connected only when it starts the bridge: this install's `Yakala.exe` and
  `yakala-mcp.mjs` (compared the way Windows compares paths) and `ELECTRON_RUN_AS_NODE` set to `1`
  in its `env`. Any other entry (another `Yakala.exe`, or this one without the variable, which
  opens Yakala's window instead) is shown as another install's. "Yeniden bağla" replaces it;
  "Bağlantıyı kaldır" removes only an entry that starts this install's `Yakala.exe`, another one
  only after the user's yes (`confirmed`).

Claude Desktop's settings file moved during 2026, and copies are left behind. Its places, in this
order: `%LOCALAPPDATA%\Claude-Data\<package folder>\` (current MSIX installs; the package folder is
named like `claude_pzs8sxrjxfjjc`; of several, the newest first); `%LOCALAPPDATA%\Claude-Data\`
itself when it holds `claude_desktop_config.json` (the `relocateUncUserData` policy);
`%LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Roaming\Claude\` (or `AnthropicPBC.Claude_<id>` for
the Microsoft Store build, MSIX before the move); then `%APPDATA%\Claude\` (the documented place and
the old installs). A folder holding the `.user-data-left.<package>` mark, which Claude Desktop
leaves where its data moved away from, is skipped. Of the others, the first that holds
`claude_desktop_config.json` is the one Claude Desktop reads: an MSIX app opens its private copy
first and the real `%APPDATA%` file only when it has none, so a new private file would hide the
user's own. Only when none holds the file is it created, in the first of them. Claude Desktop
rewrites its settings file while it runs, and builds before v6.28899.2 dropped servers added
meanwhile, so an entry written then could be lost: while a `Claude.exe` of this session runs that
is not Claude Code's, nothing is written and the answer is `app-running` (quit Claude from its tray
icon, then connect). Its path tells: Claude Desktop's own installs always count (the MSIX package in
`WindowsApps`, `AnthropicClaude`, a `Claude` folder in Programs or Program Files, Scoop's `claude`
app); Claude Code's `claude.exe` does not (`.local\bin` and `.local\share\claude` of the native
installer, the `claude-code` folder of the desktop app's own copy, the editor extensions'
`anthropic.claude-code-*` folders, npm, WinGet, Scoop's `claude-code` app and Scoop's shims, whose
program is listed with its own path); a path that is unknown or fits neither counts, and so does
not being able to tell which programs run. The programs are asked with PowerShell's `Get-Process`
(paths), else `tasklist.exe` (names), only on a click.

An app that reads its MCP servers only when it starts (Cursor) and runs while it is connected is
shown as `restart` until those programs have ended (their ids are remembered, in memory). Each row
says after connecting how its app loads the server (a new session, a restart, a refresh of its MCP
list). Any other MCP client uses the manual setup below the list: the ready-to-paste JSON
`{"mcpServers":{"yakala":{"command":…,"args":[…],"env":{"ELECTRON_RUN_AS_NODE":"1"}}}}` with every
backslash doubled, Codex's TOML, and the three plain fields (`src/shared/ai-setup.ts`). ChatGPT and
Gemini on the web and the Microsoft Copilot app cannot start programs on the computer; the ChatGPT
desktop app can, through its Codex settings. Tests: `tests/core/ai-link.test.ts` (every adapter, with
stand-in programs and temp folders), `tests/core/ai-link-files.test.ts` (the file editors),
`tests/core/claude-link.test.ts`, `tests/ui/connections.test.ts` and `scripts/smoke-mcp.mjs` on the
packaged app.
