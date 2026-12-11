# Translations

Yakala speaks eight languages. Turkish is the original; every other language has exactly the shape of the Turkish
texts, and the tests check that. English is the second language. German, Spanish,
Indonesian, Italian, Portuguese (Brazil) and Russian came with 1.0.7: they were translated without a native speaker, so
**every text in them is new and should be read by one**. This page says where the texts are, how to see them in
place, and which of them need a look first.

## The review of 2026-12-11

Before 1.0.7 a separate reviewer read every text of each new language against English and Turkish, fixed what was
wrong (about 340 texts in all) and checked the names that the texts quote from other programs against the language
files of the Chrome 159, Brave and Edge 158 installed on a Windows PC and Windows' own dialog files. Where this page
says "compare with the real program" below and the review found the real name, the texts now use it; the notes below
are older than the review where they disagree with the texts.

- **Confirmed from the installed programs** (all six languages): Chrome's and Edge's developer-mode switch and
  "Load unpacked" button, Chrome's warning sentence and "Download suspicious file", Edge's keep-anyway steps (Italian:
  "Conserva comunque"; Portuguese: "Manter mesmo assim"; Spanish: "Mantener de todos modos"), the folder picker
  ("Folder:" and "Select Folder"; Italian: "Selezione cartella") and the text-field menu.
- **Changed on the way:** Indonesian addresses the person with "Anda" everywhere (it used "kamu"); German, Portuguese,
  Spanish, Russian and Italian had wrong meanings, wrong grammar or literal translations fixed (see the git history).
- **Still from knowledge only** (high confidence, not checked in a real dialog): Windows SmartScreen's title, "More info"
  and "Run anyway", the name of Smart App Control, the Recycle Bin, Firefox's labels and reCAPTCHA's "I'm not a robot".
- **Open:** one Spanish for Spain and Latin America (the browser labels are Spain's, "vídeo" is kept); German keyboards
  print "Strg" where the window draws "Ctrl"; Edge 159 may not have the "Show more" step any more, in any language; the
  length of the longest labels in the window was not looked at for every language.

## Where the texts are

| What | Turkish (original) | The other languages |
|---|---|---|
| The window | `src/renderer/src/i18n/tr.ts`, `update.tr.ts` | `<lang>.ts`, `update.<lang>.ts` in the same folder (`de`, `en`, `es`, `id`, `it`, `pt-BR`, `ru`) |
| Units and times of the window ("12 MB/s", "2 min ago") | `src/renderer/src/lib/format.ts` (`WORDS`) | same place |
| Tray, notifications, the menu of a text field | `src/main/core/strings.ts` | same file |
| The browser extension | `extension/lib/i18n.js` | same file |
| What the browser shows about the extension | `extension/_locales/tr/messages.json` | `extension/_locales/<de, en, es, id, it, pt_BR, ru>/messages.json` |
| The web site | `site/text/tr.mjs` | `site/text/<lang>.mjs` |
| The note above the live demo | `site/demo/bar.js` | same file |
| The demo's sample videos and chapters (also in the site's pictures) | `src/renderer/src/mock/showcase.ts` | same file |
| The AI bundle (`Yakala.mcpb`) as an AI app lists it | `scripts/make-mcpb.mjs` (`TEXT`) | same place |
| Words of the window that the AI bridge quotes | `mcp/yakala-mcp.mjs` (`UI_WORDS`) | same place |
| The installer's message when the disk is full | `build/installer.nsh` | same place (no Indonesian: the installer itself has none) |
| What is new in a release | `release-notes.json` (`tr`, `en` required) | `de`, `es`, `id`, `it`, `pt-BR`, `ru` (optional; English is shown without them) |

## Seeing them in place

- The app: Settings › General › Language. At the first start Yakala takes the language of Windows
  (`langOf` in `src/shared/languages.ts`): German, Spanish, Indonesian, Italian, Russian and every Portuguese go to
  their language, anything else to English.
- Without installing: `npm run web` (the interface in a browser, with made-up data) or the site's live demo, with
  `?lang=de`, `?lang=es`, `?lang=id`, `?lang=it`, `?lang=pt-BR` or `?lang=ru` in the address.
- The site: `npm run site -- --offline --serve`, then http://localhost:5175/yakala/de/ (es/, id/, it/, pt-br/, ru/).
- The extension follows the app's language; with the app closed it takes the browser's.

## Look at these first

### In every new language: words chosen after translation

- `kindAudio`, `kindVideo` in `extension/lib/i18n.js`: the popup's badge for a found file that shows neither its type
  nor its extension (before 1.0.7 it said the Turkish “SES”/“VİDEO” in every language). German, Indonesian and
  Italian say AUDIO/VIDEO, Spanish AUDIO/VÍDEO, Portuguese ÁUDIO/VÍDEO, Russian АУДИО/ВИДЕО.
- The window's units and times (`WORDS` in `src/renderer/src/lib/format.ts`), for example German „vor 9 Min.“,
  Spanish «hace 9 min», Indonesian “9 mnt yang lalu”, Italian “9 min fa”, Portuguese “há 9 min”, Russian «9 мин. назад».

### In every new language: words of other programs

