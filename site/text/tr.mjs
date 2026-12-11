/**
 * Every word of the Turkish page, which is the original. Plain text; **bold** and [link](address) are the only
 * marks (page.mjs turns them into HTML, everything else is escaped). Every other language's file has exactly the
 * same shape (tests/site/text.test.ts); index.mjs lists them all. {version} and {size} come from the release the page is built for, {repo} is the
 * repository's address and {root} the site's own, as the page reaches it. A question or a note may have a third
 * part, the version that brought what it says: the page of an older release leaves it out.
 */
export default {
  lang: 'tr',
  name: 'Türkçe',
  locale: 'tr_TR',
  meta: {
    title: 'Yakala: Windows için ücretsiz video indirme programı',
    description:
      'Linki yapıştır, videoyu orijinal kalitede bilgisayarına kaydet. YouTube, Instagram, X, TikTok ve başka birçok sitede çalışır. Ücretsiz, reklamsız, açık kaynak.',
    ogTitle: 'Yakala: gördüğün videoyu yakala',
    ogDescription: 'Windows için ücretsiz ve açık kaynak video indirici. Linkle, tarayıcıdaki düğmeyle ya da yapay zekâ uygulamanla çalışır.',
    ogAlt: 'Yakala’nın penceresinde örnek videolar orijinal kalitede iniyor',
    // Under the headline in the picture a shared link shows (scripts/site-pictures.mjs).
    card: 'Windows için ücretsiz, açık kaynak video indirici'
  },
  skip: 'İçeriğe geç',
  nav: { label: 'Sayfa', demo: 'Canlı demo', ai: 'Yapay zekâ', safe: 'Güvenli mi?', source: 'GitHub', languages: 'Dil' },
  hero: {
    line1: 'Gördüğün videoyu',
    line2: 'yakala',
    lead: 'Linki yapıştır ya da tarayıcıda videonun yanındaki İndir düğmesine bas. Yakala videoyu, sitenin sunduğu orijinal kalitede Windows bilgisayarına kaydeder.',
    facts: ['Ücretsiz', 'Reklam yok', 'Hesap yok', 'Açık kaynak'],
    demo: 'Kurmadan dene'
  },
  get: {
    title: 'Yakala {version}',
    system: 'Windows 10 ve 11, 64 bit',
    size: '{size} MB',
    from: 'GitHub’dan iner',
    button: 'İndir',
    started: 'Tarayıcın indiriyor. Bitince:',
    steps: [
      'Tarayıcı dosyanın çok indirilmediğini söyleyip uyarırsa dosyayı sakla. Chrome’da **Şüpheli dosyayı indir**’e bas. Edge’de dosyanın yanındaki **…** menüsünden **Sakla**’yı seç, sonra **Daha fazla göster**’e ve **Yine de sakla**’ya bas.',
      'Dosyayı aç. “Windows kişisel bilgisayarınızı korudu” penceresinde önce **Ek bilgi**’ye, sonra **Yine de çalıştır**’a bas.',
      'Kurulum başka bir şey sormadan biter ve Yakala açılır.'
    ],
    why: 'Neden uyarı çıkıyor?',
    elsewhere: 'Yakala bir Windows programı. Bu sayfanın linkini kendine gönder, bilgisayarında aç.',
    send: 'Linki gönder',
    copied: 'Link kopyalandı',
    anyway: 'Dosyayı yine de indir'
  },
  window: {
    alt: 'Yakala’nın ana penceresinde örnek indirmelerin listesi: biri iniyor, biri birleştiriliyor, biri duraklatılmış, diğerleri bitmiş',
    caption: 'Yakala’nın gerçek penceresi, örnek videolarla.',
    try: 'Burada dene',
    frame: 'Yakala’nın canlı demosu'
  },
  ways: {
    title: 'Yakalamanın üç yolu',
    paste: {
      title: 'Linki yapıştır',
      text: 'Linki kopyala, Yakala’da **Ctrl+V**’ye bas. Tercih ettiğin kalite seçili gelir, Enter’a basınca iner. Çözünürlüğü, dosya türünü ve boyutu indirmeden önce görürsün.',
      alt: 'Kısa video: link yapıştırılıyor, “En uyumlu” kalite seçiliyor, indirme başlıyor ve tamamlanıyor',
      note: 'Bu videoda indirme hızlandırıldı.',
      stop: 'Videoyu durdur',
      play: 'Videoyu oynat'
    },
    browser: {
      title: 'Tarayıcıda İndir’e bas',
      text: 'Eklenti, videonun yanına bir **İndir** düğmesi koyar. Kaliteyi sayfadan çıkmadan seçersin. Düğmeyi sürükleyip istediğin yere taşıyabilirsin.',
      note: 'Eklenti Yakala’yla birlikte gelir, mağazada bulamazsın. Bir kez kurarsın, Yakala adımları tek tek gösterir. Chrome, Edge, Brave, Opera ve Vivaldi’de çalışır. Firefox sürümü yakında çıkacak.',
      alt: 'Bir web sayfasında videonun üstündeki İndir düğmesi ve açılan kalite listesi'
    }
  },
  ai: {
    title: 'Yapay zekâna söyle, indirsin',
    lead: 'Yakala, bilgisayarındaki yapay zekâ uygulamasına bağlanabilir. Yakala’da bir kez **Bağla**’ya bas, sonra videoyu sohbette istemen yeter.',
    you: 'Sen',
    app: 'Yapay zekâ uygulaman',
    ask: 'Şu videoyu Yakala ile indir, D:\\Videolar klasörüne koy: youtube.com/watch?v=…',
    row: { title: 'Ege’de Yelken, Birinci Gün', meta: ['YouTube', '1080p60', 'H.264 · AAC', 'MP4'], lossless: 'Kayıpsız', done: 'Tamamlandı · 742 MB' },
    answer: 'İndirdim. Dosya burada:',
    path: 'D:\\Videolar\\Ege’de Yelken, Birinci Gün.mp4',
    points: [
      ['Dosyanın yerini öğrenir.', 'Uygulaman dosyanın tam yolunu alır ve sonraki işinde kullanabilir.'],
      ['En uyumlu sürümü indirir.', 'Başka kalite istemezsen H.264 ve AAC içeren bir MP4 iner.'],
      ['Sınırı bellidir.', 'Bu yolla yalnızca video, ses, resim ve altyazı kaydedilir. Program dosyası inmez, Windows’un başlangıç klasörüne bir şey yazılmaz.']
    ],
    appsTitle: 'Tek tıkla bağlananlar',
    apps: ['Claude Code', 'Claude Desktop', 'ChatGPT masaüstü ve Codex', 'Cursor', 'VS Code (GitHub Copilot)', 'Gemini CLI', 'GitHub Copilot CLI', 'LM Studio', 'Windsurf / Devin'],
    appsNote: 'MCP sunucusu ekleyebilen başka uygulamalar için hazır ayarlar Yakala’nın içinde. Uygulamanın bilgisayarında kurulu olması gerekir çünkü web sürümleri oradaki programları başlatamaz.',
    developers: 'Geliştiriciler için: Yakala, bilgisayarında çalışan bir MCP sunucusuyla gelir. Üç aracı var: **download**, **info** ve **status**. [Ayrıntılar README’de]({repo}/blob/main/README.md#yapay-zekâ-bağlantısı-mcp).'
  },
  quality: {
    title: 'Kayıpsız ne demek?',
    text: 'Siteler bir videoyu çoğu zaman görüntü ve ses olarak iki parça hâlinde tutar. Yakala ikisini de olduğu gibi indirir ve tek dosyada birleştirir. Görüntü yeniden sıkıştırılmaz.',
    stages: [
      ['Görüntü indiriliyor (1/2)', 'AV1 · 4K60'],
      ['Ses indiriliyor (2/2)', 'Opus'],
      ['Birleştiriliyor (kayıpsız)', 'MKV']
    ],
    options: [
      { name: 'En iyi', chips: ['4K', 'AV1', 'MKV'], text: 'Sitenin verdiği en yüksek çözünürlük. Arşivlemek ve bilgisayarda izlemek için.' },
      {
        name: 'En uyumlu',
        chips: ['1080p', 'H.264', 'MP4'],
        text: 'Telefon, TV, mesajlaşma uygulamaları ve kurgu programları (DaVinci Resolve, Premiere gibi) dönüştürmeden açar. YouTube’da bu sürüm genelde en fazla 1080p olur.'
      },
      { name: 'Sadece ses', chips: ['Opus', 'M4A', 'MP3'], text: 'Orijinal ses olduğu gibi iner. MP3 istersen dönüştürülür. Tek kayıplı seçenek odur ve üzerinde yazar.' }
    ]
  },
  limits: {
    title: 'Yapamadıkları',
    items: [
      ['Yalnızca Windows’ta çalışır', 'Windows 10 ve 11, 64 bit. Telefon, Mac ve Linux sürümü yok.'],
      ['DRM korumalı içeriği indirmez', 'Film, dizi ve müzik aboneliklerinin çoğu böyledir. Yakala korumayı aşmaz ve sana bunu açıkça söyler.'],
      ['Canlı yayını kaydetmez', 'Yayın bittikten sonra kaydı indirmeyi dene.'],
      ['Giriş isteyen videolarda eklenti gerekir', 'Eklenti, tarayıcıda açık olan oturumunu yalnızca o indirme için kullanır. Yakala onu saklamaz.'],
      ['Kurulum dosyası imzasız', 'Kod imzalama sertifikası paralı. Bu yüzden Windows ilk açılışta uyarır. [Ayrıntısı aşağıda](#guvenli-mi).'],
      ['Kurulum dosyası büyük', 'Video motorları (yt-dlp, FFmpeg, Deno) içinde geldiği için {size} MB. Kurulurken yaklaşık 2 GB boş yer ister, kurulunca yaklaşık 700 MB kaplar.']
    ]
  },
  safe: {
    id: 'guvenli-mi',
    title: 'Bu dosya güvenli mi?',
    text: 'Haklı bir soru. Yakala’nın [kaynak kodu açık]({repo}) ve kurulum dosyası GitHub’dan iniyor.',
    canCheck: 'İndirdiğin dosyanın oradaki dosya olduğunu kendin de denetleyebilirsin.',
    whyTitle: 'Windows neden uyarıyor?',
    why: 'Dosyada parayla alınan dijital imza yok. Dosya yeni olduğu için Microsoft ve tarayıcılar onu henüz tanımıyor. Uyarı, virüs bulunduğu anlamına gelmez ama dosyanın temiz olduğunu da göstermez. Bu yüzden Yakala’yı yalnızca bu sayfadan ya da GitHub’dan indir.',
    sac: 'Windows 11’de **Akıllı Uygulama Denetimi** açıksa Windows imzasız programı hiç çalıştırmaz ve “yine de” seçeneği sunmaz. O bilgisayara Yakala kurulamaz. Yakala için bu korumayı kapatmanı önermeyiz.',
    antivirus: 'Bazı antivirüs programları Yakala’nın kullandığı yt-dlp.exe’yi yanlışlıkla şüpheli bulur ve karantinaya alır. Emin olmak istersen dosyayı antivirüs firmasına gönderip sorabilirsin.',
    doTitle: 'Nereye basacaksın?',
    dialogs: {
      browser: { title: 'Tarayıcı', text: 'Bu dosya çok indirilen bir dosya olmadığı için tehlikeli olabilir', link: 'Şüpheli dosyayı indir', hint: 'Chrome’daki yazılar. Edge’de: … › Sakla › Daha fazla göster › Yine de sakla' },
      windows: { title: 'Windows kişisel bilgisayarınızı korudu', text: 'Önce “Ek bilgi” yazısına bas. Düğme ondan sonra çıkar.', link: 'Ek bilgi', button: 'Yine de çalıştır', hint: 'Windows’un mavi penceresi' }
    },
    checkTitle: 'Dosyayı kendin denetle',
    check: '[SHA256SUMS.txt]({repo}/releases/latest/download/SHA256SUMS.txt) dosyasını da aynı klasöre indir. Klasörün adres çubuğuna **powershell** yazıp Enter’a bas ve şunu yapıştır:',
    command: "if (Select-String (Get-FileHash Yakala-Setup.exe).Hash SHA256SUMS.txt -Quiet) { 'Dosya doğru.' } else { 'Dosya farklı: çalıştırma.' }",
    copy: 'Kopyala',
    copied: 'Kopyalandı',
    checkNote: '“Dosya doğru.” yazısı, dosyanın GitHub’a yüklenenle aynı olduğunu gösterir. Kırmızı bir hata çıkarsa iki dosyanın da bu klasörde olduğuna ve adlarının tam böyle yazıldığına bak. Programın ne yaptığını kaynak kodundan görebilirsin.',
    updates: [
      'Güncellemelerde buna gerek yok',
      'Bu denetim, dosyayı elle indirdiğin ilk kurulum için. Yakala 1.0.6’dan beri kendini günceller. Sen **Güncelle**’ye basınca yeni sürümü indirir, gerçekten Yakala’dan geldiğini projenin kendi imzasıyla denetler ve ondan sonra kurar. İmza doğru değilse dosyayı çalıştırmaz.',
      '1.0.6'
    ]
  },
  privacy: {
    id: 'gizlilik',
    title: 'Gizlilik',
    items: [
      ['Yakala', 'Hesap istemez, kullanımını kimseye bildirmez, reklam göstermez. İnternete yalnızca indirdiğin siteler ve güncellemeler için çıkar. Eklentinin gönderdiği çerezler yalnızca o indirme için kullanılır ve iş bitince silinir.'],
      [
        'Güncellemeler',
        'Yakala açılınca ve günde bir kez GitHub’da yeni sürüm olup olmadığına bakar. Bunu yaparken senin hakkında bir şey göndermez. GitHub, her siteye girdiğinde olduğu gibi IP adresini görür. İstemezsen Ayarlar › Hakkında bölümünde **Yeni sürümleri kendiliğinden denetle** seçeneğini kapat.',
        '1.0.6'
      ],
      ['Bu sayfa', 'Çerez, reklam ve izleyici yok. Sayfayı GitHub barındırır ve güvenlik için ziyaretçilerin IP adresini kaydeder.']
    ]
  },
  faq: {
    title: 'Sık sorulanlar',
    items: [
      ['Gerçekten ücretsiz mi?', 'Evet. Deneme süresi, ücretli sürüm ya da reklam yok. Yakala, GPL-3.0 lisanslı özgür yazılım.'],
      [
        'Hangi sitelerde çalışır?',
        'YouTube, Instagram, X, TikTok, Facebook, Vimeo, Twitch, Reddit, SoundCloud ve yt-dlp’nin desteklediği yüzlerce site. Desteklenmeyen sayfalarda eklenti, sayfanın oynattığı videoyu yakalamayı dener. Siteler sık değiştiği için video motoru günde bir kez kendini günceller.'
      ],
      [
        'Hangi dillerde?',
        'Türkçe, İngilizce, Almanca, İspanyolca, İtalyanca, Portekizce (Brezilya), Rusça ve Endonezce. Yakala, Windows hangi dildeyse o dilde açılır; Ayarlar › Genel › Dil’den değiştirebilirsin. Tarayıcı eklentisi de aynı dili kullanır.',
        '1.0.7'
      ],
      [
        'Videonun yalnızca bir kısmını indirebilir miyim?',
        'Evet. Linki yapıştırınca açılan pencerede **Bir kısmını indir**’e bas, başlangıcı ve bitişi yaz. YouTube gibi videoyu parça parça veren sitelerde genelde yalnızca o kısım iner. Videoyu tek dosya olarak veren sitelerde Yakala tamamını indirip o kısmı keser. Kalite bozulmasın diye video, seçtiğin andan birkaç saniye önce başlayabilir.',
        '1.0.6'
      ],
      [
        'Video indirmek yasal mı?',
        'Kendi videoların, açık lisanslı videolar ve sahibinin izin verdikleri için sorun yok. Başkasının videosunda telif hakkı ve sitenin kullanım koşulları geçerlidir. Bunlara uymak senin sorumluluğunda.'
      ],
      ['İndirdiğim video telefonda neden açılmıyor?', 'En yüksek kalite çoğu zaman AV1 ya da VP9 ile gelir ve bazı cihazlar bunu açamaz. Kalite listesinden **En uyumlu** satırını seç.'],
      ['Instagram Reels indirir mi?', 'Herkese açık Reels videoları çoğu zaman linki yapıştırınca iner. Instagram giriş isterse tarayıcı eklentisini kullan. Eklenti, tarayıcıda açık olan oturumunla indirir.']
    ]
  },
  end: {
    title: 'Yakala’yı indir',
    legal: 'Yalnızca indirme hakkın olan içeriği indir. Yakala, adı geçen sitelerle ve uygulamalarla bağlantılı değildir. Adlar sahiplerine aittir.',
    links: [
      ['Kaynak kodu', '{repo}'],
      ['Sürümler', '{repo}/releases'],
      ['Sorun bildir', '{repo}/issues/new/choose'],
      ['Kullanım rehberi', '{repo}#readme'],
      ['Güvenlik', '{repo}/security/policy'],
      ['Lisans', '{repo}/blob/main/LICENSE'],
      ['Üçüncü taraf lisansları', '{root}lisanslar.txt']
    ]
  },
  notFound: { title: 'Bu sayfa yok', text: 'Link eski ya da yanlış yazılmış olabilir.', home: 'Ana sayfaya dön' }
}
