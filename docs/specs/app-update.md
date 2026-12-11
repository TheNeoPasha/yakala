# Spec — app-update (Yakala updates itself)

Yakala finds a new release on GitHub, shows what is new, and installs it when the user presses
**Güncelle**. Code: `src/main/update/**` (no Electron), `src/main/core/app-update.ts` (Electron),
`core/running.ts` (does the installer run?), `core/outside.ts` and `core/start-outside.ts` (Explorer), the
order of a start and of an end in `src/main/index.ts`, `src/renderer/src/features/update/**`,
`extension/lib/self-update.js`; release side: `scripts/update-manifest.mjs`, `scripts/lib/update-manifest.mjs`,
`scripts/lib/key-stick.mjs`, `scripts/lib/key-cloud.mjs`. Types: `src/shared/app-update.ts`.

## What must always hold

1. **Yakala installs no version of itself that the project did not sign.** The installer has no code
   signature: the proof is the Ed25519 signature of `yakala-update.json`, checked with the keys built into
   the app, and the SHA-256 in it. https, GitHub and the account there are not trusted with anything. (The
   video engine is not covered: the daily update of yt-dlp comes from that project's own releases and is
   checked with the SHA-256 list published there. It does trust https and GitHub; `src/main/engine/binaries`.)
2. **Nothing is downloaded or installed before the user says so.** No endpoint of the local API, no
   `yakala://` link and no MCP tool starts an update.
3. **The requests are the same for everybody**: `User-Agent: Yakala`, `Accept-Language: *`, no version,
   no id, no cookies. Addresses are never logged.
4. **Development builds, test profiles (`YAKALA_USER_DATA`) and unpacked copies never update.**
   `YAKALA_UPDATE_TEST` (another server and key) works in an unpackaged build only.
5. Whatever goes wrong before Yakala has stopped, Yakala goes on as if nothing had been. Once it stops it
   always ends, and comes back: the installer opens it, or it starts itself again.
6. **Nothing keeps Yakala closed for long.** A start makes way for an installer only while that installer
   is seen to run, and never later than ten minutes after Yakala has closed for it.
7. **The backup key is written to a USB stick, or locked into a folder that is copied to the internet, and to
   nothing else.** The release key is locked, and no pass phrase opens both. A process that has one of them open
   runs no package from `node_modules`.

## The signed file

`<SOURCE_URL>/releases/latest/download/yakala-update.json`, an asset of every release:
`{"format": 1, "payload": <base64>, "signatures": [{"key", "signature"}]}`, at most 64 KiB.

* Signed are the bytes `yakala-update-manifest:1\n` + the payload's bytes exactly as they are in the
  file. Verify first, parse afterwards. `key` = first 16 hex digits of SHA-256 over the SPKI DER form.
* Trusted are only the keys in `update-keys.json` (bundled at build time): the release key and the
  backup key. The file itself never brings a key. An entry that is no usable key counts for nothing, and
  the other one still counts.
* Payload: `app` (= APP_ID), `version` (x.y.z), `date`, `notes {tr[], en[]}` (1–12 plain texts, ≤ 300
  characters), `installer {url (https), size, sha256, unpacked}`, `requires {windows, yakala?}`.
  Unknown fields are ignored. Something old versions must not ignore needs `format: 2`.
* An offer is only a version newer than the one that runs. The newest signed file ever accepted is kept
  (`update.json`, verified again at every start); an older one from the server is ignored. Files do not
  expire: somebody who controls the network can hide new versions, not bring in old ones.
* The format never changes silently: `tests/fixtures/update/vector.json` must stay readable.

## Looking

