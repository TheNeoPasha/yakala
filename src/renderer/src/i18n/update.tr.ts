/** Turkish texts of Yakala's own updates: the banner, the window and Settings › Hakkında (features/update). */
import type { AppUpdateOff, AppUpdateProblem } from '../../../shared/app-update'

type Text = { title: string; hint: string }

export const updateTr = {
  whatsNew: 'Yenilikler',
  update: 'Güncelle',
  updateNow: 'Şimdi güncelle',
  updateWhenDone: 'İndirmeler bitince güncelle',
  later: 'Sonra',
  stop: 'İptal',
  releasePage: 'Sürüm sayfası',
  restart: 'Yakala’yı yeniden başlat',
  ok: 'Tamam',

  banner: {
    offer: (v: string) => `Yakala ${v} çıktı`,
    offerHint: 'Yenilikleri gör ya da hemen güncelle. Ayarların ve indirme listen olduğu gibi kalır.',
    downloading: (v: string) => `Yakala ${v} indiriliyor`,
    downloadingHint: (done: string, total: string) => `${done} / ${total} · Bu sırada Yakala’yı kullanmaya devam edebilirsin.`,
    verifying: 'Kurulum dosyası doğrulanıyor',
    verifyingHint: 'Eksiksiz inip inmediğine ve gerçekten Yakala’dan gelip gelmediğine bakılıyor.',
    waiting: (v: string) => `Yakala ${v} kurulmaya hazır`,
    waitingHint: 'İndirmelerin bitince Yakala kapanacak, güncellenecek ve yeniden açılacak.'
  },

  dialog: {
    title: (v: string) => `Yakala ${v}`,
    list: 'Yenilikler',
    what: 'Güncelleyince Yakala kapanır, yeni sürüm kurulur ve Yakala yeniden açılır. Bu genelde bir iki dakika sürer. Ayarların ve indirme listen olduğu gibi kalır.',
    running: (n: number) =>
      n === 1
        ? 'Bir indirme sürüyor. Bitmesini bekleyebilirsin. Hemen güncellersen duraklatılır ve Yakala açılınca kendiliğinden devam eder. Tarayıcıdaki oturumunla inen videolar kaldığı yerden süremeyebilir; onları tarayıcıda eklentiyle yeniden indirirsin.'
        : `${n} indirme sürüyor. Bitmelerini bekleyebilirsin. Hemen güncellersen duraklatılır ve Yakala açılınca kendiliğinden devam eder. Tarayıcıdaki oturumunla inen videolar kaldığı yerden süremeyebilir; onları tarayıcıda eklentiyle yeniden indirirsin.`,
    ai: 'Güncellemeden sonra açık olan yapay zekâ uygulamanı yeniden başlat: oradaki Yakala bağlantısı kurulum sırasında kapanabilir.'
  },

  countdown: {
    title: (s: number) => `Yakala ${s} saniye içinde kapanıp güncellenecek`,
    hint: 'Kurulum bitince kendiliğinden açılır.'
  },

  installing: {
    title: 'Yakala güncelleniyor',
    hint: 'Yakala birazdan kapanacak ve kurulum bitince kendiliğinden açılacak.',
    slow: 'Windows kurulum dosyasını denetliyor. Bu biraz sürebilir.'
  },

  news: {
    title: (v: string) => `Yakala ${v} kuruldu`,
    hint: 'Ayarların ve indirme listen yerinde.'
  },

  about: {
    title: 'Güncellemeler',
    upToDate: 'Yakala güncel',
    checking: 'Denetleniyor…',
    never: 'Henüz denetlenmedi',
    lastCheck: (rel: string) => `Son denetim: ${rel}`,
    check: 'Güncellemeleri denetle',
    auto: 'Yeni sürümleri kendiliğinden denetle',
    autoHint:
      'Yakala açılınca ve günde bir kez, yayımlandığı GitHub sitesinde yeni sürüm var mı diye bakar. Senin hakkında bir şey göndermez; GitHub, her siteye girdiğinde olduğu gibi IP adresini görür. Sen “Güncelle” demeden hiçbir şey indirilmez ve kurulmaz.',
    off: {
      development: 'Geliştirme sürümü kendini güncellemez.',
      test: 'Deneme profiliyle açılan Yakala kendini güncellemez.',
      'not-installed': 'Bu Yakala kurulum yapılmadan çalıştırılıyor, bu yüzden kendini güncelleyemez.',
      'no-key': 'Bu Yakala kendini güncellemez.'
    } satisfies Record<AppUpdateOff, string> as Record<AppUpdateOff, string>
  },

  blocked: {
    windows: (v: string, need: string): Text => ({
      title: `Yakala ${v} için Windows’u güncellemen gerekiyor`,
      hint: `Bu sürüm Windows ${need} ya da daha yenisini istiyor. Kullandığın Yakala çalışmaya devam eder.`
    }),
    byHand: (v: string): Text => ({
      title: `Yakala ${v} elle kurulmalı`,
      hint: 'Bu sürüme geçmek için kurulum dosyasını sürüm sayfasından bir kez indirip çalıştır. Ayarların ve indirme listen korunur.'
    })
  },

  problems: {
    offline: { title: 'İnternet bağlantısı yok', hint: 'Bağlantını kontrol edip yeniden dene.' },
    unreachable: { title: 'GitHub’a ulaşılamadı', hint: 'Yeni sürümlerin yayımlandığı bu site yanıt vermiyor ya da bulunduğun ağda engelli olabilir. Biraz sonra yeniden dene.' },
    'not-found': { title: 'Güncelleme bulunamadı', hint: 'Yeni sürümün dosyaları henüz yüklenmemiş ya da kaldırılmış olabilir. Daha sonra yeniden dene.' },
    unreadable: { title: 'Güncelleme bilgisi okunamadı', hint: 'Bir otel ya da kafe ağındaysan önce o ağa giriş yapman gerekebilir. Sonra yeniden dene.' },
    untrusted: { title: 'Güncelleme bilgisi doğrulanamadı', hint: 'Yakala’dan geldiği kesin olmadığı için kullanılmadı ve hiçbir şey indirilmedi. Haftalarca böyle kalırsa Yakala’nın GitHub sayfasında bir açıklama var mı diye bak.' },
    mismatch: { title: 'Kurulum dosyası doğrulanamadı', hint: 'İnen dosya Yakala’nın yayımladığı dosya değil: bozuk inmiş ya da değiştirilmiş olabilir. Hiç çalıştırılmadan silindi. Yeniden deneyebilirsin.' },
    'disk-full': { title: 'Diskte yeterli yer yok', hint: 'Güncelleme için geçici olarak daha çok boş yer gerekiyor. Biraz yer açıp yeniden dene.' },
    'cannot-write': { title: 'Kurulum dosyası kaydedilemedi', hint: 'Yakala kendi klasörüne yazamadı; antivirüs programın engelliyor olabilir. Yeniden dene ya da yeni sürümü sürüm sayfasından indirip kendin kur.' },
    gone: { title: 'Kurulum dosyası kayboldu', hint: 'Antivirüs programın onu karantinaya almış olabilir. Yeniden dene ya da yeni sürümü sürüm sayfasından indirip kendin kur.' },
    'start-failed': { title: 'Kurulum başlatılamadı', hint: 'Windows ya da antivirüs programın engellemiş olabilir. Yeni sürümü sürüm sayfasından indirip kendin kurabilirsin.' },
    'install-failed': { title: 'Güncelleme tamamlanamadı', hint: 'Yakala eski sürümüyle çalışıyor, bir şey kaybolmadı. Yeniden dene ya da yeni sürümü sürüm sayfasından indirip kendin kur.' },
    'inside-package': { title: 'Yakala buradan güncellenemez', hint: 'Yakala’yı yeniden başlatman gerekiyor. Yandaki düğmeye bas, sonra yeniden güncelle.' }
  } satisfies Record<AppUpdateProblem, Text> as Record<AppUpdateProblem, Text>,
  /** Instead of the hint of 'disk-full', when the amount is known. */
  diskNeeds: (bytes: string) => `Güncelleme için geçici olarak yaklaşık ${bytes} boş yer gerekiyor; çoğu kurulumdan sonra geri açılır. Yer açıp yeniden dene.`,

  /** The browser extension in the install folder is newer than the one a browser runs. */
  extensionOld: (browser: string, version: string) =>
    `${browser} eklentinin eski sürümünü (${version}) çalıştırıyor. Tarayıcıyı bir kez kapatıp aç. Olmazsa bilgisayarını yeniden başlat ya da uzantılar sayfasında Yakala’nın yenile düğmesine bas.`
}