These texts quote what Chrome, Edge, Brave, Firefox or Windows show, so that the reader finds the button. They must
be the very words of those programs in that language (Chrome's from Chromium's own translation, Edge's and
Windows' as Microsoft writes them). Compare them with the real program:

| Where | Keys | What they quote |
|---|---|---|
| App, browser extension guide | `extension.step2`, `step2Text`, `step2TextRight`, `step2TextEdge`, `developerMode` | the extensions page's “Developer mode” switch and where it is in Chrome/Brave (top right) and Edge (left menu) |
| App, browser extension guide | `extension.loadUnpacked`, `loadUnpackedEdge`, `step3`, `step3Text`, `step3EdgeNote`, `step3ChromeNote`, `step3LabelNote` | the “Load unpacked” button of Chrome/Brave and of Edge, and the Windows folder picker's “Folder” box and “Select Folder” button |
| App, browser extension guide | `extension.firefox.step2`, `firefox.step2Text`, `extension.yandexNote` | Firefox's “Add” prompt; the names of the Chrome Web Store and of Opera's add-ons |
| App | `toast.deleted`, `confirm.deleteText`, `confirm.deleteTextMany` | Windows' Recycle Bin |
| App | `errors['browser-check'].hint` | a site's “I'm not a robot” check |
| App | `settings.connections.aiAfter.*`, `settings.connections.manual.*` | other AI apps' menus (the English-only apps' menus stay in English) |
| App | `update.extensionOld` | the reload button on the browser's extensions page |
| Tray and text fields | `menuCut`, `menuCopy`, `menuPaste`, `menuSelectAll` in `src/main/core/strings.ts` | Windows' menu of a text field |
| Extension | `launchingHint`, `launchingHintFirefox`, `popupUpdateReload`, `popupUnsupportedHint` in `extension/lib/i18n.js` | the browser's prompt to open Yakala, the reload button, the add-on stores |
| Site | `get.steps`, `safe.dialogs`, `safe.sac`, `safe.check` in `site/text/<lang>.mjs` | Chrome's “Download suspicious file”, Edge's “…” › “Keep” › “Show more” › “Keep anyway”, SmartScreen's “Windows protected your PC”, “More info”, “Run anyway”, Smart App Control, the folder's address bar |
| Installer | the message for a full disk in `build/installer.nsh` | (only Yakala's own words) |

### German (de)

**Choices to confirm**

- Form of address: du, everywhere (app, extension, site, notifications, installer). Quotation marks: „…“.
- “Catch it” is einfangen: `paste.button` „Einfangen“, `onboarding.finish` „Jetzt einfangen“, also `empty.subtitle` and `shortcuts.paste`. On the site, `hero.line1`/`line2` (and `meta.ogTitle`) say „Video gesehen? / Fang es ein“, and `hero.lead` says Yakala (türkisch für „fang es ein“). „Schnapp’s dir“, „Fangen“ and „Holen“ were set aside.
- Download: the button is „Herunterladen“ (`add.download`, and `download` in `extension/lib/i18n.js`), the noun „Download“. Extension: „Erweiterung“, its page „Erweiterungsseite“. Settings sections: „Engine“ (`settings.sections.engine`) and „Info“ (`settings.sections.about`, as in Windows' own settings).
- Most compatible: „Maximale Kompatibilität“ (`add.compatible`, the iPhone camera's name for the same idea). Best: „Beste“ (`add.playlist.presets.best`). Lossless: „Verlustfrei“ (`row.lossless`).
- Key combinations are written „Ctrl+V“, not „Strg+V“ as German keyboards print them. The window also draws that key itself, so changing it needs a code change as well.

**Words of other programs**

| Program | Label used | Keys | Status |
|---|---|---|---|
| Chrome, Brave, Edge | „Entwicklermodus“ | `extension.developerMode`, `step2`, `step3LabelNote` | compare with the real program |
| Chrome, Brave; Edge | „Entpackte Erweiterung laden“ (Google's German developer docs also show „Entpackte Dateien laden“ and „UNPACKED LADEN“); Edge: „Entpackt laden“ | `extension.loadUnpacked`, `loadUnpackedEdge`, `step3`, `step3Text`, `step3EdgeNote`, `step3ChromeNote` | compare with the real program |
| Chrome, Edge | „Neu laden“ on the extensions page; „Öffnen“ when the browser asks to open Yakala (Chrome may say „Yakala öffnen“) | `update.extensionOld`; `popupUpdateReload`, `launchingHint` in `extension/lib/i18n.js` | compare with the real program |
| Windows folder picker | „Ordner“ box, „Ordner auswählen“ button | `extension.step3Text` | compare with the real program |
| Windows | „Papierkorb“; text-field menu „Ausschneiden“, „Kopieren“, „Einfügen“, „Alles auswählen“ | `toast.deleted`, `confirm.deleteText`, `confirm.deleteTextMany`; `menuCut` … `menuSelectAll` in `src/main/core/strings.ts` | compare with the real program |
| Windows SmartScreen | „Der Computer wurde durch Windows geschützt“, „Weitere Informationen“, „Trotzdem ausführen“ | site `get.steps[1]`, `safe.dialogs.windows` | compare with the real program |
| Windows 11 | „Intelligente App-Steuerung“ (Microsoft's German FAQ keeps “Smart App Control”) | site `safe.sac` | compare with the real program |
| Chrome download warning | „Verdächtige Datei herunterladen“ | site `get.steps[0]`, `safe.dialogs.browser.link` | confirmed (Google's Chrome help in German) |
| Chrome download warning | „Diese Datei wird nicht häufig heruntergeladen und könnte gefährlich sein“ | site `safe.dialogs.browser.text` | compare with the real program |
| Edge downloads | „…“ › „Beibehalten“ › „Mehr anzeigen“ › „Trotzdem beibehalten“ | site `get.steps[0]`, `safe.dialogs.browser.hint` | compare with the real program |
| Firefox | „Hinzufügen“; „privaten Fenstern“, „an die Symbolleiste anheften“ | `extension.firefox.step2`, `extension.firefox.step2Text` | compare with the real program |
| reCAPTCHA | „Ich bin kein Roboter“ | `errors['browser-check'].hint`; `err.browser-check.body` in `extension/lib/i18n.js` | compare with the real program |

**Texts to look at closely**

- `add.compatible`: „Maximale Kompatibilität“ (23 characters) is long for the six-part quality selector and for the badge, which cuts it if needed; shorter would be „Beste Kompatibilität“ or „Kompatibel“. It must stay the same in `add.playlist.presets.compat`, `badgeCompat` in `extension/lib/i18n.js` and site `quality.options`.
- `add.playlist.presets.best`: „Beste“ is terse; it stands under the heading „Qualität“, so „Beste Qualität“ would repeat it.
- `row.missingPieces`: „Fertig, aber die Website lieferte 1 Teil davon nicht“ may have a smoother wording.
- `sidebar.engine.error`, `settings.engine.states.error`: „nicht bereit“ for “needs attention”, chosen to pair with „bereit“.
- `settings.about.creditItems.electron`: „Desktop-Framework“ for “desktop shell”.
- `settings.about.licenseText`: the usual German GPL wording („OHNE JEDE GEWÄHRLEISTUNG“), in du-form; the meaning must stay exactly the English one.
- `extension.lastSeen`: „zuletzt aktiv: …“, a colon form so that every relative time fits after it.
- Site `hero.lead`: shortened after translation to fit two lines on a small laptop's first screen („…speichert das Video in Originalqualität auf deinem Windows-PC.“); check that it still reads well.
- `status.*` in `extension/lib/i18n.js` use active forms („Lädt herunter“) where the window's `row.*` states use passive ones („Wird heruntergeladen“), and imperatives mix „Schreib“, „Sag“ with „Prüfe“, „Klicke“: both may want evening out.

### Spanish (es)

**Choices to confirm**

- Form of address: tú, everywhere (no vosotros, voseo or usted; the only usted is Windows' own «Windows protegió su PC»). Buttons use the infinitive («Descargar»), instructions the imperative («Pega el enlace»). Quotation marks: «…».
- Neutral Spanish for Spain and Latin America. The one visible regional mark is «vídeo» with an accent (Spain), also in the example folder «Vídeos» (site `ai.ask`, `ai.path`); Latin America writes «video», and changing it is a simple search and replace. Other region-marked words are avoided: «equipo» or «PC» (never with an article), «teléfono», «enlace», «puntero», «en vivo», and the preterite («No se pudo…») rather than Spain's present perfect.
- “Catch it” is atrapar: `paste.button` «Atrápalo», `onboarding.finish` «¡A atrapar vídeos!», site `hero.line1`/`line2` «¿Ves un vídeo? / Atrápalo», and `hero.lead` says Yakala («atrápalo» en turco). «Atrápalo» is also the name of a well-known Spanish travel and tickets site; «Cázalo» and «Captúralo» were the other candidates.
- Terms: download «descargar», «la descarga» (`add.download`); extension «extensión del navegador»; Most compatible «Más compatible» (`add.compatible`); Best «La mejor» (`add.playlist.presets.best`); Lossless «Sin pérdida» (`row.lossless`); Settings «Configuración»; engine «Motor».
- Gender: the states of a download are feminine, agreeing with «la descarga» («Completada», «En cola»); Yakala is masculine («Yakala está abierto»).

**Words of other programs**

| Program | Label used | Keys | Status |
|---|---|---|---|
| Chrome, Brave; Edge | «Modo Desarrollador» (Latin America: «Modo de desarrollador»); Edge: «Modo para desarrolladores» | `extension.developerMode`, `step2`, `step2Text`, `step2TextEdge`, `step3LabelNote` | confirmed (Chrome's and Edge's Spanish language packs) |
| Chrome, Brave; Edge | «Cargar descomprimida» (Latin America: «Cargar extensión sin empaquetar»); Edge: «Cargar desempaquetado» (Latin American Edge's label was not found: compare it) | `extension.loadUnpacked`, `loadUnpackedEdge`, `step3`, `step3Text`, `step3EdgeNote`, `step3ChromeNote` | confirmed (Chrome's and Edge's Spanish language packs) |
| Chrome download warning | «Descargar archivo sospechoso»; «Este archivo no se suele descargar y puede ser peligroso» (Latin America: «Este archivo no se descarga con frecuencia y podría ser peligroso») | site `get.steps[0]`, `safe.dialogs.browser` | confirmed (Chrome's Spanish language packs, Google's Chrome help) |
| Edge downloads | «…» › «Conservar» › «Mostrar más» › «Mantener de todos modos» (Latin America: «Conservar de todos modos») | site `get.steps[0]`, `safe.dialogs.browser.hint` | compare with the real program |
| Chrome, Edge | «Abrir» when the browser asks to open Yakala (Chrome may say «Abrir Yakala») | `launchingHint` in `extension/lib/i18n.js` | compare with the real program |
| Windows SmartScreen | «Windows protegió su PC», «Más información», «Ejecutar de todas formas» | site `get.steps[1]`, `safe.dialogs.windows` | compare with the real program |
| Windows 11 | «Control Inteligente de Aplicaciones» (Microsoft's Spanish FAQ also writes «Control de Aplicaciones Inteligente») | site `safe.sac` | compare with the real program |
| Windows folder picker | «Carpeta» box, «Seleccionar carpeta» button | `extension.step3Text` | compare with the real program |
| Windows | «Papelera de reciclaje» | `toast.deleted`, `confirm.deleteText`, `confirm.deleteTextMany` | compare with the real program |
| Text-field menu | «Cortar», «Copiar», «Pegar», «Seleccionar todo» | `menuCut` … `menuSelectAll` in `src/main/core/strings.ts` | confirmed (Chrome's Spanish language pack) |
| Firefox | «Añadir» (Latin America: «Agregar») | `extension.firefox.step2` | compare with the real program |
| reCAPTCHA | «No soy un robot» | `errors['browser-check'].hint`; `err.browser-check.body` in `extension/lib/i18n.js` | compare with the real program |

**Texts to look at closely**

- `extension.step2`, `extension.developerMode`: one label serves every browser, so on Edge the title of step 2 and its picture show Chrome's «Modo Desarrollador»; only the text below names Edge's «Modo para desarrolladores».
- `add.compatibleAudio` «Suena en todas partes» (in a badge that cuts text), `add.defaultBadge` «Predeterminada», `add.embed` «Incrustar en el vídeo», `settings.downloads.custom` «Personalizado», `nav.extension` «Extensión del navegador», `update.releasePage` «Página de la versión»: longer than English, check them in the window.
- `add.playlist.presets.best` (also site `quality.options`): «La mejor», short for “la mejor calidad”; «Máxima» or «Mejor calidad» are possible, but longer or less clear on their own.
- `popupMissingOne`, `popupMissing` in `extension/lib/i18n.js`: «Completada, 1 fragmento faltante»; the number must come right after «Completada, », so the more natural «falta 1 fragmento» does not fit, and «faltante» sounds a little technical in Spain.
- `onboarding.useWatch`, `onboarding.useEdit`: «La máxima calidad» and «Que funcione en todo», written as answers to «¿Qué es más importante para ti?».
- `extension.lastSeen`: «última conexión: hace 2 min» (“seen 2 min ago” would need a gender).
- `settings.about.licenseText`: a faithful GPL notice («Licencia Pública General de GNU», with “y/o” and the untranslated “Free Software Foundation”, as GNU's own Spanish translations do).
- `settings.engine.nodeFallback`: «De reserva: …»; «Alternativa» is avoided on purpose, because Yakala's texts never use that word.

### Indonesian (id)

**Choices to confirm**

- Form of address: “kamu”, everywhere; “-mu” on Indonesian words (komputermu), a separate “kamu” after loanwords (browser kamu); the informal “tapi” and “kalau”. Quotation marks: “…”.
- Quoted labels of other programs keep their own wording, including the formal “Anda” (“Windows melindungi PC Anda”) and Chrome's loanwords (“Download file yang mencurigakan”, “Mode developer”): please do not change them to Yakala's words.
- “Catch it” is tangkap, which is also the verb of “tangkapan layar” (screenshot): `paste.button` “Tangkap”, `onboarding.finish` “Mulai menangkap”, site `hero.line1`/`line2` “Lihat video, / langsung tangkap” (the other candidate was “Ada video? Tangkap!”), and `hero.lead` says Yakala (bahasa Turki untuk “tangkap”).
- Terms: download “unduh” (`add.download`); extension “ekstensi”; browser, link and file stay loanwords (not “peramban”, “tautan”, “berkas”); Most compatible “Paling kompatibel” (`add.compatible`); Best “Terbaik” (`add.playlist.presets.best`); Lossless stays “Lossless” (`row.lossless`).
- Settings “Pengaturan” (Windows' word; Chrome says “Setelan”), engine “Mesin”, tray “baki sistem”, notifications “Notifikasi” (Windows may say “Pemberitahuan”). The example folder “Video” (site `ai.ask`, `ai.path`) should be Indonesian Windows' name for the Videos folder; this was not checked.

**Words of other programs**

| Program | Label used | Keys | Status |
|---|---|---|---|
| Chrome, Brave | “Mode developer”, “Muat yang belum dibuka” | `extension.developerMode`, `step2`, `step3LabelNote`, `loadUnpacked`, `step3`, `step3Text` | confirmed (Chromium's Indonesian translation) |
| Edge | “Muat yang belum dikemas” (not confirmed); for the switch, Chrome's “Mode developer” is used, and if Edge says “Mode pengembang”, `step2TextEdge` should name it | `extension.loadUnpackedEdge`, `step2TextEdge`, `step3EdgeNote`, `step3ChromeNote` | compare with the real program |
| Chrome download warning | “Download file yang mencurigakan” (found in Chromium's Indonesian translation); “File ini tidak umum didownload dan mungkin berbahaya” | site `get.steps[0]`, `safe.dialogs.browser` | compare with the real program |
| Edge downloads | “…” › “Simpan” › “Tampilkan selengkapnya” › “Tetap simpan” | site `get.steps[0]`, `safe.dialogs.browser.hint` | compare with the real program |
| Chrome, Edge | “Buka” when the browser asks to open Yakala | `launchingHint` in `extension/lib/i18n.js` | compare with the real program |
| Windows SmartScreen | “Windows melindungi PC Anda”, “Info selengkapnya”, “Tetap jalankan” | site `get.steps[1]`, `safe.dialogs.windows` | compare with the real program |
| Windows 11 | “Kontrol Aplikasi Cerdas” | site `safe.sac` | compare with the real program |
| Windows folder picker, Explorer | “Folder” box, “Pilih Folder” button; Explorer's “Salin sebagai jalur”, which Yakala's “Salin jalur” follows | `extension.step3Text`, `extension.copyPath` | compare with the real program |
| Windows | “Keranjang Sampah”; text-field menu “Potong”, “Salin”, “Tempel”, “Pilih semua” (Windows may write “Pilih Semua”) | `toast.deleted`, `confirm.deleteText`, `confirm.deleteTextMany`; `menuCut` … `menuSelectAll` in `src/main/core/strings.ts` | compare with the real program |
| Firefox | “Tambahkan” | `extension.firefox.step2` | compare with the real program |
| reCAPTCHA | “Saya bukan robot” | `errors['browser-check'].hint`; `err.browser-check.body` in `extension/lib/i18n.js` | compare with the real program |

**Texts to look at closely**

- `extension.loadUnpackedEdge` “Muat yang belum dikemas”: not confirmed, so check it first and put Edge's real label there. If Edge shows Chrome's “Muat yang belum dibuka”, use that; the two step-3 notes are then no longer shown.
- `row.lossless`, `badgeLossless` in `extension/lib/i18n.js`, site `quality.title`: “Lossless” stays English (“tanpa susut” or “tanpa kehilangan kualitas” seemed too long or unusual for a badge); a change must be made in all three together.
- `common.keep` “Biarkan”: the cancel button of “Hapus juga file-nya?” and “Batalkan unduhan ini?”; “Jangan” is the other candidate.
- `toolbar.remove` “Hapus dari daftar”: 17 characters (English 6) in the selection bar; “Hapus” alone could make people fear that the files are deleted.
- Check that these fit in the window: `row.queued` “Mengantre”, `common.unknown` “Tak diketahui”, `add.compatibleAudio` “Diputar di mana saja”, `add.playlist.selectNone` “Hapus pilihan”, `onboarding.useEdit` “Terbuka di mana saja”, and the long `row.restarted` and `toolbar.clearFinished`.
- `badgeLive`, `popupLive` “Live” (as on YouTube's “LIVE” badge; “Langsung” alone would be unclear on a chip) and `popupDisconnected` “Offline”, in `extension/lib/i18n.js`.
- `settings.about.licenseText`: may be smoothed, but must keep “version 3 or (at your option) any later version” and “WITHOUT ANY WARRANTY”.
- Showcase titles in `src/renderer/src/mock/showcase.ts`: check the place names Kapadokia, Bosporus and Laut Aegea.
- Site `meta.title`: exactly 60 characters, the most it may have; to shorten it, replace “dan” with a comma.
- Site `hero.lead`: shortened after translation to fit two lines on a small laptop's first screen (“…menyimpan video ke PC Windows kamu dalam kualitas asli dari situsnya.”); check that it still reads well.
- `add.defaultBadge`, `extension.defaultBrowser` “Default”: the English loanword; Indonesian Windows says “Bawaan”.

### Portuguese, Brazil (pt-BR)

**Choices to confirm**

- Form of address: você, with the written imperative (“Cole”, “Clique em”), never the spoken tu forms (“Cola”); buttons use the infinitive (“Baixar”). Quotation marks: “…”. A few light colloquial touches (“Não deu certo”, “logado”).
- An article goes before app and browser names (“o Yakala”, “no Chrome”, “do Yakala”); every browser name is masculine.
- “Catch it” is pegar (“Pega!” is what Brazilians shout when they throw something): `paste.button` “Pegar”, `onboarding.finish` “Começar a pegar vídeos”, site `hero.line1`/`line2` and `meta.ogTitle` “Viu um vídeo? / É só pegar”, and `hero.lead` says O Yakala (“pega!” em turco). If pegar feels too casual, “Capturar” could be used everywhere.
- Terms: download “baixar” (`add.download` “Baixar”), the noun “download”; extension “extensão”; Most compatible “Mais compatível” (`add.compatible`); Best “Melhor” (`add.playlist.presets.best`); Lossless “Sem perdas” (`row.lossless`); merging “juntar”; “app” rather than “aplicativo” (`settings.sections.app`, `settings.connections.ai` “Apps de IA”).
- `onboarding.welcomeTitle` “Boas-vindas ao Yakala”, gender-neutral as current Brazilian software writes it, rather than “Bem-vindo”. The tray is the “bandeja do sistema” (Windows says “área de notificação”).

**Words of other programs**

| Program | Label used | Keys | Status |
|---|---|---|---|
| Chrome, Brave | “Modo do desenvolvedor”, “Carregar sem compactação” (Chrome's developer docs say “Carregar descompactado”) | `extension.developerMode`, `step2`, `step3LabelNote`, `loadUnpacked`, `step3`, `step3Text` | compare with the real program |
| Edge | “Carregar descompactado” (or “Carregar sem pacote”); its switch may read “Modo de desenvolvedor”, but one label serves every browser | `extension.loadUnpackedEdge`, `step3EdgeNote`, `step3ChromeNote` | compare with the real program |
| Chrome download warning | “Fazer o download de um arquivo suspeito” (as Google's Chrome help writes it); “Este arquivo não costuma ser baixado e pode ser perigoso” | site `get.steps[0]`, `safe.dialogs.browser` | compare with the real program |
| Edge downloads | “…” › “Manter” › “Mostrar mais” › “Manter assim mesmo” (or “Manter mesmo assim”) | site `get.steps[0]`, `safe.dialogs.browser.hint` | compare with the real program |
| Chrome, Edge | “Abrir” when the browser asks to open Yakala (Chrome's button may read “Abrir Yakala”) | `launchingHint` in `extension/lib/i18n.js` | compare with the real program |
| Windows SmartScreen | “O Windows protegeu o computador” (also seen: “O Windows protegeu seu computador”), “Mais informações”, “Executar assim mesmo” | site `get.steps[1]`, `safe.dialogs.windows`, `safe.sac` | compare with the real program |
| Windows 11 | “Controle Inteligente de Aplicativos” (the heading of the same page says “Controle de Aplicativos Inteligente”) | site `safe.sac` | confirmed (Microsoft's support page in Portuguese, Brazil) |
| Windows folder picker | “Pasta” box, “Selecionar pasta” button (Microsoft Learn writes “Selecionar Pasta”) | `extension.step3Text` | compare with the real program |
| Windows | “Lixeira”; text-field menu “Recortar”, “Copiar”, “Colar”, “Selecionar tudo” (older menus: “Selecionar Tudo”) | `toast.deleted`, `confirm.deleteText`, `confirm.deleteTextMany`; `menuCut` … `menuSelectAll` in `src/main/core/strings.ts` | compare with the real program |
| Firefox | “Adicionar”; “janelas privativas” (Firefox says “navegação privativa”, “janela privativa”) | `extension.firefox.step2`, `extension.firefox.step2Text` | compare with the real program |
| reCAPTCHA | “Não sou um robô” | `errors['browser-check'].hint`; `err.browser-check.body` in `extension/lib/i18n.js` | compare with the real program |

**Texts to look at closely**

- `extName` in `extension/_locales/pt_BR/messages.json`: “Yakala: Baixador de Vídeos”; “baixador” is common in store listings, but some people find it clumsy (others: “Yakala: Download de Vídeos”, “Yakala: Baixe Vídeos”).
- `row.restarted` “Não conferiu com o arquivo do servidor; começando de novo”: maybe “Não bateu com o arquivo do servidor” or “Diferente do arquivo do servidor”.
- `add.recommendedTip`, `add.losslessNote`, `onboarding.useWatchHint`: “fluxos originais” for “original streams”; “streams originais” may read better.
- `extension.lastSeen` “última conexão: há 2 min”: a literal “visto há 2 min” would have to agree with “extensão”.
- `update.banner.offer` (and `updateOfferTitle` in `src/main/core/strings.ts`) “Saiu o Yakala 1.0.7” and `errors['blocked-type'].title` “A conexão com apps de IA não salva este tipo de arquivo.”: check that they sound natural.
- Kept short for narrow places, check them in the window: `toolbar.sortNewest` “Mais recentes”, `add.live` “Ao vivo”, `add.editPick` “Escolher”, `add.playlist.selectAll` “Marcar tudo”, `settings.downloads.custom` “Outro”, `update.updateWhenDone` “Atualizar depois dos downloads”, and `popupPairPill` “Falta aprovar” in `extension/lib/i18n.js`.
- `settings.engine.nodeFallback`: “Reserva: …”; “Alternativa” is avoided on purpose, because Yakala's texts never use that word.
- `settings.about.licenseText`: “SEM NENHUMA GARANTIA” is the license's own disclaimer and must stay.

### Russian (ru)

**Choices to confirm**

- Form of address: вы, lowercase, everywhere; buttons use the infinitive («Скачать»), instructions the вы-imperative («Скопируйте ссылку»). Only what the user says to an AI app uses ты («скачай это видео»). Quotation marks: «…», inside them „…“; ё is used in Yakala's own texts, while quoted labels keep the program's spelling («Все равно сохранить»).
- “Catch it” is поймать: `paste.button` «Поймать», `onboarding.finish` «Начать ловить» (may sound odd; «Ловить видео» or «Поехали» would also do), site `hero.line1`/`line2` «Увидели видео, / поймайте его», and `hero.lead` says Yakala (по-турецки «поймай»), in the ты-form because that is what the Turkish word is.
- Yakala is written in Latin letters and never declined («в Yakala»). Where a gender is needed it is feminine, like «программа» («Yakala: готова», «Вышла Yakala 1.0.7»). A neuter («приложение») would mean rewording every sentence that agrees with Yakala in the app, the extension and on the site, for example `trayIdle`, `update.banner.offer` and `offlineTitle` in `extension/lib/i18n.js`.
- Download: the action is «скачать», a download and the list are «загрузка», «загрузки» (as Windows, Edge and Firefox name the list); «Загрузка…» also means “Loading…” (`common.loading`).
- Terms: extension «расширение» (Chrome's and Edge's word; Firefox says «дополнение»); Most compatible «Совместимое» (`add.compatible`, kept short; «Максимальная совместимость» and «Самое совместимое» are longer); Best «Лучшее» (`add.playlist.presets.best`); Lossless «Без потерь» (`row.lossless`); engine «движок»; tray «трей» (Windows says «область уведомлений»); session «сеанс». Counts use the three plural forms, or a colon form as Windows does («Выбрано: 3»).

**Words of other programs**

| Program | Label used | Keys | Status |
|---|---|---|---|
| Chrome, Brave, Edge | «Режим разработчика» | `extension.developerMode`, `step2`, `step3LabelNote` | confirmed (Chrome's and Edge's Russian language packs) |
| Chrome, Brave; Edge | «Загрузить распакованное расширение»; Edge: «Загрузить распакованное» | `extension.loadUnpacked`, `loadUnpackedEdge`, `step3`, `step3Text`, `step3EdgeNote`, `step3ChromeNote` | confirmed (Chrome's and Edge's Russian language packs) |
| Chrome download warning | «Скачать подозрительный файл»; «Этот файл скачивают редко, и он может быть опасен» | site `get.steps[0]`, `safe.dialogs.browser` | confirmed (Chrome's Russian language pack, Google's Russian help) |
| Edge downloads | «…» › «Сохранить» › «Показать больше» › «Все равно сохранить» | site `get.steps[0]`, `safe.dialogs.browser.hint` | confirmed (Edge's Russian language pack) |
| Windows folder picker | «Папка» box, «Выбор папки» button | `extension.step3Text` | confirmed (Russian Windows' own dialog texts) |
| Windows 11 | «Интеллектуальное управление приложениями» | site `safe.sac` | confirmed (Microsoft's Russian Smart App Control FAQ) |
| Chrome Web Store | «Интернет-магазин Chrome» | `extension.yandexNote` | confirmed (Chrome's Russian language pack) |
| Windows SmartScreen | «Система Windows защитила ваш компьютер», «Подробнее», «Выполнить в любом случае» | site `get.steps[1]`, `safe.dialogs.windows` | compare with the real program |
| Windows | «Корзина» (lowercase inside a sentence: «в корзину»); text-field menu «Вырезать», «Копировать», «Вставить», «Выделить все» | `toast.deleted`, `confirm.deleteText`, `confirm.deleteTextMany`; `menuCut` … `menuSelectAll` in `src/main/core/strings.ts` | compare with the real program |
| Firefox | «Добавить»; «приватных окнах», «панели инструментов» | `extension.firefox.step2`, `extension.firefox.step2Text` | compare with the real program |
| reCAPTCHA | «Я не робот» | `errors['browser-check'].hint`; `err.browser-check.body` in `extension/lib/i18n.js` | compare with the real program |

**Texts to look at closely**

- `popupMissing`, `popupQualities` in `extension/lib/i18n.js`: the extension cannot change a word with the number, so they read «Завершено, {n} фрагм. отсутствуют» and «Вариантов качества: {n}» (`popupMissingOne` is the full «Завершено, 1 фрагмент отсутствует»).
- `extension.lastSeen`: «в сети 2 мин назад», as messengers say it (Chrome writes «Онлайн 1 минуту назад»).
- `settings.about.licenseText`: the usual Russian wording of the FSF notice («Стандартной общественной лицензии GNU», «БЕЗ КАКИХ-ЛИБО ГАРАНТИЙ»); please check that the meaning is exactly the English one.
- `errors['blocked-type'].title`: «Через подключение ИИ такие файлы не сохраняются.»; «через ИИ-приложение» may read better.
- `extName` in `extension/_locales/ru/messages.json`: «Yakala: загрузчик видео»; «скачивание видео» is the other candidate.
- `extension.yandexNote`: “Yandex Browser”, as Yakala's list of browsers writes it; its Russian users know it as «Яндекс Браузер».
- The showcase title `sailing` in `src/renderer/src/mock/showcase.ts`, «Под парусом по Эгейскому морю, день первый», is long in the site's chat picture and in the demo's list.
- Longer than English, check that they fit: `add.editMakeDefault` «Сделать по умолчанию» (a small button), `settings.downloads.speedLimit` «Ограничение скорости», `add.titleIdle` «Добавить ссылку», `nav.extension` «Расширение для браузера» in the sidebar, and the playlist's quality selector («Лучшее | Совместимое | 1080p | 720p | Аудио | MP3»).
- `WORDS.ru` in `src/renderer/src/lib/format.ts`: times are written «сек.», «мин.», «ч», «дн.» («9 мин. назад», «осталось 25 сек.»), with Chrome's periods.
- Site `hero.lead`: shortened after translation to fit two lines on a small laptop's first screen («сохранит видео на компьютер с Windows в исходном качестве, как на сайте»); check that it still reads well.

### Italian (it)

**Choices to confirm**

- Form of address: tu, everywhere (app, extension, site, notifications, installer): “Incolla”, “Scegli”, “Fai clic su”. Texts about the reader avoid gendered adjectives (`onboarding.welcomeTitle` “Ti diamo il benvenuto in Yakala”, not “Benvenuto/a”). Quotation marks: “…”; the apostrophe is always ’ (l’estensione).
- “Catch it” is catturare: `paste.button` “Cattura”, `onboarding.finish` “Inizia a catturare”, also `empty.subtitle` and `shortcuts.paste` (“Incolla un link e catturalo”); site `hero.line1`/`line2` “Vedi un video, / catturalo”, and `hero.lead` says Yakala (in turco “catturalo”). It is the usual phrase for grabbing a web video but can also suggest screen recording; “Prendi/Prendilo” (plainer) and “Acchiappa/Acchiappalo” (more playful) are the alternatives.
- Download: the noun “download” (masculine, the same in the plural: “i download”), the verb “scaricare”, the button “Scarica” (`add.download`, and `download` in `extension/lib/i18n.js`). Extension: “estensione” (feminine: “Estensione connessa”).
- Most compatible “Più compatibile” (`add.compatible`); Best “Migliore” (`add.playlist.presets.best`); Lossless “Senza perdite” (`row.lossless`); AI “IA” (“app di IA”, as Microsoft's Italian texts write it; “AI” is also common); tray “area di notifica”; missing pieces of a video “pezzi”, kept apart from “parte”, the part you download. Yakala is masculine (“Yakala è aggiornato”).
- Numbers: four-digit numbers stay ungrouped (“2000 selezionati”, but “12.345”), as Italian number formatting gives them; “2.000” would need a small change in the code.

**Words of other programs**

| Program | Label used | Keys | Status |
|---|---|---|---|
| Chrome, Brave, Edge | “Modalità sviluppatore” | `extension.developerMode`, `step2`, `step3LabelNote` | compare with the real program |
| Chrome, Brave; Edge | “Carica estensione non pacchettizzata” (as in Google's Italian developer docs; current Chrome may word it differently); Edge: “Carica decompressa” | `extension.loadUnpacked`, `loadUnpackedEdge`, `step3`, `step3Text`, `step3EdgeNote`, `step3ChromeNote` | compare with the real program |
| Chrome, Edge | “Ricarica” on the extensions page; “Apri” when the browser asks to open Yakala (Chrome may say “Apri Yakala”) | `update.extensionOld`; `popupUpdateReload`, `launchingHint` in `extension/lib/i18n.js` | compare with the real program |
| Windows folder picker | “Cartella” box, “Seleziona cartella” button | `extension.step3Text` | compare with the real program |
| Windows | “Cestino”; text-field menu “Taglia”, “Copia”, “Incolla”, “Seleziona tutto”; the Videos folder “Video” | `toast.deleted`, `confirm.deleteText`, `confirm.deleteTextMany`; `menuCut` … `menuSelectAll` in `src/main/core/strings.ts`; site `ai.ask`, `ai.path` | compare with the real program |
| Windows SmartScreen | “Windows ha protetto il PC”, “Ulteriori informazioni” (one PC maker's guide says “Maggiori informazioni”), “Esegui comunque” | site `get.steps[1]`, `safe.dialogs.windows` | compare with the real program |
| Windows 11 | “Controllo intelligente delle app” | site `safe.sac` | confirmed (Microsoft's Italian pages) |
| Chrome download warning | “Scarica file sospetto” | site `get.steps[0]`, `safe.dialogs.browser.link` | confirmed (Google's Chrome help in Italian) |
| Chrome download warning | “Questo file non viene scaricato spesso e potrebbe essere pericoloso” | site `safe.dialogs.browser.text` | compare with the real program |
| Edge downloads | “…” › “Mantieni” › “Mostra altro” › “Mantieni comunque” | site `get.steps[0]`, `safe.dialogs.browser.hint` | compare with the real program |
| Firefox | “Aggiungi”; “finestre anonime” | `extension.firefox.step2`, `extension.firefox.step2Text` | compare with the real program |
| reCAPTCHA | “Non sono un robot” | `errors['browser-check'].hint`; `err.browser-check.body` in `extension/lib/i18n.js` | compare with the real program |

**Texts to look at closely**

- `row.lossless`, site `quality.title`: “Senza perdite” rather than the loanword “lossless”, which Apple Music and Spotify keep in Italian.
- `add.file.resumable`, `add.file.notResumable`: “Riprendibile”, “Non riprendibile” are clear but not elegant.
- `extension.lastSeen`: “ultimo contatto: 2 min fa”, which avoids the gender of “visto/vista”.
- `settings.engine.components.ffprobe` “Informazioni sui media”; `settings.about.creditItems.electron` “Base dell’app desktop” for “desktop shell”.
- In `extension/lib/i18n.js`: `status.downloading` “Scaricamento” (kept short), `popupDisconnected` “Offline”, `setHandoff` “Prendi in carico i download del browser”.
- `update.blocked.windows`: its hint says “La versione di Yakala che hai”, which avoids an article before Yakala (“lo Yakala”).
- Longer than English, check for clipping: `nav.extension` “Estensione del browser”, `toolbar.clearFinished` “Rimuovi completati”, `row.downloading` “Download in corso”, `row.lossless` “Senza perdite”, `add.sizeUnknown` “Dimensione sconosciuta” (wraps in the quality card), and Chrome's “Carica estensione non pacchettizzata” in the guide's small picture.
- Site `meta.card`: 66 characters (English 48), the line under the headline in the picture a shared link shows (`site/og-it.png`); it fits on one line there, and “Programma gratuito e open source per scaricare video” would be shorter.
