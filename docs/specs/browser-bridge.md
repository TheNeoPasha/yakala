# Spec — browser-bridge (local API server + browser extension for Chromium browsers and Firefox)

Read `docs/ARCHITECTURE.md`, `src/shared/types.ts`, `src/shared/constants.ts`,
`src/main/contracts.ts` first.

You own: `extension/**` (keep the existing `key` and `icons` entries of `manifest.json` — the
key pins the extension id `ofpkeioflbiakhjbmbpbnlipfndfddgd`, which the server allow-lists),
`src/main/core/api-server.ts`, `src/main/core/pairing.ts`, `scripts/build-firefox.mjs`,
`tests/api/**`, `tests/extension/**`, `docs/extension-protocol.md`.

One extension for every browser people use on Windows: the Chromium family loads `extension/`
unpacked (Chrome, Edge, Brave, Opera, Opera GX, Opera Air, Vivaldi, Yandex, Chromium, Thorium,
Comet, Naver Whale, Cốc Cốc), Firefox and its forks (LibreWolf, Waterfox, Zen, Floorp) install the
same files as a Mozilla-signed `.xpi` with a generated manifest (§2.7) and pair with the app (§1).

Goal: the user browses normally; next to the **videos of a page** a small, elegant "İndir" button
appears on hover; one click shows the real qualities (from the app) right on the page; another click
starts the download in the app, with no panel floating over the page. (The button does not reach every
video: the popup and a link pasted into Yakala are the other ways.)

## 1. Local API server — `startApiServer(deps): Promise<ApiServer>`

`node:http`, bind `127.0.0.1` only, port `settings.apiPort`, on `EADDRINUSE` try the next ports
up to `API_PORT_DEFAULT + API_PORT_RANGE - 1` (see constants). Return `{port, close}`.

Checks, in order, for every request (reply with `{ok:false,error:{code,message}}`):
1. Method `POST` (or `OPTIONS` preflight) → else 405.
2. `Host` must be `127.0.0.1:<port>` or `localhost:<port>` → else 403 (DNS-rebinding guard).
3. `Origin`: if present it must be one of `deps.allowedOrigins`, or an origin that may pair
   (`moz-extension://<uuid>`, only with `deps.pairing`) → else 403.
4. Header `x-yakala-client` required → else 403 (a web page cannot send it without a CORS
   preflight, which we refuse for foreign origins → CSRF-proof).
   An origin that may pair: a wrong `x-yakala-pair` → 403 `not-paired` on every endpoint; without
   one only `ping` (answered `{ok, app, apiVersion, language, paired: false}`, no
   `onExtensionSeen`) and `pair` → else 403 `not-paired`. With its secret it is the extension.
5. `Content-Type: application/json` → else 415. Body ≤ 4 MB → else 413. Valid JSON → else 400.
6. Validate the body shape per endpoint (strings, lengths, http(s) URLs, arrays sizes,
   header names/values, cookie records) → else 400. Never trust the extension blindly.

CORS: for allowed origins answer preflights with `Access-Control-Allow-Origin: <origin>`,
`Vary: Origin`, `Access-Control-Allow-Methods: POST, OPTIONS`,
`Access-Control-Allow-Headers: content-type, x-yakala-client`,
`Access-Control-Allow-Private-Network: true`, `Access-Control-Max-Age: 600`; add ACAO to
normal responses too. Origins that may pair get the same with `x-yakala-pair` allowed (an
unpaired one only for `ping` and `pair`) and ACAO on every answer, errors included. Foreign
origins get no CORS headers.

Pairing (`src/main/core/pairing.ts`, pure and unit-tested): the add-on sends a short code it shows
(`K7Q-2M9`); Yakala's window asks "Firefox'taki Yakala eklentisi bağlanmak istiyor. Tarayıcıdaki
kod: …" — Bağla / Reddet (and a Windows notification when hidden). One request at a time, void
after 2 minutes, a minute's cooldown after Reddet, no new request for 3 s after Bağla or Reddet, at most 3 requests per add-on and 10 in all per 10 minutes. Bağla
makes a 32-byte secret, stored as SHA-256 with `{origin, browser, instance, pairedAt, lastSeen}` in
`<userData>/paired-browsers.json` (mode 0600, never logged) and handed out once; compared in
constant time; Settings › Bağlantılar removes a pairing; unused pairings go after 90 days.

