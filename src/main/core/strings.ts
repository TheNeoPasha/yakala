/** The few strings the main process shows itself (tray, notifications, dialogs). */
import type { Lang } from '../../shared/types'

const tr = {
  trayOpen: "Yakala'yı aç",
  trayExtension: 'Tarayıcı eklentisini kur',
  trayPauseAll: 'Tümünü duraklat',
  trayResumeAll: 'Tümünü sürdür',
  trayQuit: 'Çıkış',
  trayIdle: 'Yakala: hazır',
  trayActive: (n: number, speed: string) => `Yakala: ${n} indirme · ${speed}`,
  // missing: how many pieces of the video its site did not have.
  doneTitle: (missing?: number): string => (missing ? `İndirildi, ama ${missing} parçası eksik` : 'İndirme tamamlandı'),
  failedTitle: 'İndirme başarısız',
  clipboardTitle: 'Panoda bir video linki var',
  clipboardBody: 'İndirmek için tıkla',
  extConnectedTitle: 'Eklenti bağlandı',
  extConnectedBody: 'Tarayıcıda bir videonun üstüne gel: İndir düğmesi hemen yanında çıkar.',
  // A browser add-on (Firefox) asks to pair while the window is hidden; the click only shows the
  // window, where the codes are compared and Bağla or Reddet is pressed.
  pairRequestTitle: 'Bir tarayıcı Yakala’ya bağlanmak istiyor',
  pairRequestBody: (browser: string, code: string) => `${browser} · Kod: ${code}. İncelemek için tıkla.`,
  pairRequestUnknownBrowser: 'Tarayıcı eklentisi',
  // Yakala's own updates, when nobody looks at the window; a click shows it.
  updateOfferTitle: (v: string) => `Yakala ${v} çıktı`,
  updateOfferBody: 'Yenilikleri görmek için tıkla.',
  updateInstallingTitle: 'Yakala güncelleniyor',
  updateInstallingBody: 'Kurulum bitince kendiliğinden açılır.',
  updateInstalledTitle: (v: string) => `Yakala ${v} kuruldu`,
  updateInstalledBody: 'Yenilikleri görmek için tıkla.',
  backgroundTitle: 'Yakala arka planda çalışıyor',
  backgroundBody: 'İndirmeler devam ediyor. Sistem tepsisindeki simgeden açabilirsin.',
  quitConfirmTitle: 'Devam eden indirmeler var',
  quitConfirmBody: 'Çıkarsan indirmeler duraklatılır ve bir sonraki açılışta kaldığı yerden devam ettirebilirsin.',
  quitConfirmQuit: 'Duraklat ve çık',
  quitConfirmCancel: 'Vazgeç',
  // What a saved file (settings.json, downloads.json) recovered from; 'what' is savedSettings or savedList.
  savedSettings: 'Ayarlar dosyası',
  savedList: 'İndirme listesi',
  unreadableTitle: (what: string) => `${what} açılamadı`,
  unreadableBody: 'Başka bir program dosyayı kullanıyor olabilir. Yakala bu oturumda onsuz çalışıyor; dosyana dokunulmadı.',
  movedAsideTitle: (what: string) => `${what} kenara alındı`,
  movedAsideBody: (backup: string) => `Açılamayan dosya korunuyor: ${backup}`,
  corruptTitle: (what: string) => `${what} bozuktu`,
  corruptBody: (backup: string) => `Yakala baştan başladı. Bozuk dosyanın kopyası: ${backup}`,
  saveFailedTitle: (what: string) => `${what} kaydedilemiyor`,
  saveFailedBody: (code: string) => `Değişiklikler kaydedilemiyor (${code}). Diskte yer olduğundan ve klasöre yazılabildiğinden emin ol.`
}

const en: typeof tr = {
  trayOpen: 'Open Yakala',
  trayExtension: 'Set up the browser extension',
  trayPauseAll: 'Pause all',
  trayResumeAll: 'Resume all',
  trayQuit: 'Quit',
  trayIdle: 'Yakala: ready',
  trayActive: (n: number, speed: string) => `Yakala: ${n} download${n === 1 ? '' : 's'} · ${speed}`,
  doneTitle: (missing?: number): string => (missing ? `Downloaded, but ${missing} piece${missing === 1 ? ' is' : 's are'} missing` : 'Download complete'),
  failedTitle: 'Download failed',
  clipboardTitle: 'Video link in clipboard',
  clipboardBody: 'Click to download',
  extConnectedTitle: 'Extension connected',
  extConnectedBody: 'Hover over a video in your browser: the Download button appears right next to it.',
  pairRequestTitle: 'A browser wants to connect to Yakala',
  pairRequestBody: (browser: string, code: string) => `${browser} · Code: ${code}. Click to review.`,
  pairRequestUnknownBrowser: 'Browser add-on',
  updateOfferTitle: (v: string) => `Yakala ${v} is out`,
  updateOfferBody: 'Click to see what is new.',
  updateInstallingTitle: 'Updating Yakala',
  updateInstallingBody: 'It opens by itself when the installation is done.',
  updateInstalledTitle: (v: string) => `Yakala ${v} is installed`,
  updateInstalledBody: 'Click to see what is new.',
  backgroundTitle: 'Yakala keeps running',
  backgroundBody: 'Downloads continue in the background. Open it again from the tray icon.',
  quitConfirmTitle: 'Downloads in progress',
  quitConfirmBody: 'Quitting pauses them; you can resume where you left off next time.',
  quitConfirmQuit: 'Pause and quit',
  quitConfirmCancel: 'Cancel',
  savedSettings: 'The settings file',
  savedList: 'The download list',
  unreadableTitle: (what: string) => `${what} could not be opened`,
  unreadableBody: 'Another program may be using it. Yakala runs without it for now; your file was not touched.',
  movedAsideTitle: (what: string) => `${what} was set aside`,
  movedAsideBody: (backup: string) => `The file that could not be opened is kept: ${backup}`,
  corruptTitle: (what: string) => `${what} was damaged`,
  corruptBody: (backup: string) => `Yakala started afresh. A copy of the damaged file: ${backup}`,
  saveFailedTitle: (what: string) => `${what} cannot be saved`,
  saveFailedBody: (code: string) => `Changes cannot be saved (${code}). Make sure there is disk space and the folder can be written to.`
}

export type Strings = typeof tr

export function strings(lang: Lang): Strings {
  return lang === 'en' ? en : tr
}

export function formatSpeed(bytesPerSec: number, lang: Lang): string {
  const units = lang === 'en' ? ['B/s', 'KB/s', 'MB/s', 'GB/s'] : ['B/sn', 'KB/sn', 'MB/sn', 'GB/sn']
  let v = bytesPerSec
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  const nf = new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'tr-TR', { maximumFractionDigits: v < 10 ? 1 : 0 })
  return `${nf.format(v)} ${units[i]}`
}
