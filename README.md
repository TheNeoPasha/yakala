# Yakala

**Gördüğün her videoyu orijinal kalitesinde, tek tıkla indir.**

Yakala, Windows için bir video ve dosya indiricidir: çoklu bağlantıyla hızlı indirir, indirmeleri duraklatıp kaldığı yerden sürdürür, tarayıcıdaki videoları yakalar. Öne çıkanlar:

- **Kayıpsız:** Videolar sitenin sunduğu orijinal akışlarla indirilir. Görüntü ve ses yeniden kodlanmaz, sadece birleştirilir. Tek istisna, adı üstünde "dönüştürülür" yazan MP3 seçeneğidir.
- **Binlerce site:** YouTube, Instagram, X, TikTok, Facebook, Vimeo, Dailymotion, Twitch, SoundCloud, Reddit ve yt-dlp'nin desteklediği 1800'den fazla site. Desteklenmeyen sayfalarda eklenti, sayfanın oynattığı videoyu (MP4, HLS, DASH) ağdan yakalar.
- **Tek tık:** Linki yapıştır, en iyi kalite zaten seçili gelir; Enter'a bas, iner. Tarayıcıda videonun üstüne gelince hemen yanında bir **İndir** düğmesi çıkar; düğmeyi sürükleyip istediğin yere taşıyabilirsin.
- **Her yerde açılır:** "En uyumlu" seçeneği H.264 + AAC MP4 verir. Telefonlar, TV'ler, mesajlaşma uygulamaları, oynatıcılar ve DaVinci Resolve ile Premiere gibi kurgu programları bu dosyayı dönüştürmeden açar; yine yeniden kodlama yoktur.
- **Hızlı ve sağlam:** Dosyalar için çoklu bağlantı ve kaldığı yerden devam; videolar için parça parça indirme. Kuyruk, otomatik yeniden deneme, hız sınırı. Uygulama kapanınca indirmeler kaybolmaz.
- **Gizli:** Her şey senin bilgisayarında çalışır. Eklentinin gönderdiği oturum bilgileri (çerezler) yalnızca istediğin indirme için kullanılır ve saklanmaz: indirme listesine, ayarlara ya da günlüğe yazılmaz, indirme tamamlanana ya da listeden kaldırılana kadar yalnızca bellekte durur. yt-dlp sayfayı okurken ve videoyu indirirken onları `%TEMP%\yakala` içindeki geçici bir dosyadan okur; bu dosya yt-dlp işini bitirir bitirmez silinir. İndirme hemen başlasın diye sayfadan okunan video bilgileri (başlık, kaliteler, indirme bağlantıları) Yakala açıkken aynı klasörde en fazla bir saat tutulur. Bu bilgilerin tutulduğu dosyaya çerez yazılmaz; sayfa oturum bilgilerinle okunduysa dosya, indirme onu okur okumaz silinir. Yakala kapanınca ya da Windows kapanırken bu dosyaların hepsi silinir; Yakala bunu yapamadıysa (örneğin Windows onu beklemeden kapattıysa ya da elektrik kesildiyse) dosyaları bir sonraki açılışında siler.

## Kurulum

1. `Yakala-Setup-<sürüm>.exe` dosyasını çalıştır. Kurulum yönetici izni istemez; uygulama senin kullanıcı klasörüne (`%LOCALAPPDATA%\Programs\yakala`) kurulur ve masaüstüne kısayol koyar.
2. Uygulama imzasız olduğu için Windows **"Windows kişisel bilgisayarınızı korudu"** uyarısı gösterebilir. **Ek bilgi → Yine de çalıştır** de.
3. İlk açılışta indirme klasörünü seç (varsayılan: İndirilenler klasöründeki Yakala klasörü, yani `C:\Users\<adın>\Downloads\Yakala`). Yakala bir de senin için hangisinin önemli olduğunu sorar: **En yüksek kalite** ya da **Her yerde açılsın**. İkincisini seçersen kalite seçicide telefonların, TV'lerin, mesajlaşma uygulamalarının ve kurgu programlarının doğrudan açtığı H.264 · AAC MP4 satırı (**En uyumlu**) hazır seçili gelir.

