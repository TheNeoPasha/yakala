# Spec — site (GitHub page, web site, live demo, pictures, the files of a release)

How people find, trust and try Yakala: the READMEs, https://theneopasha.github.io/yakala/ with a live demo
of the real interface, the pictures both show, the files of a release they link to, and the MCP bridge as
one file. Everything here is outside the installed app: `files` in `electron-builder.yml` names what the
installer takes, and `tests/build/installer.test.ts` asks electron-builder's own functions whether that is all
the app runs and nothing that the scripts below leave in `out/`.

Owner: `site/**`, `scripts/build-site.mjs`, `scripts/site-pictures.mjs`, `scripts/make-mcpb.mjs`,
`scripts/make-release.mjs`, `scripts/lib/site.mjs`, `mcpb/**`, `README.en.md`,
`.github/**`, `src/renderer/src/mock/showcase.ts`, `tests/site/**`, `tests/mcp/mcpb.test.ts`,
`tests/build/community.test.ts`, `tests/build/installer.test.ts`, `tests/build/release-files.test.ts`.

## 1. What must never be there

These hold for the READMEs, the site, the demo, every picture, the repository's description, the forms
and the directories' entries.

* **No promise that is not kept.** Not "every video", not "virus-free" or "100 % safe", no guarantees, no
  numbers of users, no ratings or quotes. No number that nobody counted: "hundreds of sites" is true, while how
  many of yt-dlp's work today changes every week. The limits stand on the page as openly as the features.
* **Nothing about breaking protection.** Yakala does not download DRM-protected content and does not try
  to. Examples are content a person may download: their own, openly licensed, or with permission.
* **No comparison** with other programs, and no other download manager's name. Names of sites, browsers and
  AI apps appear only to say what Yakala works with, in plain text without their logos.
* **No real content in pictures:** no real video, channel, person, thumbnail, file name or path. Paths are
  `C:\Users\Kullanici\…` or `D:\Videolar`, the examples of CONTRIBUTING.md.
* **Nobody's traces.** The GitHub account's name is in the addresses, nothing else of any person is
  anywhere: no e-mail address, no names in file data, no computer's paths.

## 2. The front page on GitHub

`README.md` is what GitHub shows everybody, so it starts in English: it is `README.en.md` (a picture of the
window in light and dark, one sentence, a button that always gives the newest installer, a line that leads to
the Turkish part, the short English text), and under `## Türkçe` the whole Turkish README with its own picture
and button. `README.en.md` stays for the links to it (the site, the AI bundle, the release page); a test keeps
the English part of `README.md` the same as it. "Bu dosya güvenli mi?" / "Is this file safe?" comes before the installation: why the browser and
Windows warn, what to press, how to check the file. It says what the check proves (the file is the one that
was uploaded) and what it does not (what the program does). The check is for a file somebody downloads by hand:
from 1.0.6 on Yakala checks its own updates, with the project's signature (docs/specs/app-update.md).

The words of the warnings are quoted from the programs: Chrome's from Chromium's own translation, Edge's
from its language file, the way to keep a file from Microsoft's documentation. They change now and then:
compare them when somebody reports that they are different, and change `README.md`, `README.en.md` and both
files in `site/text/` together.

The issue forms (`.github/ISSUE_TEMPLATE`) are in Turkish and English, ask for the version, Windows and the
browser, and only for the name of the site, never for a link, a user name or a path. Blank issues are off.
A form's labels have to exist in the repository (`bug` and `enhancement` do by default).

## 3. The site

`npm run site` builds it into `out/site` (`scripts/build-site.mjs`):