45 s after the start (unless the last answer is less than 1 h old), then every 24 h + up to 1 h; after
failures 15 min, 1 h, 3 h, 6 h (±20 %); a minute after the computer woke up. Without a network nothing is
counted, and it is tried again five minutes later. (Windows is asked about the network only after something
has failed: it can be wrong, and then nothing would ever be tried.) `Settings.checkAppUpdates` switches all of
this off; **Güncellemeleri denetle** always works, also while a version is on offer. 20 s, at most 64 KiB after unpacking, at most 5 redirects, each https. Chromium's network on a
session of its own (`chromium-net.ts`: the proxy setting, else Windows' proxy).

A look that failed is said in Settings › Hakkında only. What goes wrong after **Güncelle** is said in the
banner too. **Sonra** means "not now" everywhere: it puts the offer away for three days (a newer version is
offered all the same), and calls off a wait or a countdown.

## From "Güncelle" to the new version

States: `idle → downloading → verifying → waiting → installing` (`AppUpdatePhase`).

1. Room on the drives is asked for before anything is fetched, and once more right before Yakala closes
   (`space.ts`: the updates folder, `%TEMP%`, the install folder): the downloads it waited for may have
   filled them, and an installer that runs out of room has taken the old version away already. No room means
   `disk-full`: nothing is closed, and what is there of the installer stays.
   Unfinished downloads are sparse files, and Windows counts as free what they will still need. So an
   update can fit where a paused download does not any more: that one says "disk full" later and goes on
   when there is room. Nothing breaks, and the update itself is asked for generously.
2. The installer goes to `<userData>\updates\Yakala-Setup-<v>.exe.part-<hash>`. It gets its real name only
   when size and SHA-256 fit: an `.exe` that was not checked never exists. An interrupted download goes on
   where it was, also after Yakala was closed. An answer whose length is not the signed one (a proxy's
   page, an installer that was exchanged) is refused before a byte is written, so that the part stays; a
   server that cannot go on from there is asked for the whole file. Six tries in a row that brought nothing
   end it.
3. `waiting` until no download runs or is queued, then a countdown of 10 s that Esc and **Sonra** stop.
   **Şimdi güncelle** skips both.
4. `installing`: hash again → room again → shortcut `install.lnk` with `--updated` → note for the next start
   (`pending {from, to, hidden, at}` and the ids of the running downloads) → `shutDown()` (what a quit
   does, at most 6 s) → hash again → Explorer opens the shortcut → wait until the installer really runs →
   `app.exit(0)`. When it does not run: the note is taken back, Yakala starts itself again and says so.
5. The installer (`--updated`, with its small window, not `/S`) closes what still runs from the install
   folder, replaces the files and starts the new Yakala. Before it closes or removes anything it asks for the
   room itself (`customInit` in `build/installer.nsh`), with smaller numbers than `space.ts`: an installer that
   Yakala has closed for does not refuse for a reason Yakala could have seen.
6. The next start: another version than `pending.from` → "Yakala x kuruldu", once; the same version →
   "Güncelleme tamamlanamadı". The paused downloads go on either way. In the tray before, in the tray after,
   unless a person opens it; a window that was only minimized opens again. In the tray Windows says "Yakala x
   kuruldu", and a click on it opens the list of what is new. The window's own notice stays for seconds, so
   `status()` keeps it back until the window can be seen. 45 s later everything that no offer needs goes from the updates folder.

**Does the installer run?** (`core/running.ts`) Nobody can open the file of a running program for writing:
`EBUSY` is the quick first look. A virus scanner that reads a fresh file of 230 MB can hold it in the same
way, so `%SystemRoot%\System32\tasklist.exe` confirms it (full path, no window, a time limit). Its words are
in the language of Windows: only the quoted file name counts. When tasklist cannot be asked, `EBUSY` decides.
Before Yakala leaves, the installer must have run for 1.5 s without a break; it gets 90 s to appear, because
Windows examines a file it does not know.

**Somebody opens Yakala meanwhile.** `installerAtWork()` is the first thing a start asks, and it only reads:
is there a note of this very version that is less than ten minutes old, and does its installer run? (A note
without a time, or from the future by more than five minutes, is not believed.) Then this process goes: it
would hold files that are being replaced. It does not take the single-instance lock and writes nothing to the
data folder. A person reads "Yakala güncelleniyor" in a Windows notification; started by Windows (`--hidden`)
or by a `yakala://` link it goes without a word. No window, no message box. Three seconds after its start it
is gone, whatever happens. After the ten minutes Yakala starts as always and says that the update did not
finish.

Open AI sessions: the installer closes the bridges when it sees more than one process (a quirk of its
PowerShell question), a single one goes on with the old files. The AI app has to be started again. For that the
old version's uninstaller moves the running `Yakala.exe` away, which works on one drive only. To another one
Windows copies it, leaves the running one where it is and says that all is well; the old version would be gone
then and the new one could not be put in its place. So when `%TEMP%` is on another drive (or a link leads
there), the installer gives that uninstaller the folder in which Yakala's lies instead (`yakalaStaysOnDrive` in
`build/installer.nsh`).

**What such a bridge leaves behind** (`leftovers.ts`). The installer moves the old version to
`%TEMP%\ns????.tmp\old-install` and deletes it there. Of one that is still in use about 240 MB stay, and no
installer ever comes back for them. An installed Yakala does, a minute after its start and then once a day,
unless it is closing for an installer. It deletes only real folders directly in `%TEMP%`, or beside the one in
which it is installed (above), that are called `ns*.tmp` and hold `old-install\Yakala.exe`, when both folders have been unchanged for ten minutes and that
`Yakala.exe` can be opened for writing. While a bridge runs it, the whole folder is left alone: the bridge needs
the files next to it as well. Links are deleted as links, never followed. `Yakala.exe` goes last: the rest is
found again by it when something could not be deleted. It can never be the only copy of a version: the Yakala
that looks has its own program in its place, or runs the one in that folder itself.

