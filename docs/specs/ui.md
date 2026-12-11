# Spec — ui (renderer: React 19 + Tailwind 4)

Read `docs/ARCHITECTURE.md`, `src/shared/types.ts` (especially `YakalaAPI`, `DownloadItem`,
`ProbeResult`, `QualityOption`, `Settings`, `ExternalIntent`), `src/shared/constants.ts`,
`src/preload/index.ts` first.

You own `src/renderer/**` and `vite.web.config.ts`. The renderer talks to the app **only**
through `window.yakala: YakalaAPI`. When `window.yakala` is missing (browser preview via
`npm run web`) install a realistic **mock** (`src/renderer/src/mock/`, dynamic import so it
is a separate chunk) before rendering.

**This UI is the main reason the user wants this app.** Make it look and
feel like a premium 2026 desktop app (think Linear, Raycast, Arc, Apple TV): calm, fast, clear,
beautiful, joyful in small details — and dead simple for a non-technical person. Turkish is the
primary language (natural, friendly, short Turkish copy), English second.

## Design system
* Tailwind CSS 4 with CSS variables as design tokens (`@theme` in `src/renderer/src/styles/`).
  Both **dark** and **light** themes, equally polished; `settings.theme` ('system' follows
  `prefers-color-scheme`). Suggested palette:
  * dark: app bg `#0B0B10`, sidebar `#111117`, card `#16161D`, raised/hover `#1D1D26`,
    border `rgb(255 255 255 / 0.07)`, text `#F4F4F6`, muted `#A1A1AA`, subtle `#71717A`
  * light: app bg `#F5F5F8`, sidebar `#FBFBFD`, card `#FFFFFF`, raised `#F0F0F5`,
    border `rgb(0 0 0 / 0.07)`, text `#111114`, muted `#5B5B66`
  * brand gradient `#7547FF → #FF4F9A` (from the logo `resources/icon.svg`) for the primary
    button, progress bars, focus glow, selection; success `#22C55E`, warning `#F59E0B`,
    danger `#EF4444`, info `#38BDF8`.
* Font: Inter Variable (`@fontsource-variable/inter`, bundled — no network fonts), numbers with
  `font-variant-numeric: tabular-nums`. Sizes 12/13/14/16/20/28. Radius 8/10/14/20.
* Icons: `lucide-react`. Motion: `motion` (framer-motion API) — subtle: list items enter/leave,
  dialog scale+fade (150–220 ms), progress width transitions, shimmer for probing; respect
  `prefers-reduced-motion`.
* Components: build a small kit in `src/renderer/src/components/ui/` on top of Radix primitives
  (Dialog, DropdownMenu, Tooltip, Switch, Select, Slider, Checkbox, Tabs, ScrollArea, Popover):
  Button (primary gradient / secondary / ghost / danger, sizes), IconButton with tooltip,
  Input, SegmentedControl, Badge/Chip, ProgressBar (determinate + indeterminate), Toasts,
  Skeleton, EmptyState, Kbd. Accessible: focus rings, aria labels, full keyboard support.
* Logo: reuse `resources/icon.svg` (copy it into `src/renderer/src/assets/`).

## Window
Electron runs frameless with native caption buttons drawn by Windows at the top-right
(`titleBarOverlay`, height **40 px**, about **140 px** wide). So: a 40 px top bar that is a drag
region (`-webkit-app-region: drag`; every interactive element inside it `no-drag`), with
140 px of empty space reserved on the right. Logo + "Yakala" wordmark on the left. Default
window 1180×760, minimum 900×600 — everything must look good at both.

## Layout & screens
1. **Sidebar** (~224 px, collapsible to icons below ~1000 px):
   * "İndirmeler" filters with live counts: Tümü · Devam eden (downloading/queued/paused/
     probing/merging) · Tamamlanan · Sorunlu (failed/canceled). Type filters: Video · Ses · Dosya.
   * Bottom: browser-extension status card (green "Eklenti bağlı" / grey "Eklentiyi kur" → opens
     the Extension view), "Ayarlar", small engine line ("yt-dlp 2026.10.26 · güncel").
   * Overall speed + active count when downloading (e.g. "3 indirme · 24,5 MB/sn").
2. **Paste bar** (top of main area, the hero): big input "Video linkini yapıştır…" with a
   link icon, `Ctrl+V` hint, and a gradient **"Yakala"** button. Pasting a URL (Ctrl+V anywhere
   when no input is focused, drag & drop of a link/text onto the window, or Enter) immediately
   probes and opens the Add dialog. Invalid text → gentle inline hint.