| Output | From |
|---|---|
| `index.html`, `<lang>/index.html`, `404.html` | `site/page.mjs` (template functions, no framework) and the words in `site/text/<lang>.mjs`: Turkish at the root, the others in `en/`, `de/`, `es/`, `id/`, `it/`, `pt-br/`, `ru/` (`site/text/index.mjs` lists them; a menu in the header leads to each) |
| `assets/site-<hash>.css` | `site/site.css`; its `/* @tokens */` becomes the app's own colours, read from `src/renderer/src/styles/index.css`, so the site follows when they change |
| `assets/site-<hash>.js` | `site/site.js` |
| `assets/inter-*.woff2` | the installed `@fontsource-variable/inter`: the two Latin files, and the Cyrillic one for the Russian page |
| `img/`, `og-<lang>.png` | `site/img`, `site/og-*.png` (§5) |
| `demo/` | the renderer, built with `vite.web.config.ts` (§4) |
| `lisanslar.txt` | the notices of every bundled package, from `scripts/collect-licenses.mjs` |
| `sitemap.xml`, `favicon.svg`, `icon-512.png` | generated; `resources/` |
| the root | whatever lies in `site/root/`, as it is (optional: a search engine's proof of ownership) |

* **For whom:** somebody who was sent the link and only wants a video, somebody whose Windows has just warned
  them, and a developer who looks for an MCP server. So the button and a demo without installing come first (with
  the upper edge of the app's picture they fit on the first screen of a 1366 × 768 laptop), the part about safety is
  one press away from the button and from the menu, and the part about AI apps ends with one line in a developer's
  words.
* **The release it shows** is GitHub's latest published one: its version, the installer's size and the
  address of the button. `-- --offline` takes `package.json`'s version instead, for working on the page;
  such a build is never published. `-- --serve` shows it at http://localhost:5175/yakala/ from a small
  server that behaves like GitHub Pages (`serveSite` in `scripts/lib/site.mjs`).
* **It speaks of that release only.** A question, an item about privacy or the note about updates may end with
  the version that brought what it says (`['…', '…', '1.0.6']`); the site of an older release leaves it out. The
  releases before 1.0.6 have the installer only under its versioned name and no `SHA256SUMS.txt`: the button gives
  that file, and the check by hand is not on the page. From 1.0.6 on the build refuses a release without one of the
  two (`releaseOf`), because the READMEs link to both. The pictures and the demo's interface are always those of
  the folder it is built from, so a release comes before the site that shows it.
* **No request to any other host**, not even for fonts: the page's Content-Security-Policy allows only its own
  files and `connect-src 'none'`. The page stores nothing in the browser: no cookie, no
  localStorage. (The demo keeps one entry, `yakala.qualityDetails.v1`: the codecs of what was "downloaded" in it.) The theme
  is the system's.
* **Everything works without JavaScript.** `site.js` adds comfort: what to do after the download click, "send
  the link" instead of a download on anything that is not Windows, the demo in place of the picture where
  there is room (900 px), the film's stop button, the copy button.
* **Words:** Turkish is the original, informal "sen". Every language's file has the same shape (English, German "du",
  Spanish "tú", Indonesian "kamu", Italian "tu", Portuguese (Brazil) "você", Russian "вы"; docs/translations.md). `**bold**` and
  `[text](address)` are the only marks. Words of the app (buttons, qualities, stages, what it says about live
  streams) are the app's own, from `src/renderer/src/i18n`, and the tests compare them. `{version}`, `{size}`,
  `{repo}` and `{root}` are filled in by the build.
* **Look:** the app's. The offer to download Yakala is a row of its download list; headings may carry a count as
  the list's do; the logo's triangle and bar are the headline's full stop. Type is Inter with the app's
  letter forms (`cv11`, `ss03`). The gradient appears on the one button that matters and on the mark; white
  text on it keeps 4.5:1, so it ends in a darker pink than the app's.
* **Motion:** the mark lands once, the conversation and the three stages play once when they come into view,
  the film repeats and can be stopped. With `prefers-reduced-motion` nothing moves and the film is a still.
* **Budgets:** HTML 40 KB, CSS 30 KB, JavaScript 8 KB, the first view without the film under 450 KB, the whole
  site under 3 MB and 1.5 MB more for each language (its pictures). WCAG AA contrast in both themes, no sideways scrolling from 320 px, at 200 % zoom too.

### Publishing

`.github/workflows/site.yml`, started by hand only (Actions › Site › Run workflow): after a release, or after
a change to `site/`. It publishes `main`; started on another branch or a tag, it ends without doing anything.
The build job may only read the repository; the publishing job runs nothing of ours and is the only one that
may write to Pages. Every action is pinned to a commit, no package's install script runs, and no text that somebody
else wrote (a title, a branch's name, an input) reaches a command. The repository needs Settings › Pages › Source:
GitHub Actions once. Nothing is published from a pull request or a push.

## 4. The live demo (`/demo/`)

The real renderer with the mock API: `scripts/build-site.mjs` builds `vite.web.config.ts` with a relative
base and changes the page on the way (`demoHtml`): its own policy (`connect-src 'none'`), `noindex`, the note
above the window (`site/demo/bar.*`) and `<meta name="yakala-demo" content="<version>">`, which turns the
showcase on. It fails loudly when `src/renderer/index.html` no longer has what it replaces.

* The list is `src/renderer/src/mock/showcase.ts`: seven made-up rows, none failed, in the window's
  language. A link becomes "Örnek video …" / "Sample video …" with the mock's qualities, or a list, a file or a
  refusal where the engine would give one (a protected service, a live stream).
* It is the Yakala of the release the site is built for: that version stands in Settings, with its notes when
  `release-notes.json` is about it, and it is always up to date. An update is never offered.
* Calls that would open or change something on the computer only say so in the note (`demoActions`); links
  open in a new tab. A new `open…`, `show…`, `start…` or `restart…` call of `YakalaAPI` gets an answer there too.
* A link to the demo can choose the language and the look (`?lang=en&theme=light`, `?lang=pt-BR`). `freeze` and `latency` are
  for the pictures; the preview's other parameters, with which a developer sees its errors, do nothing here.
* Nothing is downloaded and nothing leaves the page: a link typed into the demo is read by the mock only.
* On a phone the page is 1000 px wide and zoomed out, because the app's window is never narrower than
  900 px.

## 5. Pictures (`npm run site:pictures`)

`site/img/` and the three pictures next to `site/page.mjs` are committed, so that the READMEs show them. They
are made by `scripts/site-pictures.mjs` from the showcase, never by hand:

| File | What |
|---|---|
| `img/pencere-<lang>-<theme>.webp`, `….1x.webp` | the main window, 1180 × 760 at two sizes, with Windows 11's round corners |
| `img/film-<lang>.webp`, `….still.webp` | the film: paste, choose "En uyumlu", download, done. 1000 × 640, 12.6 s, animated WebP |
| `img/eklenti-<lang>-<theme>.webp` | the real extension on a sample page of our own (`tests/site/extension-picture.test.ts`) |
| `img/dugme-<lang>.png` | the READMEs' download button (Turkish and English, the READMEs' languages) |
| `og-<lang>.png`, `github.png` | what a shared link and the repository show (1200 × 630, 1280 × 640) |

`<lang>` is the language's part of an address (`tr`, `en`, `de`, `es`, `id`, `it`, `pt-br`, `ru`). `-- --lang=de,ru` makes
only those languages' pictures. The script needs about a minute for each language, opens no window, asks no other host for anything and writes nothing
into `node_modules`. The page's time is in its hands while pictures are taken (`holdTime`): Playwright's clock for
the scripts, each CSS animation moved on by itself. What neither of them holds, React's drawing and the decoding of
a new `<img>`, is waited for. So the windows are the same in every run, byte for byte, and the film runs evenly on
any computer, busy or not; its file changes a little all the same, a picture more or less. The simulated download
is hurried on, and the page says so next to the film. Chromium's own virtual time is not used: now and then a page
that stands still in it never gives a picture. The script stops when a page reports an error.

The shared links' pictures keep all their colours, because a reduced palette draws rings into the glow; they stay
below the 300 KB some messengers accept. The windows use WebP's preset for drawings: its usual smoothing bites
notches into the progress bar.

Remake the pictures when the interface has visibly changed, after the last change of a release, and look at every
one before committing: §1 holds for them.

## 6. The files of a release (`npm run yayin`)

`scripts/make-release.mjs` copies them to `Paketler\Yayin` after `npm run paket`. The whole folder is
uploaded. The names without a version never change, because links point at them:

| Name | Who relies on it |
|---|---|
| `Yakala-Setup.exe` | READMEs, site (`…/releases/latest/download/Yakala-Setup.exe`), the check with PowerShell |
| `SHA256SUMS.txt` | the check: `<64 hex digits>  <name>` per line, sorted, ASCII |
| `Yakala.mcpb` | README; later the MCP registry's entry (with the version's own address and the SHA-256) |
| `yakala-firefox.xpi` | `updates.json` of the Firefox add-on |
| `yakala-update.json`, `Yakala-Setup-<version>.exe` | installed Yakalas: the signed file names the installer by this address |
| `Yakala-<version>-Kurulum.zip`, `Yakala-<version>-Bilesen-Kaynaklari.zip` | people who pass Yakala on; the licences ask for the sources |