## Starting and ending

A start (`index.ts`), in this order: an installer at work? → can the data folder be written? (no: a message
box, and the end) → the single-instance lock (taken: the link goes to the Yakala that runs, or its window
comes to the front unless this is `--hidden`; this one ends) → out of another app's package → everything
else.

* **Çıkış**, or the last window without the tray: a question while downloads run; then an update that is
  fetched or waits is called off (what is there of the installer stays), `shutDown()` saves, and Yakala ends,
  also when something hangs.
* **While an update closes Yakala** nothing else may end it: `before-quit` is refused, nothing is asked, and
  closing the window only hides it.
* **Windows signs out, restarts or shuts down.** Electron then sends neither `before-quit` nor `will-quit`,
  only `query-session-end` and `session-end` to every window, hidden ones too. The download list is saved at
  once, and nothing is refused. An update that is fetched or waits is called off. One that has written its
  note but has not asked Explorer yet takes the note back and starts no installer: an installer that Windows
  ends halfway can leave no Yakala at all. (If the sign-out is called off, Yakala starts itself again after
  30 s.) An installer that is at work tells Windows so itself, and starts Yakala when it is done.
* **A crash or a power cut** after the note: the next start says that the update did not finish, or that it
  did, and the paused downloads go on.

## Inside another app's package

Programs started by an app that was installed as an MSIX package (Claude Desktop) see a private copy of
AppData and HKCU, without having the package's identity. Recognised by where a new file really lands
(`packageAround()`). `spawn` and `shell.openPath` stay inside; `explorer.exe "<shortcut>"` gets out: always
quoted, only for a file that exists (else Explorer opens the Documents folder), and with real paths.

* The installer is always started through Explorer.
* A packaged Yakala that finds itself inside starts itself again outside at the start, with its arguments
  (`start-outside.ts`). The second one deletes the shortcut as a sign of life; if none comes in 10 s the
  first one goes on inside. `--outside=` keeps it from ever doing it twice. Tried with a packaged build on
  Windows Server 2022 and 2025, started by an MSIX app. If it has to go: `core/start-outside.ts` and its
  test, `cameOutside` and its branch in `start()`, `restartOutside` in `index.ts`, and the hint of
  `inside-package` then says to open Yakala from the Start menu. In a shortcut Explorer fills in what stands
  between two `%`: a `yakala://` link is handed on as `--link=<base64url>` (`packLink()`), or one with
  `%USERNAME%` in it would bring its server the name of the account.
* Still inside, an update is refused (`inside-package`): the new version would not see these settings.

## The browser extension

`ping` answers `extension`: the version in this app's install folder. A Chromium extension reloads itself
(`chrome.runtime.reload()`) when all of this holds, asked in this order:

1. that version is newer than the one that runs;
2. the manifest in the extension's own folder says the same version (another folder is not Yakala's);
3. it has not tried this version before (`storage.local.reloadedFor`, written before the reload);
4. the browser can load what lies there: it is new enough for `minimum_chrome_version`, every file the
   manifest names is there, the texts of every language are readable JSON, and so are all modules the
   background imports. Measured in Chromium: a missing script, icon or language file and a browser that is
   too old switch the extension **off**, a missing module leaves it without its background. A new permission
   does no harm;
5. nobody has used it for two minutes, and neither its popup nor one of its pages is open.

When 2 or 3 is in the way, the popup says what to do by hand; for 4 and 5 it waits and asks again. By itself
the extension asks the app at most every 15 minutes (a ping to 127.0.0.1): when its background starts, which
any page that is opened does, and by a timer while it never sleeps (a film that plays keeps it awake for
hours). For a trial: an extension given with `--load-extension` while developer mode is off runs, but Chromium
switches it off at its first reload. Turn the mode on first, as everybody has it who loaded the folder by hand.

**The browser was closed while Yakala updated itself.** Nothing has to reload then: the browser reads the folder when
it starts. But Chromium keeps the background of an extension by its file name. It took the new manifest, popup and page
scripts and went on with the old background it had kept (measured: an extension given with `--load-extension`, and a
folder loaded by hand in developer mode). The app then believes the extension is up to date, and the old background
never reloads itself. Therefore the background's file has a new name with every version: `background-<version>.js`, which
only imports `background.js`. Firefox starts `background.js` itself and gets no such file.

