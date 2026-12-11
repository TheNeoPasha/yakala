/** German UI copy. Must mirror tr.ts exactly (checked by the Dict type and by tests). */
import type { Dict } from './tr'
import { updateDe } from './update.de'

/** Counts with thousands separators: 2.000 Einträge. */
const num = (n: number): string => n.toLocaleString('de-DE')
const plural = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${num(n)} ${many}`)

export const de: Dict = {
  langName: 'Deutsch',

  common: {
    cancel: 'Abbrechen',
    close: 'Schließen',
    change: 'Ändern',
    open: 'Öffnen',
    retry: 'Erneut versuchen',
    details: 'Details',
    copy: 'Kopieren',
    copied: 'Kopiert',
    back: 'Zurück',
    next: 'Weiter',
    done: 'Fertig',
    remove: 'Entfernen',
    delete: 'Löschen',
    keep: 'Behalten',
    saved: 'Gespeichert',
    unknown: 'Unbekannt',
    loading: 'Wird geladen…',
    reload: 'Neu laden'
  },

  titlebar: {
    toggleTheme: 'Design wechseln',
    shortcuts: 'Tastenkürzel',
    collapse: 'Seitenleiste einklappen',
    expand: 'Seitenleiste ausklappen'
  },

  nav: {
    section: 'Downloads',
    types: 'Typen',
    all: 'Alle',
    active: 'Laufend',
    completed: 'Abgeschlossen',
    problems: 'Probleme',
    video: 'Video',
    audio: 'Audio',
    file: 'Dateien',
    settings: 'Einstellungen',
    extension: 'Browsererweiterung',
    downloads: 'Downloads'
  },

  sidebar: {
    extConnected: 'Erweiterung verbunden',
    extInstall: 'Erweiterung installieren',
    extInstallHint: 'Fügt Videos eine Schaltfläche „Herunterladen“ hinzu',
    activeSummary: (n, speed) => `${plural(n, 'Download', 'Downloads')} · ${speed}`,
    activeCount: (n) => plural(n, 'Download läuft', 'Downloads laufen'),
    queuedSummary: (n) => plural(n, 'Download wartet', 'Downloads warten'),
    engine: {
      ready: 'bereit',
      upToDate: 'aktuell',
      checking: 'wird geprüft…',
      installing: 'wird installiert…',
      updating: 'wird aktualisiert…',
      error: 'nicht bereit'
    }
  },

  paste: {
    placeholder: 'Link einfügen…',
    aria: 'Videolink',
    button: 'Einfangen',
    buttonTip: 'Link prüfen und die Qualitäten anzeigen',
    helper: 'Funktioniert mit YouTube, Instagram, TikTok, X und Hunderten weiteren Websites · Originalqualität, verlustfrei',
    invalid: 'Das sieht nicht nach einem Link aus. Füge eine Adresse ein, die mit https:// beginnt.',
    clipboardEmpty: 'In der Zwischenablage ist kein Link. Kopiere zuerst einen Link.',
    pasteHint: 'einfügen'
  },

  toolbar: {
    search: 'Suchen…',
    searchAria: 'Downloads durchsuchen',
    sort: 'Sortieren',
    sortNewest: 'Neueste zuerst',
    sortName: 'Nach Name',
    sortSize: 'Nach Größe',
    pauseAll: 'Alle pausieren',
    resumeAll: 'Alle fortsetzen',
    clearFinished: 'Fertige entfernen',
    selected: (n) => `${num(n)} ausgewählt`,
    clearSelection: 'Auswahl aufheben',
    pause: 'Pausieren',
    resume: 'Fortsetzen',
    retry: 'Erneut versuchen',
    remove: 'Entfernen',
    count: (n) => plural(n, 'Eintrag', 'Einträge')
  },

  row: {
    probing: 'Infos werden abgerufen…',
    queued: 'Wartet',
    queuedPos: (n) => `Wartet · Platz ${n}`,
    downloading: 'Wird heruntergeladen',
    video: (i, n) => `Video wird heruntergeladen (${i}/${n})`,
    audio: (i, n) => `Audio wird heruntergeladen (${i}/${n})`,
    merging: 'Wird zusammengeführt (verlustfrei)…',
    processing: 'Letzter Schliff…',
    paused: (p) => (p ? `Pausiert · ${p}` : 'Pausiert'),
    completed: 'Abgeschlossen',
    canceled: 'Abgebrochen',
    fileMissing: 'Datei verschoben oder gelöscht',
    missingPieces: (n) => `Fertig, aber die Website hat ${plural(n, 'Teil', 'Teile')} nicht geliefert`,
    missingPiecesTip: (n, ofPart) =>
      (n === 1
        ? 'Die Website hat diesen Teil des Videos nicht geliefert. Bild oder Ton können an dieser Stelle springen. Wenn du es in einer anderen Qualität erneut herunterlädst, ist es vielleicht vollständig.'
        : 'Die Website hat diese Teile des Videos nicht geliefert. Bild oder Ton können an diesen Stellen springen. Wenn du es in einer anderen Qualität erneut herunterlädst, ist es vielleicht vollständig.') +
      (ofPart ? ' Was fehlt, kann auch außerhalb des Ausschnitts liegen, den du heruntergeladen hast.' : ''),
    remaining: (eta) => `noch ${eta}`,
    connections: (n) => plural(n, 'Verbindung', 'Verbindungen'),
    starting: 'Wird gestartet…',
    restarted: 'Passte nicht zur Datei auf dem Server, beginnt von vorn',
    lossless: 'Verlustfrei',
    losslessTip: 'Originales Video und Audio, ohne Neukodierung gespeichert.',
    converted: 'Umgewandelt',
    convertedDone: 'Umgewandelt',
    clipTip: 'Nur dieser Ausschnitt des Videos.',
    convertedTip: 'Das Audio wird in MP3 umgewandelt (verlustbehaftet); alle anderen Optionen sind original.',
    pause: 'Pausieren',
    resume: 'Fortsetzen',
    cancel: 'Abbrechen',
    open: 'Öffnen',
    openFile: 'Datei öffnen',
    showInFolder: 'Im Ordner anzeigen',
    copyLink: 'Link kopieren',
    retry: 'Erneut versuchen',
    redownload: 'Erneut herunterladen',
    removeFromList: 'Aus der Liste entfernen',
    deleteWithFile: 'Mit Datei löschen',
    details: 'Details',
    more: 'Weitere Aktionen',
    listAria: 'Downloads',
    many: (n) => plural(n, 'Eintrag', 'Einträge'),
    more_n: (n) => `+${num(n)} weitere`
  },

  empty: {
    title: 'Noch keine Downloads',
    subtitle: 'Dein erstes Video fängst du in drei Schritten ein:',
    steps: [
      { title: 'Link kopieren', text: 'Aus der Adressleiste deines Browsers' },
      { title: 'In Yakala einfügen', text: 'Ctrl+V oder per Drag & Drop' },
      { title: 'Qualität wählen', text: 'Die passende ist schon ausgewählt' }
    ],
    cta: 'Browsererweiterung installieren',
    ctaHint: 'Die Erweiterung setzt eine Schaltfläche „Herunterladen“ neben Videos.',
    filtered: {
      active: 'Gerade wird nichts heruntergeladen.',
      completed: 'Noch keine abgeschlossenen Downloads.',
      problems: 'Keine Probleme. Alles in Ordnung!',
      video: 'Noch keine Videos heruntergeladen.',
      audio: 'Noch kein Audio heruntergeladen.',
      file: 'Noch keine Dateien heruntergeladen.'
    },
    search: (q) => `Keine Ergebnisse für „${q}“`,
    searchHint: 'Versuche es mit einem anderen Wort oder ändere den Filter.',
    showAll: 'Alle anzeigen'
  },

  toast: {
    started: 'Download gestartet',
    startedMany: (n) => `${plural(n, 'Download', 'Downloads')} in der Warteschlange`,
    startedHint: 'Du kannst ihn in der Liste verfolgen.',
    completed: 'Download abgeschlossen',
    completedMissing: (n) => `Heruntergeladen, aber ${plural(n, 'Teil fehlt', 'Teile fehlen')}`,
    completedSomeMissing: (n) => `Heruntergeladen, aber bei ${plural(n, 'Download', 'Downloads')} fehlen Teile`,
    clipboard: 'In der Zwischenablage ist ein Videolink',
    download: 'Herunterladen',
    removed: (n) => (n === 1 ? 'Aus der Liste entfernt' : `${num(n)} Einträge aus der Liste entfernt`),
    removedHint: 'Die Dateien bleiben auf dem Datenträger.',
    deleted: (n) => (n === 1 ? 'Datei in den Papierkorb verschoben' : `${num(n)} Dateien in den Papierkorb verschoben`),
    cleared: 'Fertige Downloads entfernt',
    fileMissing: 'Datei nicht gefunden',
    fileMissingHint: 'Sie wurde vielleicht verschoben oder gelöscht.',
    linkCopied: 'Link kopiert',
    actionFailed: 'Das hat nicht geklappt',
    engineUpdated: 'Download-Engine aktualisiert',
    engineUpdateFailed: 'Engine-Update fehlgeschlagen',
    extensionConnected: 'Browsererweiterung verbunden',
    dismiss: 'Schließen'
  },

  engineBanner: {
    checking: 'Download-Engine wird geprüft…',
    installing: (component) => `${component} wird installiert`,
    updating: (component) => `${component} wird aktualisiert`,
    hint: 'Downloads müssen eventuell kurz warten.',
    error: 'Die Download-Engine ist nicht bereit',
    retry: 'Erneut versuchen'
  },

  drop: {
    title: 'Loslassen, Yakala erledigt den Rest',
    subtitle: 'Lege einen Link oder einen Text, der einen enthält, hier ab.'
  },

  add: {
    titleProbing: 'Video wird gesucht',
    titleVideo: 'Bereit zum Herunterladen',
    titlePlaylist: 'Playlist',
    titleFile: 'Datei herunterladen',
    titleError: 'Download nicht möglich',
    titleIdle: 'Link hinzufügen',
    microcopy: ['Video wird gesucht…', 'Qualitäten werden gelesen…', 'Audio und Video werden abgeglichen…', 'Gleich geschafft…'],
    fetch: 'Infos abrufen',
    live: 'Livestream',
    quality: 'Qualität',
    audioOnly: 'Nur Audio',
    allFormats: 'Alle Formate',
    hideFormats: 'Formate ausblenden',
    recommended: 'Empfohlen',
    recommendedTip: 'Höchste Qualität, Originalstreams.',
    defaultBadge: 'Standard',
    defaultTip: 'Deine Standardqualität aus den Einstellungen.',
    compatible: 'Maximale Kompatibilität',
    compatibleTip: 'H.264-Video + AAC-Audio in MP4: Smartphones, Fernseher, Messenger-Apps, Player und Schnittprogramme wie DaVinci Resolve und Premiere öffnen es ohne Umwandlung. Nie neu kodiert.',
    editHint: (label) => `Smartphones, Fernseher, Messenger-Apps und Schnittprogramme öffnen die Version ${label} · H.264 · AAC ohne Umwandlung.`,
    editPick: 'Auswählen',
    editMakeDefault: 'Als Standard',
    editDefaultSaved: 'Gespeichert: Die Version mit maximaler Kompatibilität ist jetzt immer vorausgewählt.',
    fallbackCompat: 'Dieses Video hat keine Version „Maximale Kompatibilität“ (H.264 · AAC · MP4); die beste Qualität ist ausgewählt.',
    fallbackOther: (label) => `Deine Standardqualität (${label}) gibt es für dieses Video nicht; die beste Qualität ist ausgewählt.`,
    compatibleAudio: 'Läuft überall',
    hdr: 'HDR',
    converted: 'Umgewandelt',
    convertedTip: 'Diese Option wandelt das Audio in MP3 um, dabei geht etwas Qualität verloren. Alle anderen Optionen sind original.',
    losslessNote: 'Jede Option ist ein Originalstream; nichts wird neu kodiert.',
    sizeUnknown: 'Größe unbekannt',
    subtitles: 'Untertitel',
    embed: 'Ins Video einbetten',
    autoCaption: 'auto',
    destination: 'Speichern in',
    download: 'Herunterladen',
    summaryFormat: (id) => `Format ${id}`,
    bestAudioMerged: 'mit bestem Audio',
    clip: {
      open: 'Ausschnitt herunterladen',
      openTip: 'Lade nur den Bereich herunter, den du willst, zum Beispiel 1:20–⁠1:50.',
      closeTip: 'Schaltet das aus: Das ganze Video wird heruntergeladen.',
      start: 'Anfang',
      end: 'Ende',
      length: (t: string) => `Länge: ${t}`,
      chapter: 'Kapitel wählen',
      noteVideo: 'Damit die Qualität erhalten bleibt, kann das Video ein paar Sekunden vor dem gewählten Moment beginnen.',
      noteAudio: 'Der Ton beginnt genau an der gewählten Stelle.',
      noteWhole: (size: string) => `Auf dieser Website muss eventuell erst das ganze Video${size ? ` (${size})` : ''} heruntergeladen werden; dein Ausschnitt wird dann daraus geschnitten.`,
      badTime: 'Gib die Zeit im Format 1:20 oder 1:02:03 ein.',
      badOrder: 'Das Ende muss nach dem Anfang liegen.',
      tooLate: (d: string) => `Dieses Video ist ${d} lang.`
    },
    by: (name) => name,
    formats: {
      id: 'ID',
      resolution: 'Auflösung',
      fps: 'FPS',
      codecs: 'Codecs',
      size: 'Größe',
      protocol: 'Protokoll',
      note: 'Hinweis',
      audioOnly: 'nur Audio',
      videoOnly: 'nur Video',
      hint: 'Wähle eine Zeile, um genau dieses Format herunterzuladen. Formate, die nur Video enthalten, bekommen das beste Audio dazu.'
    },
    playlist: {
      count: (n) => plural(n, 'Video', 'Videos'),
      onlyThis: 'Nur dieses Video',
      wholeList: (n) => `Ganze Playlist (${num(n)})`,
      selectAll: 'Alle auswählen',
      selectNone: 'Auswahl aufheben',
      selectedOf: (a, b) => `${num(a)}/${num(b)} ausgewählt`,
      partial: (listed, total) => `Diese Playlist hat ${num(total)} Videos; ${num(listed)} davon ${listed === 1 ? 'wird' : 'werden'} hier angezeigt.`,
      unavailable: 'Nicht verfügbar',
      preset: 'Qualität',
      presets: { best: 'Beste', compat: 'Maximale Kompatibilität', h1080: '1080p', h720: '720p', audio: 'Audio', mp3: 'MP3' },
      presetMp3Tip: 'MP3 wird umgewandelt; alles andere ist Originalqualität.',
      presetBestTip: 'Höchste Auflösung mit den Originalcodecs (eventuell AV1 oder VP9).',
      presetCompatTip: 'H.264 · AAC (MP4): Smartphones, Fernseher, Messenger-Apps, Player und Schnittprogramme wie DaVinci Resolve und Premiere öffnen es ohne Umwandlung. Videos ohne eine solche Version werden in der besten Qualität heruntergeladen.',
      downloadN: (n) => `${plural(n, 'Video', 'Videos')} herunterladen`,
      subfolder: (name) => `Wird im Ordner „${name}“ gespeichert`
    },
    file: {
      name: 'Dateiname',
      size: 'Größe',
      accelerated: (n) => `Beschleunigt mit ${n} Verbindungen`,
      resumable: 'Fortsetzbar',
      notResumable: 'Nicht fortsetzbar',
      notResumableTip: 'Der Server kann nicht dort weitermachen, wo er aufgehört hat; nach einer Pause beginnt der Download von vorn.',
      invalidChars: 'Diese Zeichen sind in Dateinamen nicht erlaubt: < > : " / \\ | ? *',
      emptyName: 'Gib einen Dateinamen ein.'
    },
    error: {
      tryAgain: 'Erneut versuchen',
      installExtension: 'Erweiterung installieren',
      openInBrowser: 'Im Browser öffnen',
      sessionConnected: 'Öffne das Video in deinem Browser und klicke daneben auf „Herunterladen“. Die Erweiterung nutzt deine Sitzung sicher und nur für diesen Download.',
      sessionInstall: 'Installiere die Browsererweiterung; wenn du das Video im Browser öffnest und auf „Herunterladen“ klickst, wird deine Sitzung sicher und nur für diesen Download genutzt.',
      setProxy: 'Proxy einrichten',
      engineSettings: 'Engine-Einstellungen',
      folderSettings: 'Ordner ändern'
    }
  },

  errors: {
    'blocked-type': { title: 'Die KI-Verbindung speichert diese Art von Datei nicht.', hint: 'Über eine KI-App werden nur Video-, Audio-, Bild- und Untertiteldateien heruntergeladen. Wenn du diese Datei brauchst, füge den Link selbst in Yakala ein.' },
    unsupported: { title: 'Auf dieser Seite wurde kein herunterladbares Video gefunden.', hint: 'Prüfe, ob der Link direkt zum Video führt, oder versuche es auf der Seite mit der Browsererweiterung.' },
    drm: { title: 'Dieses Video ist DRM-geschützt und kann nicht heruntergeladen werden.', hint: 'Dienste wie Netflix, Disney+ und Spotify verschlüsseln ihre Inhalte. Yakala umgeht diesen Schutz nie.' },
    'no-parts': { title: 'Dieses Video kann nur als Ganzes heruntergeladen werden.', hint: 'Die Website liefert es nicht in Teilen, und es ist groß. Füge den Link erneut ein und lade alles herunter, oder wähle eine niedrigere Qualität.' },
    'login-required': { title: 'Für dieses Video musst du angemeldet sein.', hint: 'Lade es mit der Browsererweiterung herunter: Die Erweiterung nutzt deine Browsersitzung sicher und nur für diesen Download.' },
    private: { title: 'Dieses Video ist privat oder wurde entfernt.', hint: 'Nur Personen, denen der Eigentümer es erlaubt, können es ansehen. Wenn du Zugriff hast, lade es mit der Browsererweiterung herunter.' },
    'age-restricted': { title: 'Dieses Video hat eine Altersbeschränkung.', hint: 'Melde dich in deinem Browser an und lade es mit der Erweiterung herunter; deine Sitzung bestätigt dein Alter.' },
    'geo-blocked': { title: 'Dieses Video ist in deinem Land nicht verfügbar.', hint: 'Du kannst unter Einstellungen › Downloads einen Proxy einrichten.' },
    'not-found': { title: 'Video nicht gefunden.', hint: 'Es wurde vielleicht gelöscht, oder der Link ist falsch.' },
    'rate-limited': { title: 'Die Website meldet zu viele Anfragen.', hint: 'Warte ein paar Minuten und versuche es erneut, oder lade es mit der Browsererweiterung und deiner eigenen Sitzung herunter.' },
    network: { title: 'Keine Verbindung möglich.', hint: 'Prüfe deine Internetverbindung. Wenn sie funktioniert, liegt das Problem vielleicht bei der Website; versuche es später erneut.' },
    'pieces-refused': { title: 'Die Website hat nicht das ganze Video geliefert.', hint: 'Versuche es später erneut; der Download macht dort weiter, wo er aufgehört hat. Wenn das nicht hilft, füge den Link erneut ein und wähle eine andere Qualität, oder nutze die Browsererweiterung.' },
    live: { title: 'Dieser Livestream kann gerade nicht heruntergeladen werden.', hint: 'Versuche, die Aufzeichnung herunterzuladen, wenn der Stream beendet ist.' },
    'disk-full': { title: 'Der Datenträger ist voll.', hint: 'Schaffe etwas Platz oder wähle in den Einstellungen einen anderen Ordner.' },
    permission: { title: 'In diesem Ordner kann nicht gespeichert werden.', hint: 'Wenn die Datei in einem anderen Programm geöffnet ist, schließe sie dort und versuche es erneut. Wähle sonst in den Einstellungen einen anderen Download-Ordner.' },
    'engine-missing': { title: 'Die Download-Engine ist nicht bereit.', hint: 'Versuche, sie unter Einstellungen › Engine zu aktualisieren.' },
    'invalid-url': { title: 'Das sieht nicht nach einem Link aus.', hint: 'Füge eine Adresse ein, die mit https:// beginnt.' },
    'link-expired': { title: 'Dieser Link funktioniert nicht mehr.', hint: 'Manche Websites erstellen Links, die nur für kurze Zeit funktionieren oder nur, solange du angemeldet bist. Öffne die Seite, von der du den Link hast, in deinem Browser und starte den Download dort.' },
    'browser-check': { title: 'Die Website will zuerst deinen Browser prüfen.', hint: 'Öffne die Seite in deinem Browser, bestehe die Prüfung „Ich bin kein Roboter“ und starte den Download dort. Yakala kann diese Prüfung nicht bestehen.' },
    'not-a-file': { title: 'Dieser Link lieferte eine Webseite statt der Datei.', hint: 'Der Link ist vielleicht abgelaufen, oder die Website möchte, dass du dich anmeldest. Öffne die Seite in deinem Browser und versuche, die Datei dort herunterzuladen.' },
    paused: { title: 'Pausiert.', hint: '' },
    canceled: { title: 'Abgebrochen.', hint: '' },
    unknown: { title: 'Etwas Unerwartetes ist schiefgelaufen.', hint: 'Versuche es erneut; wenn es wieder passiert, sieh dir die Details an.' }
  },

  details: {
    title: 'Fehlerdetails',
    code: 'Code',
    message: 'Technische Meldung',
    log: 'Details',
    noDetail: 'Keine weiteren Details.',
    copyAll: 'Alles kopieren'
  },

  confirm: {
    deleteTitle: (n) => (n === 1 ? 'Datei auch löschen?' : `${num(n)} Dateien auch löschen?`),
    deleteText: (name) => `„${name}“ wird in den Papierkorb verschoben und aus der Liste entfernt.`,
    deleteTextMany: (n) => `${num(n)} Dateien werden in den Papierkorb verschoben und aus der Liste entfernt.`,
    deleteConfirm: 'Löschen',
    removeActiveTitle: (n) => (n === 1 ? 'Diesen Download abbrechen?' : `${num(n)} Downloads abbrechen?`),
    removeActiveText: 'Laufende Downloads werden gestoppt und aus der Liste entfernt. Teilweise heruntergeladene Daten werden gelöscht.',
    removeActiveConfirm: 'Abbrechen und entfernen'
  },

  settings: {
    title: 'Einstellungen',
    saved: 'Gespeichert',
    sections: {
      general: 'Allgemein',
      connections: 'Verbindungen',
      downloads: 'Downloads',
      subtitles: 'Untertitel',
      files: 'Dateien',
      app: 'App',
      engine: 'Engine',
      about: 'Info'
    },
    general: {
      language: 'Sprache',
      languageHint: 'Die Sprache der Oberfläche.',
      theme: 'Design',
      themeHint: 'System folgt der Hell/Dunkel-Einstellung von Windows.',
      themeSystem: 'System',
      themeDark: 'Dunkel',
      themeLight: 'Hell',
      folder: 'Download-Ordner',
      folderHint: 'Neue Downloads werden hier gespeichert.',
      folderNotSet: 'Noch nicht gewählt',
      openFolder: 'Ordner öffnen',
      defaultQuality: 'Standardqualität',
      defaultQualityHint: 'Im Download-Fenster vorausgewählt und von der Schaltfläche „Herunterladen“ im Browser verwendet.',
      qualities: {
        ask: 'Jedes Mal fragen',
        best: 'Beste Qualität (Original)',
        'compat-best': 'Maximale Kompatibilität (H.264 · AAC · MP4)',
        h2160: '4K (2160p)',
        h1440: '1440p',
        h1080: '1080p',
        h720: '720p',
        h480: '480p',
        audio: 'Nur Audio (Original)',
        'audio-mp3': 'MP3 (umgewandelt)'
      },
      container: 'Container',
      containerAuto: 'Automatisch',
      containerHints: {
        auto: 'Beste Qualität. Als MP4 gespeichert, wenn die Codecs es erlauben, sonst als MKV. Nie neu kodiert.',
        mp4: 'Bevorzugt Streams, die in MP4 passen (H.264, H.265 oder AV1 + AAC); nie neu kodiert. Für Dateien, die sich überall öffnen lassen, ist die Standardqualität „Maximale Kompatibilität“ die sicherste Wahl.',
        mkv: 'Immer MKV. Unterstützt jeden Codec; Player wie VLC öffnen es problemlos. Für Smartphones, Fernseher, Messenger-Apps und Schnittprogramme ist MP4 (H.264 · AAC) die sicherere Wahl.'
      }
    },
    connections: {
      extension: 'Browsererweiterung',
      extensionHint: 'Setzt in deinem Browser eine Schaltfläche „Herunterladen“ neben Videos.',
      extensionConnected: (browser) => (browser ? `Verbunden: ${browser}` : 'Verbunden'),
      extensionInstall: 'Erweiterung installieren',
      ai: 'KI-Apps',
      aiChecking: 'Wird geprüft…',
      aiHint: 'Deine KI-Apps können mit Yakala Videos herunterladen: Sag einfach „Lade dieses Video herunter“.',
      aiNone: 'Auf diesem Computer wurde keine KI-App gefunden, die sich mit einem Klick verbinden lässt. Du kannst deine mit den Einstellungen unten von Hand verbinden.',
      aiUnavailable: 'Nur in der installierten Version verfügbar.',
      aiApps: {
        'claude-code': 'Claude Code',
        'claude-desktop': 'Claude Desktop',
        codex: 'ChatGPT & Codex',
        cursor: 'Cursor',
        vscode: 'VS Code (GitHub Copilot)',
        gemini: 'Gemini CLI',
        'copilot-cli': 'GitHub Copilot CLI',
        lmstudio: 'LM Studio',
        windsurf: 'Windsurf / Devin'
      },
      aiStates: {
        connected: 'Verbunden',
        restart: 'Verbunden · App neu starten',
        'not-connected': 'Nicht verbunden',
        'other-install': 'Mit einer anderen Yakala-Installation verbunden',
        unreadable: 'Die Einstellungsdatei war nicht lesbar',
        'no-cli': 'Das Programm wurde nicht gefunden'
      },
      aiIncomplete: 'Unvollständig · neu verbinden',
      aiAfter: {
        'claude-code': 'Claude-Code-Sitzungen, die du ab jetzt öffnest, können Yakala nutzen; offene Sitzungen sehen es nach einem Neustart.',
        'claude-desktop': 'Die Werkzeuge von Yakala sind bereit, wenn du Claude das nächste Mal öffnest.',
        codex: 'Starte die ChatGPT-App oder Codex neu, dann erscheint Yakala; starte in der Codex CLI eine neue Sitzung.',
        cursor: 'Wenn Cursor geöffnet ist, schließe es und öffne es wieder; Yakala erscheint in seinen Einstellungen im Bereich MCP.',
        vscode: 'Es startet mit deiner nächsten Nachricht im Copilot-Chat; VS Code fragt dich eventuell einmal, ob du ihm vertraust.',
        gemini: 'Starte eine neue Sitzung der Gemini CLI oder gib in einer offenen /mcp reload ein.',
        'copilot-cli': 'Starte eine neue Sitzung der Copilot CLI.',
        lmstudio: 'LM Studio lädt die Einstellung von selbst und fragt, bevor es die Werkzeuge von Yakala nutzt.',
        windsurf: 'Aktualisiere die MCP-Liste der App oder öffne die App erneut.'
      },
      aiNoCli: 'Das Programm von Claude Code wurde nicht gefunden. Wenn es installiert ist, kannst du den Befehl kopieren und in einem Terminal ausführen.',
      aiUnreadable: 'Die Einstellungsdatei konnte nicht gelesen werden, deshalb lässt Yakala sie unverändert. Du kannst die manuelle Einrichtung unten nutzen.',
      aiConnect: 'Verbinden',
      aiReconnect: 'Neu verbinden',
      aiConnecting: 'Wird verbunden…',
      aiDisconnect: 'Verbindung entfernen',
      aiDisconnecting: 'Wird entfernt…',
      aiCopy: 'Befehl kopieren',
      aiManualButton: 'Von Hand einrichten',
      aiReplaces: 'Der Befehl entfernt zuerst die alte Verbindung und verbindet dann diese Installation.',
      aiConnected: (app) => `${app} verbunden`,
      aiDisconnected: (app) => `Verbindung zu ${app} entfernt`,
      aiConnectFailed: (app) => `${app} konnte nicht verbunden werden`,
      aiDisconnectFailed: (app) => `Die Verbindung zu ${app} konnte nicht entfernt werden`,
      aiFailures: {
        unavailable: 'Nur in der installierten Version verfügbar.',
        'not-found': 'Die App ist nicht mehr auf diesem Computer.',
        'no-cli': 'Claude Code wurde auf diesem Computer nicht gefunden.',
        'unsafe-path': 'Ein Sonderzeichen in einem Ordnernamen verhindert, dass das Programm der App von hier aus startet. Du kannst den Befehl kopieren und in einem Terminal ausführen.',
        'start-failed': 'Das Programm der App konnte nicht gestartet werden.',
        timeout: 'Das Programm der App hat nicht rechtzeitig geantwortet.',
        'cli-failed': 'Das Programm der App hat einen Fehler gemeldet.',
        'not-applied': 'Das Programm meldete, es sei fertig, aber der Eintrag hat sich nicht geändert.',
        unreadable: 'Die Einstellungsdatei konnte nicht gelesen oder sicher geändert werden; es wurde nichts geschrieben. Du kannst die manuelle Einrichtung nutzen.',
        'write-failed': 'Die Einstellungsdatei konnte nicht gespeichert werden.',
        'app-running': 'Solange Claude geöffnet ist, schreibt es seine Einstellungen selbst neu. Beende Claude zuerst vollständig über sein Symbol im Infobereich und versuche es dann erneut.',
        'foreign-entry': 'Dieser Eintrag gehört zu einer anderen Yakala-Installation.'
      },
      aiForeign: 'Dieser Eintrag startet eine andere Yakala-Installation. Trotzdem entfernen?',
      aiForeignConfirm: 'Trotzdem entfernen',
      aiForeignCancel: 'Abbrechen',
      manual: {
        title: 'Eine App, die nicht in der Liste steht',
        intro: 'Jede KI-App, die Programme auf diesem Computer starten kann, verbindet sich mit diesen Einstellungen: Füge sie in die MCP-Einstellungen der App ein und starte die App dann neu.',
        json: 'MCP-Einstellung (JSON)',
        toml: 'ChatGPT-Desktop-App und Codex (config.toml)',
        fields: 'Feld für Feld',
        command: 'Befehl',
        argument: 'Argument',
        env: 'Umgebungsvariable',
        copy: 'Kopieren',
        others: 'Andere Apps',
        apps: [
          'JetBrains AI Assistant: Füge das JSON unter Settings › Tools › AI Assistant › Model Context Protocol (MCP) ein oder übernimm es mit „Import from Claude“ aus Claude Desktop.',
          'Visual Studio: Schreibe in %USERPROFILE%\\.mcp.json "servers" statt "mcpServers" und ergänze den Eintrag um "type": "stdio".',
          'Cline: Füge den Eintrag aus dem JSON in die Datei ein, die MCP Servers › Configure › Configure MCP Servers öffnet.',
          'Antigravity: Füge das JSON in %USERPROFILE%\\.gemini\\config\\mcp_config.json ein.',
          'Qwen Code: Füge das JSON in %USERPROFILE%\\.qwen\\settings.json ein.',
          'opencode und Kilo: Das Format ist anders; Befehl und Argument stehen in einer Liste ("command": [Befehl, Argument]), die Umgebungsvariable steht in "environment".',
          'Warp: Füge das JSON unter Settings › Agents › MCP servers › + Add ein.',
          'AnythingLLM: Füge das JSON in %APPDATA%\\anythingllm-desktop\\storage\\plugins\\anythingllm_mcp_servers.json ein und aktualisiere dann die Seite Agent Skills.'
        ],
        web: 'ChatGPT und Gemini im Web und die App Microsoft Copilot können keine Programme auf diesem Computer starten; die ChatGPT-Desktop-App kann es über ihre Codex-Einstellungen.'
      },
      apiPort: 'Port der Erweiterung',
      apiPortHint: 'Die Browsererweiterung erreicht Yakala über diesen lokalen Port.'
    },
    downloads: {
      concurrent: 'Gleichzeitige Downloads',
      concurrentHint: 'Wie viele Downloads gleichzeitig laufen.',
      connections: 'Verbindungen',
      connectionsHint: 'Parallele Verbindungen für Dateien und HLS/DASH-Fragmente. 8 ist meistens ideal.',
      speedLimit: 'Geschwindigkeitslimit',
      speedLimitHint: 'Bremse Downloads, wenn du deine Verbindung mit anderen teilst.',
      unlimited: 'Unbegrenzt',
      custom: 'Eigenes',
      customUnit: 'MB/s',
      customAria: 'Eigenes Geschwindigkeitslimit (MB/s)',
      proxy: 'Proxy',
      proxyHint: 'Leer lassen, wenn du keinen brauchst. Eine http-, https-, socks4- oder socks5-Adresse.',
      proxyPlaceholder: 'http://127.0.0.1:8080',
      proxyInvalid: 'Keine gültige Proxy-Adresse. Beispiel: socks5://127.0.0.1:1080'
    },
    subtitles: {
      enabled: 'Untertitel herunterladen',
      enabledHint: 'Untertitel in den gewählten Sprachen werden heruntergeladen, wenn es sie gibt.',
      langs: 'Sprachen',
      langsHint: 'Diese Sprachen sind im Download-Fenster vorausgewählt.',
      embed: 'Ins Video einbetten',
      embedHint: 'Die Untertitel kommen in die Videodatei (verlustfrei). Wenn das aus ist, werden sie als .srt daneben gespeichert.',
      auto: 'Automatische Untertitel',
      autoHint: 'Automatisch erzeugte Untertitel verwenden, wenn es keine von Hand erstellten gibt.',
      addLang: 'Sprachcode hinzufügen (z. B. pt-BR)'
    },
    files: {
      embedThumbnail: 'Titelbild einbetten',
      embedThumbnailHint: 'Das Vorschaubild des Videos wird in Audiodateien und MKV-Videos gespeichert. MP4-Videos bekommen es nicht: Dort zeigen Schnittprogramme es eventuell als zusätzliche Videospur.',
      embedMetadata: 'Metadaten hinzufügen',
      embedMetadataHint: 'Titel, Kanal, Datum und Beschreibung werden in die Datei geschrieben.',
      embedChapters: 'Kapitel hinzufügen',
      embedChaptersHint: 'Die Kapitelmarken des Videos bleiben erhalten.',
      playlistSubfolder: 'Ordner für Playlists',
      playlistSubfolderHint: 'Die Videos einer Playlist werden in einem Ordner mit dem Namen der Playlist gespeichert.'
    },
    app: {
      clipboardWatch: 'Zwischenablage überwachen',
      clipboardWatchHint: 'Wenn du einen Videolink kopierst, zeigt Yakala einen kleinen Vorschlag.',
      notify: 'Benachrichtigungen',
      notifyHint: 'Eine Windows-Benachrichtigung zeigen, wenn ein Download fertig ist.',
      closeToTray: 'Beim Schließen in den Infobereich minimieren',
      closeToTrayHint: 'Downloads laufen im Hintergrund weiter, wenn du das Fenster schließt.',
      launchAtStartup: 'Mit Windows starten',
      launchAtStartupHint: 'Yakala wartet im Infobereich, wenn dein Computer startet.'
    },
    engine: {
      title: 'Download-Engine',
      states: {
        checking: 'Wird geprüft',
        installing: 'Wird installiert',
        updating: 'Wird aktualisiert',
        ready: 'Bereit',
        error: 'Nicht bereit'
      },
      components: {
        'yt-dlp': 'Website-Unterstützung und Download',
        ffmpeg: 'Verlustfreies Zusammenführen',
        ffprobe: 'Medieninfos',
        deno: 'JavaScript für YouTube'
      },
      sources: { bundled: 'Mitgeliefert', downloaded: 'Heruntergeladen', system: 'Im System installiert' },
      missing: 'Fehlt',
      nodeFallback: (source) => (source === 'electron' ? 'Ersatz: Yakalas eingebautes Node' : 'Ersatz: Node des Systems'),
      updateNow: 'Jetzt aktualisieren',
      updating: 'Wird aktualisiert…',
      lastCheck: (rel) => `Zuletzt geprüft: ${rel}`,
      neverChecked: 'Noch nicht geprüft',
      lastCheckFailed: (rel) => `Die letzte Prüfung ist fehlgeschlagen; es wird erneut versucht (${rel})`,
      autoUpdate: 'Automatisch aktualisieren',
      autoUpdateHint: 'Websites ändern sich oft; ein aktuelles yt-dlp hält die Downloads am Laufen.',
      channel: 'Update-Kanal',
      channelHint: 'Nightly bringt die neuesten Korrekturen sofort, kann aber gelegentlich Fehler enthalten.',
      stable: 'Stabil',
      nightly: 'Nightly'
    },
    about: {
      version: (v) => `Version ${v}`,
      tagline: 'Lade aus dem Netz, was du willst: Dateien schnell, Videos in Originalqualität.',
      credits: 'Danke',
      creditsText: 'Yakala nutzt diese großartigen Open-Source-Projekte:',
      creditItems: {
        ytdlp: 'Website-Unterstützung und Download',
        ffmpeg: 'Verlustfreies Zusammenführen',
        deno: 'JavaScript-Laufzeit',
        electron: 'Desktop-Framework'
      },
      license: 'Lizenz',
      licenseText:
        'Yakala ist freie Software: Du kannst es unter den Bedingungen der GNU General Public License, wie von der Free Software Foundation veröffentlicht, weitergeben und/oder verändern, entweder gemäß Version 3 der Lizenz oder (nach deiner Wahl) jeder späteren Version. Es wird OHNE JEDE GEWÄHRLEISTUNG verbreitet; Einzelheiten findest du im Lizenztext.',
      licenseFile: 'Lizenztext',
      thirdPartyLicenses: 'Lizenzen von Drittanbietern',
      sourceCode: 'Quellcode',
      licensesMissing: 'Die Lizenzdateien wurden nicht gefunden',
      privacy: 'Datenschutz',
      privacyText:
        'Deine Browsersitzung (Cookies) wird nur für den Download verwendet, den du angefordert hast, und nie aufbewahrt: Yakala speichert sie nicht und schreibt sie nicht ins Protokoll. Während die Seite gelesen und das Video heruntergeladen wird, liegt sie in einer temporären Datei, die gelöscht wird, sobald dieser Schritt endet. Damit der Download sofort starten kann, bleiben die von der Seite gelesenen Videodetails (Titel, Qualitäten, Download-Links) bis zu einer Stunde im temporären Ordner, solange Yakala geöffnet ist; die Datei, in der sie stehen, enthält keine Cookies. All diese Dateien werden gelöscht, wenn Yakala beendet wird oder Windows herunterfährt. Konnte Yakala das nicht tun, etwa weil Windows es beendet hat, ohne zu warten, oder weil der Strom ausgefallen ist, löscht es sie beim nächsten Start.',
      shortcuts: 'Tastenkürzel'
    }
  },

  update: updateDe,

  shortcuts: {
    paste: 'Link einfügen und einfangen',
    settings: 'Einstellungen',
    search: 'In der Liste suchen',
    selectAll: 'Alle auswählen',
    pauseResume: 'Pausieren / fortsetzen',
    remove: 'Aus der Liste entfernen',
    open: 'Datei öffnen',
    menu: 'Aktionsmenü',
    escape: 'Auswahl aufheben / schließen'
  },

  extension: {
    title: 'Browsererweiterung',
    heroTitle: 'Eine Schaltfläche „Herunterladen“ neben Videos',
    heroText: 'Mit der Erweiterung erscheint neben den Videos, die du ansiehst, eine dezente Schaltfläche „Herunterladen“; du kannst sie hinziehen, wohin du willst. Ein Klick schickt das Video in Originalqualität an Yakala.',
    notConnected: 'Noch nicht verbunden',
    waiting: 'Warten auf die Erweiterung…',
    connected: 'Erweiterung verbunden',
    connectedDetail: (parts) => parts,
    lastSeen: (rel) => `zuletzt aktiv: ${rel}`,
    stepLabel: (n) => `Schritt ${n}`,
    step1: 'Öffne die Erweiterungsseite',
    step1Text:
      'Klicke auf den Browser, den du nutzt. Yakala öffnet ihn in einem neuen Fenster und kopiert die Adresse seiner Erweiterungsseite. Klicke im neuen Fenster in die Adressleiste, füge sie mit Ctrl+V ein und drücke Enter.',
    noBrowsers: 'Kein Browser gefunden. Öffne die Erweiterungsseite deines Browsers selbst: In Chrome und den meisten Browsern, die darauf aufbauen, genügt es, chrome://extensions in die Adressleiste einzugeben.',
    defaultBrowser: 'Standard',
    pasteTitle: (browser) => `${browser} öffnet sich in einem neuen Fenster`,
    pasteSteps: 'Klicke in die Adressleiste, füge die Adresse mit „Ctrl+V“ ein und drücke „Enter“. Die Erweiterungsseite öffnet sich.',
    typeTitle: (browser) => `Adresse für ${browser}`,
    typeStepsOpen: 'Gib diese Adresse in die Adressleiste ein, oder kopiere sie mit „Adresse kopieren“ und füge sie ein. Drücke dann „Enter“.',
    typeStepsManual: 'Öffne deinen Browser selbst, gib diese Adresse in die Adressleiste ein oder füge sie ein und drücke „Enter“.',
    pasteWhy: 'Browser lassen andere Programme diese Seite nicht öffnen, deshalb musst du die Adresse selbst einfügen.',
    copyAddress: 'Adresse kopieren',
    step2: 'Schalte den „Entwicklermodus“ ein',
    step2Text: 'In Chrome und Brave oben rechts, in Edge unten im linken Menü. Damit kannst du eine Erweiterung von deinem Computer laden.',
    step2TextRight: 'Oben rechts auf der Erweiterungsseite. Damit kannst du eine Erweiterung von deinem Computer laden.',
    step2TextEdge: 'Unten im linken Menü. Damit kannst du eine Erweiterung von deinem Computer laden.',
    developerMode: 'Entwicklermodus',
    step3: (button) => `Wähle den Ordner unten mit „${button}“ aus`,
    step3Text: (button) =>
      `Klicke zuerst unten auf „Pfad kopieren“. Klicke dann im Browser auf „${button}“, füge den Pfad in dem Fenster, das sich öffnet, unten in das Feld „Ordner“ ein (Ctrl+V) und klicke auf „Ordner auswählen“.`,
    step3Drag: 'Oder klicke auf „Ordner anzeigen“ und ziehe den markierten Ordner „extension“ auf die Erweiterungsseite.',
    // Chrome and Edge name the button differently in German: the guide adds the other one's name when it is not sure which browser is used.
    step3EdgeNote: 'In Edge heißt „Entpackte Erweiterung laden“ stattdessen „Entpackte Dateien laden“.',
    step3ChromeNote: 'In Chrome und Brave heißt „Entpackte Dateien laden“ stattdessen „Entpackte Erweiterung laden“.',
    loadUnpacked: 'Entpackte Erweiterung laden',
    loadUnpackedEdge: 'Entpackte Dateien laden',
    showFolder: 'Ordner anzeigen',
    copyPath: 'Pfad kopieren',
    successTitle: 'Super! Die Erweiterung ist verbunden.',
    successText: 'Zeige im Browser mit der Maus auf ein Video, dann siehst du die Schaltfläche „Herunterladen“.',
    backToDownloads: 'Zurück zu den Downloads',
    anotherBrowser: 'Weiteren Browser einrichten',
    privacy:
      'Die Erweiterung spricht nur mit Yakala, wenn du einen Download startest, und um sich selbst aktuell zu halten. Deine Sitzung (Cookies) wird nur für diesen Download verwendet und nie aufbewahrt; die temporäre Datei, in der sie liegt, während die Seite gelesen und das Video heruntergeladen wird, wird direkt nach diesem Schritt gelöscht. Nach einem Stromausfall oder Ähnlichem löscht Yakala diese Datei beim nächsten Start.',
    openFailed: 'Der Browser konnte nicht geöffnet werden. Öffne ihn selbst und füge die Adresse in seine Adressleiste ein.',
    step3LabelNote: 'In diesem Browser kann die Schaltfläche etwas anders heißen: Es ist die Schaltfläche „… laden“, die oben erscheint, wenn der „Entwicklermodus“ eingeschaltet ist.',
    yandexNote:
      'Yandex Browser schaltet Erweiterungen, die nicht aus dem Chrome Web Store oder von Opera-Add-ons stammen, bei jedem Neustart ab. Du müsstest die Erweiterung dann auf der Erweiterungsseite wieder einschalten; wenn du das nicht willst, nutze einen anderen Browser wie Chrome, Edge oder Opera.',
    firefox: {
      comingTitle: 'Die Firefox-Version kommt bald',
      comingText: (browsers) => `Die Yakala-Erweiterung für ${browsers} ist in Arbeit. Nutze bis dahin einen Browser wie Chrome, Edge, Brave oder Opera.`,
      step1: (browser) => `Füge die Erweiterung zu ${browser} hinzu`,
      step1Text: (browser) => `Klicke unten auf ${browser}. Yakala öffnet die Erweiterungsdatei in ${browser}.`,
      openingTitle: (browser) => `${browser} öffnet sich`,
      openingText: (browser) =>
        `${browser} fragt, ob die Erweiterung hinzugefügt werden soll. Wenn nicht, klicke auf „Datei anzeigen“ und ziehe die markierte Datei in ein Fenster von ${browser}.`,
      failedText: (browser) => `${browser} konnte nicht geöffnet werden. Klicke auf „Datei anzeigen“ und ziehe die markierte Datei in ein Fenster von ${browser}.`,
      showFile: 'Datei anzeigen',
      step2: (browser) => `Klicke in ${browser} auf „Hinzufügen“`,
      step2Text: (browser) =>
        `${browser} zeigt, welche Berechtigungen Yakala anfordert, und fragt, ob die Erweiterung hinzugefügt werden soll. Du kannst sie auch in privaten Fenstern laufen lassen und ihre Schaltfläche an die Symbolleiste anheften.`,
      step3: 'Bestätige die Verbindung',
      step3Text: (browser) =>
        `Klicke in der Symbolleiste von ${browser} auf das Yakala-Symbol und dann auf „Verbinden“. Die Erweiterung zeigt einen kurzen Code, und Yakala zeigt denselben Code und bittet dich um Bestätigung. Wenn die Codes übereinstimmen, klicke auf „Verbinden“.`
    },
    pairing: {
      title: (browser) => (browser ? `Die Yakala-Erweiterung in ${browser} möchte sich verbinden` : 'Die Yakala-Erweiterung eines Browsers möchte sich verbinden'),
      codeLabel: 'Code im Browser:',
      text: 'Wenn dieser Code derselbe ist, den die Yakala-Erweiterung in deinem Browser zeigt, klicke auf „Verbinden“. Wenn du das nicht gestartet hast oder die Codes verschieden sind, klicke auf „Ablehnen“.',
      allow: 'Verbinden',
      deny: 'Ablehnen',
      expiresIn: (time) => `Läuft in ${time} ab`,
      connected: (browser) => `${browser} verbunden`,
      denied: 'Verbindungsanfrage abgelehnt',
      expired: 'Die Verbindungsanfrage ist abgelaufen',
      failed: 'Die Verbindungsanfrage konnte nicht beantwortet werden'
    },
    paired: {
      title: 'Gekoppelte Browser',
      hint: 'Browser wie Firefox verbinden sich mit Yakala, nachdem du sie einmal bestätigt hast. Wenn du die Verbindung entfernst, bittet die Erweiterung in diesem Browser erneut um Bestätigung.',
      unpair: 'Verbindung entfernen',
      unpaired: (browser) => `${browser} getrennt`,
      unpairFailed: 'Die Verbindung konnte nicht entfernt werden',
      unknownBrowser: 'Browsererweiterung'
    }
  },

  onboarding: {
    stepOf: (i, n) => `Schritt ${i} von ${n}`,
    welcomeTitle: 'Willkommen bei Yakala',
    welcomeText: 'Lade mit einem Klick aus dem Netz, was du willst: Dateien schnell, Videos in Originalqualität.',
    features: [
      { title: 'Originalqualität', text: 'Keine Neukodierung, kein Verlust.' },
      { title: 'Ein Klick', text: 'Link einfügen, die passende Qualität ist schon gewählt.' },
      { title: 'Überall', text: 'Hunderte Websites, von YouTube bis Instagram.' }
    ],
    folderTitle: 'Wo sollen Downloads gespeichert werden?',
    folderText: 'Du kannst das jederzeit in den Einstellungen ändern.',
    useTitle: 'Was ist dir wichtiger?',
    useWatch: 'Höchste Qualität',
    useEdit: 'Läuft überall',
    useWatchHint: 'Originalstreams, höchste Auflösung. Der Codec ist eventuell AV1 oder VP9, die manche Smartphones, Fernseher und Programme nicht öffnen können.',
    useEditHint: 'H.264 · AAC in MP4: Smartphones, Fernseher, Messenger-Apps und Schnittprogramme wie DaVinci Resolve öffnen es ohne Umwandlung. Auf YouTube meist bis 1080p.',
    extTitle: 'Browsererweiterung installieren',
    extText: 'Die Erweiterung setzt eine Schaltfläche „Herunterladen“ neben Videos. Die Einrichtung dauert eine Minute.',
    install: 'Erweiterung installieren',
    later: 'Später',
    doneTitle: 'Alles bereit!',
    doneText: 'Kopiere einen Videolink und drücke in Yakala Ctrl+V. Um den Rest kümmern wir uns.',
    start: 'Los geht’s',
    finish: 'Jetzt einfangen'
  },

  crash: {
    title: 'Etwas ist schiefgelaufen',
    text: 'In der Oberfläche ist ein unerwarteter Fehler aufgetreten. Deine Downloads laufen im Hintergrund weiter.',
    reload: 'Oberfläche neu laden'
  }
}
