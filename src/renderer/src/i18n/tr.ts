/**
 * Turkish UI copy (primary language). Short, friendly, no jargon without a hint.
 * `en.ts` must have exactly the same shape (enforced by the `Dict` type).
 */
import type { AiAppId, AiLinkFailure, AiLinkState, ErrorCode } from '../../../shared/types'
import { updateTr } from './update.tr'

type ErrorText = { title: string; hint: string }

/** Counts as Turkish writes them: 2.000 öğe, 12.345 video. */
const num = (n: number): string => n.toLocaleString('tr-TR')

/** Browser names whose spelling is not how they are said (a silent e): the ending follows the sound. */
const SAID: Record<string, string> = { chrome: 'krom', edge: 'ec', brave: 'breyv' }

/**
 * A case ending after a browser's name, by how it is said: the last vowel picks a/e, a final
 * voiceless sound t/d (x is "ks"), a final vowel adds y. "Firefox’a", "Zen’de", "Opera’ya", "Firefox’ta".
 */
function browserCase(name: string, kind: 'dative' | 'locative'): string {
  const word = (name.trim().split(/\s+/).pop() ?? '').toLocaleLowerCase('tr-TR')
  const said = SAID[word] ?? word
  const vowels = [...said].filter((c) => 'aıoueiöü'.includes(c))
  const back = 'aıou'.includes(vowels[vowels.length - 1] ?? 'e')
  const last = said[said.length - 1] ?? ''
  const a = back ? 'a' : 'e'
  if (kind === 'dative') return `${name}’${'aıoueiöü'.includes(last) ? 'y' : ''}${a}`
  return `${name}’${'çfhkpsştx'.includes(last) ? 't' : 'd'}${a}`
}

