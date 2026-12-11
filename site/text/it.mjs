/** Every word of the Italian page: the same shape as tr.mjs, which is the original. */
export default {
  lang: 'it',
  name: 'Italiano',
  locale: 'it_IT',
  meta: {
    title: 'Yakala: scarica video su Windows, gratis e open source',
    description:
      'Incolla un link e salva il video sul tuo PC Windows nella qualità originale. Funziona su YouTube, Instagram, X, TikTok e molti altri siti. Senza pubblicità.',
    ogTitle: 'Yakala: vedi un video, catturalo',
    ogDescription: 'Scarica video su Windows, gratis e open source. Funziona con un link, con un pulsante nel browser o tramite la tua app di IA.',
    ogAlt: 'La finestra di Yakala con video di esempio che si scaricano nella qualità originale',
    card: 'Un programma gratuito e open source per scaricare video su Windows'
  },
  skip: 'Vai al contenuto',
  nav: { label: 'Pagina', demo: 'Demo interattiva', ai: 'App di IA', safe: 'È sicuro?', source: 'GitHub', languages: 'Lingua' },
  hero: {
    line1: 'Vedi un video,',
    line2: 'catturalo',
    lead: 'Incolla un link, oppure premi Scarica accanto a un video nel browser. Yakala (in turco “catturalo”) salva il video sul tuo PC Windows nella qualità originale offerta dal sito.',
    facts: ['Gratis', 'Senza pubblicità', 'Senza account', 'Open source'],
    demo: 'Provalo senza installarlo'
  },
  get: {
    title: 'Yakala {version}',
    system: 'Windows 10 e 11, 64 bit',
    size: '{size} MB',
    from: 'Da GitHub',
    button: 'Scarica',
    started: 'Il browser lo sta scaricando. Quando ha finito:',
    steps: [
      'Se il browser avvisa che il file non viene comunemente scaricato, tienilo. In Chrome premi **Scarica file sospetto**. In Edge apri il menu **…** accanto al file e scegli **Mantieni**, poi premi **Mostra altro** e **Conserva comunque**.',
      'Apri il file. Nella finestra “PC protetto da Windows” premi prima **Ulteriori informazioni**, poi **Esegui comunque**.',
      'Il programma di installazione non chiede nient’altro, finisce da solo e apre Yakala.'
    ],
    why: 'Perché compare un avviso?',
    elsewhere: 'Yakala è un programma per Windows. Inviati il link di questa pagina e aprila sul tuo PC.',
    send: 'Invia il link',
    copied: 'Link copiato',
    anyway: 'Scarica comunque il file'
  },
  window: {
    alt: 'La finestra principale di Yakala con un elenco di download di esempio: uno è in corso, uno viene unito, uno è in pausa, gli altri sono finiti',
    caption: 'La vera finestra di Yakala, con video di esempio.',
    try: 'Prova qui',
    frame: 'Demo interattiva di Yakala'
  },
  ways: {
    title: 'Tre modi per catturare un video',
    paste: {
      title: 'Incolla un link',
      text: 'Copia un link e premi **Ctrl+V** in Yakala. La qualità che preferisci è già selezionata, e Invio avvia il download. Prima di iniziare vedi la risoluzione, il tipo di file e la dimensione.',
      alt: 'Breve video: si incolla un link, si sceglie la qualità “Più compatibile”, il download parte e finisce',
      note: 'In questo video il download è mostrato a velocità accelerata.',
      stop: 'Ferma il video',
      play: 'Riproduci il video'
    },
    browser: {
      title: 'Premi Scarica nel browser',
      text: 'L’estensione mette un pulsante **Scarica** accanto al video. Scegli la qualità senza lasciare la pagina. Puoi trascinare il pulsante dove vuoi.',
      note: 'L’estensione arriva con Yakala, non da uno store. La configuri una volta, in pochi passaggi che Yakala ti mostra. Funziona in Chrome, Edge, Brave, Opera e Vivaldi. La versione per Firefox arriverà presto.',
      alt: 'Il pulsante Scarica sopra un video in una pagina web, con l’elenco delle qualità aperto'
    }
  },
  ai: {
    title: 'Chiedi alla tua app di IA di scaricarlo',
    lead: 'Yakala può connettersi all’app di IA sul tuo computer. Premi **Connetti** in Yakala una volta, poi basta chiedere un video nella chat.',
    you: 'Tu',
    app: 'La tua app di IA',
    ask: 'Scarica questo video con Yakala in D:\\Video: youtube.com/watch?v=…',
    row: { title: 'In barca a vela nell’Egeo, primo giorno', meta: ['YouTube', '1080p60', 'H.264 · AAC', 'MP4'], lossless: 'Senza perdite', done: 'Completato · 742 MB' },
    answer: 'Fatto. Il file è qui:',
    path: 'D:\\Video\\In barca a vela nell’Egeo, primo giorno.mp4',
    points: [
      ['Sa dove si trova il file.', 'La tua app riceve il percorso completo e può usare il file nel passaggio successivo.'],
      ['Riceve la versione più compatibile.', 'Se non chiedi un’altra qualità, ottieni un MP4 con H.264 e AAC.'],
      ['Ha limiti chiari.', 'In questo modo si salvano solo file video, audio, immagini e sottotitoli. Niente programmi, e niente viene scritto nella cartella da cui Windows avvia i programmi.']
    ],
    appsTitle: 'Si connettono con un clic',
    apps: ['Claude Code', 'Claude Desktop', 'ChatGPT desktop e Codex', 'Cursor', 'VS Code (GitHub Copilot)', 'Gemini CLI', 'GitHub Copilot CLI', 'LM Studio', 'Windsurf / Devin'],
    appsNote: 'Per le altre app che possono aggiungere server MCP, Yakala mostra impostazioni pronte da incollare. L’app deve essere installata sul tuo computer, perché le versioni web non possono avviare programmi lì.',
    developers: 'Per gli sviluppatori: Yakala include un server MCP locale. Ha tre strumenti: **download**, **info** e **status**. [Dettagli nel README, in inglese]({repo}/blob/main/README.en.md#ai-apps-mcp).'
  },
  quality: {
    title: 'Che cosa vuol dire “senza perdite”?',
    text: 'Di solito i siti tengono un video in due parti, immagine e audio. Yakala le scarica entrambe così come sono e le unisce in un unico file. L’immagine non viene mai ricompressa.',
    stages: [
      ['Download del video (1/2)', 'AV1 · 4K60'],
      ['Download dell’audio (2/2)', 'Opus'],
      ['Unione (senza perdite)', 'MKV']
    ],
    options: [
      { name: 'Migliore', chips: ['4K', 'AV1', 'MKV'], text: 'La risoluzione più alta che offre il sito. Per il tuo archivio e per guardare i video sul computer.' },
      {
        name: 'Più compatibile',
        chips: ['1080p', 'H.264', 'MP4'],
        text: 'Telefoni, TV, app di messaggistica e programmi di montaggio (come DaVinci Resolve e Premiere) lo aprono senza conversioni. Di solito YouTube lo offre fino a 1080p.'
      },
      { name: 'Solo audio', chips: ['Opus', 'M4A', 'MP3'], text: 'L’audio originale, così com’è. L’MP3 è convertito: è l’unica scelta con perdita, e lo dice.' }
    ]
  },
  limits: {
    title: 'Cosa non può fare',
    items: [
      ['Funziona solo su Windows', 'Windows 10 e 11, 64 bit. Non per telefoni, Mac o Linux.'],
      ['Non scarica contenuti con DRM', 'Gran parte degli abbonamenti a film, serie e musica è protetta. Yakala non aggira la protezione, e te lo dice.'],
      ['Non registra le dirette', 'Prova a scaricare la registrazione quando la diretta è finita.'],
      ['I video che richiedono l’accesso hanno bisogno dell’estensione', 'L’estensione usa la sessione aperta nel tuo browser solo per quel download. Yakala non la conserva.'],
      ['Il programma di installazione non è firmato', 'Un certificato di firma del codice è a pagamento. Per questo Windows mostra un avviso la prima volta. [Maggiori dettagli qui sotto](#safe).'],
      ['Il download è grande', 'Dentro ci sono i motori video (yt-dlp, FFmpeg, Deno), quindi pesa {size} MB. Per installarlo servono per un momento circa 2 GB di spazio libero. Poi Yakala occupa circa 700 MB.']
    ]
  },
  safe: {
    id: 'safe',
    title: 'Questo file è sicuro?',
    text: 'Domanda legittima. Il [codice sorgente di Yakala è pubblico]({repo}) e il programma di installazione arriva da GitHub.',
    canCheck: 'Puoi verificare da te che il file che hai ricevuto sia quello pubblicato lì.',
    whyTitle: 'Perché Windows mi avvisa?',
    why: 'Il file non ha una firma digitale, che è a pagamento. È anche nuovo, quindi Microsoft e i browser non lo conoscono ancora. L’avviso non significa che sia stato trovato un virus, ma non dimostra nemmeno che il file sia pulito. Per questo scarica Yakala solo da questa pagina o da GitHub.',
    sac: 'Quando in Windows 11 è attivo il **Controllo intelligente delle app**, Windows non esegue mai un programma non firmato e non offre nessun “comunque”. Su quel PC Yakala non si può installare. Non ti consigliamo di disattivare questa protezione per Yakala.',
    antivirus: 'Alcuni antivirus considerano per errore sospetto yt-dlp.exe, che Yakala usa, e lo mettono in quarantena. Se vuoi una conferma, invia il file al produttore del tuo antivirus e fallo controllare.',
    doTitle: 'Cosa devo premere?',
    dialogs: {
      browser: { title: 'Browser', text: 'Questo file non viene comunemente scaricato e potrebbe essere pericoloso', link: 'Scarica file sospetto', hint: 'Il testo in Chrome. In Edge: … › Mantieni › Mostra altro › Conserva comunque' },
      windows: { title: 'PC protetto da Windows', text: 'Premi prima “Ulteriori informazioni”. Il pulsante compare dopo.', link: 'Ulteriori informazioni', button: 'Esegui comunque', hint: 'La finestra blu di Windows' }
    },
    checkTitle: 'Controlla il file da te',
    check: 'Scarica [SHA256SUMS.txt]({repo}/releases/latest/download/SHA256SUMS.txt) nella stessa cartella. Scrivi **powershell** nella barra degli indirizzi della cartella, premi Invio e incolla questo:',
    command: "if (Select-String (Get-FileHash Yakala-Setup.exe).Hash SHA256SUMS.txt -Quiet) { 'Il file è corretto.' } else { 'Il file è diverso: non eseguirlo.' }",
    copy: 'Copia',
    copied: 'Copiato',
    checkNote: '“Il file è corretto.” significa che il tuo file è quello caricato su GitHub. Se vedi un errore rosso, controlla che entrambi i file siano in questa cartella, con esattamente questi nomi. Cosa fa il programma, puoi vederlo nel suo codice sorgente.',
    updates: [
      'Per gli aggiornamenti non serve',
      'Questo controllo serve per la prima installazione, quando scarichi il file a mano. Dalla versione 1.0.6 Yakala si aggiorna da solo. Quando premi **Aggiorna**, scarica la nuova versione, verifica con la firma del progetto che venga davvero da Yakala e solo allora la installa. Se la firma non è giusta, il file non viene eseguito.',
      '1.0.6'
    ]
  },
  privacy: {
    id: 'privacy',
    title: 'Privacy',
    items: [
      ['Yakala', 'Non chiede nessun account, non comunica a nessuno come lo usi e non mostra pubblicità. Va online solo per i siti da cui scarichi e per gli aggiornamenti. I cookie che invia l’estensione vengono usati solo per quel download e vengono eliminati quando è finito.'],
      [
        'Aggiornamenti',
        'All’avvio e una volta al giorno, Yakala cerca una nuova versione su GitHub. Non invia nulla su di te. GitHub vede il tuo indirizzo IP, come qualsiasi sito che visiti. Se non lo vuoi, disattiva **Cerca automaticamente nuove versioni** in Impostazioni › Informazioni.',
        '1.0.6'
      ],
      ['Questa pagina', 'Niente cookie, niente pubblicità, nessun tracker. La pagina è ospitata da GitHub, che per sicurezza registra gli indirizzi IP dei visitatori.']
    ]
  },
  faq: {
    title: 'Domande frequenti',
    items: [
      ['È davvero gratis?', 'Sì. Non ci sono periodi di prova, versioni a pagamento o pubblicità. Yakala è software libero con licenza GPL-3.0.'],
      [
        'Su quali siti funziona?',
        'YouTube, Instagram, X, TikTok, Facebook, Vimeo, Twitch, Reddit, SoundCloud e centinaia di altri siti supportati da yt-dlp. Sulle altre pagine l’estensione prova a catturare il video che la pagina riproduce. I siti cambiano spesso, quindi il motore video si aggiorna da solo una volta al giorno.'
      ],
      [
        'In quali lingue è disponibile?',
        'Turco, inglese, tedesco, spagnolo, italiano, portoghese (Brasile), russo e indonesiano. Yakala si apre nella lingua del tuo Windows; puoi cambiarla in Impostazioni › Generali › Lingua. L’estensione del browser usa la stessa lingua.',
        '1.0.7'
      ],
      [
        'Posso scaricare solo una parte di un video?',
        'Sì. Nella finestra che si apre quando incolli un link, premi **Scarica una parte** e scrivi dove inizia e dove finisce. Se un sito fornisce il video a pezzi, come fa YouTube, di solito si scarica solo quella parte. Se lo fornisce come un unico file, Yakala lo scarica tutto e ritaglia la tua parte. Per non perdere qualità, il video può iniziare qualche secondo prima del momento che hai scelto.',
        '1.0.6'
      ],
      [
        'È legale scaricare video?',
        'I tuoi video, i video con licenza libera e quelli il cui proprietario lo permette vanno bene. Per i video di altri valgono il diritto d’autore e le condizioni del sito. Rispettarli è una tua responsabilità.'
      ],
      ['Perché il telefono non apre il video?', 'La qualità più alta spesso arriva in AV1 o VP9, che alcuni dispositivi non riescono a riprodurre. Scegli **Più compatibile** nell’elenco delle qualità.'],
      ['Scarica i Reels di Instagram?', 'I Reels pubblici di solito si scaricano incollando il link. Quando Instagram chiede di accedere, usa l’estensione del browser: scarica con la sessione aperta nel tuo browser.']
    ]
  },
  end: {
    title: 'Scarica Yakala',
    legal: 'Scarica solo contenuti che hai il diritto di scaricare. Yakala non è collegato ai siti e alle app nominati qui. I nomi appartengono ai rispettivi proprietari.',
    links: [
      ['Codice sorgente', '{repo}'],
      ['Versioni', '{repo}/releases'],
      ['Segnala un problema', '{repo}/issues/new/choose'],
      ['Guida (in inglese)', '{repo}/blob/main/README.en.md'],
      ['Sicurezza', '{repo}/security/policy'],
      ['Licenza', '{repo}/blob/main/LICENSE'],
      ['Licenze di terze parti', '{root}lisanslar.txt']
    ]
  },
  notFound: { title: 'Questa pagina non esiste', text: 'Il link potrebbe essere vecchio o scritto male.', home: 'Vai alla pagina iniziale' }
}