Nothing that is not in this table is ever copied (the maintainer's private backup lies in the same folder), and nothing
else writes `SHA256SUMS.txt`. The script refuses, and leaves no folder at all, when

* HEAD is not the tag `v<version>`, or the working tree has changes: the bundle is made from it;
* a file is missing, the signed update file too. Only a fork that says `"updates": "off"` in `update-keys.json` has
  releases without one;
* the signed file is not signed with a key of `update-keys.json`, is for another version or address, or was signed for
  another installer than the one next to it;
* the share package has another installer inside, or the Firefox add-on is not of the extension's version.

The files are copies, no second names of the packages: `npm run paket` writes into its own files, and the list must go
on being right for the ones next to it.

A pre-release is never `latest`. Files are added to a draft and the draft is published last, so that
no link ever points at a release without its files. After publishing, `npm run update:check` looks whether
the signed update file, `SHA256SUMS.txt` and the sizes that GitHub gives agree for the installer, under both
of its names (docs/specs/app-update.md).

## 7. The bridge as one file and the MCP registry

`scripts/make-mcpb.mjs` makes `Yakala.mcpb`, an MCP Bundle (manifest 0.3) of `mcpb/server/index.mjs`,
`mcp/yakala-mcp.mjs`, the icon, the licence and the Turkish texts. The same files give the same bytes.

The launcher serves the bridge of the installed Yakala, so that the app and the bridge that talks to it come from
one installation (docs/extension-protocol.md §7). It serves the bundle's own copy when there is none, when that one
is from before 1.0.6 (no `serveStdio`), and whenever it does not load: while Yakala updates itself the file is away
or half written for a moment, and half a program is usually a syntax error, but may also load and do nothing.

Either copy starts Yakala through Explorer, which opens the Documents folder for a path that leads nowhere and
reads a bare comma as its own syntax. So the path always has quotes, and the program is looked for right before.
While Yakala updates itself nothing is started, and the answer is to try again in a minute: `pending` in
`update.json`, which Yakala writes right before it closes for the installer (docs/specs/app-update.md), is believed
for ten minutes, so that an update that failed does not keep Yakala closed.

**The official MCP registry waits.** An entry there can be neither changed nor taken back, and its name is kept
for good. So nothing is submitted, and it is no step of a release, until the owner has installed the bundle
once in a real AI app with the published Yakala next to it and has downloaded a video through it. Until then
only the file is part of a release.

What the entry will be is ready and tested. `npm run mcpb` writes `out/mcpb/server.json` (schema 2025-12-11) for
the bundle of this very version, so it is run on the release's tag:

* Its name is `io.github.TheNeoPasha/yakala`, the account spelled exactly as GitHub spells it.
* Title and description have at most 100 characters. The registry removes servers that do nothing: the
  description says that the app has to be installed.
* The entry becomes public domain (CC0). The owner submits it, with the owner's login.

No other directory gets an entry of its own. Those that start a server on their own computers to read its
tools would show something that cannot work there: every answer would be that Yakala is not installed.

## 8. Tests

`tests/site/text.test.ts` (the words: same shape, lengths, §1, the app's own words), `tests/site/page.test.ts`
(the HTML), `tests/site/build.test.ts` (a real build, for a new release and for one from before 1.0.6: links,
budgets, colours, the demo page, the pictures), `tests/ui/showcase.test.ts` (the demo's rows and calls),
`tests/mcp/mcpb.test.ts` (bundle, launcher, registry entry), `tests/mcp/yakala-mcp.test.ts` ("starting Yakala"),
`tests/build/community.test.ts` (forms, READMEs, the workflow, one download address everywhere),
`tests/build/release-files.test.ts` (the release folder and the PowerShell lines of the documents),
`tests/build/installer.test.ts` (what the installer takes) and, where Playwright's Chromium is installed,
`tests/site/site.e2e.test.ts` (the page and the demo in a browser).