export const tr = {
  langName: 'Türkçe',

  common: {
    cancel: 'İptal',
    close: 'Kapat',
    change: 'Değiştir',
    open: 'Aç',
    retry: 'Tekrar dene',
    details: 'Ayrıntılar',
    copy: 'Kopyala',
    copied: 'Kopyalandı',
    back: 'Geri',
    next: 'Devam',
    done: 'Bitti',
    remove: 'Kaldır',
    delete: 'Sil',
    keep: 'Vazgeç',
    saved: 'Kaydedildi',
    unknown: 'Bilinmiyor',
    loading: 'Yükleniyor…',
    reload: 'Yeniden yükle'
  },

  titlebar: {
    toggleTheme: 'Temayı değiştir',
    shortcuts: 'Klavye kısayolları',
    collapse: 'Kenar çubuğunu daralt',
    expand: 'Kenar çubuğunu genişlet'
  },

  nav: {
    section: 'İndirmeler',
    types: 'Türler',
    all: 'Tümü',
    active: 'Devam eden',
    completed: 'Tamamlanan',
    problems: 'Sorunlu',
    video: 'Video',
    audio: 'Ses',
    file: 'Dosya',
    settings: 'Ayarlar',
    extension: 'Tarayıcı eklentisi',
    downloads: 'İndirmeler'
  },

  sidebar: {
    extConnected: 'Eklenti bağlı',
    extInstall: 'Eklentiyi kur',
    extInstallHint: 'Videolara “İndir” düğmesi ekler',
    activeSummary: (n: number, speed: string) => `${num(n)} indirme · ${speed}`,
    activeCount: (n: number) => `${num(n)} indirme sürüyor`,
    queuedSummary: (n: number) => `${num(n)} indirme sırada`,
    engine: {
      ready: 'hazır',
      upToDate: 'güncel',
      checking: 'kontrol ediliyor…',
      installing: 'kuruluyor…',
      updating: 'güncelleniyor…',
      error: 'sorun var'
    }
  },

  paste: {
    placeholder: 'Linki yapıştır…',
    aria: 'Video linki',
    button: 'Yakala',
    buttonTip: 'Linki çözümle ve kaliteleri göster',
    helper: 'YouTube, Instagram, TikTok, X ve yüzlerce sitede çalışır · Orijinal kalite, kayıpsız',
    invalid: 'Bu bir link gibi görünmüyor. https:// ile başlayan bir adres yapıştır.',
    clipboardEmpty: 'Panoda bir link yok. Önce bir link kopyala.',
    pasteHint: 'yapıştır'
  },

  toolbar: {
    search: 'Ara…',
    searchAria: 'İndirmelerde ara',
    sort: 'Sırala',
    sortNewest: 'Yeni → eski',
    sortName: 'Ada göre',
    sortSize: 'Boyuta göre',
    pauseAll: 'Tümünü duraklat',
    resumeAll: 'Tümünü sürdür',
    clearFinished: 'Bitenleri temizle',
    selected: (n: number) => `${num(n)} seçili`,
    clearSelection: 'Seçimi kaldır',
    pause: 'Duraklat',
    resume: 'Sürdür',
    retry: 'Tekrar dene',
    remove: 'Kaldır',
    count: (n: number) => `${num(n)} öğe`
  },

  row: {
    probing: 'Bilgiler alınıyor…',
    queued: 'Sırada',
    queuedPos: (n: number) => `Sırada · ${n}.`,
    downloading: 'İndiriliyor',
    video: (i: number, n: number) => `Görüntü indiriliyor (${i}/${n})`,
    audio: (i: number, n: number) => `Ses indiriliyor (${i}/${n})`,
    merging: 'Birleştiriliyor (kayıpsız)…',
    processing: 'Son dokunuşlar…',
    paused: (p: string) => (p ? `Duraklatıldı · ${p}` : 'Duraklatıldı'),
    completed: 'Tamamlandı',
    canceled: 'İptal edildi',
    fileMissing: 'Dosya taşınmış veya silinmiş',
    missingPieces: (n: number) => `Tamamlandı, ama sitede ${num(n)} parçası yoktu`,
    missingPiecesTip: (n: number, ofPart?: boolean): string =>
      (n === 1
        ? 'Site videonun bu parçasını vermedi. O yerde görüntü ya da ses atlayabilir. Başka bir kalitede yeniden indirirsen tam olabilir.'
        : 'Site videonun bu parçalarını vermedi. O yerlerde görüntü ya da ses atlayabilir. Başka bir kalitede yeniden indirirsen tam olabilir.') +
      (ofPart ? ' Eksik yer, indirdiğin kısmın dışında da kalıyor olabilir.' : ''),
    remaining: (eta: string) => `${eta} kaldı`,
    connections: (n: number) => `${n} bağlantı`,
    starting: 'Başlıyor…',
    restarted: 'Sunucudaki dosyayla uyuşmadı, baştan iniyor',
    lossless: 'Kayıpsız',
    losslessTip: 'Orijinal görüntü ve ses, yeniden kodlanmadan kaydedilir.',
    converted: 'Dönüştürülür',
    convertedDone: 'Dönüştürüldü',
    clipTip: 'Videonun yalnızca bu kısmı.',
    convertedTip: 'Ses MP3’e dönüştürülür (kayıplı); diğer tüm seçenekler orijinaldir.',
    pause: 'Duraklat',
    resume: 'Sürdür',
    cancel: 'İptal et',
    open: 'Aç',
    openFile: 'Dosyayı aç',
    showInFolder: 'Klasörde göster',
    copyLink: 'Bağlantıyı kopyala',
    retry: 'Tekrar dene',
    redownload: 'Tekrar indir',
    removeFromList: 'Listeden kaldır',
    deleteWithFile: 'Dosyayla birlikte sil',
    details: 'Ayrıntılar',
    more: 'Diğer işlemler',
    listAria: 'İndirme listesi',
    many: (n: number) => `${num(n)} öğe`,
    more_n: (n: number) => `+${num(n)} öğe daha`
  },

  empty: {
    title: 'Henüz indirme yok',
    subtitle: 'İlk videonu yakalamak üç adım:',
    steps: [
      { title: 'Linki kopyala', text: 'Tarayıcının adres çubuğundan' },
      { title: 'Yakala’ya yapıştır', text: 'Ctrl+V ya da sürükle-bırak' },
      { title: 'Kaliteyi seç', text: 'En uygunu zaten seçili' }
    ],
    cta: 'Tarayıcı eklentisini kur',
    ctaHint: 'Eklentiyle videoların yanında bir İndir düğmesi çıkar.',
    filtered: {
      active: 'Şu an devam eden bir indirme yok.',
      completed: 'Henüz tamamlanan bir indirme yok.',
      problems: 'Sorunlu indirme yok. Her şey yolunda!',
      video: 'Henüz video indirilmedi.',
      audio: 'Henüz ses indirilmedi.',
      file: 'Henüz dosya indirilmedi.'
    },
    search: (q: string) => `“${q}” için sonuç yok`,
    searchHint: 'Başka bir kelime dene ya da filtreyi değiştir.',
    showAll: 'Tümünü göster'
  },

  toast: {
    started: 'İndirme başladı',
    startedMany: (n: number) => `${num(n)} indirme sıraya eklendi`,
    startedHint: 'İlerlemesini listede görebilirsin.',
    completed: 'İndirme tamamlandı',
    completedMissing: (n: number) => `İndirildi, ama ${num(n)} parçası eksik`,
    completedSomeMissing: (n: number) => `İndirildi, ama ${num(n)} tanesinin parçaları eksik`,
    clipboard: 'Panoda bir video linki var',
    download: 'İndir',
    removed: (n: number) => (n === 1 ? 'Listeden kaldırıldı' : `${num(n)} öğe listeden kaldırıldı`),
    removedHint: 'Dosyalar yerinde duruyor.',
    deleted: (n: number) => (n === 1 ? 'Dosya Geri Dönüşüm Kutusu’na taşındı' : `${num(n)} dosya Geri Dönüşüm Kutusu’na taşındı`),
    cleared: 'Biten indirmeler temizlendi',
    fileMissing: 'Dosya bulunamadı',
    fileMissingHint: 'Taşınmış ya da silinmiş olabilir.',
    linkCopied: 'Bağlantı kopyalandı',
    actionFailed: 'İşlem yapılamadı',
    engineUpdated: 'İndirme motoru güncellendi',
    engineUpdateFailed: 'Motor güncellenemedi',
    extensionConnected: 'Tarayıcı eklentisi bağlandı',
    dismiss: 'Kapat'
  },

  engineBanner: {
    checking: 'İndirme motoru kontrol ediliyor…',
    installing: (component: string) => `${component} kuruluyor`,
    updating: (component: string) => `${component} güncelleniyor`,
    hint: 'Bu sırada indirmeler kısa bir süre bekleyebilir.',
    error: 'İndirme motoru hazır değil',
    retry: 'Tekrar dene'
  },

  drop: {
    title: 'Bırak, Yakala halletsin',
    subtitle: 'Linki ya da linkli bir metni buraya bırak.'
  },

  add: {
    titleProbing: 'Video aranıyor',
    titleVideo: 'İndirmeye hazır',
    titlePlaylist: 'Oynatma listesi',
    titleFile: 'Dosya indir',
    titleError: 'İndirilemedi',
    titleIdle: 'Link ekle',
    microcopy: ['Video aranıyor…', 'Kaliteler okunuyor…', 'Ses ve görüntü eşleştiriliyor…', 'Neredeyse hazır…'],
    fetch: 'Bilgileri getir',
    live: 'Canlı yayın',
    quality: 'Kalite',
    audioOnly: 'Sadece ses',
    allFormats: 'Tüm formatlar',
    hideFormats: 'Formatları gizle',
    recommended: 'Önerilen',
    recommendedTip: 'En yüksek kalite, orijinal akışlar.',
    defaultBadge: 'Varsayılan',
    defaultTip: 'Ayarlardaki varsayılan kaliten.',
    compatible: 'En uyumlu',
    compatibleTip: 'H.264 görüntü + AAC ses, MP4 içinde: telefonlar, TV’ler, mesajlaşma uygulamaları, oynatıcılar ve DaVinci Resolve ile Premiere gibi kurgu programları dönüştürmeden açar. Yeniden kodlanmaz.',
    editHint: (label: string) => `Telefonlar, TV’ler, mesajlaşma uygulamaları ve kurgu programları ${label} · H.264 · AAC sürümünü dönüştürmeden açar.`,
    editPick: 'Bunu seç',
    editMakeDefault: 'Varsayılan yap',
    editDefaultSaved: 'Kaydedildi: en uyumlu sürüm artık hep önceden seçili gelecek.',
    fallbackCompat: 'Bu videonun “En uyumlu” (H.264 · AAC · MP4) sürümü yok; en iyi kalite seçildi.',
    fallbackOther: (label: string) => `Varsayılan kaliten (${label}) bu videoda yok; en iyi kalite seçildi.`,
    compatibleAudio: 'Her yerde çalar',
    hdr: 'HDR',
    converted: 'Dönüştürülür',
    convertedTip: 'Bu seçenek sesi MP3’e dönüştürür; kalite biraz düşer. Diğer tüm seçenekler orijinaldir.',
    losslessNote: 'Tüm seçenekler orijinal akışlardır; yeniden kodlanmaz.',
    sizeUnknown: 'Boyut bilinmiyor',
    subtitles: 'Altyazılar',
    embed: 'Videoya göm',
    autoCaption: 'otomatik',
    destination: 'Kaydedilecek yer',
    download: 'İndir',
    summaryFormat: (id: string) => `Format ${id}`,
    bestAudioMerged: 'en iyi sesle',
    clip: {
      open: 'Bir kısmını indir',
      openTip: 'Sadece istediğin aralığı indir, örneğin 1:20–\u20601:50.',
      closeTip: 'Seçimi kapatır; videonun tamamı iner.',
      start: 'Başlangıç',
      end: 'Bitiş',
      length: (t: string) => `Süre: ${t}`,
      chapter: 'Bölüm seç',
      noteVideo: 'Kalite bozulmasın diye video, seçtiğin andan birkaç saniye önce başlayabilir.',
      noteAudio: 'Ses, tam seçtiğin anda başlar.',
      noteWhole: (size: string) => `Bu sitede önce videonun tamamı${size ? ` (${size})` : ''} inebilir; seçtiğin kısım sonra kesilir.`,
      badTime: 'Zamanı 1:20 ya da 1:02:03 gibi yaz.',
      badOrder: 'Bitiş, başlangıçtan sonra olmalı.',
      tooLate: (d: string) => `Bu video ${d} uzunluğunda.`
    },
    by: (name: string) => name,
    formats: {
      id: 'ID',
      resolution: 'Çözünürlük',
      fps: 'FPS',
      codecs: 'Kodek',
      size: 'Boyut',
      protocol: 'Protokol',
      note: 'Not',
      audioOnly: 'yalnızca ses',
      videoOnly: 'yalnızca görüntü',
      hint: 'Bir satır seçersen tam o format indirilir. Yalnızca görüntü içeren formatlara en iyi ses eklenir.'
    },
    playlist: {
      count: (n: number) => `${num(n)} video`,
      onlyThis: 'Sadece bu video',
      wholeList: (n: number) => `Tüm liste (${num(n)})`,
      selectAll: 'Tümünü seç',
      selectNone: 'Tümünü kaldır',
      selectedOf: (a: number, b: number) => `${num(a)}/${num(b)} seçili`,
      partial: (listed: number, total: number) => `Bu listede ${num(total)} video var; burada ${num(listed)} tanesi listelendi.`,
      unavailable: 'Kullanılamıyor',
      preset: 'Kalite',
      presets: { best: 'En iyi', compat: 'En uyumlu', h1080: '1080p', h720: '720p', audio: 'Ses', mp3: 'MP3' },
      presetMp3Tip: 'MP3 dönüştürülür; diğerleri orijinal kalitededir.',
      presetBestTip: 'En yüksek çözünürlük ve orijinal kodekler (AV1 ya da VP9 olabilir).',
      presetCompatTip: 'H.264 · AAC (MP4): telefonlar, TV’ler, mesajlaşma uygulamaları, oynatıcılar ve DaVinci Resolve ile Premiere gibi kurgu programları dönüştürmeden açar. Bu sürümü olmayan videolar en iyi kalitede iner.',
      downloadN: (n: number) => (n === 1 ? '1 videoyu indir' : `${num(n)} videoyu indir`),
      subfolder: (name: string) => `“${name}” klasörüne kaydedilir`
    },
    file: {
      name: 'Dosya adı',
      size: 'Boyut',
      accelerated: (n: number) => `${n} bağlantıyla hızlandırılmış`,
      resumable: 'Devam ettirilebilir',
      notResumable: 'Devam ettirilemez',
      notResumableTip: 'Sunucu kaldığı yerden devam etmeyi desteklemiyor; duraklatırsan baştan başlar.',
      invalidChars: 'Şu karakterler dosya adında kullanılamaz: < > : " / \\ | ? *',
      emptyName: 'Bir dosya adı yaz.'
    },
    error: {
      tryAgain: 'Tekrar dene',
      installExtension: 'Eklentiyi kur',
      openInBrowser: 'Tarayıcıda aç',
      sessionConnected: 'Videoyu tarayıcında aç ve yanındaki İndir düğmesine bas. Eklenti, oturumunu yalnızca bu indirme için güvenle kullanır.',
      sessionInstall: 'Tarayıcı eklentisini kur; videoyu tarayıcında açıp İndir düğmesine bastığında oturumun yalnızca bu indirme için güvenle kullanılır.',
      setProxy: 'Proxy ayarla',
      engineSettings: 'Motor ayarları',
      folderSettings: 'Klasörü değiştir'
    }
  },

  errors: {
    'blocked-type': { title: 'Yapay zekâ bağlantısı bu tür dosyaları kaydetmez.', hint: 'Yapay zekâ uygulaması üzerinden yalnızca video, ses, resim ve altyazı dosyaları iner. Bu dosya gerekiyorsa linki Yakala’ya kendin yapıştır.' },
    unsupported: { title: 'Bu sayfada indirilebilir video bulunamadı.', hint: 'Linkin doğrudan videoya gittiğinden emin ol ya da sayfayı tarayıcı eklentisiyle dene.' },
    drm: { title: 'Bu video DRM korumalı; indirilemez.', hint: 'Netflix, Disney+ ve Spotify gibi platformlar içeriklerini şifreler. Yakala bu korumayı aşmaz.' },
    'no-parts': { title: 'Bu videonun yalnızca tamamı indirilebiliyor.', hint: 'Site videoyu parça parça vermiyor ve video büyük. Linki yeniden yapıştırıp tamamını indir ya da daha düşük bir kalite seç.' },
    'login-required': { title: 'Bu video için oturum açmak gerekiyor.', hint: 'Tarayıcı eklentisiyle indir: eklenti, tarayıcındaki oturumunu yalnızca bu indirme için güvenle kullanır.' },
    private: { title: 'Bu video gizli ya da kaldırılmış.', hint: 'Yalnızca sahibinin izin verdiği kişiler izleyebilir. Erişimin varsa tarayıcı eklentisiyle indir.' },
    'age-restricted': { title: 'Bu video yaş sınırlamalı.', hint: 'Tarayıcında oturum açıp videoyu eklentiyle indir; yaş doğrulaması oturumunla yapılır.' },
    'geo-blocked': { title: 'Bu video bulunduğun ülkede açılmıyor.', hint: 'İstersen Ayarlar › İndirme bölümünden bir proxy tanımlayabilirsin.' },
    'not-found': { title: 'Video bulunamadı.', hint: 'Silinmiş olabilir ya da link hatalı.' },
    'rate-limited': { title: 'Site şu an çok fazla istek aldığını söylüyor.', hint: 'Birkaç dakika bekleyip tekrar dene ya da tarayıcı eklentisiyle, kendi oturumunla indir.' },
    network: { title: 'Bağlantı kurulamadı.', hint: 'İnternet bağlantını kontrol et. Bağlantın varsa sorun sitede olabilir; biraz sonra tekrar dene.' },
    'pieces-refused': { title: 'Site videonun tamamını vermedi.', hint: 'Biraz sonra tekrar dene, indirme kaldığı yerden sürer. Olmazsa linki yeniden yapıştırıp başka bir kalite seç ya da videoyu tarayıcı eklentisiyle indir.' },
    live: { title: 'Bu canlı yayın şu an indirilemiyor.', hint: 'Yayın bittikten sonra kaydı indirmeyi dene.' },
    'disk-full': { title: 'Diskte yer kalmadı.', hint: 'Biraz yer aç ya da Ayarlar’dan başka bir klasör seç.' },
    permission: { title: 'Bu klasöre kaydedilemiyor.', hint: 'Dosya başka bir programda açıksa onu kapatıp tekrar dene. Değilse Ayarlar’dan başka bir indirme klasörü seç.' },
    'engine-missing': { title: 'İndirme motoru hazır değil.', hint: 'Ayarlar › Motor bölümünden güncellemeyi dene.' },
    'invalid-url': { title: 'Bu bir link gibi görünmüyor.', hint: 'https:// ile başlayan bir adres yapıştır.' },
    'link-expired': { title: 'Bu link artık çalışmıyor.', hint: 'Bazı sitelerin linkleri yalnızca kısa bir süre ya da oturumun açıkken çalışır. Linki aldığın sayfayı tarayıcında aç ve indirmeyi oradan başlat.' },
    'browser-check': { title: 'Site önce bir tarayıcı doğrulaması istiyor.', hint: 'Sayfayı tarayıcında aç, “robot değilim” kontrolünü geç ve indirmeyi oradan başlat. Yakala bu kontrolü geçemez.' },
    'not-a-file': { title: 'Bu link dosya yerine bir web sayfası verdi.', hint: 'Linkin süresi dolmuş ya da site oturum istiyor olabilir. Sayfayı tarayıcında açıp oradan indirmeyi dene.' },
    paused: { title: 'Duraklatıldı.', hint: '' },
    canceled: { title: 'İptal edildi.', hint: '' },
    unknown: { title: 'Beklenmeyen bir sorun oluştu.', hint: 'Tekrar dene; sorun sürerse Ayrıntılar’a göz at.' }
  } satisfies Record<ErrorCode, ErrorText> as Record<ErrorCode, ErrorText>,

  details: {
    title: 'Hata ayrıntıları',
    code: 'Kod',
    message: 'Teknik mesaj',
    log: 'Ayrıntı',
    noDetail: 'Ek ayrıntı yok.',
    copyAll: 'Tümünü kopyala'
  },

  confirm: {
    deleteTitle: (n: number) => (n === 1 ? 'Dosya da silinsin mi?' : `${num(n)} dosya da silinsin mi?`),
    deleteText: (name: string) => `“${name}” Geri Dönüşüm Kutusu’na taşınacak ve listeden kaldırılacak.`,
    deleteTextMany: (n: number) => `${num(n)} dosya Geri Dönüşüm Kutusu’na taşınacak ve listeden kaldırılacak.`,
    deleteConfirm: 'Sil',
    removeActiveTitle: (n: number) => (n === 1 ? 'İndirme iptal edilsin mi?' : `${num(n)} indirme iptal edilsin mi?`),
    removeActiveText: 'Devam eden indirmeler durdurulup listeden kaldırılacak. Yarım kalan parçalar silinir.',
    removeActiveConfirm: 'İptal et ve kaldır'
  },

  settings: {
    title: 'Ayarlar',
    saved: 'Kaydedildi',
    sections: {
      general: 'Genel',
      connections: 'Bağlantılar',
      downloads: 'İndirme',
      subtitles: 'Altyazılar',
      files: 'Dosya',
      app: 'Uygulama',
      engine: 'Motor',
      about: 'Hakkında'
    },
    general: {
      language: 'Dil',
      languageHint: 'Arayüzün dili.',
      theme: 'Tema',
      themeHint: 'Sistem, Windows’un açık/koyu ayarını izler.',
      themeSystem: 'Sistem',
      themeDark: 'Koyu',
      themeLight: 'Açık',
      folder: 'İndirme klasörü',
      folderHint: 'Yeni indirmeler buraya kaydedilir.',
      folderNotSet: 'Henüz seçilmedi',
      openFolder: 'Klasörü aç',
      defaultQuality: 'Varsayılan kalite',
      defaultQualityHint: 'İndirme penceresinde önceden seçili gelir; tarayıcıdaki İndir düğmesi de bunu kullanır.',
      qualities: {
        ask: 'Her seferinde sor',
        best: 'En iyi kalite (orijinal)',
        'compat-best': 'En uyumlu (H.264 · AAC · MP4)',
        h2160: '4K (2160p)',
        h1440: '1440p',
        h1080: '1080p',
        h720: '720p',
        h480: '480p',
        audio: 'Sadece ses (orijinal)',
        'audio-mp3': 'MP3 (dönüştürülür)'
      },
      container: 'Kapsayıcı',
      containerAuto: 'Otomatik',
      containerHints: {
        auto: 'En iyi kalite. Kodekler uygunsa MP4, değilse MKV olarak kaydedilir. Hiçbir zaman yeniden kodlanmaz.',
        mp4: 'MP4’e sığan akışlar (H.264, H.265 ya da AV1 + AAC) tercih edilir; yeniden kodlanmaz. Dosyalar her yerde açılsın istiyorsan en garantisi, varsayılan kaliteyi “En uyumlu” yapmaktır.',
        mkv: 'Her zaman MKV. Her kodeği taşır; VLC gibi oynatıcılar rahatça açar. Telefonlar, TV’ler, mesajlaşma uygulamaları ve kurgu programları için MP4 (H.264 · AAC) daha sorunsuzdur.'
      }
    },
    connections: {
      extension: 'Tarayıcı eklentisi',
      extensionHint: 'Tarayıcıda videoların yanına bir İndir düğmesi ekler.',
      extensionConnected: (browser?: string) => (browser ? `Bağlı: ${browser}` : 'Bağlı'),
      // The same label whether it is connected or not: the row is found by it (it also sets up another browser).
      extensionInstall: 'Eklentiyi kur',
      ai: 'Yapay zekâ bağlantısı',
      aiChecking: 'Kontrol ediliyor…',
      aiHint: 'Yapay zekâ uygulamaların Yakala ile video indirebilir: “şu videoyu indir” demen yeter.',
      aiNone: 'Bu bilgisayarda tek tıkla bağlanabilen bir yapay zekâ uygulaması bulunamadı. Uygulamanı aşağıdaki ayarlarla elle bağlayabilirsin.',
      aiUnavailable: 'Yalnızca kurulu sürümde kullanılabilir.',
      /** The apps' own names. */
      aiApps: {
        'claude-code': 'Claude Code',
        'claude-desktop': 'Claude Desktop',
        codex: 'ChatGPT ve Codex',
        cursor: 'Cursor',
        vscode: 'VS Code (GitHub Copilot)',
        gemini: 'Gemini CLI',
        'copilot-cli': 'GitHub Copilot CLI',
        lmstudio: 'LM Studio',
        windsurf: 'Windsurf / Devin'
      } satisfies Record<AiAppId, string> as Record<AiAppId, string>,
      /** One per AiLinkState. */
      aiStates: {
        connected: 'Bağlı',
        restart: 'Bağlı · uygulamayı yeniden başlat',
        'not-connected': 'Bağlı değil',
        'other-install': 'Başka bir Yakala kurulumuna bağlı',
        unreadable: 'Ayar dosyası okunamadı',
        'no-cli': 'Programı bulunamadı'
      } satisfies Record<AiLinkState, string> as Record<AiLinkState, string>,
      // 'other-install' when the entry starts this install but without ELECTRON_RUN_AS_NODE=1 (AiAppLink.incomplete).
      aiIncomplete: 'Bağlantı eksik · yeniden bağla',
      /** After connecting, per app: how it loads the new server (each app does it its own way). */
      aiAfter: {
        'claude-code': 'Yeni açtığın Claude Code oturumları Yakala’yı kullanabilir; açık oturumlar yeniden başlatılınca görür.',
        'claude-desktop': 'Claude’u bir sonraki açışında Yakala’nın araçları hazır olur.',
        codex: 'ChatGPT uygulamasını ya da Codex’i yeniden başlatınca Yakala görünür; Codex CLI’da yeni bir oturum aç.',
        cursor: 'Cursor açıksa kapatıp yeniden aç; Yakala, ayarlarındaki MCP bölümünde görünür.',
        vscode: 'Copilot sohbetindeki bir sonraki mesajla başlar; VS Code bir kez güven onayı isteyebilir.',
        gemini: 'Yeni bir Gemini CLI oturumu aç ya da açık oturumda /mcp reload yaz.',
        'copilot-cli': 'Yeni bir Copilot CLI oturumu aç.',
        lmstudio: 'LM Studio ayarı kendiliğinden yükler; Yakala’nın araçlarını kullanmadan önce onay ister.',
        windsurf: 'Uygulamanın MCP listesini yenile ya da uygulamayı yeniden aç.'
      } satisfies Record<AiAppId, string> as Record<AiAppId, string>,
      aiNoCli: 'Claude Code’un programı bulunamadı. Kuruluysa komutu kopyalayıp terminalde çalıştırabilirsin.',
      aiUnreadable: 'Ayar dosyası okunamadığı için Yakala ona dokunmuyor. Aşağıdaki elle kurulumu kullanabilirsin.',
      aiConnect: 'Bağla',
      aiReconnect: 'Yeniden bağla',
      aiConnecting: 'Bağlanıyor…',
      aiDisconnect: 'Bağlantıyı kaldır',
      aiDisconnecting: 'Kaldırılıyor…',
      aiCopy: 'Komutu kopyala',
      aiManualButton: 'Elle kur',
      // Added to the hint when the copied command first removes another install's entry: two commands come out of one button.
      aiReplaces: 'Komut önce eski bağlantıyı kaldırır, sonra bu kurulumu bağlar.',
      aiConnected: (app: string) => `${app} bağlandı`,
      aiDisconnected: (app: string) => `${app} bağlantısı kaldırıldı`,
      aiConnectFailed: (app: string) => `${app} bağlanamadı`,
      aiDisconnectFailed: (app: string) => `${app} bağlantısı kaldırılamadı`,
      /** One per AiLinkFailure; what an app's own program says is shown as it is. */
      aiFailures: {
        unavailable: 'Yalnızca kurulu sürümde kullanılabilir.',
        'not-found': 'Uygulama bu bilgisayarda artık bulunamıyor.',
        'no-cli': 'Claude Code bu bilgisayarda bulunamadı.',
        'unsafe-path': 'Bir klasör adındaki özel bir karakter yüzünden uygulamanın programı buradan çalıştırılamıyor. Komutu kopyalayıp terminalde çalıştırabilirsin.',
        'start-failed': 'Uygulamanın programı başlatılamadı.',
        timeout: 'Uygulamanın programı zamanında yanıt vermedi.',
        'cli-failed': 'Uygulamanın programı bir hata verdi.',
        'not-applied': 'Program işlemi tamamladığını söyledi ama kayıt değişmedi.',
        unreadable: 'Ayar dosyası okunamadı ya da güvenle değiştirilemedi; hiçbir şey yazılmadı. Elle kurulumu kullanabilirsin.',
        'write-failed': 'Ayar dosyası kaydedilemedi.',
        'app-running': 'Claude açıkken ayarlarını kendisi yeniden yazar. Önce Claude’u sistem tepsisindeki simgesinden tamamen kapat, sonra yeniden dene.',
        'foreign-entry': 'Bu kayıt başka bir Yakala kurulumuna ait.'
      } satisfies Record<AiLinkFailure, string> as Record<AiLinkFailure, string>,
      // Asked before removing an entry that starts another install of Yakala.
      aiForeign: 'Bu kayıt başka bir Yakala kurulumunu çalıştırıyor. Yine de kaldırılsın mı?',
      aiForeignConfirm: 'Yine de kaldır',
      aiForeignCancel: 'Vazgeç',
      /** Settings for any MCP client that is not in the list. */
      manual: {
        title: 'Listede olmayan bir uygulama',
        intro: 'Bilgisayardaki programları başlatabilen her yapay zekâ uygulaması bu ayarlarla bağlanır: uygulamanın MCP ayarlarına ekle, sonra uygulamayı yeniden başlat.',
        json: 'MCP ayarı (JSON)',
        toml: 'ChatGPT masaüstü ve Codex (config.toml)',
        fields: 'Tek tek alanlar',
        command: 'Komut',
        argument: 'Argüman',
        env: 'Ortam değişkeni',
        copy: 'Kopyala',
        others: 'Diğer uygulamalar',
        apps: [
          'JetBrains AI Assistant: JSON’u Settings › Tools › AI Assistant › Model Context Protocol (MCP) bölümüne yapıştır ya da “Import from Claude” ile Claude Desktop’tan al.',
          'Visual Studio: %USERPROFILE%\\.mcp.json dosyasında "mcpServers" yerine "servers" yaz ve kayda "type": "stdio" ekle.',
          'Cline: MCP Servers › Configure › Configure MCP Servers ile açılan dosyaya JSON’daki kaydı ekle.',
          'Antigravity: JSON’u %USERPROFILE%\\.gemini\\config\\mcp_config.json dosyasına ekle.',
          'Qwen Code: JSON’u %USERPROFILE%\\.qwen\\settings.json dosyasına ekle.',
          'opencode ve Kilo: biçim farklı; komut ile argüman tek bir dizide durur ("command": [komut, argüman]), ortam değişkeni de "environment" içinde.',
          'Warp: JSON’u Settings › Agents › MCP servers › + Add bölümüne yapıştır.',
          'AnythingLLM: JSON’u %APPDATA%\\anythingllm-desktop\\storage\\plugins\\anythingllm_mcp_servers.json dosyasına ekle, sonra Agent Skills sayfasında yenile.'
        ],
        web: 'ChatGPT’nin ve Gemini’nin web sürümleri ile Microsoft Copilot uygulaması bilgisayardaki programları başlatamaz; ChatGPT masaüstü uygulaması ise Codex ayarlarıyla başlatabilir.'
      },
      apiPort: 'Eklenti bağlantı noktası',
      apiPortHint: 'Tarayıcı eklentisi Yakala’ya bu yerel port üzerinden ulaşır.'
    },
    downloads: {
      concurrent: 'Eşzamanlı indirme',
      concurrentHint: 'Aynı anda kaç indirme çalışsın.',
      connections: 'Bağlantı sayısı',
      connectionsHint: 'Dosyalar ve HLS/DASH parçaları için paralel bağlantı. Çoğu zaman 8 idealdir.',
      speedLimit: 'Hız sınırı',
      speedLimitHint: 'İnternetini paylaşıyorsan indirmeleri yavaşlatabilirsin.',
      unlimited: 'Sınırsız',
      custom: 'Özel',
      customUnit: 'MB/sn',
      customAria: 'Özel hız sınırı (MB/sn)',
      proxy: 'Proxy',
      proxyHint: 'Gerekmedikçe boş bırak. http, https, socks4 ya da socks5 adresi.',
      proxyPlaceholder: 'http://127.0.0.1:8080',
      proxyInvalid: 'Geçerli bir proxy adresi değil. Örnek: socks5://127.0.0.1:1080'
    },
    subtitles: {
      enabled: 'Altyazıları indir',
      enabledHint: 'Varsa seçili dillerde altyazı da indirilir.',
      langs: 'Diller',
      langsHint: 'İndirme penceresinde bu diller önceden seçili gelir.',
      embed: 'Videoya göm',
      embedHint: 'Altyazı video dosyasının içine eklenir (kayıpsız). Kapalıysa .srt olarak yanına kaydedilir.',
      auto: 'Otomatik altyazılar',
      autoHint: 'Elle hazırlanmış altyazı yoksa otomatik oluşturulanları da kullan.',
      addLang: 'Dil kodu ekle (ör. pt-BR)'
    },
    files: {
      embedThumbnail: 'Kapak görselini göm',
      embedThumbnailHint: 'Videonun küçük resmi ses dosyalarına ve MKV videolara eklenir. MP4 videolara eklenmez: orada kurgu programlarında fazladan bir video izi gibi görünebilir.',
      embedMetadata: 'Meta verileri ekle',
      embedMetadataHint: 'Başlık, kanal, tarih ve açıklama dosyaya yazılır.',
      embedChapters: 'Bölümleri ekle',
      embedChaptersHint: 'Videodaki bölüm işaretleri korunur.',
      playlistSubfolder: 'Oynatma listeleri için klasör',
      playlistSubfolderHint: 'Liste videoları, liste adını taşıyan bir klasöre kaydedilir.'
    },
    app: {
      clipboardWatch: 'Panoyu izle',
      clipboardWatchHint: 'Bir video linki kopyaladığında Yakala küçük bir öneri gösterir.',
      notify: 'Bildirimler',
      notifyHint: 'İndirme bitince Windows bildirimi göster.',
      closeToTray: 'Kapatınca tepsiye küçült',
      closeToTrayHint: 'Pencereyi kapatınca indirmeler arka planda sürer.',
      launchAtStartup: 'Windows ile başlat',
      launchAtStartupHint: 'Bilgisayar açılınca Yakala tepside hazır bekler.'
    },
    engine: {
      title: 'İndirme motoru',
      states: {
        checking: 'Kontrol ediliyor',
        installing: 'Kuruluyor',
        updating: 'Güncelleniyor',
        ready: 'Hazır',
        error: 'Sorun var'
      },
      components: {
        'yt-dlp': 'Site desteği ve indirme',
        ffmpeg: 'Kayıpsız birleştirme',
        ffprobe: 'Medya bilgisi',
        deno: 'YouTube için JavaScript'
      },
      sources: { bundled: 'Uygulamayla geldi', downloaded: 'İndirildi', system: 'Sistemde kurulu' },
      missing: 'Eksik',
      nodeFallback: (source: string): string => (source === 'electron' ? 'Yedek: Yakala’nın yerleşik Node’u' : 'Yedek: sistemdeki Node'),
      updateNow: 'Şimdi güncelle',
      updating: 'Güncelleniyor…',
      lastCheck: (rel: string) => `Son kontrol: ${rel}`,
      neverChecked: 'Henüz kontrol edilmedi',
      lastCheckFailed: (rel: string) => `Son denetim yapılamadı; yeniden denenecek (${rel})`,
      autoUpdate: 'Otomatik güncelle',
      autoUpdateHint: 'Siteler sık değişir; yt-dlp’yi güncel tutmak indirmelerin sorunsuz çalışmasını sağlar.',
      channel: 'Güncelleme kanalı',
      channelHint: 'Nightly en yeni düzeltmeleri hemen getirir, nadiren sorun çıkarabilir.',
      stable: 'Kararlı',
      nightly: 'Nightly'
    },
    about: {
      version: (v: string) => `Sürüm ${v}`,
      tagline: 'İnternetten ne istersen indir: dosyalar hızlı, videolar orijinal kalitesinde.',
      credits: 'Teşekkürler',
      creditsText: 'Yakala bu harika açık kaynak projelerle çalışır:',
      creditItems: {
        ytdlp: 'Site desteği ve indirme',
        ffmpeg: 'Kayıpsız birleştirme',
        deno: 'JavaScript çalışma ortamı',
        electron: 'Masaüstü kabuğu'
      },
      license: 'Lisans',
      licenseText:
        'Yakala özgür yazılımdır: Özgür Yazılım Vakfı’nın yayımladığı GNU Genel Kamu Lisansı’nın 3. sürümü ya da (dilersen) daha sonraki herhangi bir sürümü altında yeniden dağıtabilir ve değiştirebilirsin. Yakala yararlı olması umuduyla, ancak HİÇBİR GARANTİ olmadan dağıtılır; ayrıntılar lisans metnindedir.',
      licenseFile: 'Lisans metni',
      thirdPartyLicenses: 'Üçüncü taraf lisansları',
      sourceCode: 'Kaynak kodu',
      licensesMissing: 'Lisans dosyaları bulunamadı',
      privacy: 'Gizlilik',
      privacyText:
        'Tarayıcındaki oturum bilgilerin (çerezler) yalnızca istediğin indirme için kullanılır ve saklanmaz: Yakala onları kaydetmez, günlüğe de yazmaz. Sayfa okunurken ve video inerken geçici bir dosyada dururlar; iş biter bitmez bu dosya silinir. İndirme hemen başlasın diye sayfadan okunan video bilgileri (başlık, kaliteler, indirme bağlantıları) Yakala açıkken en fazla bir saat geçici klasörde tutulur; bu bilgilerin tutulduğu dosyada çerez bulunmaz. Yakala kapanınca ya da Windows kapanırken bu dosyaların hepsi silinir. Yakala bunu yapamadıysa, örneğin Windows onu beklemeden kapattıysa ya da elektrik kesildiyse, dosyaları bir sonraki açılışında siler.',
      shortcuts: 'Klavye kısayolları'
    }
  },

  /** Yakala's own updates (features/update). */
  update: updateTr,

  shortcuts: {
    paste: 'Linki yapıştır ve yakala',
    settings: 'Ayarlar',
    search: 'Listede ara',
    selectAll: 'Tümünü seç',
    pauseResume: 'Duraklat / sürdür',
    remove: 'Listeden kaldır',
    open: 'Dosyayı aç',
    menu: 'İşlem menüsü',
    escape: 'Seçimi kaldır / kapat'
  },

  extension: {
    title: 'Tarayıcı eklentisi',
    heroTitle: 'Videoların yanında bir “İndir” düğmesi',
    heroText: 'Eklentiyi kurduğunda tarayıcıda izlediğin videoların yanında zarif bir İndir düğmesi çıkar; istersen sürükleyip başka bir yere taşıyabilirsin. Tek tıkla, orijinal kalitede Yakala’ya gönderirsin.',
    notConnected: 'Henüz bağlı değil',
    waiting: 'Eklenti bekleniyor…',
    connected: 'Eklenti bağlı',
    connectedDetail: (parts: string) => parts,
    lastSeen: (rel: string) => `${rel} görüldü`,
    stepLabel: (n: number) => `Adım ${n}`,
    step1: 'Uzantılar sayfasını aç',
    // Says what to do in the new window before the click: that window covers Yakala afterwards.
    step1Text:
      'Kullandığın tarayıcıya tıkla. Yakala onu yeni bir pencerede açar ve uzantılar sayfasının adresini panoya kopyalar. Açılan pencerede adres çubuğuna tıkla, Ctrl+V ile yapıştır ve Enter tuşuna bas.',
    noBrowsers: 'Tarayıcı bulunamadı. Tarayıcının uzantılar sayfasını kendin aç: Chrome ve ondan türeyen tarayıcıların çoğunda adres çubuğuna chrome://extensions yazman yeter.',
    defaultBrowser: 'Varsayılan',
    pasteTitle: (browser: string) => `${browser} yeni bir pencerede açılıyor`,
    pasteSteps: 'Adres çubuğuna tıkla, “Ctrl+V” ile yapıştır ve “Enter” tuşuna bas. Uzantılar sayfası açılır.',
    typeTitle: (browser: string) => `${browser} için adres`,
    /** The browser opened, but the address is not on the clipboard. */
    typeStepsOpen: 'Adres çubuğuna bu adresi yaz ya da “Adresi kopyala” ile kopyalayıp yapıştır, sonra “Enter” tuşuna bas.',
    /** The browser could not be started. */
    typeStepsManual: 'Tarayıcını kendin aç, adres çubuğuna bu adresi yaz ya da yapıştır ve “Enter” tuşuna bas.',
    pasteWhy: 'Tarayıcılar bu sayfayı başka programların açmasına izin vermiyor. Bu yüzden adresi senin yapıştırman gerekiyor.',
    copyAddress: 'Adresi kopyala',
    // Quoted labels are shown bold without the quotes: no suffix right after a closing quote.
    step2: '“Geliştirici modu” anahtarını aç',
    step2Text: 'Chrome ve Brave’de sağ üstte, Edge’de sol menünün altında. Bilgisayarındaki bir eklentiyi yüklemene izin verir.',
    step2TextRight: 'Uzantılar sayfasının sağ üst köşesinde. Bilgisayarındaki bir eklentiyi yüklemene izin verir.',
    step2TextEdge: 'Sol menünün en altında. Bilgisayarındaki bir eklentiyi yüklemene izin verir.',
    developerMode: 'Geliştirici modu',
    // Not "Yakala klasörünü": Downloads\Yakala and the install folder are called Yakala too.
    step3: (button: string) => `“${button}” ile aşağıdaki klasörü seç`,
    // "Yolu kopyala" first: the clipboard still holds the extensions page address from step 1.
    step3Text: (button: string) =>
      `Önce aşağıdaki “Yolu kopyala” düğmesine bas. Sonra tarayıcıda “${button}” düğmesine bas, açılan pencerede alttaki “Klasör” kutusuna yapıştır (Ctrl+V) ve “Klasör Seç” düğmesine bas.`,
    step3Drag: 'Ya da “Klasörü göster” düğmesine bas ve seçili gelen “extension” klasörünü uzantılar sayfasına sürükleyip bırak.',
    // The other family's name for the button, when the guide is not sure which browser is used.
    step3EdgeNote: 'Edge’de “Paketlenmemiş öğe yükle” düğmesinin adı “Açılmışı yükle”.',
    step3ChromeNote: 'Chrome ve Brave’de “Açılmışı yükle” düğmesinin adı “Paketlenmemiş öğe yükle”.',
    // The browsers' own Turkish labels (Chrome/Brave vs. Edge), so the user finds the button.
    loadUnpacked: 'Paketlenmemiş öğe yükle',
    loadUnpackedEdge: 'Açılmışı yükle',
    showFolder: 'Klasörü göster',
    copyPath: 'Yolu kopyala',
    successTitle: 'Harika! Eklenti bağlandı.',
    successText: 'Artık tarayıcıda bir videonun üstüne geldiğinde İndir düğmesini göreceksin.',
    backToDownloads: 'İndirmelere dön',
    anotherBrowser: 'Başka bir tarayıcıya kur',
    privacy:
      'Eklenti yalnızca senin başlattığın indirmeler için ve kendini güncel tutmak için Yakala’yla konuşur. Oturum bilgilerin (çerezler) yalnızca o indirme için kullanılır ve saklanmaz; sayfa okunurken ve video inerken durdukları geçici dosya, iş biter bitmez silinir. Elektrik kesilmesi gibi bir durumda Yakala bu dosyayı bir sonraki açılışında siler.',
    openFailed: 'Tarayıcı açılamadı. Kendin açıp adresi adres çubuğuna yapıştırabilirsin.',
    // Chromium browsers whose own page was not checked (Opera, Yandex, Whale, Cốc Cốc): the button may read a little differently.
    step3LabelNote: 'Bu tarayıcıda düğmenin adı biraz farklı olabilir: “Geliştirici modu” açılınca üstte beliren “… yükle” düğmesine bas.',
    yandexNote:
      'Yandex Browser, Chrome Web Mağazası ve Opera eklentileri dışından kurulan eklentileri her yeniden başlatmada kapatır. O zaman eklentiyi uzantılar sayfasından yeniden açman gerekir; bunu istemiyorsan Chrome, Edge ya da Opera gibi başka bir tarayıcı kullan.',
    /** Firefox and its forks (LibreWolf, Waterfox, Zen, Floorp): the signed add-on file, then pairing. */
    firefox: {
      comingTitle: 'Firefox sürümü yakında',
      comingText: (browsers: string) =>
        `${browsers} için Yakala eklentisi hazırlanıyor. O zamana kadar Chrome, Edge, Brave ya da Opera gibi bir tarayıcı kullanabilirsin.`,
      step1: (browser: string) => `Eklentiyi ${browserCase(browser, 'dative')} ekle`,
      step1Text: (browser: string) => `Aşağıdaki ${browser} düğmesine bas. Yakala eklenti dosyasını ${browserCase(browser, 'locative')} açar.`,
      openingTitle: (browser: string) => `${browser} açılıyor`,
      openingText: (browser: string) =>
        `${browser}, eklentiyi eklemek isteyip istemediğini sorar. Sormazsa “Dosyayı göster” düğmesine bas ve seçili gelen dosyayı bir ${browser} penceresine sürükleyip bırak.`,
      failedText: (browser: string) =>
        `${browser} açılamadı. “Dosyayı göster” düğmesine bas ve seçili gelen dosyayı bir ${browser} penceresine sürükleyip bırak.`,
      showFile: 'Dosyayı göster',
      step2: (browser: string) => `${browserCase(browser, 'locative')} “Ekle” düğmesine bas`,
      step2Text: (browser: string) =>
        `${browser}, Yakala’nın hangi izinleri istediğini gösterir ve eklentiyi eklemek isteyip istemediğini sorar. İstersen gizli pencerelerde de çalışmasına izin verebilir, düğmesini araç çubuğuna sabitleyebilirsin.`,
      step3: 'Bağlantıyı onayla',
      step3Text: (browser: string) =>
        `${browserCase(browser, 'locative')} araç çubuğundaki Yakala simgesine tıkla ve “Bağlan” düğmesine bas. Eklenti kısa bir kod gösterir, Yakala da aynı kodu gösterip onay ister. Kodlar aynıysa “Bağla” düğmesine bas.`
    },
    /** Yakala's window when a browser add-on asks to pair (PairDialog). */
    pairing: {
      title: (browser?: string) =>
        browser ? `${browserCase(browser, 'locative')}ki Yakala eklentisi bağlanmak istiyor` : 'Bir tarayıcıdaki Yakala eklentisi bağlanmak istiyor',
      codeLabel: 'Tarayıcıdaki kod:',
      text: 'Bu kod, tarayıcıdaki Yakala eklentisinin gösterdiği kodla aynıysa “Bağla” düğmesine bas. Bağlantıyı sen başlatmadıysan ya da kodlar farklıysa “Reddet” düğmesine bas.',
      allow: 'Bağla',
      deny: 'Reddet',
      expiresIn: (time: string) => `${time} içinde geçersiz olur`,
      connected: (browser: string) => `${browser} bağlandı`,
      denied: 'Bağlantı isteği reddedildi',
      expired: 'Bağlantı isteğinin süresi doldu',
      failed: 'Bağlantı isteği yanıtlanamadı'
    },
    /** Settings › Bağlantılar: browsers connected through a pairing. */
    paired: {
      title: 'Eşleştirilen tarayıcılar',
      hint: 'Firefox gibi tarayıcılar Yakala’ya bir kez onay verilerek bağlanır. Bağlantıyı kaldırırsan o tarayıcıdaki eklenti yeniden onay ister.',
      unpair: 'Bağlantıyı kaldır',
      unpaired: (browser: string) => `${browser} bağlantısı kaldırıldı`,
      unpairFailed: 'Bağlantı kaldırılamadı',
      unknownBrowser: 'Tarayıcı eklentisi'
    }
  },

  onboarding: {
    stepOf: (i: number, n: number) => `Adım ${i}/${n}`,
    welcomeTitle: 'Yakala’ya hoş geldin',
    welcomeText: 'İnternetten ne istersen tek tıkla indir: dosyalar hızlı, videolar orijinal kalitesinde.',
    features: [
      { title: 'Orijinal kalite', text: 'Yeniden kodlama yok, kayıp yok.' },
      { title: 'Tek tık', text: 'Linki yapıştır, en uygun kalite zaten seçili.' },
      { title: 'Her yerde', text: 'YouTube’dan Instagram’a yüzlerce site.' }
    ],
    folderTitle: 'İndirmeler nereye kaydedilsin?',
    folderText: 'İstediğin zaman Ayarlar’dan değiştirebilirsin.',
    useTitle: 'Senin için hangisi önemli?',
    useWatch: 'En yüksek kalite',
    useEdit: 'Her yerde açılsın',
    useWatchHint: 'Orijinal akışlar, en yüksek çözünürlük. Kodek AV1 ya da VP9 olabilir; bazı telefonlar, TV’ler ve programlar açamayabilir.',
    useEditHint: 'H.264 · AAC, MP4: telefonlar, TV’ler, mesajlaşma uygulamaları ve DaVinci Resolve gibi kurgu programları dönüştürmeden açar. YouTube’da genelde en fazla 1080p.',
    extTitle: 'Tarayıcı eklentisini kur',
    extText: 'Eklentiyle videoların yanında bir İndir düğmesi çıkar. Kurulum bir dakika sürer.',
    install: 'Eklentiyi kur',
    later: 'Şimdilik geç',
    doneTitle: 'Hazırsın!',
    doneText: 'Bir video linki kopyala ve Yakala’da Ctrl+V’ye bas. Gerisini biz hallederiz.',
    start: 'Başlayalım',
    finish: 'Yakalamaya başla'
  },

  crash: {
    title: 'Bir şeyler ters gitti',
    text: 'Arayüz beklenmedik bir hatayla karşılaştı. İndirmelerin arka planda devam ediyor.',
    reload: 'Arayüzü yeniden yükle'
  }
}

export type Dict = typeof tr
