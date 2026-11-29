# Yakala — architecture & rules for every module

Yakala ("catch it!") is a Windows desktop download manager in the spirit of IDM, built to be
**better than IDM**: download (almost) every video you see on the web, at the **original
quality with zero re-encoding**, through a **beautiful, dead-simple UI** in Turkish (English
second), plus a browser extension that puts a download button on every video.

Yakala is for people on Windows who want to save videos to watch, keep or share them, often on
phones and TVs; few of them edit videos. So the most compatible option ("En uyumlu", H.264 + AAC
in MP4) must open everywhere: on phones, TVs, messaging apps and players, with editing programs
as one place among many. Things that annoy users about IDM: dated UI, fiddly, quality problems
(lower resolutions, video and audio not merged, YouTube breaking), paid nag screens, weak site
support.

## Product principles (apply to every module)

1. **Lossless by default.** We download the original streams and only *remux* (ffmpeg stream
   copy). We never re-encode video. The only lossy action is the explicitly labelled
   "MP3 (dönüştürülür)" audio option. HLS/DASH are merged losslessly.
2. **One click.** Paste a link (or click the button on a video in the browser) → pick a
   quality (the best one is pre-selected) → done. Sensible defaults, no jargon in the main path.
3. **Honest.** Show the real resolution, codec, container and size before downloading.
   Clear Turkish error messages (e.g. DRM → "Bu video DRM korumalı; indirilemez").
4. **Fast.** Parallel fragments for HLS/DASH, multi-connection (IDM-style dynamic
   segmentation) for direct files, resumable everything.
5. **Robust.** Pause/resume survives app restarts. yt-dlp auto-updates (sites change weekly).
6. **No DRM circumvention.** Widevine/PlayReady/FairPlay content (Netflix, Disney+, Spotify,
   BluTV, Exxen …) is detected and reported, never decrypted. Standard HLS AES-128 is fine.
7. **Privacy.** Cookies from the extension are used only for the requested download, kept in
   memory / short-lived temp files, never persisted, never logged.

## Stack

| Layer | Tech |
|---|---|
| Desktop shell | Electron 45 (Node 24 inside), electron-vite 6, Vite 8 |
| UI | React 19, TypeScript 5.9, Tailwind CSS 4 (`@tailwindcss/vite`), Radix UI primitives, `motion` (framer-motion), `lucide-react`, `zustand`, Inter Variable (`@fontsource-variable/inter`) |
| Media engine | yt-dlp's one-folder build (`yt-dlp\yt-dlp.exe` + `_internal\`, yt-dlp-ejs inside) + `ffmpeg/ffprobe` + `deno` (JS runtime yt-dlp needs for YouTube), pinned in `engines.lock.json` |
| File engine | own multi-connection HTTP downloader on `undici` |
| Browser | Manifest V3 extension, plain JS (no build step), for Chromium browsers (Chrome, Edge, Brave, Vivaldi, Opera, Yandex …) and Firefox and its forks (`scripts/build-firefox.mjs` makes the add-on; it pairs with the app once) |
| Tests | `vitest` (Node), Playwright Chromium for extension E2E |
| Packaging | electron-builder → NSIS one-click per-user installer (`scripts/dist.mjs`; no portable exe: it would unpack ~300 MB of engine binaries on every start) |

Commands (run from the project root, Git Bash or PowerShell):

```
npm run typecheck:node      # tsc for main/preload/shared/tests
npm run typecheck:web       # tsc for renderer
npx vitest run tests/<area> # unit/integration tests of one area
npm run build               # electron-vite build → out/
npm run dev                 # run the app (Electron) with HMR
npm run web                 # renderer only, in a browser at http://localhost:5174 with the mock API
npm run fetch-bin           # download yt-dlp/ffmpeg/deno into resources/bin
npm run dist                # build + NSIS installer → dist/Yakala-Setup-<version>.exe (refused while the source address has the OWNER placeholder)
npm run dist:local          # the same installer, only for testing on this computer (no links in its uninstall entry)
node scripts/smoke-app.mjs --build --probe <url> --download <url>[#qualityId]   # real app, isolated run
node scripts/smoke-packaged.mjs                                               # dist/win-unpacked, isolated profile
```