### Tarayıcı eklentisi

Eklenti Windows'ta kullanılan tarayıcıların hepsinde çalışır:

- **Chrome ve onun üzerine kurulu tarayıcılar:** Chrome, Edge, Brave, Opera, Opera GX, Opera Air, Vivaldi, Yandex Browser, Chromium, Thorium, Comet, Naver Whale ve Cốc Cốc. Eklenti mağazada değil, uygulamayla birlikte gelir ve tarayıcının uzantılar sayfasından bir kez yüklenir.
- **Firefox ve onun üzerine kurulu tarayıcılar:** Firefox, LibreWolf, Waterfox, Zen ve Floorp. Bunlar yalnızca Mozilla'nın imzaladığı eklentileri kurar; Yakala imzalı Firefox eklentisini de birlikte getirir. Firefox 153 ya da daha yenisi gerekir. İmzalı sürüm henüz kuruluma girmediyse kurulum sayfası "Firefox sürümü yakında" der.

Yakala bilgisayarında hangi tarayıcıların kurulu olduğunu kendisi bulur ve kurulum sayfasında onları listeler; varsayılan tarayıcın en başta durur. Sayfa üç yerden açılır: sol alttaki **Eklentiyi kur** kartı, **Ayarlar → Bağlantılar → Eklentiyi kur** ya da sistem tepsisindeki Yakala simgesine sağ tıklayınca çıkan **Tarayıcı eklentisini kur**.

#### Chrome, Edge, Opera ve diğerleri

Tarayıcılar mağaza dışındaki bir eklentinin tek tıkla kurulmasına ya da kendi eklenti sayfalarının başka bir programca açılmasına izin vermez. Bu yüzden bir kerelik birkaç adım gerekir; Yakala her adımda yanında olur:

1. Kurulum sayfasında kullandığın tarayıcının adına tıkla. Yakala onu yeni bir pencerede açar ve uzantılar sayfasının adresini panoya kopyalar: Chrome, Chromium, Thorium ve Comet'te `chrome://extensions`, Edge'de `edge://extensions`, Brave'de `brave://extensions`, Opera, Opera GX ve Opera Air'de `opera://extensions`, Vivaldi'de `vivaldi://extensions`, Yandex Browser'da `browser://extensions`, Naver Whale'de `whale://extensions`, Cốc Cốc'ta `coccoc://extensions`. Adres çubuğuna tıkla, **Ctrl+V** ile yapıştır ve **Enter**'a bas.
2. **Geliştirici modu**nu aç (Edge'de sol menünün en altında, diğer tarayıcılarda sağ üstte).
3. Yakala'da **Yolu kopyala**'ya bas. Sonra tarayıcıda **Paketlenmemiş öğe yükle** (Edge'de **Açılmışı yükle**) düğmesine bas, açılan pencerede alttaki **Klasör** kutusuna yapıştır (Ctrl+V) ve **Klasör Seç**'e bas. Opera, Yandex, Whale ve Cốc Cốc uzantılar sayfasını kendisi çizdiği için düğmenin adı orada biraz farklı olabilir: geliştirici modu açılınca üstte beliren "… yükle" düğmesidir. İstersen **Klasörü göster** ile açılan `extension` klasörünü uzantılar sayfasına sürükleyip de bırakabilirsin.
4. Eklenti bağlanınca Yakala bunu kendisi fark eder ve kurulum sayfası "Harika! Eklenti bağlandı." der. Her yeni tarayıcıda, o sırada tarayıcıdaysan Windows da "Eklenti bağlandı" bildirimi gösterir. Eklentiyi araç çubuğuna sabitleyebilirsin. Başka bir tarayıcıya da kurmak için aynı sayfada **Başka bir tarayıcıya kur**'a bas.

> **Yandex Browser**, Chrome Web Mağazası ve Opera eklentileri dışından kurulan eklentileri her yeniden başlatmada kapatır. Yakala'yı orada kullanmak için eklentiyi her açılışta uzantılar sayfasından yeniden açman gerekir; bunu istemiyorsan başka bir tarayıcı kullan.

#### Firefox, LibreWolf, Waterfox, Zen, Floorp

1. Kurulum sayfasında tarayıcının adına tıkla. Yakala tarayıcıyı Yakala eklentisinin dosyasıyla açar.
2. Tarayıcı, eklentinin istediği izinleri gösterip eklemek isteyip istemediğini sorar: **Ekle**'ye bas. Sormazsa Yakala'da **Dosyayı göster**'e bas ve seçili gelen `yakala-firefox.xpi` dosyasını bir tarayıcı penceresine sürükleyip bırak. İstersen eklentinin gizli pencerelerde de çalışmasına izin verebilirsin.
3. Bağlantıyı onayla: tarayıcının araç çubuğundaki Yakala simgesine tıkla ve **Bağlan**'a bas. Eklenti kısa bir kod gösterir (ör. `K7Q-2M9`); Yakala'nın penceresi öne gelir ve aynı kodu gösterip onay ister ("Firefox'taki Yakala eklentisi bağlanmak istiyor"). Kodlar aynıysa **Bağla**'ya bas.

Firefox her eklenti kurulumuna rastgele bir kimlik verir; Yakala bu yüzden Firefox'taki eklentiyi ancak senin bu onayından sonra kendi eklentisi sayar. Onaylamadığın bir Firefox eklentisi yalnızca Yakala'nın çalışıp çalışmadığını öğrenebilir. Onayladığın tarayıcılar **Ayarlar → Bağlantılar → Tarayıcı eklentisi** altında listelenir; **Bağlantıyı kaldır** onayı geri alır. Eklentiyi kaldırıp yeniden kurarsan ya da başka bir Firefox profilinde kurarsan yeniden onaylaman gerekir.

#### İzinler

Eklentinin iki izni tarayıcının uzantı ayrıntılarında görünür. Tüm sitelerdeki verileri okuma ve değiştirme izni, sayfadaki videoları bulup yanlarına İndir düğmesini koymak için gerekir. Göz atma geçmişini okuma izni ise sayfa değişince video listesini sıfırlamak içindir. Eklenti geçmişini hiçbir yere kaydetmez ya da göndermez. Tarayıcının kendi indirmelerini Yakala'ya devretme özelliği isteğe bağlıdır; açarsan tarayıcı bunun için ayrıca izin ister. Firefox kurarken eklentinin bilgisayarındaki Yakala'ya hangi bilgileri verdiğini de gösterir: indirmek istediğin sayfa ve videonun adresi, başlığı ve sayfanın oturum bilgileri (çerezler). Firefox'ta sitelere erişimi kapatırsan eklenti penceresi bunu söyler ve izni geri vermeni önerir.

> Eklenti, Yakala'ya yalnızca bilgisayarındaki yerel adresten (`127.0.0.1`) bağlanır. Yakala da yalnızca bu eklentinin kimliğinden ya da Firefox'ta onayladığın eklentiden gelen istekleri kabul eder; başka bir web sitesi uygulamana komut gönderemez.

## Kullanım

| Nasıl | Ne olur |
| --- | --- |
| Linki uygulamada herhangi bir yere **Ctrl+V** ile yapıştır | Video çözümlenir, kalite seçici açılır; varsayılan kaliten (En iyi ya da ilk açılışta "Her yerde açılsın" dediysen En uyumlu) seçili gelir |
| Linki pencereye **sürükle bırak** | Aynısı |
| Bir video linki **kopyala** | Yakala "Panoda bir video linki var" der; **İndir**'e basınca (Yakala tepsideyse Windows bildirimine tıklayınca) kalite seçici açılır. **Ayarlar → Uygulama → Panoyu izle** ile kapatılır |
| Tarayıcıda videonun üstüne gel → **İndir** | Sayfadan çıkmadan kalite menüsü açılır, seçtiğin anda iner |
| **İndir** düğmesini sürükle | Düğme bıraktığın yerde kalır; yerini her site için ayrı hatırlar. Eski yerine döndürmek için eklenti penceresindeki **Düğme konumunu sıfırla**'ya bas |
| Videoya / linke **sağ tık → Yakala ile indir** | Kalite sormadan, varsayılan kalitenle hemen indirmeye başlar (varsayılan kalite "Her seferinde sor" ise kalite seçici açılır). Kaliteyi seçmek için aynı menüde **Yakala'da aç…**'ı seç |
| **Alt+Shift+Y** (tarayıcıda) | Sayfadaki ana videoyu Yakala'da açar |
| Oynatma listesi / kanal linki | Listedeki videoları tek tek ya da topluca seç, istersen ayrı klasöre koy |

Listede: **Boşluk** duraklat/devam et, **Enter** dosyayı aç, **Delete** listeden kaldır, **Ctrl+F** ara, **Ctrl+A** hepsini seç.

## Kalite seçenekleri

| Seçenek | Ne verir | Ne zaman |
| --- | --- | --- |
| **En iyi** (önerilen) | Sitenin en yüksek çözünürlüklü orijinal görüntü + ses akışı | Arşiv, izleme, en yüksek kalite |
| **4K / 1440p / 1080p / 720p …** | Seçtiğin çözünürlüğe kadar en iyi orijinal akış | Daha küçük dosya |
| **En uyumlu** (H.264 · AAC) | Orijinal H.264 görüntü + AAC ses, MP4 içinde | Telefonlar, TV'ler, mesajlaşma uygulamaları, eski oynatıcılar, kurgu programları (DaVinci Resolve, Premiere) |
| **Sadece ses** | Orijinal ses akışı (Opus ya da AAC), dönüştürmeden | Müzik, podcast |
| **MP3** | 320 kbps MP3, **dönüştürülür** (tek kayıplı seçenek) | MP3 isteyen cihazlar |

**Video açılmıyorsa:** YouTube'un en yüksek kalitesi çoğu zaman AV1/VP9 görüntü ve Opus ses olarak gelir; bazı telefonlar, TV'ler, mesajlaşma uygulamaları ve kurgu programları bunları açamaz. Videonun her yerde açılmasını istiyorsan kalite listesinden **En uyumlu** satırını seç. Hep böyle olsun istiyorsan **Ayarlar → Genel → Varsayılan kalite → En uyumlu** yap. Bu da sitenin orijinal akışıdır, yeniden kodlanmaz. Yalnız YouTube H.264'ü genelde en fazla 1080p olarak sunar; 4K'ya ihtiyacın varsa "En iyi"yi seç.

**MP4 mü, MKV mi?** "Otomatik" ayarında Yakala her video için kaliteyi bozmadan sığan kapsayıcıyı seçer ve bunu kalite satırında gösterir. Ayarlar'dan hep MP4 ya da hep MKV seçebilirsin; MP4'e sığmayan akışlar yine kayıpsız kalır.

**Kapak resmi:** Videonun küçük resmi ses dosyalarına ve MKV videolara gömülür. MP4 videolara gömülmez, çünkü MP4'te ikinci bir "video" akışı olur ve kurgu programları onu fazladan bir iz olarak içe aktarabilir. "En uyumlu" dosyalarda bölüm işaretleri de yoktur: dosya tam olarak bir görüntü ve bir ses akışından oluşur.

## Neyi yapamaz

- **DRM korumalı** içerik: Netflix, Disney+, Amazon Prime Video, Spotify, Apple TV+ gibi servisler. Yakala bunu dürüstçe söyler, korumayı aşmaya çalışmaz.
- **Giriş gerektiren** videolar (özel Instagram, Facebook gibi): uygulamaya link yapıştırınca indirilemezler. Tarayıcı eklentisiyle indir; eklenti tarayıcıdaki oturumunu kullanır.
- **Canlı yayın kaydı:** Canlı yayınlar bitince indirilebilir.

Site ve video sahiplerinin haklarına ve kullanım koşullarına uymak senin sorumluluğunda.

## Güncellemeler

Siteler sık değiştiği için video motoru (yt-dlp) günde bir kez, indirme yokken kendini sessizce günceller. **Ayarlar → Motor → Şimdi güncelle** ile elle de güncelleyebilirsin.

## Yapay zekâ bağlantısı (MCP)

Yakala, bilgisayarındaki yapay zekâ uygulamalarının kullanabileceği bir MCP köprüsüyle gelir. Bağlandığında uygulamana "şu videoyu Yakala ile indir" demen yeterli: Yakala indirir ve bitince dosyanın yerini uygulamaya bildirir. Uygulama başka bir kalite istemedikçe videolar her yerde açılan uyumlu sürümde (H.264 · AAC, MP4) iner.

- **Araçlar:** `download` (indirir; kaliteyi ve istersen hedef klasörü seçer), `status` (ilerleme ve biten dosyanın yolu), `info` (indirmeden başlık, süre ve kalite listesi).
- **Bağlamak için:** Yakala'da **Ayarlar → Bağlantılar → Yapay zekâ bağlantısı**. Bu bilgisayarda bulunan uygulamalar orada listelenir; bağlamak istediğinin yanındaki **Bağla**'ya bas. Tek tıkla bağlananlar: Claude Code, Claude Desktop, ChatGPT masaüstü uygulaması ve Codex, Cursor, VS Code (GitHub Copilot), Gemini CLI, GitHub Copilot CLI, LM Studio, Windsurf / Devin.
- Yakala önce uygulamanın kendi komutunu kullanır (`claude`, `codex`, `code`, `gemini`, `copilot`). Komut yoksa uygulamanın ayar dosyasına yalnızca kendi `yakala` kaydını ekler; yorumlara, diğer sunuculara ve dosyanın geri kalanına dokunmaz, ilk değişiklikten önce dosyanın bir kopyasını yanına koyar (`<dosya adı>.yakala-yedek`). Okunamayan bir ayar dosyasına hiç yazmaz; o zaman elle kurulumu kullan.
- Her uygulama yeni sunucuyu kendi yoluyla yükler; bağlandıktan sonra satırda ne yapman gerektiği yazar (yeni bir oturum aç, uygulamayı yeniden başlat, MCP listesini yenile…). **Claude Desktop** açıkken ayarlarını kendisi yeniden yazar: Yakala onu bağlamadan önce Claude'u sistem tepsisindeki simgesinden tamamen kapatmanı ister.
- **Listede olmayan bir uygulama:** aynı yerdeki bu bölüm, MCP sunucusu ekleyebilen her uygulama için bu kurulumun gerçek yollarıyla hazır ayarlar verir: JSON (`mcpServers`), ChatGPT masaüstü ve Codex için `config.toml` biçimi, bir de tek tek alanlar (komut, argüman, ortam değişkeni). JetBrains AI Assistant, Visual Studio, Cline, Antigravity, Qwen Code, opencode, Kilo, Warp ve AnythingLLM için kısa notlar da oradadır. ChatGPT'nin ve Gemini'nin web sürümleri ile Microsoft Copilot uygulaması bilgisayardaki programları başlatamaz; ChatGPT masaüstü uygulaması ise Codex ayarlarıyla başlatabilir.
- Claude Code'a kaydı kendin yapmak istersen satırındaki **Komutu kopyala**'ya bas: komut bu kurulumun tam yollarıyla kopyalanır ve Komut İstemi'nde de PowerShell'de de çalışır.
- **Kaldırmak için:** aynı yerde **Bağlantıyı kaldır**. Yakala yalnızca bu kurulumu gösteren kaydı kaldırır; başka bir Yakala kurulumunun kaydını kaldırmadan önce sorar.
- **Yakala'yı güncellemeden önce yapay zekâ uygulamanı kapat.** Açık bir oturum köprüyü çalışır tutar: kurulum onu ya kapatır (oturumda Yakala araçları kaybolur) ya da göremez (oturum eski köprüyle devam eder). Kurulumdan sonra uygulamanı yeniden aç ya da MCP sunucularını yeniden yükle. Kayıt yerinde kalır, yeniden bağlamak gerekmez.
- Köprüyü Yakala'nın kendi programı çalıştırır; ayrıca bir şey kurmak gerekmez. Yakala kapalıysa `download` ve `info` onu açar, `status` açmaz.
- **Bir çağrıda tek video:** Oynatma listesi ya da kanal linki `download` ile indirilmez. Uygulama önce `info` ile listedeki videoları görür, gerekenleri tek tek indirir.
- Her çağrı en geç bir dakika içinde yanıt verir. İndirme o sırada sürüyorsa yanıtta indirmenin kimliği olur; uygulama `status` ile bitmesini bekler.
- Bu bağlantı aynı linki aynı klasöre aynı kalitede ikinci kez indirmez: daha önce indirdiği ve dosyası yerinde duran bir video varsa doğrudan onu alır, sayfa artık açılmasa bile. Süren ya da duraklatılmış bir indirmesi ise Yakala sayfayı okuyabildiğinde ona geri verilir. Senin kendi indirdiğin videolar ve eski sürümle (1.0.3) yapılmış indirmeler bu yolla yapay zekâ uygulamasına verilmez.
- Yalnızca bu bilgisayardaki uygulamalarla çalışır. Köprü Yakala'ya bilgisayarın içinden (`127.0.0.1`) bağlanır. Hedef klasörü seçmek ve biten dosyanın yolunu öğrenmek için Yakala'nın bu bilgisayarda sakladığı bir anahtarı (`%APPDATA%\Yakala\api-token`) göstermesi gerekir; tarayıcıdaki sayfalar ve eklentiler bu dosyayı okuyamadığı için bu iki şey onlara kapalıdır.
- Yapay zekâ uygulaması bu yolla yalnızca video, ses, resim ve altyazı dosyası kaydettirebilir. Başka her türlü dosyayı (program, belge, arşiv…) Yakala bu yolla kaydetmez; Windows'un kendiliğinden çalıştırdığı Başlangıç klasörüne ve `\\sunucu\paylaşım` biçimindeki ağ yollarına da indirmez (eşlenmiş bir ağ sürücüsü, örneğin `Z:\`, çalışır). Böyle bir dosya gerekiyorsa linki Yakala'ya kendin yapıştır.
- Yalnızca kullanma hakkın olan içeriği indir. Giriş gerektiren videolar bu yolla da indirilemez; onları tarayıcıdaki eklentiyle indir.

## Dosyalar nerede?

- İndirmeler: seçtiğin klasör (varsayılan `İndirilenler\Yakala`)
- Ayarlar, indirme listesi, günlük: `%APPDATA%\Yakala`
- Kaldırma: Windows 11'de **Ayarlar → Uygulamalar → Yüklü uygulamalar**'da Yakala'nın yanındaki **…** → **Kaldır**; Windows 10'da **Ayarlar → Uygulamalar → Uygulamalar ve özellikler** → Yakala → **Kaldır**. İndirdiğin dosyalara ve `%APPDATA%\Yakala` klasörüne dokunulmaz. Tarayıcıdaki eklentiyi uzantılar sayfasından ayrıca kaldır.
- Pencereyi kapatınca Yakala sistem tepsisinde çalışmaya devam eder; tamamen kapatmak için tepsideki simgeye sağ tıkla → **Çıkış**.

## Lisans

Copyright © 2026 The Yakala Authors

Yakala özgür yazılımdır: Özgür Yazılım Vakfı'nın yayımladığı [GNU Genel Kamu Lisansı](LICENSE)'nın 3. sürümü ya da (dilersen) daha sonraki herhangi bir sürümü altında yeniden dağıtabilir ve değiştirebilirsin (`GPL-3.0-or-later`). Yakala yararlı olması umuduyla, ancak **hiçbir garanti olmadan** dağıtılır; satılabilirlik ya da belirli bir amaca uygunluk garantisi bile verilmez. Ayrıntılar lisansın tam metnindedir: [LICENSE](LICENSE).

Kurulum dosyası şu bileşenleri de içerir; her biri kendi lisansıyla dağıtılır ve Yakala'nın lisansı onların verdiği hakları kısıtlamaz:

| Bileşen | Lisans |
| --- | --- |
| yt-dlp (`yt-dlp\yt-dlp.exe` ve `yt-dlp\_internal\`) | Unlicense; Windows derlemesi bütün olarak GPL-3.0-or-later. İçindeki Python çalışma ortamı ve kütüphaneler kendi lisanslarıyla gelir (`licenses\yt-dlp\THIRD_PARTY_LICENSES.txt`) |
| FFmpeg (`ffmpeg.exe`, `ffprobe.exe` ve DLL'leri; yt-dlp/FFmpeg-Builds "gpl-shared") | GPL-3.0-or-later |
| deno (`deno.exe`) | MIT |
| Electron ve Chromium | MIT, BSD ve diğerleri (`LICENSE.electron.txt`, `LICENSES.chromium.html`) |
| Uygulamaya giren npm paketleri ve Inter yazı tipi | MIT, ISC, 0BSD, BSD, OFL-1.1 (`licenses\app\THIRD-PARTY-NOTICES.txt`) |
| Kurulum programı (NSIS ve eklentileri) | NSIS: zlib. nsis7z ve StdUtils: LGPL-2.1-or-later. WinShell: sayfasına göre ücretsiz (freeware). SpiderBanner: sayfasında lisans belirtilmemiş. Ayrıntı: `licenses\README.txt` |
| Eklentideki simgeler (Lucide, Feather) | ISC, MIT (`extension\THIRD-PARTY-NOTICES.txt`) |

Lisans metinleri kurulumla birlikte `<kurulum klasörü>\licenses` klasörüne gider; Yakala'da **Ayarlar → Hakkında**'dan da açılır. Kaynak kodları:

- **Yakala:** bu depo (https://github.com/TheNeoPasha/yakala); her sürüm `v<sürüm>` etiketiyle. Paylaşım paketindeki (`Yakala-<sürüm>-Kurulum.zip`) `Kaynak-Kodu` klasöründe aynı etiketin arşivi de var.
- **yt-dlp ve FFmpeg:** tam adresleri kurulu Yakala'daki `licenses\KAYNAK-KODU.txt` dosyasında; arşivleri paylaşım paketinin `Kaynak-Kodu` klasöründe.
- **FFmpeg'in içindeki kütüphaneler, yt-dlp'nin GPL parçaları ve kurulum eklentileri:** GPL, LGPL ve MPL lisanslı olanların kaynak kodu (librsvg'deki Rust paketleri dahil) sürüm sayfasında, kurulum dosyasının yanındaki `Yakala-<sürüm>-Bilesen-Kaynaklari.zip`'te; listeleri `licenses\ffmpeg\COMPONENTS.txt` dosyasında.

---

## Geliştirici notları

Ayrıntılı rehber: [GELISTIRME.md](GELISTIRME.md). Katkı kuralları: [CONTRIBUTING.md](CONTRIBUTING.md). Güvenlik açıkları: [SECURITY.md](SECURITY.md).

Gerekenler: Windows 10/11 (64 bit), Git, Node.js 24.18 ve npm 11.16. Depoyu kısa, boşluksuz ve Türkçe karakter içermeyen bir klasöre kopyala ve komutları Komut İstemi'nde (`cmd`) çalıştır:

```
git clone https://github.com/TheNeoPasha/yakala.git C:\src\yakala
cd /d C:\src\yakala
npm ci
npm run fetch-bin
npm test
npm run dist
```

- `npm ci`, `package-lock.json`'daki paketleri birebir kurar.
- `npm run fetch-bin`, video motorlarını (yt-dlp, FFmpeg, deno) `resources\bin` içine kurar: tam olarak depodaki `engines.lock.json`'da sabitlenen sürümleri, SHA-256 ile doğrulayarak. Lisans klasörünü (`resources\licenses`) de üretir.
- `npm test` bütün testleri (birim, motor, API, eklenti ve arayüz) çalıştırır. Video motorları yoksa onlara ihtiyaç duyan testler atlanır.
- `npm run dist` kurulum dosyasını (`dist\Yakala-Setup-<sürüm>.exe`) üretir ve önce lisans klasörünü yeniler. Kurulum dosyası imzasızdır; Windows SmartScreen uyarı gösterebilir.
- İsteğe bağlı: `npx install-electron` Electron'un kendisini indirir (`npm run dev` ve duman testleri için; `npm ci` bunu yapmaz). `npx playwright install chromium` arayüz ve eklenti testlerinin tarayıcısını indirir; yoksa bu testler atlanır.
- `npm run paket` (sürüm çıkaran bakımcı için) `Paketler\` içine paylaşım paketini koyar: kurulum dosyası, lisanslar ve Yakala'nın, yt-dlp'nin ve FFmpeg'in kaynak kodu. Ayrıntı ve sürüm adımları GELISTIRME.md'de.
- `keys\` klasörü depoda yoktur: eklentiyi "Paketlenmemiş öğe yükle" ile kurmak için `extension/manifest.json`'daki genel anahtar yeterlidir; özel anahtar yalnızca imzalı bir `.crx` yapmak için gerekir.

- `npm run web`: arayüzü sahte bir API ile çalıştırır; tarayıcıda http://localhost:5174 adresini aç. Senaryolar URL parametreleriyle seçilir: `?scenario=empty`, `?view=settings`, `?theme=light` …
- `node scripts/smoke-app.mjs --build --probe "<link>" --download "<link>#<kalite>"`: gerçek uygulamayı izole bir profille çalıştırır, ekran görüntüsü alır. `<link>` yerine videonun adresini tırnak içinde yaz (Komut İstemi tırnaksız adresleri `&` işaretinden böler); `#<kalite>` isteğe bağlı.
- Canlı internet testleri (Komut İstemi): önce `set YAKALA_LIVE=1`, sonra `npx vitest run tests/engine/live.test.ts`. PowerShell'de: `$env:YAKALA_LIVE='1'; npx vitest run tests/engine/live.test.ts`.

Mimari ve modül sözleşmeleri: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Eklenti ile uygulama arasındaki protokol: [docs/extension-protocol.md](docs/extension-protocol.md).

| Klasör | İçerik |
| --- | --- |
| `src/main/engine` | yt-dlp/ffmpeg motoru, ikili dosya yönetimi, kalite seçimi, çoklu bağlantılı HTTP motoru |
| `src/main/core` | İndirme yöneticisi, kuyruk, ayarlar, yerel API, IPC, pencere, tepsi, pano |
| `src/renderer` | React arayüzü (Türkçe/İngilizce, koyu/açık tema) |
| `src/shared` | Süreçler arası ortak tipler |
| `extension` | Manifest V3 tarayıcı eklentisi (derleme gerektirmez) |
| `mcp` | Yapay zekâ uygulamaları için MCP köprüsü (derleme gerektirmez) |
| `tests` | Vitest + Playwright testleri |