3. **Download list**: toolbar with search (filters by title/site), sort (Yeni → eski, Ad,
   Boyut), bulk actions (Tümünü duraklat / sürdür, Bitenleri temizle). Rows/cards:
   * thumbnail 16:9 (~120×68, rounded, duration badge, graceful fallback gradient + site
     initial when missing or failing to load), title (1 line, ellipsis, full title in tooltip),
     meta line: site · quality chip ("4K", "1080p60") · codec/container ("AV1 · MKV") · size ·
     small **"Kayıpsız"** badge (tooltip: "Orijinal görüntü ve ses, yeniden kodlanmadan kaydedilir.") ·
     a chip with scissors and the range ("1:20–1:50") when only a part was asked for (tooltip: the
     chapter's name, or "Videonun yalnızca bu kısmı."); the duration badge is then the part's.
   * progress: gradient bar + "%45 · 12,3 MB/sn · 1 dk 20 sn kaldı · 230 MB / 512 MB";
     stage texts: probing "Bilgiler alınıyor…" (shimmer), queued "Sırada", downloading video/
     audio parts ("Görüntü indiriliyor (1/2)" / "Ses indiriliyor (2/2)"), merging "Birleştiriliyor
     (kayıpsız)…" (indeterminate), processing "Son dokunuşlar…", paused "Duraklatıldı · %45",
     completed "Tamamlandı · 512 MB · 2 dk önce" with a check, failed: friendly message from the
     error code + "Tekrar dene" + "Ayrıntılar" (shows `error.detail`), fileMissing: "Dosya taşınmış
     veya silinmiş", `missingPieces` (the site did not have all of the video): a warning triangle
     instead of the check, no "Kayıpsız" badge, and "Tamamlandı, ama sitede 2 parçası yoktu · 386 MB
     · 1 sa önce". What that means is its tooltip, is read with the row by a screen reader, and opens
     from "Ayrıntılar" in the row's menu for the keyboard. When only a part was asked for
     (`request.clip`) it says a sentence more: what is missing may lie outside of that part. Where there
     is little room, size and time go and the sentence stays.
   * actions (icon buttons with tooltips, visible on hover/focus, always for the selected row):
     pause/resume, cancel, open (completed), show in folder, ⋯ menu (Dosyayı aç, Klasörde göster,
     Bağlantıyı kopyala, Tekrar dene, Listeden kaldır, Dosyayla birlikte sil — with a confirm).
     Double-click a completed row opens the file. Multi-select (Ctrl/Shift), Delete key, Space =
     pause/resume, Ctrl+A.
   * Empty state: friendly illustration (SVG, brand colors) + 3 steps ("Linki kopyala →
     Yakala'ya yapıştır → Kaliteyi seç") + CTA "Tarayıcı eklentisini kur".
4. **Add dialog** (opened by paste, intents from extension/clipboard/protocol):
   * Probing: skeleton with the URL + rotating microcopy ("Video aranıyor…", "Kaliteler
     okunuyor…").
   * `video`: header with large thumbnail, title, site, uploader, duration (a live stream never gets
     here: the engine answers with the error `live`). **Quality picker**: big selectable cards in a grid, the recommended one
     pre-selected: label ("4K", "1080p60"), detail ("AV1 · Opus"), size ("~1,2 GB"), badges
     ("Önerilen" or "Varsayılan" only on the pre-selected card, "En uyumlu" with a screen-and-phone
     icon (MonitorSmartphone) for the H.264 · AAC row, "HDR", container "MKV"/"MP4"). A note under
     the cards points to the H.264 · AAC row, which phones, TVs, messaging apps and editing programs
     open without converting, with "Bunu seç" / "Varsayılan yap", and says honestly when a site has
     no H.264 version.
     Separate "Sadece ses" group; `lossless === false` options get a clear "Dönüştürülür" tag.
     "Tüm formatlar" expander → compact table of `formats` (id, resolution, fps, codecs, size,
     protocol) where picking a row uses `qualityId: 'fmt:<id>'`. Subtitles: chips for available
     languages (the interface's language first, then English; Turkish and English: tr, then en —
     `subtitleOrderOf`) + "Videoya göm" switch — defaults from settings, whose subtitle languages a
     first start takes from the interface's language (`defaultSettingsFor`). Destination folder
     row with "Değiştir". Footer: primary **"İndir"** (Enter), "İptal" (Esc). Selected card shows
     a gradient ring. Everything must fit at 900×600 (scroll inside).
   * **A part of the video** (`ClipPanel.tsx`, `clip.ts`): the small button **"Bir kısmını indir"**
     under the title, for a video with a known length of at least 2 s that is not live. It opens a
     panel with two time fields, the length of the part to the second ("Süre: 12 dk 34 sn",
     `fmt.length`), the video's chapters ("Bölüm seç", when there are at least two), a range slider
     and one line that is a note or says what is wrong. Closed by default: then the whole video is
     downloaded, as it is with the panel open and the range untouched. The button keeps its name and
     is pressed while the panel is open (`aria-pressed`, a ×); its tooltip says that it switches the
     choice off, and a second press does that. There is no "Tamamını indir": only "İndir" downloads.
     Typed times (`parseClipTime`): without a colon a dot and a comma separate like one (`1.20`,
     `1,20`; `1,5` is 1:05), a number alone is seconds, two separators are hours, minutes, seconds; a
     fraction of a second needs a colon before it (`1:20,5`). Arrow keys move a field by 1 s, with
     Shift by 10 s. A field is tidied up ("1.20" → "1:20") after the focus has arrived in the next
     one, never at once on blur: when something in the dialog vanishes at that moment, Radix takes the
     focus for lost, gives it to the dialog, and what is typed next goes nowhere. The sizes on the
     cards and in the footer follow the part, and the footer shows the range as a chip with scissors.
     The note says that a video may begin a few seconds early, or that sound begins exactly there; for
     a quality with `wholeFirst` also that the whole may have to be downloaded first, and how large it
     is. "İndir" is off while a field cannot be read, while the end is not at least a second after the
     start, and while a time is past the end of the video.
   * `playlist`: title, count, list of entries with checkboxes (all selected), thumbnails,
     durations, "Tümünü seç / kaldır", one quality preset for all (En iyi / En uyumlu / 1080p /
     720p / Ses / MP3), "N videoyu indir". If `video` is also present, offer "Sadece bu videoyu
     indir" vs "Tüm listeyi indir".
   * `file`: file name (editable, extension kept), size, "8 bağlantıyla hızlandırılmış" (from
     settings.connections) / "Devam ettirilebilir" badges, folder, "İndir".
   * `error`: illustration + localized message per `ErrorCode` + hint (e.g. login-required →
     "Tarayıcı eklentisiyle dene; oturumun güvenle kullanılır."; drm → "Telif koruması (DRM)
     nedeniyle indirilemez."; unsupported → "Bu sayfada indirilebilir video bulunamadı.";
     network → "İnternet bağlantını kontrol et. …") + "Tekrar dene".
   * On "İndir": `window.yakala.add([...])` with `kind`, `qualityId`, `formatSelector`, `title`,
     `thumbnail`, `site`, `duration`, `qualityLabel`, `expectedSize`, `headers`, `subtitles`,
     `outputDir`, `clip` (`{ start, end?, chapter?, whole? }` in seconds; without `end` to the end of
     the video; `whole` when the note said that the whole may come first), `source` (from the intent,
     default 'app'), `pageUrl`, `cookies` (pass through what came with the intent's request). Close
     with a small toast "İndirme başladı".
5. **Settings** (full page with section nav; changes save instantly via
   `updateSettings`, tiny "Kaydedildi" feedback): Genel (dil, tema, indirme klasörü,
   varsayılan kalite incl. "Her seferinde sor", kapsayıcı Otomatik/MP4/MKV with a short
   explanation), Bağlantılar (tarayıcı eklentisi: always an "Eklentiyi kur" button that opens the
   extension view; Yapay zekâ bağlantısı: the AI apps found on this computer (Claude Code, Claude
   Desktop, ChatGPT ve Codex, Cursor, VS Code (GitHub Copilot), Gemini CLI, GitHub Copilot CLI, LM
   Studio, Windsurf / Devin; apps that are not found are not listed), each with its state (Bağlı /
   Bağlı değil / Başka bir Yakala kurulumuna bağlı / Ayar dosyası okunamadı / yeniden başlatılmalı)
   and one button ("Bağla" / "Bağlantıyı kaldır" / "Yeniden bağla"; "Elle kur" when its settings
   file cannot be read), with how the app loads the server once connected; through
   `getAiLinks`/`connectAi(app)`/`disconnectAi(app, {confirmed})`, src/main/core/ai-link (each
   app's own program first, else only our entry in its settings file). Claude Code keeps its
   "Komutu kopyala": this install's full paths and a quoted `"--"` (works in cmd.exe, PowerShell
   and npm's claude.ps1); when another install's entry holds the name it is two lines, `claude mcp
   remove yakala -s user` first. Removing another install's entry asks first. Below the list,
   "Listede olmayan bir uygulama" (open by default when no app is found): the JSON, the Codex TOML
   and the plain fields with copy buttons, one line per other app, and which apps cannot start
   programs. A development run shows only "Yalnızca kurulu sürümde kullanılabilir.". Preview:
   `?ai=none|connected|other|nocli|unavailable|fail|failconnected|empty|unreadable|restart|running`
   (`?claude=` still works as the old alias of `?ai=`); the extension's API port), İndirme (eşzamanlı indirme 1–10 slider, bağlantı sayısı 1–32, hız sınırı with
   presets Sınırsız/1/5/10 MB/sn/özel, proxy), Altyazılar, Dosya (küçük resmi göm, meta veri,
   bölümler, oynatma listesi klasörü), Uygulama (pano takibi, bildirimler, kapatınca tepsiye
   küçült, Windows ile başlat), Motor (components with versions & sources, "Şimdi güncelle",
   otomatik güncelleme, kanal Kararlı/Nightly), Hakkında (version, logo; Güncellemeler: what is
   known about a new Yakala, "Güncellemeleri denetle" or "Güncelle", "Yenilikler" and the switch of
   the daily look; short credits: yt-dlp, FFmpeg, Deno, Electron). Explanations in plain Turkish, no
   jargon without a hint.
6. **Extension view**: status hero (connected ✓ with browser + version / not connected), and a
   3-step visual guide for Chrome/Edge/Brave (buttons from `AppInfo.browsers`, the
   `AppInfo.defaultBrowser` first with a "Varsayılan" badge):
   1) "Uzantılar sayfasını aç" → `openExtensionsPage(id)`. Browsers refuse `chrome://extensions`
   from other programs (they open a new tab instead), so main copies the address to the
   clipboard and opens a new browser window; the step then shows the address with "Adresi
   kopyala" and "adres çubuğuna Ctrl+V, Enter". 2) "*Geliştirici modu*nu aç" (mini
   illustration; top right, or the left menu in Edge). 3) "*Paketlenmemiş öğe yükle* ile Yakala
   klasörünü seç" (Edge: *Açılmışı yükle*): the path with a primary "Yolu kopyala" (paste it into
   the folder picker's "Klasör" box, then "Klasör Seç") and "Klasörü göster" (selects the
   `extension` folder in Explorer, to drag onto the page). When `onExtensionStatus` reports
   connected → celebratory success state, plus a Windows notification from main. The guide is
   also reachable from Ayarlar → Bağlantılar → "Tarayıcı eklentisi" and the tray menu.
7. **Onboarding** (when `settings.onboarded === false`): welcome modal, 3 steps: pick the
   download folder and answer "Senin için hangisi önemli?" ("En yüksek kalite" →
   `defaultQuality: 'best'`, "Her yerde açılsın" → `'compat-best'`, saved immediately),
   install the extension (or skip), done → `updateSettings({onboarded:true})`.
8. **Toasts** (bottom-right stack): clipboard hit ("Panoda bir video linki var — youtube.com/…"
   with "İndir" → opens the Add dialog with autoProbe, and ×), download added, completed
   ("Aç", "Klasörde göster"; one that lacks pieces is a warning, "İndirildi, ama 2 parçası eksik", with
   "Ayrıntılar" too; of several that finish together it says how many lack some), errors. The Windows
   notification says the same when nobody looks at the window. **Engine banner** at the top while `installing/updating`
   (with progress) or on `error` (with "Tekrar dene" → `updateEngine`). **Update banner** below it
   (`features/update`): a new Yakala ("Yenilikler", "Güncelle", × = "Sonra"), downloading (progress,
   "İptal"), verifying (no button), waiting for the downloads ("Sonra", "Şimdi güncelle"), and what
   went wrong after "Güncelle" as an alert (× and, where it helps, "Sürüm sayfası", "Güncelle" or
   "Yakala’yı yeniden başlat"). With it belong the window with the notes, the countdown of 10 s and
   the screen that covers everything while Yakala closes. "Sonra" / "Later" is the one word for not
   now. Preview: `?update=offer|downloading|verifying|waiting|countdown|installing|news|windows|by-hand|off`
   or a problem's code. Everything else: docs/specs/app-update.md.
9. **Drag & drop overlay**: "Bırak, Yakala halletsin" when dragging a link/text over the window.

## Data & state
* `zustand` store: items (Map by id + derived sorted arrays), stats, settings, engine status,
  extension status, app info, UI state (filter, search, selection, dialogs). Initial load via
  `list()/stats()/getSettings()/getEngineStatus()/getExtensionStatus()/getAppInfo()`, then keep in
  sync with `onItems` (upsert batch), `onItemsRemoved`, `onStats`, `onSettings`,
  `onEngineStatus`, `onExtensionStatus`, `onClipboard`, `onIntent`. Avoid re-rendering the
  whole list on every progress tick (select per-row by id; memo rows).
* `i18n`: `src/renderer/src/i18n/tr.ts` (the original) and one file of the same shape for each other language of
  `src/shared/languages.ts`: `en.ts`, `de.ts`, `es.ts`, `id.ts`, `it.ts`, `pt-BR.ts`, `ru.ts` (the updater's texts:
  `update.<lang>.ts`), `useT()` hook, language from settings (at first start Windows' language, `langOf`).
  Error messages per `ErrorCode` live here. Formatting helpers with `Intl` (tr-TR): bytes
  ("1,2 GB"), speed ("12,3 MB/sn"), ETA ("1 sa 2 dk", "45 sn"), duration ("3:45", "1:02:03"),
  relative time ("2 dk önce").
* Keyboard shortcuts: Ctrl+V paste & probe, Ctrl+, settings, Ctrl+F search, Delete, Space,
  Ctrl+A, Esc.

## Mock API (`src/renderer/src/mock/`)
Simulates everything so every screen can be shown in a plain browser: ~8 sample items in all
states (downloading with ticking progress & speed, two-part video/audio download, merging,
queued, paused, completed (one with fileMissing, one with missingPieces), failed with `drm`, failed
with `login-required`), `probe()` returning: a rich YouTube-like video with 4K/1440/1080/720/480 +
compat + audio + mp3 options and subtitles for youtube URLs, a playlist (12 entries) when the
URL contains `list=`, a file for URLs ending in `.zip/.exe/.pdf/.mp4`, `drm` error for
`netflix.com`, `unsupported` for `example.com`, ~1.2 s latency. The YouTube-like video has chapters; a
link with `whole` in it is a site that serves only whole files (`wholeFirst`). Thumbnails: generated (inline
SVG / canvas gradients) — no network. `add()` creates items that progress realistically through
the statuses. Fake engine status, extension status (toggle connected after a few seconds on
the Extension view), clipboard hit toast after ~4 s once. Settings persisted in memory.
Also expose `window.__yakalaMock` helpers (e.g. `emitIntent`, `setTheme`) for screenshots.

The public showcase (`mock/showcase.ts`, `?scenario=showcase`, or `<meta name="yakala-demo">` in the
page) is another list for people who do not know Yakala yet: seven made-up rows in the window's language,
none failed, no real video and no other product's mark. The site's live demo and every picture of the
READMEs and the site are made from it (docs/specs/site.md). A new call of `YakalaAPI` that opens or
changes something on the computer also gets an answer in `demoActions()` there.

## Verify visually (required)
Start the browser preview with `npm run web` (`vite --config vite.web.config.ts`, serves
http://localhost:5174) and open that URL in a browser. Take screenshots and **look at them
critically**: main list (light + dark — `?theme=light` and `?theme=dark`), empty state, add
dialog (probing, video, playlist, file, error), settings, extension view, onboarding, toasts, at
1280×800 and at 900×600. Fix anything cramped, misaligned, low-contrast, truncated or ugly.
Iterate until it is genuinely beautiful.
Also make sure `npx tsc --noEmit -p tsconfig.web.json` is clean and that
`npx electron-vite build` succeeds for the renderer.

Report: screens implemented, screenshots you checked (paths under `test-output/ui/` if you save
any), what you are proud of, what still needs work, integration notes (anything the shell must
provide, e.g. theme/titlebar handling).