Endpoints (`/v1/...`):
* `ping` `{ext?: {version, browser, instance}, nonce?, store?}` → `{ok, app:'yakala', version, extension,
  apiVersion:'v1', language, defaultQuality, paired?, store?, proof?}` (`extension` is the version of the
  extension that this app ships: an older one reloads itself, docs/specs/app-update.md). A request from the
  extension (its allow-listed `Origin`, a paired add-on's origin with its secret, or an
  `X-Yakala-Client: extension/<ver>` header without an `Origin`) calls `deps.onExtensionSeen({connected:true, lastSeen:Date.now(),
  version, browser, instance, origin?, paired?, family})`, on ping and on every other endpoint;
  no other local program, and no add-on that is not paired, ever counts as connected. The shell
  keeps one record per browser install (`instance`, the extension's random id), and only for a request with the pinned or a paired Origin.
* `pair` `{ext, code}` → `{ok, status:'pending', request, expiresIn}`; `{request}` →
  `{ok, status: 'pending' | 'approved' (+ secret, once) | 'denied' | 'expired'}`, waiting up to
  8 s for the person. Errors: 400, 403 `forbidden` (not an origin that may pair), 409 `pair-busy` /
  `pair-hold`, 429 `pair-denied` / `rate-limited`.
* `probe` `{request: ProbeRequest}` → `deps.manager.probe(request)` → `{ok, result}` with
  `info.formats` stripped (the extension only needs `qualities`/`subtitles`).
* `download` `{request: DownloadRequest, mode: 'quick'|'ask'|'reuse'|'take'}` → force
  `request.source = 'extension'` (also for a program without the local key; one with the key gets
  'api'). If `mode === 'ask'`, or there is no `qualityId`/ `formatSelector` and
  `settings.defaultQuality === 'ask'` → `deps.emitIntent({type:'add', request: <ProbeRequest built
  from it>, autoProbe: true, source: 'app' for a program with the local key (the person confirms it
  in the window), else 'extension'})` → `{ok, action:'opened'}`. Else `deps.manager.add([request])`
  → `{ok, action:'queued', items:[{id, title, status}]}`. (`'reuse'` is only for a program with the
  local key, which only learns about a finished download and never queues one: the extension is
  refused with 403 `forbidden`. See docs/extension-protocol.md §3 (`POST /v1/download`) and §7.)
  `mode === 'take'` is the other way round: only for the extension (anybody else → 403 `forbidden`)
  and only for `kind: 'file'` (else 400). It offers a download the browser is running (§2.8):
  `manager.take(request)` → `{ok, action:'taken', items:[{id, title, status, duplicate}]}` once
  Yakala has the first bytes of a file of that size and its list is saved, else `{ok,
  action:'refused', reason: ErrorCode}`, and then nothing of it is left. `request.finalUrl` (where
  the link led the browser) is taken from the extension only, for files only.
* `open` `{request?: ProbeRequest}` → intent `add` (or `{type:'show'}` without request) →
  `{ok, action:'opened'}`.
* `status` `{}` → `{ok, stats: manager.stats(), recent}` (for an AI connection, client `mcp/…`, `recent` lists
  only the downloads of programs with the key).

Errors: 400/403/404/405/413/415/500 with short messages; never leak stacks. Logging: endpoint,
status, URL **host** only — never cookies, header values or full URLs with tokens.

Write `docs/extension-protocol.md` documenting all of this precisely.

## 2. Browser extension (Manifest V3, plain JS, no build step)

Target Chromium ≥ 116 (every current Chromium browser) and Firefox ≥ 153 (§2.7): the same files,
the differences found by feature detection. Files suggestion: `manifest.json`, `background.js`
(module service worker, started through `background-<version>.js`: docs/specs/app-update.md), `content/content.js` + `content/ui.js` (in-page UI, Shadow DOM),
`content/sites.js` (site heuristics), `popup/popup.html|css|js`, `lib/api.js` (app client),
`lib/i18n.js` (tr + en), `lib/util.js`. Plain ES modules for the service worker and popup;
content scripts are classic scripts (no `import`) — or use a tiny dynamic-import loader via
`chrome.runtime.getURL` + `web_accessible_resources`.

Permissions: `storage`, `contextMenus`, `webRequest`, `webNavigation`, `cookies`, `scripting`,
`activeTab`, host permissions `<all_urls>`; `downloads` is optional and asked for by the hand-off's
switch only. No `tabs`. Keep it minimal and justified: what each is for stands in
docs/extension-protocol.md §6.

### 2.1 App client (`lib/api.js`, used by the background only)
* Discovery: `POST /v1/ping` on 47821…47830 (cache the working port in
  `chrome.storage.session`; re-scan on failure; short timeouts ~800 ms per port).
* Headers: `Content-Type: application/json`, `X-Yakala-Client: extension/<manifest version> (<instance id>)`,
  and for a paired add-on `X-Yakala-Pair: <secret>` (never sent to every port of the scan).
* The browser's name for the app's guide: the vendor's own UA-CH brand (Opera GX, Yandex, Whale,
  Cốc Cốc …; Vivaldi behind its Chrome mask by its tabs' `vivExtData`), Firefox's
  `runtime.getBrowserInfo()`. Browsers are told apart by a random `instance` id kept in
  `storage.local`, never by their names.
* Pairing (`lib/pairing.js`): `ping` → `paired: false` or 403 `not-paired` means `pair-required`
  (never "Yakala çalışmıyor"); the popup and the in-page panel show a "Bağlan" button, then the code
  once the app took the request, then the answer; on approval the secret goes to `storage.local`.
* App not running → the UI offers **"Yakala'yı başlat"**: open `yakala://open` (or
  `yakala://download?url=<encoded>`) via `chrome.tabs.update`/`tabs.create` (the OS asks once to
  allow the protocol), then poll ping for up to 30 s and continue automatically.

### 2.2 Media sniffing (service worker)
* `webRequest.onHeadersReceived` / `onResponseStarted` (`types: media, xmlhttprequest, other,
  object`) → candidates by URL (`.m3u8`, `.mpd`, `.mp4`, `.m4v`, `.webm`, `.mov`, `.mkv`,
  `.flv`, `.mp3`, `.m4a`, `.ogg`, `.f4m`, `/manifest(format=…)`) or `Content-Type`
  (`video/*`, `audio/*`, HLS/DASH MIME types). Skip segments/noise: `.ts`/`.m4s`/`.aac`
  segments, byte-range media requests under ~200 KB, YouTube/Instagram/TikTok/X internal
  `videoplayback`/fragmented URLs on sites that yt-dlp handles by page URL anyway, tracking
  pixels. Capture `Content-Length`, the request's `Referer`/`Origin` (via `onSendHeaders` with
  `extraHeaders`), `tabId`, `frameId`, frame URL.