Running the real app in tests: `scripts/lib/launch-app.mjs` builds into `.r/<name>/a/o` and launches
with an isolated profile (`YAKALA_USER_DATA`), download folder and API port, so several runs can
coexist and nothing touches the user's data, Downloads folder or `yakala://` registration
(test profiles and `npm run dev` skip protocol registration unless `YAKALA_REGISTER_PROTOCOL=1`, so
only the installed app owns `yakala://`). Paths are kept
short on purpose: Chromium (file://) and NSIS both fail past Windows' 260-character MAX_PATH, and
`scripts/dist.mjs` packages through the 8.3 short path when the checkout is deep.

## Layout & ownership

| Path | Owner |
|---|---|
| `src/shared/types.ts`, `src/shared/ipc.ts`, `src/shared/constants.ts` | **contract — read only** |
| `src/main/contracts.ts` | **contract — read only** |
| `src/main/util/files.ts`, `src/main/util/url.ts`, `src/main/util/logger.ts` | shared helpers — read only (ask for additions) |
| `src/preload/**` | integration (done) — read only |
| `src/main/engine/index.ts`, `src/main/engine/ytdlp/**`, `src/main/engine/binaries/**`, `scripts/fetch-binaries.mjs`, `tests/engine/**`, `tests/fixtures/ytdlp/**` | **engine-media** agent |
| `src/main/engine/http/**`, `src/main/core/manager.ts`, `src/main/core/store.ts`, `src/main/core/settings.ts`, `src/main/core/limiter.ts`, `tests/core/**`, `tests/http/**` | **download-core** agent |
| `extension/**` (keep `key` + `icons` in manifest), `src/main/core/api-server.ts`, `tests/api/**`, `tests/extension/**`, `docs/extension-protocol.md` | **browser-bridge** agent |
| `mcp/yakala-mcp.mjs`, `tests/mcp/**` | the MCP bridge for AI apps (any MCP client that starts local programs): a local program on the same API (protocol doc §7) |
| `src/main/core/api-token.ts` | the local key that proves a request comes from a program on this computer (protocol doc §7) |
| `src/main/core/ai-link/**`, `src/main/core/claude-link.ts`, `src/shared/ai-setup.ts`, `tests/core/ai-link*.test.ts`, `tests/core/claude-link.test.ts` | Settings › Bağlantılar › Yapay zekâ bağlantısı: finds the AI apps on this computer (folders and programs on PATH only) and, on a click, registers the bridge with one of them through its own program first (claude, codex, code, gemini, copilot), else by changing only our entry in its settings file (`ai-link/settings-file.ts`, `toml-file.ts`); Claude Code's `.claude.json` is only ever written by its own CLI (`claude-link.ts`). The manual setup texts come from `src/shared/ai-setup.ts` |
| `src/renderer/**`, `vite.web.config.ts` | **ui** agent |
| `src/main/index.ts`, `src/main/core/ipc.ts`, `tray.ts`, `clipboard.ts`, `windows.ts`, `notify.ts`, `protocol.ts`, `browsers.ts`, `electron-builder.yml`, `package.json` | integration (lead) |

Rules for module agents:

* **Only create/edit files you own.** Other agents are working in the same folder at the same
  time. If you need a change elsewhere (contract, helper, package), put it in your final report.
* **Do not run `npm install`/`npm uninstall` and do not edit `package.json`.** Every package you
  may use is already installed: electron, react, react-dom, @radix-ui/react-{checkbox,dialog,
  dropdown-menu,popover,scroll-area,select,slider,switch,tabs,tooltip}, motion, lucide-react,
  zustand, clsx, tailwind-merge, tailwindcss, @fontsource-variable/inter, undici, yauzl,
  sharp (dev only), vitest, playwright. Node built-ins are always fine.
* Main-process modules must not import `electron` (keeps them testable with vitest under plain
  Node). The only electron-aware code is the integration shell.
* Use the shared helpers (`sanitizeFileName`, `uniqueBaseName`, `isPathInside`,
  `escapeOutputTemplate`, `isHttpUrl`, `extractUrl`, `siteNameFromUrl`, `createLogger`,
  `nullLogger`) instead of re-implementing them.
* Imports: inside `src/main` use relative imports (`../../shared/types`). The renderer may use
  the `@shared/*` and `@renderer/*` aliases.
* Typecheck: `npx tsc --noEmit -p tsconfig.node.json` (or `tsconfig.web.json`). Other agents'
  in-progress files may produce errors — only your files must be clean.
* Tests: put them under your own `tests/<area>/` folder, `*.test.ts`. Use `os.tmpdir()` /
  `test-output/<area>-*` for temp files, random ports (`listen(0)`), and clean up. Tests that
  need the internet must be skipped unless `YAKALA_LIVE=1`.
* Windows 11 is the target. Use `path.join`, handle Unicode (Turkish: ç ğ ı İ ö ş ü) in titles
  and paths, kill process trees with `taskkill /PID <pid> /T /F`, spawn with an args array and
  `windowsHide: true` (never `shell: true` with user input).
* Code quality: strict TypeScript, no `any` unless unavoidable, small focused files, comments
  only where the *why* is not obvious.

## Contracts (read these files first)

* `src/shared/types.ts` — domain model: `ProbeRequest/ProbeResult/MediaInfo/QualityOption`,
  `DownloadRequest/DownloadItem/DownloadProgress`, `Settings`, `EngineStatus`, `YakalaAPI`
  (what the renderer calls as `window.yakala`), quality-id vocabulary.
* `src/shared/ipc.ts` — IPC channel names. `src/preload/index.ts` maps them to `YakalaAPI`.
* `src/shared/constants.ts` — defaults, API port, extension id, protocol.
* `src/main/contracts.ts` — main-internal interfaces: `Engine`, `HttpEngine`, `DownloadTask`,
  `TaskCallbacks`, `RateLimiter`, `SettingsStore`, `DownloadManager`, `ApiServerDeps`,
  `EngineError`, `Logger`, and the factory function signatures each module must export:

| Module file | Must export |
|---|---|
| `src/main/engine/index.ts` | `export const createEngine: CreateEngine` |
| `src/main/engine/http/index.ts` | `export const createHttpEngine: CreateHttpEngine` |
| `src/main/core/limiter.ts` | `export function createRateLimiter(bytesPerSec?: number): RateLimiter` |
| `src/main/core/settings.ts` | `export const createSettingsStore: CreateSettingsStore` |
| `src/main/core/manager.ts` | `export const createDownloadManager: CreateDownloadManager` |
| `src/main/core/api-server.ts` | `export const startApiServer: StartApiServer` |

## Runtime flow

```
 Renderer (React)  ──window.yakala (preload, IPC)──►  Shell (src/main/index.ts, core/ipc.ts)
                                                          │
 Browser extension ──HTTP 127.0.0.1:47821/v1──► ApiServer ─┤
                                                          ▼
                                                   DownloadManager ──► Engine facade
                                                   (queue, persist)     ├─ yt-dlp runner (media)
                                                                        └─ HttpEngine (files)
```

1. **Paste link** → renderer `probe({url})` → manager (cache) → engine:
   HTTP pre-probe (unless a known media host) → direct file? → `{type:'file'}`;
   HTML/manifest → yt-dlp `-J` → `{type:'video'|'playlist'}`; failure + extension candidates →
   candidates; else `{type:'error'}`.
2. Renderer shows the quality picker → `add([{url, kind, qualityId, formatSelector, title, …}])`.
3. Manager queues → `engine.start(item)` → progress callbacks → manager throttles → IPC → UI.
4. **Browser button** → extension `POST /v1/probe` → in-page quality menu → `POST /v1/download`
   (quick) → manager.add; or "open in app" → `POST /v1/open` → intent → renderer opens dialog.
5. Pause = stop the process/connections, keep partial data; resume = `start()` again.
   App restart: running items come back `paused`, queued items restart automatically.

## Browser ↔ app protocol (summary — full spec: docs/extension-protocol.md)

* `http://127.0.0.1:<port>/v1/<endpoint>`, port 47821 (fallback +1 … +9; the extension scans).
* Every request: `POST`, `Content-Type: application/json`, header `X-Yakala-Client: extension/<ver>`.
* Server rejects: Host not `127.0.0.1:<port>`/`localhost:<port>` (DNS-rebinding guard); missing
  client header; an `Origin` that is not in `EXTENSION_ORIGINS`; bodies > 4 MB; non-POST (except
  CORS preflight for allowed origins).
* Endpoints: `ping`, `probe`, `download`, `open`, `status`, `items`. Envelope
  `{ ok: true, … } | { ok: false, error: { code, message } }`.
* Choosing a download's folder and reading file paths (`items`) are for programs on this computer
  only: they need the local key in `X-Yakala-Token` (file `api-token` in the data folder) and no
  `Origin`. The browser side, including other extensions that strip `Origin`, never gets them.

## Lossless & quality rules (engine)

* Default selector `bv*+ba/b`; merge with `--merge-output-format mp4/mkv` (yt-dlp picks MP4
  when the codecs fit, else MKV). Never `--recode-video`, never re-encoding postprocessor args.
* `container: 'mp4'` setting → prefer MP4-compatible streams (`compat-*`), still stream copy.
* Audio: `audio` / `audio-m4a` extract the original stream (`-x --audio-format best` style,
  no re-encode). `audio-mp3` is the only conversion and must say so in its label/detail.
* Embedding metadata/thumbnail/chapters/subtitles is lossless (container-level).
* Show the user exactly what they will get: resolution, fps, HDR, codecs, container, size.
