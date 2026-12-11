/** Every word of the German page: the same shape as tr.mjs, which is the original. */
export default {
  lang: 'de',
  name: 'Deutsch',
  locale: 'de_DE',
  meta: {
    title: 'Yakala: kostenloser Open-Source-Video-Downloader für Windows',
    description:
      'Link einfügen, Video in Originalqualität auf dem Windows-PC speichern. Für YouTube, Instagram, X, TikTok und viele weitere Websites. Ohne Werbung und Konto.',
    ogTitle: 'Yakala: Video gesehen? Fang es ein',
    ogDescription: 'Kostenloser Open-Source-Video-Downloader für Windows. Per Link, per Schaltfläche im Browser oder über deine KI-App.',
    ogAlt: 'Das Yakala-Fenster mit Beispielvideos, die in Originalqualität heruntergeladen werden',
    card: 'Ein kostenloser Open-Source-Video-Downloader für Windows'
  },
  skip: 'Zum Inhalt springen',
  nav: { label: 'Seite', demo: 'Live-Demo', ai: 'KI-Apps', safe: 'Ist es sicher?', source: 'GitHub', languages: 'Sprache' },
  hero: {
    line1: 'Video gesehen?',
    line2: 'Fang es ein',
    lead: 'Füge einen Link ein oder klicke im Browser neben einem Video auf „Herunterladen“. Yakala (türkisch für „fang es ein“) speichert das Video in Originalqualität auf deinem Windows-PC.',
    facts: ['Kostenlos', 'Keine Werbung', 'Kein Konto', 'Open Source'],
    demo: 'Ohne Installation ausprobieren'
  },
  get: {
    title: 'Yakala {version}',
    system: 'Windows 10 und 11, 64 Bit',
    size: '{size} MB',
    from: 'Von GitHub',
    button: 'Herunterladen',
    started: 'Dein Browser lädt die Datei herunter. Wenn er fertig ist:',
    steps: [
      'Wenn der Browser warnt, dass die Datei nicht häufig heruntergeladen wird, behalte sie. Klicke in Chrome auf **Verdächtige Datei herunterladen**. Öffne in Edge das Menü **…** neben der Datei und wähle **Beibehalten**, klicke dann auf **Mehr anzeigen** und **Trotzdem beibehalten**.',
      'Öffne die Datei. Klicke im Fenster „Der Computer wurde durch Windows geschützt“ zuerst auf **Weitere Informationen**, dann auf **Trotzdem ausführen**.',
      'Das Installationsprogramm fragt nichts weiter, läuft von selbst durch und öffnet Yakala.'
    ],
    why: 'Warum gibt es eine Warnung?',
    elsewhere: 'Yakala ist ein Windows-Programm. Schicke dir den Link zu dieser Seite und öffne ihn auf deinem PC.',
    send: 'Link senden',
    copied: 'Link kopiert',
    anyway: 'Datei trotzdem herunterladen'
  },
  window: {
    alt: 'Das Hauptfenster von Yakala mit einer Liste von Beispiel-Downloads: einer läuft, einer wird zusammengeführt, einer ist pausiert, die anderen sind fertig',
    caption: 'Das echte Yakala-Fenster, mit Beispielvideos.',
    try: 'Hier ausprobieren',
    frame: 'Live-Demo von Yakala'
  },
  ways: {
    title: 'Drei Wege, ein Video einzufangen',
    paste: {
      title: 'Link einfügen',
      text: 'Kopiere einen Link und drücke in Yakala **Ctrl+V**. Die Qualität, die du bevorzugst, ist schon ausgewählt, und Enter startet den Download. Auflösung, Dateityp und Größe siehst du, bevor es losgeht.',
      alt: 'Kurzes Video: Ein Link wird eingefügt, die Qualität „Maximale Kompatibilität“ wird gewählt, der Download läuft und wird abgeschlossen',
      note: 'Der Download ist in diesem Video beschleunigt.',
      stop: 'Video anhalten',
      play: 'Video abspielen'
    },
    browser: {
      title: 'Im Browser auf „Herunterladen“ klicken',
      text: 'Die Erweiterung setzt eine Schaltfläche **Herunterladen** neben das Video. Du wählst die Qualität, ohne die Seite zu verlassen. Die Schaltfläche kannst du hinziehen, wohin du willst.',
      note: 'Die Erweiterung kommt mit Yakala, nicht aus einem Store. Du richtest sie einmal ein, in ein paar Schritten, die Yakala dir zeigt. Sie funktioniert in Chrome, Edge, Brave, Opera und Vivaldi. Die Firefox-Version kommt bald.',
      alt: 'Die Schaltfläche „Herunterladen“ über einem Video auf einer Webseite, mit geöffneter Liste der Qualitäten'
    }
  },
  ai: {
    title: 'Sag deiner KI-App, sie soll es herunterladen',
    lead: 'Yakala kann sich mit der KI-App auf deinem Computer verbinden. Klicke in Yakala einmal auf **Verbinden** und bitte dann im Chat einfach um ein Video.',
    you: 'Du',
    app: 'Deine KI-App',
    ask: 'Lade dieses Video mit Yakala nach D:\\Videos herunter: youtube.com/watch?v=…',
    row: { title: 'Segeln in der Ägäis, Tag eins', meta: ['YouTube', '1080p60', 'H.264 · AAC', 'MP4'], lossless: 'Verlustfrei', done: 'Abgeschlossen · 742 MB' },
    answer: 'Erledigt. Die Datei liegt hier:',
    path: 'D:\\Videos\\Segeln in der Ägäis, Tag eins.mp4',
    points: [
      ['Die App erfährt, wo die Datei liegt.', 'Deine App bekommt den vollständigen Pfad und kann die Datei im nächsten Schritt verwenden.'],
      ['Die App bekommt die Version mit maximaler Kompatibilität.', 'Wenn du keine andere Qualität verlangst, bekommst du eine MP4 mit H.264 und AAC.'],
      ['Es gibt klare Grenzen.', 'Auf diesem Weg werden nur Video-, Audio-, Bild- und Untertiteldateien gespeichert. Keine Programme, und nichts wird in den Ordner geschrieben, aus dem Windows Programme startet.']
    ],
    appsTitle: 'Mit einem Klick verbunden',
    apps: ['Claude Code', 'Claude Desktop', 'ChatGPT-Desktop-App und Codex', 'Cursor', 'VS Code (GitHub Copilot)', 'Gemini CLI', 'GitHub Copilot CLI', 'LM Studio', 'Windsurf / Devin'],
    appsNote: 'Für andere Apps, die MCP-Server hinzufügen können, zeigt Yakala fertige Einstellungen zum Einfügen. Die App muss auf deinem Computer installiert sein, denn Webversionen können dort keine Programme starten.',
    developers: 'Für Entwickler: Yakala bringt einen lokalen MCP-Server mit. Er hat drei Werkzeuge: **download**, **info** und **status**. [Details in der englischen README]({repo}/blob/main/README.en.md#ai-apps-mcp).'
  },
  quality: {
    title: 'Was bedeutet verlustfrei?',
    text: 'Websites speichern ein Video meist in zwei Teilen, Bild und Ton. Yakala lädt beide so herunter, wie sie sind, und fügt sie zu einer Datei zusammen. Das Bild wird nie erneut komprimiert.',
    stages: [
      ['Video wird heruntergeladen (1/2)', 'AV1 · 4K60'],
      ['Audio wird heruntergeladen (2/2)', 'Opus'],
      ['Wird zusammengeführt (verlustfrei)', 'MKV']
    ],
    options: [
      { name: 'Beste', chips: ['4K', 'AV1', 'MKV'], text: 'Die höchste Auflösung, die die Website hat. Für dein Archiv und zum Ansehen am Computer.' },
      {
        name: 'Maximale Kompatibilität',
        chips: ['1080p', 'H.264', 'MP4'],
        text: 'Smartphones, Fernseher, Messenger-Apps und Schnittprogramme (wie DaVinci Resolve und Premiere) öffnen sie ohne Umwandlung. YouTube bietet sie meist bis 1080p an.'
      },
      { name: 'Nur Audio', chips: ['Opus', 'M4A', 'MP3'], text: 'Der Originalton, so wie er ist. MP3 wird umgewandelt. Das ist die einzige verlustbehaftete Wahl, und sie wird auch so angezeigt.' }
    ]
  },
  limits: {
    title: 'Was Yakala nicht kann',
    items: [
      ['Läuft nur unter Windows', 'Windows 10 und 11, 64 Bit. Nicht für Smartphones, Mac oder Linux.'],
      ['Lädt keine Inhalte mit DRM herunter', 'Die meisten Abos für Filme, Serien und Musik sind geschützt. Yakala umgeht den Schutz nicht und sagt dir das auch.'],
      ['Nimmt keine Livestreams auf', 'Versuche, die Aufzeichnung herunterzuladen, wenn der Stream beendet ist.'],
      ['Videos hinter einer Anmeldung brauchen die Erweiterung', 'Die Erweiterung nutzt die Sitzung, die in deinem Browser offen ist, nur für diesen einen Download. Yakala bewahrt sie nicht auf.'],
      ['Das Installationsprogramm ist nicht signiert', 'Ein Zertifikat zum Signieren von Code kostet Geld. Deshalb zeigt Windows beim ersten Mal eine Warnung. [Mehr dazu weiter unten](#safe).'],
      ['Der Download ist groß', 'Die Video-Engines (yt-dlp, FFmpeg, Deno) sind enthalten, daher ist er {size} MB groß. Die Installation braucht kurz etwa 2 GB freien Speicherplatz. Danach belegt Yakala etwa 700 MB.']
    ]
  },
  safe: {
    id: 'safe',
    title: 'Ist diese Datei sicher?',
    text: 'Eine berechtigte Frage. Der [Quellcode von Yakala ist öffentlich]({repo}), und das Installationsprogramm kommt von GitHub.',
    canCheck: 'Du kannst selbst prüfen, ob die Datei, die du bekommen hast, die dort veröffentlichte ist.',
    whyTitle: 'Warum warnt mich Windows?',
    why: 'Die Datei hat keine digitale Signatur, denn die kostet Geld. Außerdem ist sie neu, deshalb kennen Microsoft und die Browser sie noch nicht. Die Warnung bedeutet nicht, dass ein Virus gefunden wurde, und sie beweist auch nicht, dass die Datei sauber ist. Lade Yakala deshalb nur von dieser Seite oder von GitHub herunter.',
    sac: 'Wenn in Windows 11 die **Intelligente App-Steuerung** (Smart App Control) eingeschaltet ist, führt Windows ein unsigniertes Programm nie aus und bietet kein „trotzdem“ an. Auf einem solchen PC lässt sich Yakala nicht installieren. Wir raten davon ab, diesen Schutz für Yakala auszuschalten.',
    antivirus: 'Manche Antivirenprogramme halten yt-dlp.exe, das Yakala nutzt, fälschlich für verdächtig und verschieben es in Quarantäne. Wenn du sichergehen willst, schicke die Datei an den Hersteller deines Antivirenprogramms und lass sie prüfen.',
    doTitle: 'Worauf klicke ich?',
    dialogs: {
      browser: { title: 'Browser', text: 'Diese Datei wird normalerweise nicht heruntergeladen und könnte schädlich sein', link: 'Verdächtige Datei herunterladen', hint: 'So steht es in Chrome. In Edge: … › Beibehalten › Mehr anzeigen › Trotzdem beibehalten' },
      windows: { title: 'Der Computer wurde durch Windows geschützt', text: 'Klicke zuerst auf „Weitere Informationen“. Danach erscheint die Schaltfläche.', link: 'Weitere Informationen', button: 'Trotzdem ausführen', hint: 'Das blaue Fenster von Windows' }
    },
    checkTitle: 'Prüfe die Datei selbst',
    check: 'Lade [SHA256SUMS.txt]({repo}/releases/latest/download/SHA256SUMS.txt) in denselben Ordner herunter. Gib **powershell** in die Adressleiste des Ordners ein, drücke Enter und füge Folgendes ein:',
    command: "if (Select-String (Get-FileHash Yakala-Setup.exe).Hash SHA256SUMS.txt -Quiet) { 'Die Datei ist richtig.' } else { 'Die Datei ist anders: nicht ausführen.' }",
    copy: 'Kopieren',
    copied: 'Kopiert',
    checkNote: '„Die Datei ist richtig.“ bedeutet, dass deine Datei die ist, die auf GitHub hochgeladen wurde. Wenn du einen roten Fehler siehst, prüfe, ob beide Dateien unter genau diesen Namen in diesem Ordner liegen. Was das Programm tut, siehst du in seinem Quellcode.',
    updates: [
      'Updates brauchen das nicht',
      'Diese Prüfung ist für die erste Installation, wenn du die Datei von Hand herunterlädst. Seit Version 1.0.6 aktualisiert sich Yakala selbst. Wenn du auf **Aktualisieren** klickst, lädt es die neue Version herunter, prüft mit der eigenen Signatur des Projekts, dass sie wirklich von Yakala stammt, und installiert sie erst dann. Ist die Signatur falsch, wird die Datei nicht ausgeführt.',
      '1.0.6'
    ]
  },
  privacy: {
    id: 'privacy',
    title: 'Datenschutz',
    items: [
      ['Yakala', 'Es verlangt kein Konto, meldet deine Nutzung an niemanden und zeigt keine Werbung. Online geht es nur für die Websites, von denen du herunterlädst, und für die Suche nach neuen Versionen. Cookies, die die Erweiterung sendet, werden nur für diesen einen Download verwendet und gelöscht, wenn er fertig ist.'],
      [
        'Updates',
        'Yakala sucht beim Start und einmal am Tag auf GitHub nach einer neuen Version. Dabei sendet es nichts über dich. GitHub sieht deine IP-Adresse, wie jede Website, die du besuchst. Wenn du das nicht willst, schalte unter Einstellungen › Info die Option **Automatisch nach neuen Versionen suchen** aus.',
        '1.0.6'
      ],
      ['Diese Seite', 'Keine Cookies, keine Werbung, keine Tracker. GitHub hostet die Seite und speichert aus Sicherheitsgründen die IP-Adressen der Besucher.']
    ]
  },
  faq: {
    title: 'Häufige Fragen',
    items: [
      ['Ist es wirklich kostenlos?', 'Ja. Es gibt keine Testphase, keine Bezahlversion und keine Werbung. Yakala ist freie Software unter der GPL-3.0.'],
      [
        'Auf welchen Websites funktioniert es?',
        'YouTube, Instagram, X, TikTok, Facebook, Vimeo, Twitch, Reddit, SoundCloud und Hunderte weitere Websites, die yt-dlp unterstützt. Auf anderen Seiten versucht die Erweiterung, das Video einzufangen, das die Seite abspielt. Websites ändern sich oft, deshalb aktualisiert sich die Video-Engine einmal am Tag selbst.'
      ],
      [
        'Welche Sprachen spricht Yakala?',
        'Türkisch, Englisch, Deutsch, Spanisch, Italienisch, Portugiesisch (Brasilien), Russisch und Indonesisch. Yakala startet in der Sprache deines Windows; ändern kannst du sie unter Einstellungen › Allgemein › Sprache. Die Browsererweiterung nutzt dieselbe Sprache.',
        '1.0.7'
      ],
      [
        'Kann ich nur einen Teil eines Videos herunterladen?',
        'Ja. Klicke in dem Fenster, das sich beim Einfügen eines Links öffnet, auf **Ausschnitt herunterladen** und gib an, wo er beginnt und endet. Wenn eine Website ein Video in Stücken liefert, wie YouTube, wird meist nur dieser Ausschnitt heruntergeladen. Liefert sie eine einzige Datei, lädt Yakala alles herunter und schneidet deinen Ausschnitt heraus. Damit die Qualität erhalten bleibt, kann das Video ein paar Sekunden vor dem gewählten Moment beginnen.',
        '1.0.6'
      ],
      [
        'Ist es legal, Videos herunterzuladen?',
        'Deine eigenen Videos, offen lizenzierte Videos und Videos, deren Eigentümer es erlaubt, sind in Ordnung. Für Videos anderer gelten das Urheberrecht und die Nutzungsbedingungen der Website. Sie einzuhalten liegt in deiner Verantwortung.'
      ],
      ['Warum öffnet mein Smartphone das Video nicht?', 'Die höchste Qualität kommt oft als AV1 oder VP9, was manche Geräte nicht abspielen können. Wähle in der Liste der Qualitäten **Maximale Kompatibilität**.'],
      ['Lädt es Instagram Reels herunter?', 'Öffentliche Reels lassen sich meist herunterladen, wenn du den Link einfügst. Wenn Instagram eine Anmeldung verlangt, nutze die Browsererweiterung. Sie lädt mit der Sitzung herunter, die in deinem Browser offen ist.']
    ]
  },
  end: {
    title: 'Hol dir Yakala',
    legal: 'Lade nur Inhalte herunter, die du herunterladen darfst. Yakala steht in keiner Verbindung zu den hier genannten Websites und Apps. Die Namen gehören ihren Inhabern.',
    links: [
      ['Quellcode', '{repo}'],
      ['Versionen', '{repo}/releases'],
      ['Problem melden', '{repo}/issues/new/choose'],
      ['Anleitung (Englisch)', '{repo}/blob/main/README.en.md'],
      ['Sicherheit', '{repo}/security/policy'],
      ['Lizenz', '{repo}/blob/main/LICENSE'],
      ['Lizenzen von Drittanbietern', '{root}lisanslar.txt']
    ]
  },
  notFound: { title: 'Diese Seite gibt es nicht', text: 'Der Link ist vielleicht alt oder falsch geschrieben.', home: 'Zur Startseite' }
}