Change a file under `extension/` → raise the version in `extension/manifest.json`, or no running browser gets it
(`npm run paket` refuses), and with it the name of that file and of `service_worker`
(`tests/extension/background-name.test.ts`). Firefox updates the add-on itself (`update_url`).

## The keys

Two Ed25519 keys; `update-keys.json` holds their public halves and is part of the program.

* The **release key** (`keys\update-release-key.pem`, git-ignored) is locked with a pass phrase of 125 bits and
  signs every release. For people that pass phrase is the **Yayın parolası**.
* The **backup key** signs when the release key is lost, stolen, or its pass phrase forgotten. It lies in one of
  two places (`Yakala-yedek-anahtar-<id>.pem`, with a text that explains it) and nowhere else, not even for a
  moment: open on a USB stick, or in a folder that a program such as Dropbox copies to the internet. There it is
  always locked, with a pass phrase of its own, the **Yedek parolası**. The other one is typed at every release:
  whoever steals the computer's files and watches that must not have both keys, or the backup could no longer
  take the stolen one out of use.

`npm run update:key` is the only command a person needs. It asks one thing after the other in Turkish; where
keys exist it asks what has happened to them. Then it asks where the backup goes.

* A stick: not the drive of Windows, not the project's own, not a network folder (links and `SUBST` letters are
  followed), and it can be written; a drive that Windows does not call removable needs a "yes". Never a folder
  that is copied to the internet: one of the known ones, or, on any drive that is not a removable one, a folder
  where the command has put a locked key, there or further up. Whoever names such a folder is asked whether the
  key shall lie there locked, and goes on there. A second stick is offered.
* The cloud: the folders of Dropbox (`info.json` in `%LOCALAPPDATA%\Dropbox` or `%APPDATA%\Dropbox`) and of
  OneDrive (the variables `OneDrive`, `OneDriveConsumer`, `OneDriveCommercial`) are found and offered, any other
  one is typed. One that lies in none of those needs a "yes" to the question whether it is really copied. The
  computer's own disks are all right here; the repository, `keys\` and the network never are, also behind a link.
  The key gets a folder of its own, `Yakala-yedek-anahtar`. The only way in there (`writeLocked`) takes a pass
  phrase that looks like one of ours and nothing else, so no open key gets there. The first line of the file is
  the key's public id and the day it was made: it is known for what it is without the pass phrase, whatever the
  file is called.

A pass phrase is made by the command, shown once, on the terminal's second screen so that it does not stay in
what can be scrolled back, and must be typed once. It stands right above the question, and the page is drawn anew
after a wrong try: what has left that screen cannot be brought back. There can be several on paper in time: for the
cloud the page asks for the name and the day beside it, and the command asks for a Yedek parolası by its day. That
one does not belong into the password manager of the account that the cloud folder hangs on. Nothing is written
before a pass phrase was typed, in the cloud before both were. Then it is all or nothing: the backup, the release
key, `update-keys.json`. The backup is written directly, read back and opened, a locked one with its pass phrase;
the id of the key that comes out must be the right one, for a damaged file can open as another key. When nothing
comes of it, the command names the pass phrases that are void, and says that the earlier ones are not. It refuses
to run without a terminal, so that no AI session and no log gets to see a pass phrase.

| | release key | backup key |
| --- | --- | --- |
| first time (`--new-key`) | new | new |
| release key gone (`--replace-key`) | the old backup key, with a new pass phrase; what was there is put aside | new |
| the same, and no release has brought the last change (below) | the backup key of before that change, with a new pass phrase | stays |
| backup key gone, or to lie elsewhere (`--new-backup`) | stays | new |

