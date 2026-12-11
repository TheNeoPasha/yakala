/** German texts of Yakala's own updates. Must mirror update.tr.ts. */
import type { updateTr } from './update.tr'

export const updateDe: typeof updateTr = {
  whatsNew: 'Neuigkeiten',
  update: 'Aktualisieren',
  updateNow: 'Jetzt aktualisieren',
  updateWhenDone: 'Nach den Downloads aktualisieren',
  later: 'Später',
  stop: 'Abbrechen',
  releasePage: 'Versionsseite',
  restart: 'Yakala neu starten',
  ok: 'OK',

  banner: {
    offer: (v) => `Yakala ${v} ist da`,
    offerHint: 'Sieh dir die Neuigkeiten an oder aktualisiere gleich. Deine Einstellungen und deine Download-Liste bleiben, wie sie sind.',
    downloading: (v) => `Yakala ${v} wird heruntergeladen`,
    downloadingHint: (done, total) => `${done} von ${total} · Du kannst Yakala währenddessen weiter nutzen.`,
    verifying: 'Installationsprogramm wird geprüft',
    verifyingHint: 'Es wird geprüft, ob die Datei vollständig ist und wirklich von Yakala stammt.',
    waiting: (v) => `Yakala ${v} ist bereit zur Installation`,
    waitingHint: 'Wenn deine Downloads fertig sind, schließt sich Yakala, aktualisiert sich und öffnet sich wieder.'
  },

  dialog: {
    title: (v) => `Yakala ${v}`,
    list: 'Neuigkeiten',
    what: 'Yakala schließt sich, installiert die neue Version und öffnet sich wieder. Das dauert meist ein bis zwei Minuten. Deine Einstellungen und deine Download-Liste bleiben, wie sie sind.',
    running: (n) =>
      n === 1
        ? 'Ein Download läuft. Du kannst warten, bis er fertig ist. Wenn du jetzt aktualisierst, wird er pausiert und läuft von selbst weiter, wenn Yakala wieder geöffnet ist. Videos, die die Anmeldung deines Browsers nutzen, können eventuell nicht dort weitermachen, wo sie aufgehört haben; lade sie dann im Browser mit der Erweiterung erneut herunter.'
        : `${n} Downloads laufen. Du kannst warten, bis sie fertig sind. Wenn du jetzt aktualisierst, werden sie pausiert und laufen von selbst weiter, wenn Yakala wieder geöffnet ist. Videos, die die Anmeldung deines Browsers nutzen, können eventuell nicht dort weitermachen, wo sie aufgehört haben; lade sie dann im Browser mit der Erweiterung erneut herunter.`,
    ai: 'Starte nach dem Update die KI-App neu, die du geöffnet hast, denn ihre Verbindung zu Yakala kann während der Installation abbrechen.'
  },

  countdown: {
    title: (s) => `Yakala wird in ${s === 1 ? '1 Sekunde' : `${s} Sekunden`} geschlossen und aktualisiert`,
    hint: 'Es öffnet sich von selbst, wenn die Installation fertig ist.'
  },

  installing: {
    title: 'Yakala wird aktualisiert',
    hint: 'Yakala schließt sich gleich und öffnet sich von selbst, wenn die Installation fertig ist.',
    slow: 'Windows prüft das Installationsprogramm. Das kann einen Moment dauern.'
  },

  news: {
    title: (v) => `Yakala ${v} ist installiert`,
    hint: 'Deine Einstellungen und deine Download-Liste sind da, wo du sie gelassen hast.'
  },

  about: {
    title: 'Updates',
    upToDate: 'Yakala ist aktuell',
    checking: 'Wird geprüft…',
    never: 'Noch nicht geprüft',
    lastCheck: (rel) => `Letzte Prüfung: ${rel}`,
    check: 'Nach Updates suchen',
    auto: 'Automatisch nach neuen Versionen suchen',
    autoHint:
      'Beim Start und einmal am Tag sucht Yakala auf GitHub, der Website, auf der es veröffentlicht wird, nach einer neuen Version. Dabei sendet es nichts über dich; GitHub sieht deine IP-Adresse, wie jede Website, die du besuchst. Es wird nichts heruntergeladen oder installiert, bevor du auf „Aktualisieren“ klickst.',
    off: {
      development: 'Eine Entwicklungsversion aktualisiert sich nicht selbst.',
      test: 'Ein mit einem Testprofil gestartetes Yakala aktualisiert sich nicht selbst.',
      'not-installed': 'Dieses Yakala läuft, ohne installiert worden zu sein, und kann sich deshalb nicht selbst aktualisieren.',
      'no-key': 'Dieses Yakala aktualisiert sich nicht selbst.'
    }
  },

  blocked: {
    windows: (v, need) => ({
      title: `Yakala ${v} braucht ein neueres Windows`,
      hint: `Diese Version braucht Windows ${need} oder neuer. Dein jetziges Yakala funktioniert weiter.`
    }),
    byHand: (v) => ({
      title: `Yakala ${v} muss von Hand installiert werden`,
      hint: 'Um zu dieser Version zu wechseln, lade das Installationsprogramm einmal von der Versionsseite herunter und führe es aus. Deine Einstellungen und deine Download-Liste bleiben erhalten.'
    })
  },

  problems: {
    offline: { title: 'Keine Internetverbindung', hint: 'Prüfe deine Verbindung und versuche es erneut.' },
    unreachable: { title: 'GitHub ist nicht erreichbar', hint: 'Die Website, auf der neue Versionen veröffentlicht werden, antwortet nicht, oder dein Netzwerk blockiert sie. Versuche es etwas später erneut.' },
    'not-found': { title: 'Kein Update gefunden', hint: 'Die Dateien der neuen Version sind vielleicht noch nicht hochgeladen oder wurden entfernt. Versuche es später erneut.' },
    unreadable: { title: 'Die Update-Informationen konnten nicht gelesen werden', hint: 'In einem Hotel- oder Café-WLAN musst du dich eventuell erst in diesem Netzwerk anmelden. Versuche es dann erneut.' },
    untrusted: { title: 'Die Update-Informationen konnten nicht überprüft werden', hint: 'Es ist nicht sicher, dass sie von Yakala stammen, deshalb wurden sie nicht verwendet und es wurde nichts heruntergeladen. Wenn das wochenlang so bleibt, sieh auf der GitHub-Seite von Yakala nach, ob dort ein Grund steht.' },
    mismatch: { title: 'Das Installationsprogramm konnte nicht überprüft werden', hint: 'Die heruntergeladene Datei ist nicht die, die Yakala veröffentlicht hat; vielleicht wurde sie unterwegs beschädigt oder verändert. Sie wurde gelöscht, ohne ausgeführt zu werden. Du kannst es erneut versuchen.' },
    'disk-full': { title: 'Nicht genug Speicherplatz', hint: 'Das Update braucht vorübergehend mehr freien Speicherplatz. Schaffe etwas Platz und versuche es erneut.' },
    'cannot-write': { title: 'Das Installationsprogramm konnte nicht gespeichert werden', hint: 'Yakala konnte nicht in seinen eigenen Ordner schreiben; vielleicht blockiert dein Virenschutz es. Versuche es erneut, oder lade die neue Version von der Versionsseite herunter und installiere sie selbst.' },
    gone: { title: 'Das Installationsprogramm ist verschwunden', hint: 'Dein Virenschutz hat es vielleicht in Quarantäne verschoben. Versuche es erneut, oder lade die neue Version von der Versionsseite herunter und installiere sie selbst.' },
    'start-failed': { title: 'Das Installationsprogramm konnte nicht gestartet werden', hint: 'Windows oder dein Virenschutz hat es vielleicht blockiert. Du kannst die neue Version von der Versionsseite herunterladen und selbst installieren.' },
    'install-failed': { title: 'Das Update wurde nicht abgeschlossen', hint: 'Yakala läuft weiter mit der alten Version, und es ist nichts verloren gegangen. Versuche es erneut, oder lade die neue Version von der Versionsseite herunter und installiere sie selbst.' },
    'inside-package': { title: 'Yakala kann sich von hier aus nicht aktualisieren', hint: 'Du musst Yakala neu starten. Klicke auf die Schaltfläche neben diesem Text und aktualisiere dann erneut.' }
  },
  diskNeeds: (bytes) => `Das Update braucht vorübergehend etwa ${bytes} freien Speicherplatz; das meiste davon wird danach wieder frei. Schaffe etwas Platz und versuche es erneut.`,

  extensionOld: (browser, version) =>
    `${browser} nutzt eine alte Version der Erweiterung (${version}). Schließe den Browser einmal und öffne ihn wieder. Wenn das nicht hilft, starte den Computer neu oder lade Yakala auf der Erweiterungsseite des Browsers neu.`
}