* A playlist is read once more to learn its resolution (≤ 512 KB, 5 s, at most 8 per page). No click
  has happened and any page can name any address there, so always without cookies (`credentials:
  'omit'`), and never for a tab of a private window: a request of the extension would come from the
  normal profile.
* Per-tab list (dedupe by URL without volatile query params where safe, max ~50) in
  `chrome.storage.session` so it survives service-worker restarts. Reset on top-frame
  navigation (`webNavigation.onCommitted` frameId 0). On SPA URL changes
  (`onHistoryStateUpdated`) keep but move old ones down.
* Action badge: number of detected media on the tab (violet background).

### 2.3 In-page button and quality menu (content scripts, all frames)
* Find `<video>` elements (also later-added ones: MutationObserver, cheap) that are visible and
  at least ~200×112 px. On hover over the video (or its overlaying player controls — use
  `elementsFromPoint`/pointer tracking on the video rect, since players overlay divs) show a
  pill button **"⬇ İndir"** (with a dot grip on its left) **outside the video**: above its
  top-right corner, else above the top-left, below the bottom-right, below the bottom-left, right
  of it, left of it — the first place that fits on screen and covers none of the page's links,
  buttons or inputs (also those inside web components' shadow roots); a kept place that comes to
  cover a control moves once to a free one. Only when nothing outside fits (fullscreen, theatre)
  does it go into the video's corner as before (and only there does it fade while the pointer
  rests). **Draggable** with the user's own pointer (trusted events only; > 5 px is a drag, Esc
  cancels): the drop is remembered per site in `chrome.storage.local` `buttonSpots` (relative to
  the nearest video corner, or to a viewport corner when dropped far from the video; `"*"` is the
  latest drop anywhere), and the popup's "Düğme konumunu sıfırla" removes it. Render in a closed
  Shadow DOM host attached to `document.documentElement` (or to `document.fullscreenElement`
  in fullscreen), `position: fixed`, max z-index, follows scroll/resize (rAF while visible),
  auto-hides ~1.5 s after the pointer leaves the video (also when a hover preview removes its
  video). Must not break page layout, focus, or video controls; respect `prefers-reduced-motion`.
  Setting to disable it (popup).