**What installed Yakalas know.** They trust the keys they were built with: after a change release a new version at
once, and sign nothing with a key that the last release did not know. That is why the backup key takes over as the
release key, and not a new one. Until that release they know the backup of before and not the new one. So with every
new backup `changes` in `update-keys.json` gets the day and the id of the one until then (nothing secret; the app
does not read it). When the release key is gone and there are changes, the command asks whether a release was
published since the last of them, then since the one before, and takes the backup that was known then: only a person
can say what was published. It says how to find out: the list in the last release's source names the backup that
installed Yakalas know. The day of a release does not, for it may have been made before a change and published after
it. After a wrong answer nothing is signed: `strangerProblem()` compares the release key with the list of the last tag
before this version. (A list that has nothing in common with that one was begun anew, because both keys were lost or
because it is a fork's own.) When that one had been replaced because somebody else has it, it must not stay the
release key: the command says that 1 is to be chosen once more, some weeks after the release. Not at once: a Yakala
that has not installed that release knows neither key of the next one, and no update reaches it any more. That holds
for every release key that is replaced soon after a change. Within 30 days of it, the command says that the release
can wait some weeks unless the key was stolen.

The old backup is looked for in the known cloud folders (in its own folder there, never among the person's other
files) and otherwise where the person says: a stick, a cloud folder, a copy anywhere, or the path of the file. When
it is not there, the command names the file that it needs and the one that lies there instead. A locked one needs the
Yedek parolası; a wrong one can be typed again.

The command deletes no key that was there before. At the end it says which backup may go, with its pass phrase, and
when: not before the release that brings the new keys. In a cloud folder it names other locked backups as well, such
as one of a run that was cut off.

For forks and tests the same without questions: `--new-key | --replace-key | --new-backup`,
`--backup-to <folder>` (twice: two places), `--backup-from <folder>`, `--any-folder`, `--no-passphrase` (both
only to try things out). `YAKALA_UPDATE_PASSPHRASE` is for the build service of a fork. It must never be set
on the maintainer's own computer: the pass phrase would lie next to the key it locks. A fork that wants no
updates writes `{"updates": "off"}` into `update-keys.json`: its Yakala never looks, and nothing is signed.

The same for the cloud: `--backup-to-cloud <folder>` instead of `--backup-to`, with the pass phrase for the new
backup in `YAKALA_NEW_BACKUP_PASSPHRASE` (like one of ours, and it must open no other key: those that lie in the
folder and in the known clouds are tried); `YAKALA_BACKUP_PASSPHRASE` opens a locked one for `--backup-from`.
`--known-backup <id>` says which backup installed Yakalas know; `--replace-key` needs it where there are `changes`.
`--any-folder` only answers the question whether the folder is copied: not even then does an open key go into a cloud
folder, or a locked one into the repository. Where the cloud folders are, the script is told by the variables that
`main` passes in: a test that passes none never sees those of the computer it runs on.

## Releasing

`release-notes.json` (version = package.json's, short notes in Turkish and English, and optionally in the other
languages of the app: `de`, `es`, `id`, `it`, `pt-BR`, `ru`) is part of the app and of the signed file. Yakala 1.0.6 reads
`tr` and `en` only and leaves other fields alone, so those two stay required; from 1.0.7 on the window shows the
notes in its language and the English ones where a language has none. A language that is there is checked like
`tr` and `en`, and the whole file must stay under 64 KB (`MAX_MANIFEST_BYTES`), which signing checks.

1. `npm run dist` builds the keys and the notes into the app.
2. `npm run paket` asks for the Yayın parolası and writes `Paketler\yakala-update.json` (it starts
   `update-manifest.mjs --sign` for that). Without a terminal or with a wrong pass phrase it says so, and
   `npm run update:sign` does it later. Nothing is signed when the program in `dist` does not contain every
   key of `update-keys.json` (whoever installs it would never get an update again), when the last release did not
   know the release key (no installed Yakala would take the update), when a signing key lies
   open in `keys\` or the locked backup key does, when the notes are for another version, when the installer in
   `Paketler` is not the one in `dist`, or when the app's own reader would not accept the result.
3. `npm run yayin` puts everything a release needs into `Paketler\Yayin` and is the only one that writes
   `SHA256SUMS.txt`.
4. After publishing, `npm run update:check`: the signed file is the one of this version and trusted by the keys
   of this repository; the SHA-256 that was signed, the one in `SHA256SUMS.txt` and the size that GitHub gives
   agree for the installer under both of its names. The installer is not downloaded for it.

A published version is never changed: a mistake is fixed by the next version. For people:
GELISTIRME.md › "Güncelleme imzası".

## Tests

`tests/update/**` (`start-and-quit.test.ts` runs `index.ts` itself with a pretended Electron),
`tests/build/update-manifest.test.ts`, `tests/build/update-keys.test.ts`, `tests/build/update-cloud.test.ts`,
`tests/extension/self-update*.test.ts` (one of them in a real Chromium),
`tests/ui/update.test.ts` (preview: `?update=offer|downloading|verifying|waiting|countdown|installing|news|windows|by-hand|off`
or a problem's code). With the real app and a stand-in for the installer: `node scripts/smoke-update.mjs`.
The real installer as an update: once per release, on the maintainer's own computer or on one that is only
for this (GELISTIRME.md, "Yeni sürüm çıkarmak", step 8).
