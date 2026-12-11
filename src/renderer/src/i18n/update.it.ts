/** Italian texts of Yakala's own updates. Must mirror update.tr.ts. */
import type { updateTr } from './update.tr'

export const updateIt: typeof updateTr = {
  whatsNew: 'Novità',
  update: 'Aggiorna',
  updateNow: 'Aggiorna ora',
  updateWhenDone: 'Aggiorna a fine download',
  later: 'Più tardi',
  stop: 'Annulla',
  releasePage: 'Pagina della versione',
  restart: 'Riavvia Yakala',
  ok: 'OK',

  banner: {
    offer: (v) => `È uscito Yakala ${v}`,
    offerHint: 'Guarda le novità, oppure aggiorna subito. Le tue impostazioni e l’elenco dei download restano come sono.',
    downloading: (v) => `Download di Yakala ${v}`,
    downloadingHint: (done, total) => `${done} di ${total} · Nel frattempo puoi continuare a usare Yakala.`,
    verifying: 'Verifica del programma di installazione',
    verifyingHint: 'Si controlla che il file sia completo e che venga davvero da Yakala.',
    waiting: (v) => `Yakala ${v} è pronto per l’installazione`,
    waitingHint: 'Quando i tuoi download finiscono, Yakala si chiude, si aggiorna e si riapre.'
  },

  dialog: {
    title: (v) => `Yakala ${v}`,
    list: 'Novità',
    what: 'Yakala si chiude, installa la nuova versione e si riapre. Di solito ci vogliono un paio di minuti. Le tue impostazioni e l’elenco dei download restano come sono.',
    running: (n) =>
      n === 1
        ? 'C’è un download in corso. Puoi aspettare che finisca. Se aggiorni ora, viene sospeso e riprende da solo quando Yakala si riapre. I video che usano l’accesso del tuo browser potrebbero non riuscire a riprendere da dove si erano fermati; scaricali di nuovo nel browser con l’estensione.'
        : `Ci sono ${n} download in corso. Puoi aspettare che finiscano. Se aggiorni ora, vengono sospesi e riprendono da soli quando Yakala si riapre. I video che usano l’accesso del tuo browser potrebbero non riuscire a riprendere da dove si erano fermati; scaricali di nuovo nel browser con l’estensione.`,
    ai: 'Dopo l’aggiornamento, riavvia l’app di IA che hai aperto: la sua connessione con Yakala potrebbe chiudersi durante l’installazione.'
  },

  countdown: {
    title: (s) => (s === 1 ? 'Yakala si chiude e si aggiorna tra 1 secondo' : `Yakala si chiude e si aggiorna tra ${s} secondi`),
    hint: 'Si riapre da solo al termine dell’installazione.'
  },

  installing: {
    title: 'Aggiornamento di Yakala',
    hint: 'Yakala sta per chiudersi e si riaprirà da solo al termine dell’installazione.',
    slow: 'Windows sta controllando il programma di installazione. Potrebbe volerci un momento.'
  },

  news: {
    title: (v) => `Yakala ${v} è installato`,
    hint: 'Le tue impostazioni e l’elenco dei download sono come li avevi lasciati.'
  },

  about: {
    title: 'Aggiornamenti',
    upToDate: 'Yakala è aggiornato',
    checking: 'Controllo…',
    never: 'Non ancora controllato',
    lastCheck: (rel) => `Ultimo controllo: ${rel}`,
    check: 'Cerca aggiornamenti',
    auto: 'Cerca automaticamente nuove versioni',
    autoHint:
      'All’avvio e una volta al giorno, Yakala cerca una nuova versione su GitHub, il sito dove viene pubblicato. Non invia nulla su di te; GitHub vede il tuo indirizzo IP, come qualsiasi sito che visiti. Niente viene scaricato o installato finché non premi “Aggiorna”.',
    off: {
      development: 'Una build di sviluppo non si aggiorna da sola.',
      test: 'Yakala avviato con un profilo di test non si aggiorna da solo.',
      'not-installed': 'Questo Yakala funziona senza essere stato installato, quindi non può aggiornarsi da solo.',
      'no-key': 'Questo Yakala non si aggiorna da solo.'
    }
  },

  blocked: {
    windows: (v, need) => ({
      title: `Yakala ${v} richiede una versione più recente di Windows`,
      hint: `Questa versione richiede Windows ${need} o successivo. La versione di Yakala che hai continua a funzionare.`
    }),
    byHand: (v) => ({
      title: `Yakala ${v} va installato a mano`,
      hint: 'Per passare a questa versione, scarica una volta il programma di installazione dalla pagina della versione ed eseguilo. Le tue impostazioni e l’elenco dei download vengono mantenuti.'
    })
  },

  problems: {
    offline: { title: 'Nessuna connessione a Internet', hint: 'Controlla la connessione e riprova.' },
    unreachable: { title: 'Impossibile raggiungere GitHub', hint: 'Questo sito, dove vengono pubblicate le nuove versioni, non risponde, oppure la tua rete lo blocca. Riprova un po’ più tardi.' },
    'not-found': { title: 'Nessun aggiornamento trovato', hint: 'I file della nuova versione potrebbero non essere ancora stati caricati, oppure sono stati rimossi. Riprova più tardi.' },
    unreadable: { title: 'Impossibile leggere le informazioni sull’aggiornamento', hint: 'Sulla rete di un hotel o di un bar potresti dover prima accedere a quella rete. Poi riprova.' },
    untrusted: { title: 'Impossibile verificare le informazioni sull’aggiornamento', hint: 'Non è certo che vengano da Yakala, quindi non sono state usate e non è stato scaricato nulla. Se continua così per settimane, guarda se la pagina GitHub di Yakala spiega il motivo.' },
    mismatch: { title: 'Impossibile verificare il programma di installazione', hint: 'Il file scaricato non è quello pubblicato da Yakala: potrebbe essersi danneggiato durante il download o essere stato modificato. È stato eliminato senza essere eseguito. Puoi riprovare.' },
    'disk-full': { title: 'Spazio su disco insufficiente', hint: 'L’aggiornamento richiede temporaneamente più spazio libero. Libera un po’ di spazio e riprova.' },
    'cannot-write': { title: 'Impossibile salvare il programma di installazione', hint: 'Yakala non è riuscito a scrivere nella sua cartella; forse lo blocca il tuo antivirus. Riprova, oppure scarica la nuova versione dalla pagina della versione e installala tu.' },
    gone: { title: 'Il programma di installazione è sparito', hint: 'Forse il tuo antivirus lo ha messo in quarantena. Riprova, oppure scarica la nuova versione dalla pagina della versione e installala tu.' },
    'start-failed': { title: 'Impossibile avviare il programma di installazione', hint: 'Windows o il tuo antivirus potrebbero averlo bloccato. Puoi scaricare la nuova versione dalla pagina della versione e installarla tu.' },
    'install-failed': { title: 'L’aggiornamento non è stato completato', hint: 'Yakala funziona ancora con la vecchia versione e non si è perso nulla. Riprova, oppure scarica la nuova versione dalla pagina della versione e installala tu.' },
    'inside-package': { title: 'Yakala non può aggiornarsi da qui', hint: 'Devi riavviare Yakala. Premi il pulsante accanto a questo testo, poi aggiorna di nuovo.' }
  },
  diskNeeds: (bytes) => `L’aggiornamento richiede temporaneamente circa ${bytes} di spazio libero; dopo, la maggior parte torna libera. Libera un po’ di spazio e riprova.`,

  extensionOld: (browser, version) =>
    `${browser} usa una vecchia versione dell’estensione (${version}). Chiudi e riapri il browser una volta. Se non basta, riavvia il computer o premi il pulsante Ricarica di Yakala nella pagina delle estensioni del browser.`
}
