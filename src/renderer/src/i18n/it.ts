/** Italian UI copy. Must mirror tr.ts exactly (checked by the Dict type and by tests). */
import type { Dict } from './tr'
import { updateIt } from './update.it'

/** Counts as Italian writes them: 12.345 video (ICU leaves four-digit numbers ungrouped: 2000). */
const num = (n: number): string => n.toLocaleString('it-IT')
const plural = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${num(n)} ${many}`)
/** "manca 1 min", but "mancano 2 min" and "mancano 1 min 20 s": the verb follows the amount. */
const left = (eta: string): string => (/^1 \D+$/.test(eta) ? `manca ${eta}` : `mancano ${eta}`)

export const it: Dict = {
  langName: 'Italiano',

  common: {
    cancel: 'Annulla',
    close: 'Chiudi',
    change: 'Cambia',
    open: 'Apri',
    retry: 'Riprova',
    details: 'Dettagli',
    copy: 'Copia',
    copied: 'Copiato',
    back: 'Indietro',
    next: 'Continua',
    done: 'Fatto',
    remove: 'Rimuovi',
    delete: 'Elimina',
    keep: 'Mantieni',
    saved: 'Salvato',
    unknown: 'Sconosciuto',
    loading: 'Caricamento…',
    reload: 'Ricarica'
  },

  titlebar: {
    toggleTheme: 'Cambia tema',
    shortcuts: 'Scorciatoie da tastiera',
    collapse: 'Comprimi la barra laterale',
    expand: 'Espandi la barra laterale'
  },

  nav: {
    section: 'Download',
    types: 'Tipi',
    all: 'Tutti',
    active: 'In corso',
    completed: 'Completati',
    problems: 'Problemi',
    video: 'Video',
    audio: 'Audio',
    file: 'File',
    settings: 'Impostazioni',
    extension: 'Estensione del browser',
    downloads: 'Download'
  },

  sidebar: {
    extConnected: 'Estensione connessa',
    extInstall: 'Installa l’estensione',
    extInstallHint: 'Aggiunge un pulsante “Scarica” ai video',
    activeSummary: (n, speed) => `${plural(n, 'download', 'download')} · ${speed}`,
    activeCount: (n) => `${plural(n, 'download', 'download')} in corso`,
    queuedSummary: (n) => `${plural(n, 'download', 'download')} in coda`,
    engine: {
      ready: 'pronto',
      upToDate: 'aggiornato',
      checking: 'controllo…',
      installing: 'installazione…',
      updating: 'aggiornamento…',
      error: 'richiede attenzione'
    }
  },

  paste: {
    placeholder: 'Incolla un link…',
    aria: 'Link del video',
    button: 'Cattura',
    buttonTip: 'Analizza il link e mostra le qualità',
    helper: 'Funziona su YouTube, Instagram, TikTok, X e centinaia di altri siti · Qualità originale, senza perdite',
    invalid: 'Non sembra un link. Incolla un indirizzo che inizia con https://.',
    clipboardEmpty: 'Negli appunti non c’è nessun link. Prima copia un link.',
    pasteHint: 'incolla'
  },

  toolbar: {
    search: 'Cerca…',
    searchAria: 'Cerca nei download',
    sort: 'Ordina',
    sortNewest: 'Più recenti',
    sortName: 'Per nome',
    sortSize: 'Per dimensione',
    pauseAll: 'Sospendi tutti',
    resumeAll: 'Riprendi tutti',
    clearFinished: 'Rimuovi completati',
    selected: (n) => (n === 1 ? '1 selezionato' : `${num(n)} selezionati`),
    clearSelection: 'Annulla selezione',
    pause: 'Sospendi',
    resume: 'Riprendi',
    retry: 'Riprova',
    remove: 'Rimuovi',
    count: (n) => plural(n, 'elemento', 'elementi')
  },

  row: {
    probing: 'Recupero informazioni…',
    queued: 'In coda',
    queuedPos: (n) => `In coda · ${n}°`,
    downloading: 'Download in corso',
    video: (i, n) => `Download del video (${i}/${n})`,
    audio: (i, n) => `Download dell’audio (${i}/${n})`,
    merging: 'Unione (senza perdite)…',
    processing: 'Ultimi ritocchi…',
    paused: (p) => (p ? `In pausa · ${p}` : 'In pausa'),
    completed: 'Completato',
    canceled: 'Annullato',
    fileMissing: 'Il file è stato spostato o eliminato',
    missingPieces: (n) => `Completato, ma il sito non aveva ${plural(n, 'pezzo', 'pezzi')} del video`,
    missingPiecesTip: (n, ofPart) =>
      (n === 1
        ? 'Il sito non ha fornito questo pezzo del video. In quel punto l’immagine o l’audio possono saltare. Se lo scarichi di nuovo in un’altra qualità, potrebbe essere completo.'
        : 'Il sito non ha fornito questi pezzi del video. In quei punti l’immagine o l’audio possono saltare. Se lo scarichi di nuovo in un’altra qualità, potrebbe essere completo.') +
      (ofPart ? ' Ciò che manca potrebbe anche trovarsi fuori dalla parte che hai scaricato.' : ''),
    remaining: (eta) => left(eta),
    connections: (n) => plural(n, 'connessione', 'connessioni'),
    starting: 'Avvio…',
    restarted: 'Non corrisponde al file sul server, riparte da capo',
    lossless: 'Senza perdite',
    losslessTip: 'Video e audio originali, salvati senza ricodifica.',
    converted: 'Convertito',
    convertedDone: 'Convertito',
    clipTip: 'Solo questa parte del video.',
    convertedTip: 'L’audio viene convertito in MP3 (con perdita); tutte le altre opzioni sono originali.',
    pause: 'Sospendi',
    resume: 'Riprendi',
    cancel: 'Annulla',
    open: 'Apri',
    openFile: 'Apri file',
    showInFolder: 'Mostra nella cartella',
    copyLink: 'Copia link',
    retry: 'Riprova',
    redownload: 'Scarica di nuovo',
    removeFromList: 'Rimuovi dall’elenco',
    deleteWithFile: 'Elimina anche il file',
    details: 'Dettagli',
    more: 'Altre azioni',
    listAria: 'Download',
    many: (n) => plural(n, 'elemento', 'elementi'),
    more_n: (n) => `+${num(n)} altri`
  },

  empty: {
    title: 'Ancora nessun download',
    subtitle: 'Per catturare il tuo primo video bastano tre passaggi:',
    steps: [
      { title: 'Copia il link', text: 'Dalla barra degli indirizzi del browser' },
      { title: 'Incollalo in Yakala', text: 'Ctrl+V o trascina e rilascia' },
      { title: 'Scegli la qualità', text: 'Quella giusta è già selezionata' }
    ],
    cta: 'Installa l’estensione del browser',
    ctaHint: 'L’estensione mette un pulsante Scarica accanto ai video.',
    filtered: {
      active: 'Nessun download in corso.',
      completed: 'Ancora nessun download completato.',
      problems: 'Nessun problema. Tutto a posto!',
      video: 'Ancora nessun video scaricato.',
      audio: 'Ancora nessun audio scaricato.',
      file: 'Ancora nessun file scaricato.'
    },
    search: (q) => `Nessun risultato per “${q}”`,
    searchHint: 'Prova con un’altra parola o cambia il filtro.',
    showAll: 'Mostra tutti'
  },

  toast: {
    started: 'Download avviato',
    startedMany: (n) => `${plural(n, 'download', 'download')} in coda`,
    startedHint: 'Puoi seguirlo nell’elenco.',
    completed: 'Download completato',
    completedMissing: (n) => (n === 1 ? 'Scaricato, ma manca 1 pezzo' : `Scaricato, ma mancano ${num(n)} pezzi`),
    completedSomeMissing: (n) => (n === 1 ? 'Scaricati, ma 1 ha dei pezzi mancanti' : `Scaricati, ma ${num(n)} hanno dei pezzi mancanti`),
    clipboard: 'Negli appunti c’è il link di un video',
    download: 'Scarica',
    removed: (n) => (n === 1 ? 'Rimosso dall’elenco' : `${num(n)} elementi rimossi dall’elenco`),
    removedHint: 'I file restano sul disco.',
    deleted: (n) => (n === 1 ? 'File spostato nel Cestino' : `${num(n)} file spostati nel Cestino`),
    cleared: 'Download completati rimossi dall’elenco',
    fileMissing: 'File non trovato',
    fileMissingHint: 'Potrebbe essere stato spostato o eliminato.',
    linkCopied: 'Link copiato',
    actionFailed: 'Non ha funzionato',
    engineUpdated: 'Motore di download aggiornato',
    engineUpdateFailed: 'Aggiornamento del motore non riuscito',
    extensionConnected: 'Estensione del browser connessa',
    dismiss: 'Chiudi'
  },

  engineBanner: {
    checking: 'Controllo del motore di download…',
    installing: (component) => `Installazione di ${component}`,
    updating: (component) => `Aggiornamento di ${component}`,
    hint: 'I download potrebbero dover aspettare un momento.',
    error: 'Il motore di download non è pronto',
    retry: 'Riprova'
  },

  drop: {
    title: 'Rilascia qui, ci pensa Yakala',
    subtitle: 'Rilascia un link o un testo che ne contiene uno.'
  },

  add: {
    titleProbing: 'Ricerca del video',
    titleVideo: 'Pronto per il download',
    titlePlaylist: 'Playlist',
    titleFile: 'Scarica file',
    titleError: 'Impossibile scaricarlo',
    titleIdle: 'Aggiungi un link',
    microcopy: ['Ricerca del video…', 'Lettura delle qualità…', 'Abbinamento di audio e video…', 'Quasi pronto…'],
    fetch: 'Recupera info',
    live: 'Diretta',
    quality: 'Qualità',
    audioOnly: 'Solo audio',
    allFormats: 'Tutti i formati',
    hideFormats: 'Nascondi formati',
    recommended: 'Consigliato',
    recommendedTip: 'Qualità massima, flussi originali.',
    defaultBadge: 'Predefinito',
    defaultTip: 'La tua qualità predefinita, dalle Impostazioni.',
    compatible: 'Più compatibile',
    compatibleTip: 'Video H.264 + audio AAC in MP4: telefoni, TV, app di messaggistica, lettori e programmi di montaggio come DaVinci Resolve e Premiere lo aprono senza conversioni. Mai ricodificato.',
    editHint: (label) => `Telefoni, TV, app di messaggistica e programmi di montaggio aprono la versione ${label} · H.264 · AAC senza conversioni.`,
    editPick: 'Sceglila',
    editMakeDefault: 'Rendi predefinita',
    editDefaultSaved: 'Salvato: ora la versione più compatibile sarà sempre preselezionata.',
    fallbackCompat: 'Questo video non ha una versione “Più compatibile” (H.264 · AAC · MP4); è selezionata la qualità migliore.',
    fallbackOther: (label) => `La tua qualità predefinita (${label}) non è disponibile per questo video; è selezionata la qualità migliore.`,
    compatibleAudio: 'Funziona ovunque',
    hdr: 'HDR',
    converted: 'Convertito',
    convertedTip: 'Questa opzione converte l’audio in MP3, con una piccola perdita di qualità. Tutte le altre opzioni sono originali.',
    losslessNote: 'Ogni opzione è un flusso originale; niente viene ricodificato.',
    sizeUnknown: 'Dimensione sconosciuta',
    subtitles: 'Sottotitoli',
    embed: 'Incorpora nel video',
    autoCaption: 'auto',
    destination: 'Salva in',
    download: 'Scarica',
    summaryFormat: (id) => `Formato ${id}`,
    bestAudioMerged: 'con l’audio migliore',
    clip: {
      open: 'Scarica una parte',
      openTip: 'Scarica solo l’intervallo che vuoi, per esempio 1:20–⁠1:50.',
      closeTip: 'Disattiva la selezione: viene scaricato tutto il video.',
      start: 'Inizio',
      end: 'Fine',
      length: (t: string) => `Durata: ${t}`,
      chapter: 'Scegli un capitolo',
      noteVideo: 'Per non perdere qualità, il video può iniziare qualche secondo prima del momento che hai scelto.',
      noteAudio: 'L’audio inizia esattamente dove hai scelto.',
      noteWhole: (size: string) => `Su questo sito potrebbe essere necessario scaricare prima tutto il video${size ? ` (${size})` : ''}; poi la tua parte viene ritagliata.`,
      badTime: 'Scrivi il tempo nel formato 1:20 o 1:02:03.',
      badOrder: 'La fine deve venire dopo l’inizio.',
      tooLate: (d: string) => `Questo video dura ${d}.`
    },
    by: (name) => name,
    formats: {
      id: 'ID',
      resolution: 'Risoluzione',
      fps: 'FPS',
      codecs: 'Codec',
      size: 'Dimensione',
      protocol: 'Protocollo',
      note: 'Nota',
      audioOnly: 'solo audio',
      videoOnly: 'solo video',
      hint: 'Scegli una riga per scaricare esattamente quel formato. Ai formati solo video viene unito l’audio migliore.'
    },
    playlist: {
      count: (n) => plural(n, 'video', 'video'),
      onlyThis: 'Solo questo video',
      wholeList: (n) => `Tutta la playlist (${num(n)})`,
      selectAll: 'Seleziona tutti',
      selectNone: 'Deseleziona tutti',
      selectedOf: (a, b) => `${num(a)}/${num(b)} selezionati`,
      partial: (listed, total) => `Questa playlist ha ${num(total)} video; qui ne sono elencati ${num(listed)}.`,
      unavailable: 'Non disponibile',
      preset: 'Qualità',
      presets: { best: 'Migliore', compat: 'Più compatibile', h1080: '1080p', h720: '720p', audio: 'Audio', mp3: 'MP3' },
      presetMp3Tip: 'L’MP3 è convertito; tutto il resto è in qualità originale.',
      presetBestTip: 'La risoluzione più alta con i codec originali (possono essere AV1 o VP9).',
      presetCompatTip: 'H.264 · AAC (MP4): telefoni, TV, app di messaggistica, lettori e programmi di montaggio come DaVinci Resolve e Premiere lo aprono senza conversioni. I video senza questa versione vengono scaricati nella qualità migliore.',
      downloadN: (n) => `Scarica ${plural(n, 'video', 'video')}`,
      subfolder: (name) => `Salvati nella cartella “${name}”`
    },
    file: {
      name: 'Nome file',
      size: 'Dimensione',
      accelerated: (n) => `Accelerato con ${n} connessioni`,
      resumable: 'Ripresa supportata',
      notResumable: 'Ripresa non supportata',
      notResumableTip: 'Il server non permette di riprendere da dove si era interrotto: se lo sospendi, il download ricomincia dall’inizio.',
      invalidChars: 'Questi caratteri non si possono usare nei nomi di file: < > : " / \\ | ? *',
      emptyName: 'Scrivi un nome per il file.'
    },
    error: {
      tryAgain: 'Riprova',
      installExtension: 'Installa l’estensione',
      openInBrowser: 'Apri nel browser',
      sessionConnected: 'Apri il video nel browser e premi il pulsante Scarica che compare accanto. L’estensione usa la tua sessione in modo sicuro, solo per questo download.',
      sessionInstall: 'Installa l’estensione del browser: quando apri il video nel browser e premi Scarica, la tua sessione viene usata in modo sicuro, solo per questo download.',
      setProxy: 'Imposta un proxy',
      engineSettings: 'Impostazioni del motore',
      folderSettings: 'Cambia cartella'
    }
  },

  errors: {
    'blocked-type': { title: 'La connessione con le app di IA non salva questo tipo di file.', hint: 'Tramite un’app di IA si scaricano solo file video, audio, immagini e sottotitoli. Se ti serve questo file, incolla tu il link in Yakala.' },
    unsupported: { title: 'In questa pagina non è stato trovato nessun video da scaricare.', hint: 'Assicurati che il link porti al video stesso, oppure prova la pagina con l’estensione del browser.' },
    drm: { title: 'Questo video è protetto da DRM e non si può scaricare.', hint: 'Servizi come Netflix, Disney+ e Spotify criptano i loro contenuti. Yakala non aggira mai questa protezione.' },
    'no-parts': { title: 'Questo video si può scaricare solo per intero.', hint: 'Il sito non lo fornisce a pezzi e il video è grande. Incolla di nuovo il link e scaricalo tutto, oppure scegli una qualità più bassa.' },
    'login-required': { title: 'Per questo video devi aver effettuato l’accesso.', hint: 'Scaricalo con l’estensione del browser: usa la sessione del tuo browser in modo sicuro, solo per questo download.' },
    private: { title: 'Questo video è privato o è stato rimosso.', hint: 'Possono guardarlo solo le persone autorizzate dal proprietario. Se hai accesso, scaricalo con l’estensione del browser.' },
    'age-restricted': { title: 'Questo video è soggetto a limiti di età.', hint: 'Accedi nel browser e scaricalo con l’estensione; la tua sessione conferma la tua età.' },
    'geo-blocked': { title: 'Questo video non è disponibile nel tuo Paese.', hint: 'Puoi impostare un proxy in Impostazioni › Download.' },
    'not-found': { title: 'Video non trovato.', hint: 'Potrebbe essere stato eliminato, oppure il link è sbagliato.' },
    'rate-limited': { title: 'Il sito dice di ricevere troppe richieste.', hint: 'Aspetta qualche minuto e riprova, oppure scaricalo con l’estensione del browser usando la tua sessione.' },
    network: { title: 'Impossibile connettersi.', hint: 'Controlla la connessione a Internet. Se funziona, il problema potrebbe essere del sito; riprova più tardi.' },
    'pieces-refused': { title: 'Il sito non ha fornito tutto il video.', hint: 'Riprova più tardi; il download riprende da dove si era fermato. Se non basta, incolla di nuovo il link e scegli un’altra qualità, oppure usa l’estensione del browser.' },
    live: { title: 'Questa diretta non si può scaricare adesso.', hint: 'Prova a scaricare la registrazione quando la diretta è finita.' },
    'disk-full': { title: 'Il disco è pieno.', hint: 'Libera un po’ di spazio o scegli un’altra cartella nelle Impostazioni.' },
    permission: { title: 'Impossibile salvare in questa cartella.', hint: 'Se il file è aperto in un altro programma, chiudilo lì e riprova. Altrimenti scegli un’altra cartella di download nelle Impostazioni.' },
    'engine-missing': { title: 'Il motore di download non è pronto.', hint: 'Prova ad aggiornarlo in Impostazioni › Motore.' },
    'invalid-url': { title: 'Non sembra un link.', hint: 'Incolla un indirizzo che inizia con https://.' },
    'link-expired': { title: 'Questo link non funziona più.', hint: 'Alcuni siti creano link che funzionano solo per poco tempo o solo mentre hai effettuato l’accesso. Apri nel browser la pagina da cui l’hai preso e avvia il download da lì.' },
    'browser-check': { title: 'Il sito vuole prima verificare il tuo browser.', hint: 'Apri la pagina nel browser, supera il controllo “Non sono un robot” e avvia il download da lì. Yakala non può superare quel controllo.' },
    'not-a-file': { title: 'Questo link ha restituito una pagina web invece del file.', hint: 'Il link potrebbe essere scaduto, o il sito potrebbe chiederti di accedere. Apri la pagina nel browser e prova a scaricarlo da lì.' },
    paused: { title: 'In pausa.', hint: '' },
    canceled: { title: 'Annullato.', hint: '' },
    unknown: { title: 'Si è verificato un problema imprevisto.', hint: 'Riprova; se continua a succedere, guarda i Dettagli.' }
  },

  details: {
    title: 'Dettagli dell’errore',
    code: 'Codice',
    message: 'Messaggio tecnico',
    log: 'Dettagli',
    noDetail: 'Nessun altro dettaglio.',
    copyAll: 'Copia tutto'
  },

  confirm: {
    deleteTitle: (n) => (n === 1 ? 'Eliminare anche il file?' : `Eliminare anche i ${num(n)} file?`),
    deleteText: (name) => `“${name}” verrà spostato nel Cestino e rimosso dall’elenco.`,
    deleteTextMany: (n) => `${num(n)} file verranno spostati nel Cestino e rimossi dall’elenco.`,
    deleteConfirm: 'Elimina',
    removeActiveTitle: (n) => (n === 1 ? 'Annullare questo download?' : `Annullare ${num(n)} download?`),
    removeActiveText: 'I download in corso verranno interrotti e rimossi dall’elenco. I dati parziali verranno eliminati.',
    removeActiveConfirm: 'Annulla e rimuovi'
  },

  settings: {
    title: 'Impostazioni',
    saved: 'Salvato',
    sections: {
      general: 'Generali',
      connections: 'Connessioni',
      downloads: 'Download',
      subtitles: 'Sottotitoli',
      files: 'File',
      app: 'App',
      engine: 'Motore',
      about: 'Informazioni'
    },
    general: {
      language: 'Lingua',
      languageHint: 'La lingua dell’interfaccia.',
      theme: 'Tema',
      themeHint: '“Sistema” segue il tema chiaro o scuro di Windows.',
      themeSystem: 'Sistema',
      themeDark: 'Scuro',
      themeLight: 'Chiaro',
      folder: 'Cartella di download',
      folderHint: 'I nuovi download vengono salvati qui.',
      folderNotSet: 'Non ancora scelta',
      openFolder: 'Apri cartella',
      defaultQuality: 'Qualità predefinita',
      defaultQualityHint: 'Preselezionata nella finestra di download e usata dal pulsante Scarica del browser.',
      qualities: {
        ask: 'Chiedi ogni volta',
        best: 'Qualità migliore (originale)',
        'compat-best': 'Più compatibile (H.264 · AAC · MP4)',
        h2160: '4K (2160p)',
        h1440: '1440p',
        h1080: '1080p',
        h720: '720p',
        h480: '480p',
        audio: 'Solo audio (originale)',
        'audio-mp3': 'MP3 (convertito)'
      },
      container: 'Contenitore',
      containerAuto: 'Automatico',
      containerHints: {
        auto: 'Qualità migliore. Salvato come MP4 quando i codec lo permettono, altrimenti MKV. Mai ricodificato.',
        mp4: 'Preferisce i flussi adatti all’MP4 (H.264, H.265 o AV1 + AAC); mai ricodificato. Per file che si aprono ovunque, la scelta più sicura è la qualità predefinita “Più compatibile”.',
        mkv: 'Sempre MKV. Può contenere qualsiasi codec; lettori come VLC lo aprono senza problemi. Per telefoni, TV, app di messaggistica e programmi di montaggio, l’MP4 (H.264 · AAC) è la scelta più sicura.'
      }
    },
    connections: {
      extension: 'Estensione del browser',
      extensionHint: 'Mette un pulsante Scarica accanto ai video nel tuo browser.',
      extensionConnected: (browser) => (browser ? `Connessa: ${browser}` : 'Connessa'),
      extensionInstall: 'Installa l’estensione',
      ai: 'App di IA',
      aiChecking: 'Controllo…',
      aiHint: 'Le tue app di IA possono scaricare video con Yakala: basta dire “scarica questo video”.',
      aiNone: 'Su questo computer non è stata trovata nessuna app di IA da connettere con un clic. Puoi connettere la tua a mano con le impostazioni qui sotto.',
      aiUnavailable: 'Disponibile solo nella versione installata.',
      aiApps: {
        'claude-code': 'Claude Code',
        'claude-desktop': 'Claude Desktop',
        codex: 'ChatGPT e Codex',
        cursor: 'Cursor',
        vscode: 'VS Code (GitHub Copilot)',
        gemini: 'Gemini CLI',
        'copilot-cli': 'GitHub Copilot CLI',
        lmstudio: 'LM Studio',
        windsurf: 'Windsurf / Devin'
      },
      aiStates: {
        connected: 'Connessa',
        restart: 'Connessa · riavvia l’app',
        'not-connected': 'Non connessa',
        'other-install': 'Connessa a un’altra installazione di Yakala',
        unreadable: 'Impossibile leggere il suo file di impostazioni',
        'no-cli': 'Il suo programma non è stato trovato'
      },
      aiIncomplete: 'Incompleta · riconnetti',
      aiAfter: {
        'claude-code': 'Le sessioni di Claude Code che apri da ora in poi possono usare Yakala; quelle già aperte lo vedono dopo un riavvio.',
        'claude-desktop': 'Gli strumenti di Yakala saranno pronti la prossima volta che apri Claude.',
        codex: 'Riavvia l’app ChatGPT o Codex e Yakala comparirà; nella Codex CLI, avvia una nuova sessione.',
        cursor: 'Se Cursor è aperto, chiudilo e riaprilo; Yakala compare nella sezione MCP delle sue impostazioni.',
        vscode: 'Si avvia con il tuo prossimo messaggio nella chat di Copilot; VS Code potrebbe chiederti una volta di considerarlo attendibile.',
        gemini: 'Avvia una nuova sessione di Gemini CLI, oppure scrivi /mcp reload in una già aperta.',
        'copilot-cli': 'Avvia una nuova sessione di Copilot CLI.',
        lmstudio: 'LM Studio carica l’impostazione da solo e chiede conferma prima di usare gli strumenti di Yakala.',
        windsurf: 'Aggiorna l’elenco MCP dell’app, oppure riaprila.'
      },
      aiNoCli: 'Il programma di Claude Code non è stato trovato. Se è installato, puoi copiare il comando ed eseguirlo in un terminale.',
      aiUnreadable: 'Il suo file di impostazioni non si può leggere, quindi Yakala non lo tocca. Puoi usare la configurazione manuale qui sotto.',
      aiConnect: 'Connetti',
      aiReconnect: 'Riconnetti',
      aiConnecting: 'Connessione…',
      aiDisconnect: 'Rimuovi connessione',
      aiDisconnecting: 'Rimozione…',
      aiCopy: 'Copia comando',
      aiManualButton: 'Configura a mano',
      aiReplaces: 'Il comando rimuove prima la vecchia connessione, poi connette questa installazione.',
      aiConnected: (app) => `Connesso a ${app}`,
      aiDisconnected: (app) => `Connessione a ${app} rimossa`,
      aiConnectFailed: (app) => `Impossibile connettere ${app}`,
      aiDisconnectFailed: (app) => `Impossibile rimuovere la connessione a ${app}`,
      aiFailures: {
        unavailable: 'Disponibile solo nella versione installata.',
        'not-found': 'L’app non è più su questo computer.',
        'no-cli': 'Claude Code non è stato trovato su questo computer.',
        'unsafe-path': 'Un carattere speciale nel nome di una cartella impedisce di avviare da qui il programma dell’app. Puoi copiare il comando ed eseguirlo in un terminale.',
        'start-failed': 'Impossibile avviare il programma dell’app.',
        timeout: 'Il programma dell’app non ha risposto in tempo.',
        'cli-failed': 'Il programma dell’app ha segnalato un errore.',
        'not-applied': 'Il programma ha detto di aver finito, ma la registrazione non è cambiata.',
        unreadable: 'Il suo file di impostazioni non si può leggere o modificare in sicurezza; non è stato scritto nulla. Puoi usare la configurazione manuale.',
        'write-failed': 'Impossibile salvare il suo file di impostazioni.',
        'app-running': 'Mentre Claude è aperto, riscrive da solo le sue impostazioni. Prima chiudi del tutto Claude dalla sua icona nell’area di notifica, poi riprova.',
        'foreign-entry': 'Questa voce appartiene a un’altra installazione di Yakala.'
      },
      aiForeign: 'Questa voce avvia un’altra installazione di Yakala. Rimuoverla comunque?',
      aiForeignConfirm: 'Rimuovi comunque',
      aiForeignCancel: 'Annulla',
      manual: {
        title: 'Un’app che non è nell’elenco',
        intro: 'Qualsiasi app di IA che può avviare programmi su questo computer si connette con queste impostazioni: aggiungile alle impostazioni MCP dell’app, poi riavvia l’app.',
        json: 'Impostazione MCP (JSON)',
        toml: 'ChatGPT desktop e Codex (config.toml)',
        fields: 'Campo per campo',
        command: 'Comando',
        argument: 'Argomento',
        env: 'Variabile d’ambiente',
        copy: 'Copia',
        others: 'Altre app',
        apps: [
          'JetBrains AI Assistant: incolla il JSON in Settings › Tools › AI Assistant › Model Context Protocol (MCP), oppure prendilo da Claude Desktop con “Import from Claude”.',
          'Visual Studio: in %USERPROFILE%\\.mcp.json scrivi "servers" invece di "mcpServers" e aggiungi "type": "stdio" alla voce.',
          'Cline: aggiungi la voce del JSON al file che si apre con MCP Servers › Configure › Configure MCP Servers.',
          'Antigravity: aggiungi il JSON a %USERPROFILE%\\.gemini\\config\\mcp_config.json.',
          'Qwen Code: aggiungi il JSON a %USERPROFILE%\\.qwen\\settings.json.',
          'opencode e Kilo: il formato è diverso; il comando e l’argomento vanno in un’unica lista ("command": [comando, argomento]) e la variabile d’ambiente va in "environment".',
          'Warp: incolla il JSON in Settings › Agents › MCP servers › + Add.',
          'AnythingLLM: aggiungi il JSON a %APPDATA%\\anythingllm-desktop\\storage\\plugins\\anythingllm_mcp_servers.json, poi aggiorna la pagina Agent Skills.'
        ],
        web: 'ChatGPT e Gemini sul web e l’app Microsoft Copilot non possono avviare programmi su questo computer; l’app desktop di ChatGPT sì, tramite le sue impostazioni di Codex.'
      },
      apiPort: 'Porta dell’estensione',
      apiPortHint: 'L’estensione del browser raggiunge Yakala tramite questa porta locale.'
    },
    downloads: {
      concurrent: 'Download simultanei',
      concurrentHint: 'Quanti download vengono eseguiti contemporaneamente.',
      connections: 'Connessioni',
      connectionsHint: 'Connessioni parallele per i file e i frammenti HLS/DASH. Quasi sempre 8 è l’ideale.',
      speedLimit: 'Limite di velocità',
      speedLimitHint: 'Rallenta i download se condividi la connessione.',
      unlimited: 'Senza limite',
      custom: 'Altro',
      customUnit: 'MB/s',
      customAria: 'Limite di velocità personalizzato (MB/s)',
      proxy: 'Proxy',
      proxyHint: 'Lascia vuoto se non ti serve. Un indirizzo http, https, socks4 o socks5.',
      proxyPlaceholder: 'http://127.0.0.1:8080',
      proxyInvalid: 'Indirizzo proxy non valido. Esempio: socks5://127.0.0.1:1080'
    },
    subtitles: {
      enabled: 'Scarica i sottotitoli',
      enabledHint: 'Quando ci sono, vengono scaricati i sottotitoli nelle lingue selezionate.',
      langs: 'Lingue',
      langsHint: 'Queste lingue sono preselezionate nella finestra di download.',
      embed: 'Incorpora nel video',
      embedHint: 'I sottotitoli vanno dentro il file video (senza perdite). Se è disattivato, vengono salvati come .srt accanto al video.',
      auto: 'Sottotitoli automatici',
      autoHint: 'Usa i sottotitoli generati automaticamente quando non ce ne sono di fatti a mano.',
      addLang: 'Aggiungi un codice lingua (es. pt-BR)'
    },
    files: {
      embedThumbnail: 'Incorpora l’immagine di copertina',
      embedThumbnailHint: 'La miniatura del video viene salvata dentro i file audio e i video MKV. Nei video MP4 no: lì i programmi di montaggio potrebbero mostrarla come una traccia video in più.',
      embedMetadata: 'Aggiungi metadati',
      embedMetadataHint: 'Titolo, canale, data e descrizione vengono scritti nel file.',
      embedChapters: 'Aggiungi capitoli',
      embedChaptersHint: 'I marcatori dei capitoli del video vengono mantenuti.',
      playlistSubfolder: 'Cartella per le playlist',
      playlistSubfolderHint: 'I video di una playlist vengono salvati in una cartella con il nome della playlist.'
    },
    app: {
      clipboardWatch: 'Monitora gli appunti',
      clipboardWatchHint: 'Quando copi il link di un video, Yakala mostra un piccolo suggerimento.',
      notify: 'Notifiche',
      notifyHint: 'Mostra una notifica di Windows quando un download finisce.',
      closeToTray: 'Alla chiusura, riduci nell’area di notifica',
      closeToTrayHint: 'Quando chiudi la finestra, i download continuano in background.',
      launchAtStartup: 'Avvia con Windows',
      launchAtStartupHint: 'All’avvio del computer, Yakala aspetta nell’area di notifica.'
    },
    engine: {
      title: 'Motore di download',
      states: {
        checking: 'Controllo',
        installing: 'Installazione',
        updating: 'Aggiornamento',
        ready: 'Pronto',
        error: 'Richiede attenzione'
      },
      components: {
        'yt-dlp': 'Supporto dei siti e download',
        ffmpeg: 'Unione senza perdite',
        ffprobe: 'Informazioni sui media',
        deno: 'JavaScript per YouTube'
      },
      sources: { bundled: 'Incluso', downloaded: 'Scaricato', system: 'Installato nel sistema' },
      missing: 'Mancante',
      nodeFallback: (source) => (source === 'electron' ? 'Di riserva: il Node integrato di Yakala' : 'Di riserva: il Node del sistema'),
      updateNow: 'Aggiorna ora',
      updating: 'Aggiornamento…',
      lastCheck: (rel) => `Ultimo controllo: ${rel}`,
      neverChecked: 'Non ancora controllato',
      lastCheckFailed: (rel) => `L’ultimo tentativo non è riuscito; verrà ripetuto (${rel})`,
      autoUpdate: 'Aggiorna automaticamente',
      autoUpdateHint: 'I siti cambiano spesso: con yt-dlp aggiornato i download continuano a funzionare.',
      channel: 'Canale di aggiornamento',
      channelHint: 'Nightly porta subito le correzioni più recenti e a volte può dare problemi.',
      stable: 'Stabile',
      nightly: 'Nightly'
    },
    about: {
      version: (v) => `Versione ${v}`,
      tagline: 'Scarica ciò che vuoi dal web: file veloci, video nella qualità originale.',
      credits: 'Ringraziamenti',
      creditsText: 'Yakala funziona grazie a questi splendidi progetti open source:',
      creditItems: {
        ytdlp: 'Supporto dei siti e download',
        ffmpeg: 'Unione senza perdite',
        deno: 'Ambiente di esecuzione JavaScript',
        electron: 'Base dell’app desktop'
      },
      license: 'Licenza',
      licenseText:
        'Yakala è software libero: puoi ridistribuirlo e/o modificarlo secondo i termini della GNU General Public License pubblicata dalla Free Software Foundation, nella versione 3 della licenza o (a tua scelta) in qualsiasi versione successiva. È distribuito SENZA ALCUNA GARANZIA; per i dettagli vedi il testo della licenza.',
      licenseFile: 'Testo della licenza',
      thirdPartyLicenses: 'Licenze di terze parti',
      sourceCode: 'Codice sorgente',
      licensesMissing: 'I file delle licenze non sono stati trovati',
      privacy: 'Privacy',
      privacyText:
        'La sessione del tuo browser (cookie) viene usata solo per il download che hai chiesto e non viene mai conservata: Yakala non la salva e non la scrive nel registro. Mentre la pagina viene letta e il video si scarica, si trova in un file temporaneo che viene eliminato appena quel passaggio finisce. Perché il download possa partire subito, i dati del video letti dalla pagina (titolo, qualità, link di download) restano nella cartella temporanea al massimo per un’ora, mentre Yakala è aperto; il file che li contiene non ha cookie. Tutti questi file vengono eliminati quando Yakala si chiude o durante lo spegnimento di Windows. Se Yakala non ha potuto farlo, per esempio perché Windows lo ha chiuso senza aspettare o perché è mancata la corrente, li elimina al successivo avvio.',
      shortcuts: 'Scorciatoie da tastiera'
    }
  },

  update: updateIt,

  shortcuts: {
    paste: 'Incolla un link e catturalo',
    settings: 'Impostazioni',
    search: 'Cerca nell’elenco',
    selectAll: 'Seleziona tutto',
    pauseResume: 'Sospendi / riprendi',
    remove: 'Rimuovi dall’elenco',
    open: 'Apri file',
    menu: 'Menu delle azioni',
    escape: 'Annulla selezione / chiudi'
  },

  extension: {
    title: 'Estensione del browser',
    heroTitle: 'Un pulsante “Scarica” accanto ai video',
    heroText: 'Con l’estensione installata, accanto ai video che guardi compare un discreto pulsante Scarica; puoi trascinarlo dove vuoi. Con un clic li mandi a Yakala nella loro qualità originale.',
    notConnected: 'Non ancora connessa',
    waiting: 'In attesa dell’estensione…',
    connected: 'Estensione connessa',
    connectedDetail: (parts) => parts,
    lastSeen: (rel) => `ultimo contatto: ${rel}`,
    stepLabel: (n) => `Passaggio ${n}`,
    step1: 'Apri la pagina delle estensioni',
    step1Text:
      'Fai clic sul browser che usi. Yakala lo apre in una nuova finestra e copia l’indirizzo della sua pagina delle estensioni. Nella nuova finestra, fai clic sulla barra degli indirizzi, incolla con Ctrl+V e premi Invio.',
    noBrowsers: 'Nessun browser trovato. Apri tu la pagina delle estensioni del tuo browser: in Chrome e nella maggior parte dei browser basati su Chrome basta scrivere chrome://extensions nella barra degli indirizzi.',
    defaultBrowser: 'Predefinito',
    pasteTitle: (browser) => `${browser} si apre in una nuova finestra`,
    pasteSteps: 'Fai clic sulla barra degli indirizzi, incolla con “Ctrl+V” e premi “Invio”. Si apre la pagina delle estensioni.',
    typeTitle: (browser) => `Indirizzo per ${browser}`,
    typeStepsOpen: 'Scrivi questo indirizzo nella barra degli indirizzi, oppure copialo con “Copia indirizzo” e incollalo, poi premi “Invio”.',
    typeStepsManual: 'Apri tu il browser, scrivi o incolla questo indirizzo nella barra degli indirizzi e premi “Invio”.',
    pasteWhy: 'I browser non permettono ad altri programmi di aprire questa pagina, quindi l’indirizzo devi incollarlo tu.',
    copyAddress: 'Copia indirizzo',
    step2: 'Attiva la “Modalità sviluppatore”',
    step2Text: 'In alto a destra in Chrome e Brave; in fondo al menu a sinistra in Edge. Ti permette di caricare un’estensione dal tuo computer.',
    step2TextRight: 'In alto a destra nella pagina delle estensioni. Ti permette di caricare un’estensione dal tuo computer.',
    step2TextEdge: 'In fondo al menu a sinistra. Ti permette di caricare un’estensione dal tuo computer.',
    developerMode: 'Modalità sviluppatore',
    step3: (button) => `Scegli la cartella qui sotto con “${button}”`,
    step3Text: (button) =>
      `Prima premi “Copia percorso” qui sotto. Poi premi “${button}” nel browser, incolla il percorso nella casella “Cartella” in basso nella finestra che si apre (Ctrl+V) e premi “Selezione cartella”.`,
    step3Drag: 'Oppure premi “Mostra cartella” e trascina la cartella “extension” selezionata sulla pagina delle estensioni.',
    // Chrome's and Edge's Italian labels differ, so the guide shows these notes when it is not sure which one is used.
    step3EdgeNote: 'In Edge, “Carica estensione non pacchettizzata” si chiama “Carica decompressa”.',
    step3ChromeNote: 'In Chrome e Brave, “Carica decompressa” si chiama “Carica estensione non pacchettizzata”.',
    loadUnpacked: 'Carica estensione non pacchettizzata',
    loadUnpackedEdge: 'Carica decompressa',
    showFolder: 'Mostra cartella',
    copyPath: 'Copia percorso',
    successTitle: 'Ottimo! L’estensione è connessa.',
    successText: 'Passa il mouse su un video nel browser e vedrai il pulsante Scarica.',
    backToDownloads: 'Torna ai download',
    anotherBrowser: 'Configura un altro browser',
    privacy:
      'L’estensione comunica con Yakala solo per i download che avvii tu e per tenersi aggiornata. La tua sessione (cookie) viene usata solo per quel download e non viene mai conservata; il file temporaneo in cui si trova mentre la pagina viene letta e il video si scarica viene eliminato appena quel passaggio finisce. Dopo un imprevisto come un’interruzione di corrente, Yakala elimina quel file al successivo avvio.',
    openFailed: 'Impossibile aprire il browser. Aprilo tu e incolla l’indirizzo nella sua barra degli indirizzi.',
    step3LabelNote: 'In questo browser il pulsante potrebbe chiamarsi in modo un po’ diverso: è il pulsante “Carica …” che compare in alto quando la “Modalità sviluppatore” è attiva.',
    yandexNote:
      'Yandex Browser disattiva a ogni riavvio le estensioni che non vengono dal Chrome Web Store o dai componenti aggiuntivi di Opera. Dovresti quindi riattivare l’estensione nella pagina delle estensioni; se non vuoi farlo, usa un altro browser come Chrome, Edge o Opera.',
    firefox: {
      comingTitle: 'La versione per Firefox arriverà presto',
      comingText: (browsers) => `L’estensione Yakala per ${browsers} è in arrivo. Nel frattempo, usa un browser come Chrome, Edge, Brave o Opera.`,
      step1: (browser) => `Aggiungi l’estensione a ${browser}`,
      step1Text: (browser) => `Fai clic su ${browser} qui sotto. Yakala apre il file dell’estensione in ${browser}.`,
      openingTitle: (browser) => `${browser} si sta aprendo`,
      openingText: (browser) =>
        `${browser} chiede se aggiungere l’estensione. Se non lo fa, premi “Mostra file” e trascina il file selezionato su una finestra di ${browser}.`,
      failedText: (browser) => `Impossibile aprire ${browser}. Premi “Mostra file” e trascina il file selezionato su una finestra di ${browser}.`,
      showFile: 'Mostra file',
      step2: (browser) => `Fai clic su “Aggiungi” in ${browser}`,
      step2Text: (browser) =>
        `${browser} mostra quali autorizzazioni chiede Yakala e se aggiungere l’estensione. Puoi anche lasciarla funzionare nelle finestre anonime e fissare il suo pulsante nella barra degli strumenti.`,
      step3: 'Conferma la connessione',
      step3Text: (browser) =>
        `Fai clic sull’icona di Yakala nella barra degli strumenti di ${browser} e premi “Connetti”. L’estensione mostra un breve codice, e Yakala mostra lo stesso codice e ti chiede di confermare. Se i codici corrispondono, premi “Connetti”.`
    },
    pairing: {
      title: (browser) => (browser ? `L’estensione Yakala in ${browser} vuole connettersi` : 'L’estensione Yakala di un browser vuole connettersi'),
      codeLabel: 'Codice nel browser:',
      text: 'Se questo codice è quello che mostra l’estensione Yakala nel tuo browser, premi “Connetti”. Se non hai avviato tu la richiesta, o se i codici sono diversi, premi “Rifiuta”.',
      allow: 'Connetti',
      deny: 'Rifiuta',
      expiresIn: (time) => `Scade tra ${time}`,
      connected: (browser) => `${browser} connesso`,
      denied: 'Richiesta di connessione rifiutata',
      expired: 'La richiesta di connessione è scaduta',
      failed: 'Impossibile rispondere alla richiesta di connessione'
    },
    paired: {
      title: 'Browser associati',
      hint: 'I browser come Firefox si connettono a Yakala dopo che li hai approvati. Se rimuovi la connessione, l’estensione in quel browser chiederà di nuovo l’approvazione.',
      unpair: 'Rimuovi connessione',
      unpaired: (browser) => `${browser} disconnesso`,
      unpairFailed: 'Impossibile rimuovere la connessione',
      unknownBrowser: 'Estensione del browser'
    }
  },

  onboarding: {
    stepOf: (i, n) => `Passaggio ${i} di ${n}`,
    welcomeTitle: 'Ti diamo il benvenuto in Yakala',
    welcomeText: 'Scarica ciò che vuoi dal web con un clic: file veloci, video nella qualità originale.',
    features: [
      { title: 'Qualità originale', text: 'Nessuna ricodifica, nessuna perdita.' },
      { title: 'Un clic', text: 'Incolla il link; la qualità giusta è già scelta.' },
      { title: 'Ovunque', text: 'Centinaia di siti, da YouTube a Instagram.' }
    ],
    folderTitle: 'Dove vuoi salvare i download?',
    folderText: 'Puoi cambiarlo quando vuoi nelle Impostazioni.',
    useTitle: 'Cosa conta di più per te?',
    useWatch: 'Qualità massima',
    useEdit: 'Funziona ovunque',
    useWatchHint: 'Flussi originali, risoluzione massima. Il codec può essere AV1 o VP9, che alcuni telefoni, TV e programmi non riescono ad aprire.',
    useEditHint: 'H.264 · AAC in MP4: telefoni, TV, app di messaggistica e programmi di montaggio come DaVinci Resolve lo aprono senza conversioni. Su YouTube di solito fino a 1080p.',
    extTitle: 'Installa l’estensione del browser',
    extText: 'L’estensione mette un pulsante Scarica accanto ai video. La configurazione richiede un minuto.',
    install: 'Installa l’estensione',
    later: 'Salta per ora',
    doneTitle: 'È tutto pronto!',
    doneText: 'Copia il link di un video e premi Ctrl+V in Yakala. Al resto pensiamo noi.',
    start: 'Iniziamo',
    finish: 'Inizia a catturare'
  },

  crash: {
    title: 'Qualcosa è andato storto',
    text: 'L’interfaccia ha incontrato un errore imprevisto. I tuoi download continuano in background.',
    reload: 'Ricarica l’interfaccia'
  }
}