* Click → menu panel (Shadow DOM) anchored to the button: spinner "Kaliteler alınıyor…" →
  `probe` through the service worker → list rows: quality label (e.g. "4K", "1080p60"), detail
  ("AV1 · Opus"), size ("1,2 GB"), badges (Önerilen, En uyumlu, HDR); an "Sadece ses" group;
  footer "Yakala'da aç…" (sends `open` with full context → the app's rich dialog). Clicking a row
  → `download` (quick, with `kind:'media'`, `qualityId`, `formatSelector`, title, thumbnail,
  site, duration, `qualityLabel`, `pageUrl`, `headers` from the result) → success state
  "İndirme başladı ✓ — Yakala'da takip et" → closes. Playlist results → show "Bu videoyu indir"
  + "Oynatma listesini Yakala'da aç (N video)". Errors → friendly Turkish messages per
  `ErrorCode` (DRM, login, private, geo, unsupported, app not running with a start button).
  Keyboard: Esc closes, arrows/Enter work, focus trapped in the panel while open.
* Context URL resolution (`content/sites.js`) — what to send as `url` for a hovered video:
  YouTube (watch/shorts from location, or the nearest `a#thumbnail`/`a[href*="/watch"]`/
  `a[href*="/shorts/"]` for feed previews), Instagram (closest `article` →
  `a[href*="/p/"]`, `a[href*="/reel/"]`; reels page → location), X/Twitter (closest
  `article[data-testid="tweet"]` → the `a[href*="/status/"]` that wraps a `<time>`), TikTok
  (closest item → `a[href*="/video/"]`, else location), Facebook (`/videos/`, `/reel/`,
  `watch/?v=` links), Reddit (`shreddit-post[permalink]`), Vimeo/Dailymotion/Twitch/others →
  location; inside iframes the frame URL (e.g. `youtube.com/embed/ID` works great with
  yt-dlp). Always also send: `pageUrl` (top page), `titleHint` (`document.title` /
  `og:title`), `candidates` (sniffed for the tab + `video.currentSrc` when http(s), never
  `blob:`).
* Cookies: when the user clicks (probe/download/open), or a hand-off that was switched on offers a
  download (§2.8), the service worker reads `chrome.cookies.getAll({url})` for the target URL (and the
  page URL's site; for a tab of a private window in that window's store, and none when it cannot be
  found: without a store the answer would be the normal profile's) and sends them as
  `CookieRecord[]`. Never store them, never send them at any other time.
* DRM hint: a tiny MAIN-world script (`content/main-world.js`, in the manifest, at `document_start`)
  marks a media element that really gets DRM keys (`setMediaKeys`, Clear Key left out) with
  `data-yakala-eme`; the menu can then say "DRM korumalı" without asking the app. Many sites only ask
  for DRM support on ordinary videos, so `requestMediaKeySystemAccess` is no sign.

### 2.4 Popup
* Header: logo + "Yakala" + connection pill ("Bağlı" green / "Kapalı" + "Başlat").
* Big primary button **"Bu sayfadaki videoyu indir"** → same probe/menu flow inline in the popup.
* "Sayfada bulunan medya" list: sniffed candidates (type badge HLS / DASH / MP4 …, resolution if
  known, size) each with an "İndir" action (probe that candidate).
* "İndirmeler" list: the `recent` downloads of `status` with their state. A finished one that lacks pieces
  (`missingPieces`) says how many in the warning colour, and its tooltip what that means.
* Settings: show the in-page button (default on); hand browser downloads over to Yakala
  (default **off**, §2.8).
* Look: matches the app — Segoe UI Variable / system-ui, dark & light via
  `prefers-color-scheme`, violet→pink accent (`#7547FF` → `#FF4F9A`), rounded 12–14 px cards,
  subtle shadows, smooth 150–200 ms transitions. Width ~360 px. Polished, not a dev tool.

### 2.5 Context menu & shortcut
* Context menus on `video`, `audio`, `link`, `page`: "Yakala ile indir" (quick, default
  quality) and "Yakala'da aç…" (open dialog).
* Command `Alt+Shift+Y`: download the main video of the active tab (open dialog).

### 2.6 Language
Follow the app (`language` from `ping`), fall back to `chrome.i18n.getUILanguage()` (tr → tr,
else en). Turkish is primary; write natural Turkish (ç, ğ, ı, İ, ö, ş, ü).

### 2.7 Firefox
* `npm run firefox:build` (`scripts/build-firefox.mjs`) copies `extension/` to `build/firefox/src`
  with a generated manifest — `background.scripts` + `type: module` instead of `service_worker`, no
  `key` / `minimum_chrome_version`, `browser_specific_settings.gecko` `{id: 'yakala@yakala-project',
  strict_min_version: '153.0', data_collection_permissions: {required: ['browsingActivity',
  'websiteContent'], optional: ['websiteActivity']}}` plus `update_url` once package.json names the
  real GitHub repository (`resources/extension-firefox/updates.json` on main; signing refuses
  without it, `npm run firefox:update` adds each signed version), `http://127.0.0.1/*` added to the host
  permissions — and zips it as `build/firefox/yakala-firefox-<version>.xpi` (unsigned). The Chrome
  manifest is never changed by it. `npm run firefox:sign` (owner only, `AMO_JWT_ISSUER` /
  `AMO_JWT_SECRET`) has Mozilla sign it on the unlisted channel with a pinned
  `npx --yes web-ext@<version>` and puts it at `resources/extension-firefox/yakala-firefox.xpi`
  (git-ignored), which electron-builder ships when it is there.
* In the code: `extraHeaders` only where supported; every part of the background starts on its
  own (one missing API must not silence the rest); cookies from `tab.cookieStoreId` (containers),
  the page's partition for embedded players, `firstPartyDomain` under first-party isolation;
  `element.openOrClosedShadowRoot` where there is no `chrome.dom`; no `injectIntoOpenTabs`; the
  popup asks for all-sites access when it was taken away; `yakala://open` only from web pages.
* The app's guide offers Firefox and its forks only when the signed `.xpi` is shipped (it starts
  the browser with the file, which asks to add it; "Dosyayı göster" to drag it in), else it says
  the Firefox version is coming; then the pairing step.

### 2.8 Hand-off of browser downloads (`lib/handoff.js`)

Off by default. Counts only while the browser grants all it needs (the optional `downloads`
permission, in Firefox also the optional `websiteActivity`), which is looked up again before every
hand-off. Offered are http(s) downloads of at least 2 MB and a common archive, installer, video or
audio type; never `blob:`/`data:`, never a private window's, never one an extension started.

**Nothing here may lose the file.** The browser's own download is never paused, and canceled only
after Yakala said that it has the first bytes of the same file.

1. Chromium: `downloads.onDeterminingFilename` (the listener returns true, `suggest()` comes when
   everything is settled, and only for a download that still goes on: for one that is over Chromium
   lists an error on the extension's card). Until then the bytes keep coming, but the download
   neither finishes nor opens a "Save as" window; after 15 s the browser goes on by itself. Firefox
   has that event in name only, so `downloads.onCreated`, and the download is looked up until its
   size is known (at most 3 s). (Firefox's `pause()` closes the connection, which a link that works
   once does not survive.)
2. The offer: the address that was clicked as `url` (it can be asked again later, when the signed
   one it led to is over), where it led as `finalUrl`, the name, the size, the browser's own
   `User-Agent` (sites tie a session or a "you are human" pass to it), the page as `pageUrl` and
   Referer, and the cookies the browser would send: no `SameSite=Strict` ones to another site than
   the page's, and none of them when the page is not known. Right before it is sent the download is
   looked up once more: finished, canceled or failed meanwhile, there is nothing to hand over.
3. `download` with `mode: 'take'`. Yakala starts at once, also when all places of its queue are
   taken, and answers within about 8 s.
4. `taken` → cancel the browser's download, **then** look what it is: one that finished in the
   meantime stays where it is (both have the file), any other is erased from the browser's list, and
   a toast says that Yakala has it.
5. `refused`, Yakala closed, no answer, an error → nothing at all happens to the browser's download.

| The browser's download … | Yakala | The file is |
| --- | --- | --- |
| ends before the offer | is not asked | where it would be without Yakala |
| goes on | has it | in Yakala; the browser's is canceled and erased |
| finishes while Yakala is asked or while it is canceled | has it | in both places |
| fails, or the person cancels it, while Yakala is asked | has it | in Yakala |
| whatever | refuses, is closed, or never answers | where it would be without Yakala |
| goes on | has it, but the answer gets lost | in both places; offered again, it gets the same answer |
| goes on | the browser stops the extension's service worker in between | in the browser (nothing was paused), perhaps in both places |

## 3. Tests
* `tests/api/*.test.ts` (vitest): real `startApiServer` with a fake manager/settings — allowed
  origin OK; missing client header 403; foreign Origin 403; bad Host 403; preflight for allowed vs
  foreign origin; 413/415/400/404/405; each endpoint's happy path; `ask` → intent; port fallback
  when the first port is taken; never echoes cookies. `take.test.ts`: who may offer a download, what
  is refused, the two answers. `pairing-origins.test.ts`: an unpaired `moz-extension://` origin only
  pings and pairs, a paired one is the extension (CORS included), a wrong secret → 403, the pinned
  origin needs no pairing. `tests/core/pairing.test.ts`: the pairing state machine (codes, expiry,
  cooldown, rate limit, constant-time check, the file).
* `tests/build/firefox-manifest.test.ts`: the manifest transform, the Chrome manifest unchanged,
  the `.xpi` readable. Playwright cannot load Firefox add-ons: a manual smoke run in Firefox
  (`about:debugging` → load `build/firefox/src/manifest.json`, or `web-ext run`) checks the rest.
* `tests/extension/` — Playwright E2E with Chromium (`npx playwright install chromium` is allowed):
  `chromium.launchPersistentContext('', { channel: 'chromium', headless: true, args:
  ['--disable-extensions-except=<abs extension dir>', '--load-extension=<abs extension dir>'] })`
  (fall back to `headless: false` if extensions don't load headless). A local `node:http` site
  serves: a page with `<video src="/v.mp4">`, a page that fetches an `.m3u8`, a fake "feed" with
  several videos and permalinks (Instagram-like markup). Run the real `startApiServer` with a fake
  manager inside the test process. Assert: badge count; hover shows the button; click shows the fake
  qualities; choosing one calls `manager.add` with the permalink URL, `source:'extension'`, Referer
  and the test cookie; popup page (`chrome-extension://<id>/popup/popup.html`) lists the sniffed
  media and shows "Bağlı". Take screenshots of the button, the menu and the popup into
  `test-output/extension/` and look at them — polish until they look great in both light and dark
  pages. What moves is measured once it stands still (`settled` in `harness.ts`), never after a
  fixed time: a busy computer needs longer.
* The hand-off: `handoff.test.ts` with a stand-in browser (Chromium and Firefox) and app: the
  download ends in every way before every single step of the extension, and Yakala answers in every
  way. `handoff.e2e.test.ts` with a real Chromium, the real server, manager and engine, and links of
  every kind: without ranges, with redirects, that work once, behind a check for robots, that lead
  to a page, that stall, that give another file. Its browser is started without Playwright
  (`native-browser.ts`): that takes every download over itself, and the browser then never asks for
  a file name. `handoff-consent.test.ts`: the permissions. A real Firefox is not tested.
* `session.e2e.test.ts`: what the extension asks for by itself goes out without one cookie, and not
  at all for a private window.

Report: what passed, screenshots taken, anything you could not verify, integration notes for
the shell (how to start/restart the server, what `onExtensionSeen` expects).
