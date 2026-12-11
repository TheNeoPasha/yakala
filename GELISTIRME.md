# Yakala: geliştirme rehberi

Bu dosya Yakala'yı kaynak kodundan derlemek, test etmek ve geliştirmek isteyenler ile sürüm çıkaran bakımcı içindir. Programın ne yaptığı ve nasıl kullanıldığı [README.md](README.md) dosyasında. Yakala özgür yazılımdır: GNU Genel Kamu Lisansı'nın 3. sürümü ya da (dilersen) daha sonraki bir sürümü (GPL-3.0-or-later, [LICENSE](LICENSE)) altında dağıtılır. Katkı kuralları [CONTRIBUTING.md](CONTRIBUTING.md), güvenlik açıklarını bildirme yolu [SECURITY.md](SECURITY.md) dosyasında.

**Bu sayfada:** [Depoda ne var](#depoda-ne-var) · [Gerekenler ve kurulum](#gerekenler) · [Günlük komutlar](#günlük-komutlar) · [Lisanslar](#lisanslar-ve-kaynak-kodu) · [Yeni sürüm çıkarmak](#yeni-sürüm-çıkarmak) · [Güncelleme imzası](#güncelleme-imzası) · [Web sitesi ve GitHub sayfası](#web-sitesi-ve-github-sayfası) · [MCP kaydı](#mcp-kaydı) · [Bilmen gerekenler](#bilmen-gerekenler) · [Sürüm geçmişi](#sürüm-geçmişi) · [Yedekleme](#yedekleme-bakımcılar-için)

## Depoda ne var

| Klasör / dosya | İçerik |
| --- | --- |
| `src/` | Uygulamanın kaynak kodu: `main` arka plan (indirme motoru, ayarlar, yerel API), `renderer` arayüz (React), `preload` ikisi arasındaki köprü, `shared` ortak tipler |
| `extension/` | Tarayıcı eklentisi (Manifest V3, derleme gerektirmez) |
| `mcp/` | Yapay zekâ uygulamaları için MCP köprüsü (`yakala-mcp.mjs`). Derleme gerektirmez, kurulu Yakala onu kendi programıyla çalıştırır |
| `mcpb/` | Aynı köprünün tek dosyalık paketi (`Yakala.mcpb`) için başlangıç betiği |
| `site/` | Web sitesi, canlı demonun notu ve README'nin resimleri. Ayrıntı: [docs/specs/site.md](docs/specs/site.md) |
| `.github/` | Sorun ve fikir formları, siteyi yayımlayan iş akışı |
| `scripts/` | Derleme (`dist.mjs`), paketleme (`make-packages.mjs`), güncelleme imzası (`update-manifest.mjs`), yayın klasörü (`make-release.mjs`), Firefox eklentisi (`build-firefox.mjs`), motor kurulumu (`fetch-binaries.mjs`), lisans toplama (`collect-licenses.mjs`), web sitesi ve resimleri (`build-site.mjs`, `site-pictures.mjs`), MCP paketi (`make-mcpb.mjs`), gerçek uygulamayla denemeler (`smoke-*.mjs`). `scripts/paket/KURULUM.txt` paylaşım paketindeki talimatın şablonu |
| `tests/` | Vitest ve Playwright testleri |
| `docs/` | Mimari ve protokol belgeleri |
| `build/`, `resources/` | Uygulama ve tepsi simgeleri, kurulum programına eklenenler (`build/installer.nsh`), yt-dlp'nin indirdiği her dosyayı denetleyen küçük yt-dlp eklentisi (`resources/plugins/`), imzalı Firefox eklentisinin yeri (`resources/extension-firefox/`) |
| `engines.lock.json` | Kurulumla dağıtılan video motorlarının (yt-dlp, FFmpeg, deno) sabit sürümleri ve SHA-256 değerleri |
| `update-keys.json`, `release-notes.json` | Yakala'nın kendi güncellemeleri için: imzayı denetleyen genel anahtarlar (gizli bir şey yok) ve sürümün yenilikleri (Türkçe ve İngilizce her zaman, diğer diller istersen). İkisi de uygulamaya derlenir |
| `package.json`, `package-lock.json` | Kullanılan npm paketleri. `package-lock.json` hepsinin birebir sürümünü ve özetini tutar, `npm ci` bunları kurar |
| `LICENSE` | GPL-3.0 lisans metni |

Depoda olmayanlar, aşağıdaki komutlarla oluşur:

- `node_modules\`: `npm ci`
- `resources\bin\` (video motorları) ve `resources\licenses\` (kurulumla dağıtılan lisans metinleri): `npm run fetch-bin`
- `out\`, `dist\`: `npm run dist`
- `out\site`: `npm run site`
- `out\mcpb`: `npm run mcpb`
- `Paketler\`: `npm run paket` ve `npm run yayin`
- `test-output\` ve `.r\`: testler
- `keys\`: gizli anahtarlar. Yalnızca bakımcının bilgisayarındadır, derlemek ve denemek için gerekmez

## Gerekenler

- Windows 10 ya da 11 (64 bit). Derleme ve testler yalnızca Windows'ta çalışır.
- [Git](https://git-scm.com)
- [Node.js](https://nodejs.org) 24.18 ve npm 11.16. Sürüm `.node-version` dosyasında ve `package.json`'ın `engines` alanında yazar.
- İnternet bağlantısı: `npm ci` npm paketlerini, `npm run fetch-bin` video motorlarını GitHub'dan indirir; ilk `npm run dist` de Electron'u ve kurulum aracı NSIS'i indirir.

## İlk kurulum

Depoyu kısa, boşluksuz ve Türkçe karakter içermeyen bir klasöre kopyala (örneğin `C:\src\yakala`). Komut İstemi'ni (`cmd`) aç ve sırayla çalıştır:

```
git clone https://github.com/TheNeoPasha/yakala.git C:\src\yakala
cd /d C:\src\yakala
npm ci
npm run fetch-bin
npm test
npm run dist
```

- `npm ci`, `package-lock.json`'daki sürümleri birebir kurar. Eski paket ve güvenlik uyarıları gösterebilir; bunlar yalnızca derleme araçlarıyla ilgilidir ve kurulum dosyasına girmez. Uygulamaya giren paketleri `npm audit --omit=dev` ile denetleyebilirsin. Önerdiği `npm audit fix --force` komutunu çalıştırma: derleme araçlarını eski bir sürüme çeker.
- `npm run fetch-bin`, video motorlarını `resources\bin` içine kurar: depodaki `engines.lock.json`'da sabitlenen sürümleri birebir, her dosyayı SHA-256 ile doğrulayarak. Doğrulanamayan bir dosyayı kurmaz. Ardından lisans klasörünü (`resources\licenses`) üretir.
- `npm test` bütün testleri çalıştırır; `npm run dist` kurulum dosyasını üretir: `dist\Yakala-Setup-<sürüm>.exe`. Bu dosya imzasızdır (aşağıda "Kod imzası yok").

İsteğe bağlı:

- `npx install-electron`: Electron'un kendisini indirir (`npm ci` bunu yapmaz). `npm run dev`, `scripts\smoke-*.mjs` ve gerçek uygulamayla çalışan testler için gerekir; `npm run dist` buna ihtiyaç duymaz.
- `npx playwright install chromium`: testlerin kullandığı tarayıcıyı indirir. Bu tarayıcı yoksa arayüz ve eklenti testleri hata vermeden atlanır.

PowerShell ya da VS Code'un terminali "running scripts is disabled on this system" hatası verirse bu komutları Komut İstemi'nde (`cmd`) çalıştır.

## Günlük komutlar

| Komut | Ne yapar |
| --- | --- |
| `npm run dev` | Uygulamayı geliştirme modunda açar. Kod değişince arayüz yenilenir |
| `npm run web` | Arayüzü sahte verilerle çalıştırır. Tarayıcıda http://localhost:5174 adresini aç. Adresin sonuna yazılan parametre başka bir durumu gösterir: `?scenario=empty` (boş liste), `?view=settings` (ayarlar), `?theme=light` (açık tema), `?update=offer` (yeni sürüm haberi). Hepsi `src/renderer/src/mock/index.ts` dosyasının başında yazar |
| `npm test` | Bütün testleri çalıştırır (yaklaşık 25 dakika sürer). Video motorları yoksa onlara ihtiyaç duyan testler atlanır |
| `npx vitest run --project tests` | Gerçek yt-dlp ile yapılan uzun denemeler dışındaki testler (birkaç dakika) |
| `npm run typecheck` | TypeScript tip kontrolü |
| `npm run dist:local` | Kurulum dosyasını yalnızca bu bilgisayarda denemek için üretir: `dist\Yakala-Setup-<sürüm>.exe`. Bu dosyayı kimseye verme: imza anahtarı olmadan da üretilir ve o zaman kendini güncelleyemez |
| `npm run fetch-bin` | Video motorlarını `engines.lock.json`'daki sürümlerle kurar ya da onarır (lisansları da yeniler) |
| `npm run licenses` | Lisans klasörünü yeniler (`npm run fetch-bin` ve `npm run dist` bunu kendisi yapar) |
| `node scripts\smoke-app.mjs --build --probe "<link>" --download "<link>#<kalite>"` | Gerçek uygulamayı ayrı bir profille açar (kurulu Yakala'ya dokunmaz), linki okur, videoyu indirir ve ekran görüntüsü alır. `<link>` yerine videonun adresini tırnak içinde yaz, yoksa Komut İstemi adresi `&` işaretinden böler. `#<kalite>` isteğe bağlıdır (ör. `#compat-best`). Önce `npx install-electron` gerekir |
| `npm run site -- --offline --serve` | Web sitesini canlı demosuyla üretir ve http://localhost:5175/yakala/ adresinde gösterir. `--offline` sürüm numarasını `package.json`'dan alır: yeni sürümle gelen soruları ve notları görmek için önce sürümü artır. `--offline` yazmazsan numara ve boyut GitHub'daki son sürümden gelir, yayımlanan site hep öyle üretilir |
| `npm run site:pictures` | README'nin ve sitenin resimlerini ve kısa filmini, sitenin her dilinde, örnek verilerle yeniden çeker (dil başına bir dakika kadar sürer). `npx playwright install chromium`, eklentinin resmi için bir de `npm run fetch-bin` gerekir. `-- pencere`, `-- film`, `-- eklenti` ya da `-- baglanti` yalnızca o türü, `-- --lang=de,ru` yalnızca o dillerin resimlerini çeker |
| `npm run mcpb` | MCP köprüsünü tek dosya yapar (`out\mcpb\Yakala.mcpb`) ve yanına resmî MCP kaydının dosyasını yazar (`server.json`). Denemek içindir, sürüme konan paketi `npm run yayin` üretir |

### Sürüm çıkarırken kullanılan komutlar

Hangisinin ne zaman çalıştırılacağı [aşağıda](#yeni-sürüm-çıkarmak) adım adım yazıyor.

| Komut | Ne yapar |
| --- | --- |
| `npm run dist` | Yayımlanacak kurulum dosyasını üretir: `dist\Yakala-Setup-<sürüm>.exe`. Önce lisans klasörünü yeniler. Kaynak kodunun adresinde `OWNER` yer tutucusu durdukça ve `update-keys.json`'da anahtar yokken çalışmaz |
| `npm run paket` | Paylaşım paketini, imzalı güncelleme dosyasını ve bakımcının özel yedeğini üretir: `Paketler\`. Yayın parolasını sorar |
| `npm run yayin` | `npm run paket`'ten sonra: GitHub sürümüne yüklenecek dosyaları, yalnızca onları, `Paketler\Yayin` içinde toplar ve SHA-256 listesini yazar. Eksik, imzasız ya da iki sürümden karışmış bir yayını hazırlamaz |
| `npm run update:key` | Bir kez: güncellemeleri imzalayan iki anahtarı yapar. Sonra: kaybolan ya da çalınan birini yeniler. Soruları vardır, kendi terminalinde çalıştır ([Güncelleme imzası](#güncelleme-imzası)) |
| `npm run update:sign` | `Paketler\` içindeki kurulum dosyası için `yakala-update.json`'u imzalar. `npm run paket` bunu kendisi yapar. Parolayı soramadıysa ya da parola yanlışsa sen çalıştırırsın |
| `npm run update:check` | Sürümü yayımladıktan sonra: GitHub'daki güncelleme dosyasının imzasını ve sürümünü, kurulum dosyasının boyutunu ve `SHA256SUMS.txt`'deki özetini karşılaştırır. Kurulum dosyasını indirmez |
| `npm run engines:update` | `engines.lock.json`'u yt-dlp, FFmpeg ve deno'nun en son sürümleriyle yeniden yazar ve onları kurar. Ardından `npm run sources -- --update` gerekir. Değişikliklere bak, testleri çalıştır, commit'le |
| `npm run sources` | Bileşen kaynaklarını toplar: FFmpeg'in içindeki GPL, LGPL ve MPL lisanslı kütüphanelerin, yt-dlp derlemesinin GPL lisanslı parçalarının ve kurulum programının LGPL eklentilerinin kaynak kodu `Paketler\Yakala-<sürüm>-Bilesen-Kaynaklari.zip` olur. `npm run paket` bunu kendisi yapar. Her arşivi `scripts/sources.lock.json`'daki boyut ve SHA-256 ile doğrular. İlk seferde yaklaşık 125 MB indirir, sonra `.cache\component-src` içinden kullanır |
| `npm run sources -- --update` | `npm run engines:update`'ten sonra `scripts/sources.lock.json`'u yeni motorların bileşenleriyle yeniden yazar. Değişikliği gözden geçirip commit'le. O yapılmadan `npm run licenses` ve `npm run dist` durur |
| `npm run firefox:build`, `npm run firefox:sign`, `npm run firefox:update` | Firefox eklentisini üretir, Mozilla'ya imzalatır ve güncelleme listesine ekler ([resources/extension-firefox/README.md](resources/extension-firefox/README.md)) |

## Lisanslar ve kaynak kodu

- Yakala'nın kendisi GPL-3.0-or-later lisanslıdır; telif satırı "Copyright © 2026 The Yakala Authors". Bu ad, katkıda bulunan herkesi anlatır.
- Kurulumla dağıtılan lisans klasörünü `scripts\collect-licenses.mjs` üretir (`resources\licenses` → `<kurulum klasörü>\licenses`): Yakala'nın `LICENSE` dosyası (`LICENSE.txt`), bileşenlerin listesi (`README.txt`), kaynak kodlarının adresleri (`KAYNAK-KODU.txt`), yt-dlp, FFmpeg ve deno'nun kendi depolarından kurulan sürüme ait lisans metinleri ve uygulamaya giren npm paketlerinin bildirimleri (`app\THIRD-PARTY-NOTICES.txt`). Bu klasör depoda tutulmaz; her `npm run dist` onu yeniden üretir.
- Kaynak kodunun adresi `package.json`'daki `repository`, `src/shared/constants.ts`'deki `SOURCE_URL` ve `extension/lib/project.js` içinde yazar; lisans notları onu `package.json`'dan alır. Hepsi aynı adres olmalı (`tests/build/project.test.ts` denetler). Bir çatal (fork) bu adresi kendi hesabına çevirir. Adreste hesap yerine `OWNER` yer tutucusu durursa uygulama da eklenti de kaynak kodu bağlantısı göstermez, `npm run dist` kurulum dosyası üretmez ve `npm run paket` paket yapmaz; kurulumu kendi bilgisayarında denemek için `npm run dist:local` kullan.
- Bir çatal güncellemeler için de kendi ayarını yapmalı: `update-keys.json` içindeki listeyi boşaltıp (`{ "keys": [] }`) [kendi anahtarlarını](#güncelleme-imzası) yapar ya da güncelleme istemiyorsa dosyaya `{ "updates": "off" }` yazar. O Yakala hiç güncelleme aramaz. Adresi ve anahtarları değişmemiş bir çatalı kuranlar bir sonraki güncellemede asıl Yakala'ya geçer.
- Tarayıcı eklentisinin klasöründe kendi `LICENSE` dosyası ve simgelerin geldiği Lucide/Feather bildirimi (`THIRD-PARTY-NOTICES.txt`) vardır; eklenti tek başına dağıtıldığında da bunlar onunla gider.
- Lisans notlarındaki motor sürümleri, adresleri ve derleme bilgileri `engines.lock.json`'dan gelir. `node scripts\collect-licenses.mjs --check` notların kilitle ve kurulan motorlarla uyuştuğunu denetler; `npm run paket` de bunu çalıştırır.
- FFmpeg derlemesine giren kütüphaneler (x264, x265, dav1d, libvpx …), yt-dlp derlemesinin THIRD_PARTY_LICENSES.txt'de olmayan parçaları ve kurulum programının LGPL eklentileri `scripts/sources.lock.json`'da yazar: her biri tam commit'i, lisansı, lisans dosyaları ve kaynak adresiyle. Kilidi `npm run sources -- --update`, FFmpeg-Builds'in sabitlenen commit'indeki `scripts.d` betiklerinden üretir ve `ffmpeg -buildconf` ile karşılaştırır. Hangi kütüphanenin hangi lisansla geldiği `scripts/collect-sources.mjs` içindeki `STAGES` listesinde elle yazılıdır; betik tanımadığı bir kütüphane, alt modül ya da indirme adımı görürse kilidi yazmaz ve neyi eklemen gerektiğini söyler. `npm run licenses` bu kütüphanelerin lisans dosyalarını `licenses\ffmpeg\components\` ve `licenses\yt-dlp\components\` klasörlerine koyar, listelerini de `COMPONENTS.txt` dosyalarına yazar. Rust ile yazılmış librsvg ve rav1e için (içlerindeki Rust standart kütüphanesi dahil) kilit, Cargo'nun Windows için derlediği Rust paketlerini (crate) de sürümü, Cargo.lock sağlama değeri ve lisansıyla yazar: `--update` onları bileşenin sabitlenen commit'teki Cargo.toml ve Cargo.lock dosyalarından çıkarır, .crate arşivlerini static.crates.io'dan indirir (yaklaşık 28 MB, `.cache\component-src\ffmpeg\crates`) ve Cargo.lock'taki SHA-256 ile doğrular. Paketlerin lisans dosyaları `licenses\ffmpeg\components\crates\` klasörüne gider; MPL-2.0 lisanslı olanların .crate arşivleri bileşen kaynakları zip'inde, `ffmpeg\crates\` klasöründedir.
- electron-builder yükseltildiğinde `tests/build/licenses.test.ts` bilerek hata verir, çünkü kurulum programının NSIS eklentileri değişmiş olabilir. Yeni kurulum dosyasındaki eklentileri `7z l` ile görüp `scripts/collect-licenses.mjs` içindeki `INSTALLER` listesini ve lisanslarını yeniden denetle.

## Yeni sürüm çıkarmak

Bu bölüm sürümü yayımlayan bakımcı içindir ve yukarıdan aşağı izlenir. Örneklerde sürüm 1.0.6. Başka bir sürümde `1.0.6` yazan her yere yeni numarayı yaz.

- Komutları Komut İstemi'nde (`cmd`), proje klasöründe çalıştır. Buradaki örnek klasör `C:\src\yakala`.
- Bir komut hata verirse sonraki adıma geçme. Hata metni çoğu zaman ne yapacağını söyler: onu yap, sonra aynı komutu yeniden çalıştır.
- 12. adıma kadar kullanıcılara hiçbir şey ulaşmaz. İstediğin yerde durup başka bir gün devam edebilirsin.

Yakala'nın değiştirilmiş bir sürümünü kendi hesabından yayımlayacaksan önce adresi ve anahtarları değiştir ([Lisanslar ve kaynak kodu](#lisanslar-ve-kaynak-kodu)).

### Önce bir kez yapılacaklar

1.0.6, kendini güncelleyen ilk sürüm. Bu yüzden ondan önce şu üç işe bak. Sonraki sürümlerde bu bölümü atla.

1. **İmza anahtarlarını yap.** Ne soracağı ve parolaları nerede saklayacağın [Güncelleme imzası](#güncelleme-imzası) bölümünde, önce onu oku.

   ```
   cd /d C:\src\yakala
   git switch main
   npm run update:key
   ```

   Komut bitince değişen dosyayı commit'le:

   ```
   git add update-keys.json
   git commit -m "Keys for Yakala's own updates"
   ```

   Anahtarsız bir Yakala'yı kuran kimse sonraki sürümleri kendiliğinden alamaz. `npm run dist` bu yüzden anahtarlar yapılmadan çalışmaz.
2. **Firefox eklentisine karar ver.** Bu sürümle çıkacaksa önce [resources/extension-firefox/README.md](resources/extension-firefox/README.md) içindeki "Bir kez yapılacaklar" bölümünü yap. Çıkmayacaksa yapacak bir şey yok: uygulama, site ve README, Firefox sürümünün yakında geleceğini söylüyor.
3. **GitHub'daki ayarları yap.** Liste [Web sitesi ve GitHub sayfası](#web-sitesi-ve-github-sayfası) bölümünde. Onları 15. adımdan önce bitir.

### Adımlar

1. **Klasörü hazırla.** Yayımlanacak her şey `main` dalında olmalı.

   ```
   cd /d C:\src\yakala
   git switch main
   git pull
   git status
   npm ci
   npm run fetch-bin
   ```

   `git status` "nothing to commit, working tree clean" demeli. Dosya sayarsa onlar commit'lenmemiş değişikliklerdir, ne olduklarını bilmeden devam etme. Son iki komut npm paketlerini ve video motorlarını bu sürümün istediği hâle getirir.
2. **Numarayı yaz.**

   ```
   npm version 1.0.6 --no-git-tag-version
   ```

   Cevap `v1.0.6` olur. "Version not changed" derse numara zaten yazılmıştır, devam et.
3. **Yenilikleri yaz.** `release-notes.json` dosyasındaki cümleleri Yakala'yı güncelleyen herkes görür. Dosyayı bir metin düzenleyicisiyle aç:
   - `version`: yeni numara. `date`: yayımlayacağın gün, `2026-12-15` biçiminde.
   - `tr` ve `en`: aynı yenilikler iki dilde, aynı sayıda. Dil başına en çok 12 cümle, cümle başına en çok 300 karakter. Kullanıcıya seslen, artık ne yapabildiğini ya da neyin düzeldiğini anlat.
   - `de`, `es`, `id`, `it`, `pt-BR`, `ru` (isteğe bağlı): aynı yenilikler Almanca, İspanyolca, Endonezce, İtalyanca, Portekizce (Brezilya) ve Rusça. Yazmadığın dilde Yakala İngilizcesini gösterir. 1.0.6 yalnızca `tr` ve `en`'i okur, onun için bu ikisi her zaman gerekir. Sekiz dilin hepsi birden güncelleme dosyasını 64 KB'tan büyük yapmamalı; büyük olursa `npm run update:sign` bunu söyler ve imzalamaz.
   - `windows`: olduğu gibi kalır. Yakala'nın çalıştığı en eski Windows'tur.

   Tırnak ya da virgül eksik kalırsa 6. adımdaki testler bunu söyler. Geliştiriciler için olan [Sürüm geçmişi](#sürüm-geçmişi) bölümünde de bu sürümün maddesi bulunmalı.
4. **Eklenti değiştiyse numarasını yükselt.** 1.0.6 için bu yapıldı (eklenti 1.2.0). Önceki sürümden beri değişip değişmediğini şu komut gösterir, hiçbir şey yazmazsa değişmemiştir:

   ```
   git diff --stat v1.0.5 -- extension
   ```

   Değiştiyse eklentiye öncekinden büyük bir numara ver, çünkü tarayıcılar onu ancak numarası yükselince yeniler. Örneğin 1.2.0'dan sonra 1.3.0 geliyorsa üç değişiklik gerekir:
   - `extension/manifest.json` dosyasında `"version": "1.2.0"` yerine `"version": "1.3.0"` yaz.
   - `extension/background-1.2.0.js` dosyasının adını `background-1.3.0.js` yap, içine dokunma.
   - `extension/manifest.json` dosyasında `"service_worker"` satırına bu yeni dosya adını yaz.

   Dosyanın adı da değişmeli, çünkü Chrome ve Edge aynı adlı dosyanın eski hâlini çalıştırmayı sürdürebilir. Numarayı unutursan `npm run paket` durur ve söyler, dosya adını unutursan 6. adımdaki testler hata verir. Firefox eklentisi de çıkacaksa onu şimdi imzalat ([Her yeni eklenti sürümünde](resources/extension-firefox/README.md#her-yeni-eklenti-sürümünde)).
5. **Resimlere ve yazılara bak.** Arayüzün görünüşü değiştiyse README'nin ve sitenin resimlerini yeniden çek. 1.0.6'da değişti.

   ```
   npx playwright install chromium
   npm run site:pictures
   ```

   Çekmek bir buçuk dakika sürer. Sonra `site\img` klasöründeki her resme tek tek bak: hiçbirinde gerçek bir video, kanal, kişi, dosya adı ya da klasör yolu olmamalı. Kısa filmler her çekimde birkaç kare, eklentinin resimleri de gözle görülmeyecek kadar değişebilir. Görünen bir fark yoksa eskilerini geri al: `git checkout -- site/img`.

   `README.md`, `README.en.md` ve `site/text` içindeki dosyaları da oku (her dilin bir dosyası var). Yazdıkları bu sürüm için doğru mu? Çabuk eskiyen yerler: hangi yapay zekâ uygulamalarının desteklendiği, Yakala'nın neleri yapamadığı, Firefox ve kurulumun boyutu. Siteyi `npm run site -- --offline --serve` ile http://localhost:5175/yakala/ adresinde görürsün, Ctrl+C durdurur.
6. **Testleri çalıştır.**

   ```
   npm run typecheck
   npm test
   ```

   İlki hata yazmadan bitmeli. İkincisi yaklaşık 25 dakika sürer ve sonunda `failed` yazmamalı. Bilgisayar başka işlerle doluyken tek tük bir test yetişemeyebilir. O zaman adı yazan dosyayı yalnız başına yeniden çalıştır, örneğin `npx vitest run tests/update/outside.test.ts`. Yine olmuyorsa devam etme, önce hatayı düzelt.
7. **Commit'le ve etiketle.**

   ```
   git add -A
   git status
   ```

   Liste yalnızca bu adımlarda değişen dosyaları saymalı. Tanımadığın bir dosya varsa `git reset` yaz (hiçbir dosya silinmez), dosyayı proje klasöründen çıkar ve bu adıma baştan başla. Liste doğruysa:

   ```
   git commit -m "Yakala 1.0.6"
   git tag v1.0.6
   ```

   `git commit` "nothing to commit" derse hepsi zaten commit'lenmiştir, etiketle devam et. Henüz `git push` yazma: README'deki indirme düğmesi yayımlanmış son sürümün dosyasını verir, bu yüzden yeni README yeni sürümle birlikte gitmeli.
8. **Kurulum dosyasını yap ve dene.**

   ```
   npm run dist
   ```

   Birkaç dakika sürer, son satırı `[dist] done: dist/Yakala-Setup-*.exe` olur.
   - `update-keys.json has no key` derse yukarıdaki "Önce bir kez yapılacaklar" listesinin 1. maddesi kalmıştır.
   - `could not be resolved` derse `node_modules` başka bir kopyaya giden bir bağlantıdır (junction). Bu klasörde `npm ci` çalıştır.

   Sonra dosyayı kendi bilgisayarında dene, çünkü yayımlanan bir sürüm artık değiştirilmez. Yakala'yı sistem tepsisindeki simgesinden **Çıkış** ile kapat ve `dist\Yakala-Setup-1.0.6.exe` dosyasını çalıştır. **Ayarlar → Hakkında** 1.0.6 demeli. Bir video indir. Tarayıcını kapatıp aç ve eklentinin düğmesiyle de indir. **Ayarlar → Bağlantılar** eklentinin eski sürümünden söz ediyorsa tarayıcının uzantılar sayfasında Yakala'nın yenile düğmesine bas. Yakala'ya bağlı bir yapay zekâ uygulaman varsa onu yeniden başlat ve ondan da bir video iste.
9. **Paketleri yap.**

   ```
   npm run paket
   ```

   İnternet gerekir, ilk seferde yaklaşık 125 MB kaynak kodu indirir. Birkaç dakika sonra `Yayın parolası (yazdıkların görünmez):` diye sorar ve cevabını bekler. Parolayı yaz, Enter'a bas. Yazarken ekranda hiçbir şey görünmemesi normaldir, büyük küçük harf ve tireler fark etmez. Sonunda dosyaların listesi ve `yakala-update.json, signed` yazmalı.
   - Parola yanlışsa gerisi yine hazırlanır ve en altta `yakala-update.json is MISSING` yazar. `npm run update:sign` çalıştır, parolayı yeniden sorar.
   - Parolayı bulamıyorsan [Anahtarı değiştirmek](#anahtarı-değiştirmek) bölümüne geç.
10. **Yayın klasörünü hazırla.**

    ```
    npm run yayin
    ```

    Yüklenecek dosyaları `Paketler\Yayin` klasöründe toplar (yaklaşık 850 MB) ve adlarını yazar. [Hangisinin ne olduğu](#sürümde-hangi-dosyalar-var) aşağıda. Bir şey eksikse ya da tutmuyorsa klasörü hiç bırakmaz ve hangi komutu çalıştıracağını söyler. Dosyaların adını değiştirme: README, site ve kurulu Yakala'lar onları bu adlarla arar.
11. **Taslağı hazırla.** Önce yalnızca etiketi gönder, cevapta `[new tag]` yazmalı:

    ```
    git push origin v1.0.6
    ```

    Sonra GitHub'da:
    1. https://github.com/TheNeoPasha/yakala/releases sayfasında **Draft a new release**'e bas.
    2. **Choose a tag** listesinden `v1.0.6` etiketini seç. Listede yoksa etiket gitmemiştir. Orada yenisini oluşturma, çünkü GitHub onu eski kodun üstüne koyar. Yukarıdaki komutu yeniden çalıştır.
    3. Başlığa `Yakala 1.0.6` yaz, altındaki kutuya [sürüm sayfasının yazısını](#sürüm-sayfasının-yazısı) yapıştır.
    4. `Paketler\Yayin` klasöründeki dosyaların **hepsini** en alttaki kutuya sürükle ve yüklemelerin bitmesini bekle.
    5. Ön sürüm (**pre-release**) kutusunu boş bırak. Ön sürümleri indirme düğmesi de kurulu Yakala'lar da görmez.
    6. **Save draft**'a bas. Ziyaretçiler taslağı görmez.
12. **Yayımla.** Taslakta `Paketler\Yayin` içindeki dosyaların hepsi duruyor mu, bir daha bak. Sonra `main` dalını gönder:

    ```
    git push
    ```

    Hemen ardından GitHub'da taslağı aç (kalem simgesi) ve **Publish release**'e bas. İkisinin arasında README'deki indirme düğmesi çalışmaz, o yüzden bekleme. Yayımladığın andan sonra bütün Yakala'lar yeni sürümü bulabilir.
13. **Yayını denetle.**

    ```
    npm run update:check
    ```

    "yayımlanan sürüm tamam" demeli. Sorun bulursa sayar ve ne yapacağını yazar. Yayımladıktan hemen sonra dosyaları göremezse bir iki dakika bekleyip yeniden çalıştır. `Yakala.mcpb` dosyasına bu komut bakmaz. Onu tarayıcında kendin dene, şu adresten inmeli: https://github.com/TheNeoPasha/yakala/releases/latest/download/Yakala.mcpb
14. **Firefox eklentisi de çıktıysa** onu güncelleme listesine ekle. Çıkmadıysa bu adımı atla.

    ```
    npm run firefox:update
    git add -A
    git commit -m "Firefox: the new version in the update list"
    git push
    ```

    Bu ilk imzalı eklentiyse `git add`'den önce bir iş daha var: `README.md`, `README.en.md` ve `site/text` içindeki her dilin dosyası Firefox sürümünün yakında çıkacağını söylüyor. Bu cümleyi çıkar ve yerine Firefox'un da desteklendiğini yaz (`tests/site/text.test.ts` her dilin cümlesini biliyor, oradan da çıkar). Eski cümle kaldıkça `npm test` hata verir.
15. **Siteyi yenile.** GitHub'da **Actions → Site → Run workflow**. Dal (**Branch**) `main` kalsın, yeşil **Run workflow** düğmesine bas. Birkaç dakika sonra yeşil işaret çıkar ve https://theneopasha.github.io/yakala/ yeni numarayı gösterir. Kırmızı işaret çıkarsa üstüne basıp son satırları oku: sürümde `Yakala-Setup.exe` ya da `SHA256SUMS.txt` yoksa site üretilmez. Sitenin yazıları yayımlanmış son sürümü anlatır, resimleri ve demosu `main` dalındaki arayüzü gösterir. Bu yüzden önce sürüm, sonra site gelir.
16. **Özel yedeği sakla.** `Paketler\Yakala-1.0.6-Gelistirme-OZEL-YEDEK.zip` yalnızca senin içindir, hiçbir yere yükleme ([Yedekleme](#yedekleme-bakımcılar-için)).

### Bir hata bulursan

- **11. adımdan önce:** Hatayı düzelt ve testleri çalıştır (6. adım). Sonra commit'le, etiketi yeni commit'e taşı ve 8. adımdan devam et. `npm run dist` de yeniden çalışmalı, çünkü eski kurulum dosyasında düzeltme yoktur.

  ```
  git add -A
  git commit -m "<ne düzeldi>"
  git tag -f v1.0.6
  ```

- **Etiketi gönderdin, taslağı daha yayımlamadın:** Aynısını yap. 11. adımda etiketi `git push --force origin v1.0.6` ile gönder, taslaktaki eski dosyaların hepsini sil ve yenilerini yükle.
- **Yayımladın:** Sürümü de etiketi de silme, dosyalarını değiştirme. Hata bir sonraki sürümle düzelir, kurulu Yakala'lar onu da kendileri bulur. Eski sürümün etiketi ve kaynak kodu zip'leri, kurulum dosyası indirilebildiği sürece yerinde kalmalı: GPL, kurulumu alan herkesin aynı sürümün kaynak koduna ulaşabilmesini ister.
- **Yanlışlıkla çok büyük bir numara yayımladın** (1.0.7 yerine 1.7.0 gibi): Sonraki sürümlerin numarası ondan da büyük olmalı. Kurulu Yakala'lar, gördükleri en yeni sürümden eskisini kurmaz, o sürümü silsen de.

### Sürüm sayfasının yazısı

11. adımdaki kutuya bunu yapıştır, `<…>` yerine `release-notes.json` dosyasındaki cümleleri koy:

```
**İndirilecek dosya: `Yakala-Setup.exe`** (aşağıda, Assets bölümünde). Windows ya da tarayıcın uyarı gösterirse: [Bu dosya güvenli mi?](https://github.com/TheNeoPasha/yakala#bu-dosya-güvenli-mi)

**Yakala zaten kuruluysa:** 1.0.6'dan beri yeni sürümü Yakala kendisi bulur, buradan bir şey indirmen gerekmez. 1.0.5 ya da daha eski bir sürüm kullanıyorsan bu kez kendin kur: Yakala'yı sistem tepsisindeki simgesinden **Çıkış** ile kapat ve `Yakala-Setup.exe` dosyasını çalıştır. Sonra eklentinin de yenilenmesi için tarayıcını bir kez kapatıp aç. Edge ve Chrome kapandıktan sonra arka planda çalışmayı sürdürebilir. Eklenti eski kaldıysa bilgisayarını yeniden başlat ya da uzantılar sayfasında Yakala'nın yenile düğmesine bas. Ayarların ve indirme listen kalır.

**Yenilikler**

- <yenilik>

---

**The file to download: `Yakala-Setup.exe`** (below, under Assets). If Windows or your browser warns you: [Is this file safe?](https://github.com/TheNeoPasha/yakala/blob/main/README.en.md#is-this-file-safe)

**If you already have Yakala:** since 1.0.6 it finds new versions by itself, and you need not download anything here. With 1.0.5 or older, install this one yourself: close Yakala with **Quit** in the menu of its tray icon and run `Yakala-Setup.exe`. Then close and reopen your browser once, so that the extension is renewed too. Edge and Chrome can go on running in the background after you close them. If the extension is still the old one, restart the computer or press Yakala's reload button on the browser's extensions page. Your settings and your download list stay.

**What is new**

- <what is new>
```

### Sürümde hangi dosyalar var

`npm run yayin` bunları `Paketler\Yayin` klasörüne koyar:

| Dosya | Ne işe yarar |
| --- | --- |
| `Yakala-Setup.exe` | Kurulum dosyası, hiç değişmeyen adıyla. `…/releases/latest/download/Yakala-Setup.exe` bu sayede hep son sürümü verir |
| `Yakala-Setup-<sürüm>.exe` | Aynı dosya. Kurulu Yakala'lar güncellemeyi bu adla indirir |
| `yakala-update.json` | İmzalı güncelleme dosyası. Kurulu Yakala'lar yeni sürümü yalnızca bundan öğrenir |
| `Yakala-<sürüm>-Kurulum.zip` | Paylaşım paketi: kurulum dosyası, `KURULUM.txt`, lisanslar ve `Kaynak-Kodu` klasörü (Yakala'nın `v<sürüm>` etiketinin `git archive` arşivi ile yt-dlp ve FFmpeg'in kaynak kodu) |
| `Yakala-<sürüm>-Bilesen-Kaynaklari.zip` | Bileşenlerin kaynak kodu (`npm run sources`) |
| `Yakala.mcpb` | MCP köprüsü, tek dosya olarak |
| `yakala-firefox.xpi` | İmzalı Firefox eklentisi, varsa |
| `SHA256SUMS.txt` | Hepsinin SHA-256 değeri. README'deki denetleme komutu bunu okur. Yalnızca `npm run yayin` yazar |

`Paketler\` içinde iki şey daha durur: bakımcının özel yedeği (`…-Gelistirme-OZEL-YEDEK.zip`) ve hangi paketin ne olduğunu anlatan `OKU-BENI.txt`. İkisi de yayımlanmaz.

İki betik de yarım ya da karışık bir sürüm hazırlamaz. Çalışma klasöründe commit'lenmemiş bir şey varken ya da HEAD `v<sürüm>` etiketinde değilken hiç başlamazlar.

`npm run paket` şunlarda da durur:

- Eklenti değiştiği hâlde numarası aynı kaldıysa.
- `release-notes.json` başka bir sürüm için yazılmışsa.
- `dist` klasöründeki kurulum dosyası etiketin gösterdiği commit'ten yapılmadıysa.
- `dist` içindeki Yakala `update-keys.json`'daki anahtarları tanımıyorsa.
- `keys\` klasöründe yedek anahtar duruyorsa.
- Yakala'nın kaynak kodu arşivine `keys/`, `.r/`, `resources/bin/` ya da bir `.pem` dosyası girecekse.

`npm run yayin` şunlarda da durur:

- Dosyalardan biri eksikse.
- `yakala-update.json` imzasızsa ya da başka bir sürüm, adres veya kurulum dosyası için imzalandıysa.
- Paylaşım paketinin içindeki kurulum dosyası başkaysa.
- Firefox eklentisi `extension/manifest.json`'dakinden başka bir sürümse.

`yakala-update.json` ve `Yakala-Setup-<sürüm>.exe` olmadan yalnızca `update-keys.json`'da `"updates": "off"` yazan bir çatal yayın hazırlayabilir.

### Kurulu Yakala'lar yeni sürüme nasıl geçer

- **Kendi güncellemesi.** Yakala 1.0.6'dan beri yeni sürümü kendisi bulur ve kullanıcı isteyince kurar (`src/main/update/`, [docs/specs/app-update.md](docs/specs/app-update.md)). 1.0.5 ve öncesinde onu sistem tepsisindeki simgesinden "Çıkış" ile kapatıp yeni kurulum dosyasını çalıştırmak gerekir. Ayarlar ve indirme listesi ikisinde de korunur.
- **Boş yer.** Kurulum, bir şey kapatıp silmeden önce boş yere bakar. Yetmiyorsa kaç MB gerektiğini söyler, eski Yakala'ya dokunmaz ve 112 koduyla biter. `/S` ile sessiz çalıştırılınca da böyledir (`build/installer.nsh`).
- **Açık yapay zekâ oturumları.** Açık kalan tek bir MCP köprüsü eski `Yakala.exe`'yi tutabilir. Kurulum o zaman eski sürümü `%TEMP%\ns????.tmp\old-install` içinde bırakır (yaklaşık 240 MB). `%TEMP%` Yakala'dan başka bir diskteyse bu klasör Yakala'nın klasörünün yanında olur: çalışan bir program başka bir diske taşınamadığı için kurulum eski sürümü silip yenisini koyamazdı (`build/installer.nsh`, `yakalaStaysOnDrive`). Yakala onu o oturum kapandıktan sonra kendisi siler (`src/main/update/leftovers.ts`).
- **Kurulumun kendi kopyası.** Electron-builder, electron-updater için `%LOCALAPPDATA%\yakala-updater` klasörüne kurulum dosyasının bir kopyasını bırakır. Yakala electron-updater kullanmadığından kurulum bu kopyayı siler.
- **Uygulama kimliği** açık kaynak sürümle `app.yakala.desktop` oldu. Kurulum yine de önceki sürümlerin kaldırma kaydını kullanır (`electron-builder.yml` → `nsis.guid`) ve onların üzerine kurulur. Eski adla kalan "Windows açılınca başlat" kaydını Yakala ilk açılışında siler. Eski kimliği taşıyan Başlat menüsü, masaüstü ve görev çubuğu kısayollarına da yeni kimliği yazar (`src/main/core/shortcuts.ts`).
- **Kaldırma**, Yakala'nın kendi yazdığı "Windows açılınca başlat" kaydını ve `yakala://` bağlantısını da siler. Güncellemede ikisi de kalır (`build/installer.nsh`).

## Güncelleme imzası

Kurulum dosyasında Windows'un tanıdığı bir kod imzası yok. Yakala bu yüzden bir güncellemenin gerçekten projeden geldiğini kendi imzasıyla anlar. Her sürümün `yakala-update.json` dosyası projenin gizli anahtarıyla imzalanır (Ed25519), kurulum dosyasının SHA-256 değeri de imzalanan bilginin içindedir. Yakala, imzası tutmayan bir sürümü önermez ve SHA-256 değeri tutmayan bir kurulum dosyasını çalıştırmaz. Kurallar ve ayrıntılar: [docs/specs/app-update.md](docs/specs/app-update.md).

İki anahtar vardır. Herkese açık yarıları `update-keys.json` dosyasında durur, uygulamaya derlenir ve commit'lenir. Gizli yarıları git'e hiç girmez:

- **Yayın anahtarı** (`keys\update-release-key.pem`) sürümlerin hazırlandığı bilgisayarda durur ve parolayla kilitlidir. Parolasının adı **Yayın parolası**: her yeni sürümde `npm run paket` onu sorar.
- **Yedek anahtar**, yayın anahtarı kaybolursa, çalınırsa ya da Yayın parolası unutulursa onun yerine geçer. Nerede duracağını `npm run update:key` sorar:
  - *USB bellekte* kilitsiz durur. Belleği çıkar ve evde sakla. İçindeki anahtarı bilgisayara ya da buluta kopyalama.
  - *Bulutta*, yani Dropbox, OneDrive ya da Google Drive gibi bir programın internete kopyaladığı bir klasörde, her zaman kilitli durur. Komut orada `Yakala-yedek-anahtar` adında bir klasör açar. Kilidi açan parolanın adı **Yedek parolası**: yalnızca bir şey ters giderse sorulur.

Yayın anahtarını parolasıyla birlikte ele geçiren biri GitHub hesabına da girebilirse Yakala kullanan herkese kendi programını kurdurabilir. Anahtarı da parolayı da kimseye verme.

### Anahtarları yapmak

Anahtarlar bir kez, ilk `npm run dist`'ten önce yapılır. Sürümleri hazırladığın bilgisayarda Komut İstemi'ni (`cmd`) aç, proje klasörüne gir ve `npm run update:key` yaz. Bunu kendin yap. Komut bir yapay zekâ oturumunda çalışmaz, çünkü parolalar oraya yazılmamalı.

1. Yanında parola yöneticin ya da bir kâğıt olsun. Yedeği USB belleğe koyacaksan belleği de hazırla. İki bellek daha iyidir: komut istersen aynı yedeği ikincisine de yazar.
2. Komut önce yedeğin nerede duracağını sorar, sonra parolaları verir: USB bellekte yalnızca Yayın parolasını, bulutta ikisini de. Her parola ayrı bir sayfada ve yalnızca bir kez görünür. Onu kaydet, sonra kaydettiğin yere bakarak yeniden yaz. Yedeği buluta koyuyorsan sayfa, parolanın yanına adını ve günün tarihini yazmanı da ister.
3. Sonunda ne yapacağını sırayla sayar. Vazgeçmek için Ctrl+C'ye bas: parola işi bitene kadar hiçbir şey değişmez.

Değişen `update-keys.json` dosyasını commit'le, içinde gizli bir şey yok.

### Yayın parolası ve Yedek parolası

| | Yayın parolası | Yedek parolası |
| --- | --- | --- |
| Neyi açar? | Bu bilgisayardaki yayın anahtarını | Buluttaki yedek anahtarı. USB bellekteki yedeğin parolası yoktur |
| Ne zaman sorulur? | Her yeni sürümde (`npm run paket`, `npm run update:sign`) | Yalnızca yayın anahtarı kaybolduğunda, çalındığında ya da Yayın parolası unutulduğunda |
| Unutursan? | Yedek anahtar, yayın anahtarının yerine geçer | Yeni bir yedek yaparsın |

- İkisini de komut yapar ve birer kez gösterir. Parola yöneticine kaydet ya da bir kâğıda yaz, yanına adını ve o günün tarihini de ekle. Yedek zamanla değişirse elinde birkaç parola birikir. Komut, hangi tarihli Yedek parolasını istediğini söyler.
- Hiçbirini buluttaki klasöre koyma: kilitli dosya ile parolası aynı yerde durursa kilit işe yaramaz. Kâğıdın fotoğrafını da çekme, telefondaki fotoğraflar çoğu zaman buluta gider.
- Yedek parolasını, yedeğin durduğu hesabın kendi parola yöneticisine de kaydetme. Yedek Google Drive'daysa Google'ınki, OneDrive'daysa Microsoft'unki olmaz, çünkü o hesaba giren biri ikisini birden bulur. Orada kâğıt daha iyidir.
- Parolalar bilerek ayrıdır. Yayın parolası her sürümde yazılır. Bilgisayardaki dosyaları çalan ve o yazışı gören biri yedeği de açabilseydi, çalınan anahtarı devre dışı bırakmanın yolu kalmazdı.

### Yedek bulutta duruyorsa

- Komut bitince telefonundan ya da tarayıcıdan bulut hesabına gir. `Yakala-yedek-anahtar` klasöründe, komutun adını verdiği `.pem` dosyası görünmeli. Görünmüyorsa bulut programı çalışmıyordur ya da hesabına girilmemiştir. Yedek o zaman yalnızca bu bilgisayardadır ve onunla birlikte kaybolur.
- O klasörü silme, taşıma, kimseyle paylaşma. Bir cihazda silinen dosya buluttan ve öbür cihazlardan da silinir.
- Kilitli `.pem` dosyasını istersen bir yere daha kopyalayabilirsin, örneğin bir USB belleğe. Projenin içine koyma: `keys\` klasöründe durursa `npm run paket` ve imzalama çalışmaz.
- Komut, Dropbox ile OneDrive'ın klasörünü kendisi bulur. Google Drive ve başkaları için klasörü Dosya Gezgini'nde aç, adres çubuğundaki yolu kopyalayıp yapıştır.

### Anahtarı değiştirmek

Bilgisayarın bozulduysa ya da yenisine geçtiysen önce [özel yedeğine](#yedekleme-bakımcılar-için) bak. İçindeki `keys` klasörünü yeni proje klasörüne kopyalarsan aynı anahtar ve aynı Yayın parolası geçerli kalır, anahtarı değiştirmen gerekmez. Bilgisayar çalındıysa değiştir.

`npm run update:key`, anahtarlar varken ne olduğunu sorar:

1. **Bilgisayar bozuldu ya da çalındı, yayın anahtarı kayboldu ya da başkasının eline geçti, ya da Yayın parolasını unuttun.** Yedek anahtar onun yerine geçer, çünkü kurulu Yakala'lar onu zaten tanır. Yayın parolası da değişir ve yeni bir yedek yapılır. Yedek USB bellekteyse belleği tak. Buluttaysa komut `Yakala-yedek-anahtar` klasörünü Dropbox'ın ve OneDrive'ın ana klasöründe kendisi bulur ve Yedek parolasını ister. Başka yerdeyse nerede olduğunu sorar: Dosya Gezgini'nde klasörün ya da dosyanın yolunu kopyalayıp yapıştır.
2. **Yedeğin durduğu USB bellek kayboldu, bozuldu ya da çalındı.** Yeni bir yedek yapılır ve eskisinin yerini alır. Yayın anahtarı ile Yayın parolası aynı kalır.
3. **Buluttaki yedek silindi, başkasının eline geçti ya da Yedek parolasını unuttun.** 2 ile aynı iş yapılır.

Yedeği USB bellekten buluta ya da buluttan USB belleğe geçirmek için de 2'yi ya da 3'ü seç. Komut yeni yedeğin nerede duracağını yeniden sorar.

1'i seçtiysen ve anahtarlar daha önce de değiştiyse komut, o değişiklikten sonra hazırladığın bir sürümü yayımlayıp yayımlamadığını da sorar. Emin değilsen son sürümün kaynak kodundaki `update-keys.json` dosyasına bak: sürüm sayfasında etikete (`v1.0.7` gibi) bas ve listeden dosyayı aç. `backup` anahtarının numarası, komutun söylediği sayıyla başlıyorsa cevap evet. Sürümün tarihine bakma, çünkü değişiklikten önce hazırlanıp ondan sonra yayımlanmış olabilir. Yayımlamadıysan kurulu Yakala'lar son yedeği henüz tanımaz. Yayın anahtarının yerine o zaman bir önceki yedek geçer ve son yedek olduğu gibi kalır. O anahtar daha önce başkasının eline geçtiyse, yeni sürümü yayımladıktan birkaç hafta sonra komutu bir daha çalıştır ve yine 1'i seç. Yerine son yedek geçer. Daha erken yapma, çünkü o sürümü henüz kurmamış Yakala'lara bir daha güncelleme ulaşmaz. Komut değişikliklerin gününü `update-keys.json` içindeki `changes` listesinden bilir. Orada gizli bir şey yok, elle silme.

Yanlış cevap verirsen `npm run paket` ve `npm run update:sign`, "kurulu Yakala'lar bu sürümü kabul etmez" diyerek durur. Yayın anahtarını son sürümün etiketindeki `update-keys.json` ile karşılaştırırlar. Henüz bir şey yayımlanmadığı için yanlışı geri alabilirsin. Önce o dosyanın değiştiği commit'leri listele, sonra en üstteki commit'in numarasıyla dosyayı bir önceki hâline döndür:

```
git log --oneline -- update-keys.json
git checkout <commit numarası>~1 -- update-keys.json
```

`keys\update-release-key.pem` dosyasını proje klasörünün dışına taşı, `npm run update:key` komutunu yeniden çalıştır, 1'i seç ve soruya bu kez öbür cevabı ver. Sonra dosyayı commit'le ve [yeni sürüme](#yeni-sürüm-çıkarmak) 7. adımdan devam et.

Sonra:

- `update-keys.json` dosyasını commit'le ve beklemeden [yeni bir sürüm çıkar](#yeni-sürüm-çıkarmak). Kurulu Yakala'lar yeni anahtarları ancak o sürümle öğrenir.
- 1'i seçtiysen, anahtarlar son bir ay içinde de değiştiyse ve çalınan bir şey yoksa sürümü hemen değil, birkaç hafta sonra çıkar. Son sürümü o zamana kadar kurmamış Yakala'lara bir daha güncelleme ulaşmaz. Komut bunu da söyler.
- Eski yedeği ve varsa eski Yedek parolasını o sürüm yayımlanana kadar sakla, çünkü kurulu Yakala'lar o güne kadar eski anahtarları tanır. Yayımladıktan sonra ikisini de sil. Komut sonunda dosyanın adını söyler.
- Bilgisayarına başkasının girdiğini düşünüyorsan 1'i temiz bir bilgisayarda yap: Node.js'i kur, depoyu kopyala (bu komut için `npm ci` gerekmez), bulut programını kurup hesabına gir ve `Yakala-yedek-anahtar` klasörünün gelmesini bekle.
- Bir anahtar çalındıysa bunların hepsini aynı gün yap, çünkü henüz güncellemeyen Yakala'lar çalınan anahtara da inanır. GitHub hesabını da denetle: iki adımlı doğrulama, açık oturumlar, erişim anahtarları, yayımlanan sürümler. Sonra bir güvenlik duyurusunda gerçek sürümleri SHA-256 değerleriyle yaz.
- Yayın anahtarı da yedek de başkasının eline geçtiyse o sürümden birkaç hafta sonra 1'i bir kez daha seç ve yine bir sürüm çıkar. Eski anahtarların ikisi de ancak o zaman devre dışı kalır. Daha erken yapma, çünkü o sürümü henüz kurmamış Yakala'lara bir daha güncelleme ulaşmaz.

Yayın anahtarı da yedek de kullanılamıyorsa, yani dosyalar ya da parolalar kayıpsa, kurulu Yakala'lara güncelleme ulaştırmanın yolu yoktur. O zaman `update-keys.json` içine `{ "keys": [] }` yaz, `keys\update-release-key.pem` duruyorsa onu başka bir klasöre taşı ve `npm run update:key` ile baştan başla. Yeni sürümü herkesin bir kez elle kurması gerekir. Bunu README'nin başına ve sürüm sayfasına yaz: kurulu Yakala'lar "Güncelleme bilgisi doğrulanamadı" der ve GitHub sayfasına bakmayı önerir.

### Çatallar ve denemeler için

- Aynı iş sorusuz da yapılır. Bütün bayraklar `scripts/update-manifest.mjs` dosyasının başında yazar. Örneğin `--backup-to-cloud <klasör>` yedeği kilitleyip bir bulut klasörüne koyar. `--known-backup`, anahtarlar daha önce değiştiyse kurulu Yakala'ların hangi yedeği tanıdığını söyler.
- Denemek için deponun bir kopyasında `update-keys.json` içine `{ "keys": [] }` yaz, sonra `node scripts/update-manifest.mjs --new-key --no-passphrase --any-folder --backup-to <klasör>` çalıştır.
- `YAKALA_UPDATE_PASSPHRASE` (yayın anahtarı), `YAKALA_NEW_BACKUP_PASSPHRASE` ve `YAKALA_BACKUP_PASSPHRASE` (buluttaki yedek) ortam değişkenleri parolaları sormadan verir. Bir çatalın derleme sunucusu ve denemeler içindirler. Kendi bilgisayarında bunları kalıcı olarak tanımlama, yoksa parola açtığı dosyanın yanında durmuş olur.

## Web sitesi ve GitHub sayfası

Sitenin adresi https://theneopasha.github.io/yakala/, kaynağı `site/` klasörü. Onu GitHub Pages'e `.github/workflows/site.yml` koyar. İş akışı yalnızca elle ve `main` dalında başlar, siteyi yayımlanmış **son sürüm** için üretir. Sürüm çıkarırken bu iş [15. adımdır](#adımlar). Kurallar ve ayrıntılar: [docs/specs/site.md](docs/specs/site.md).

Bir kez yapılacaklar (GitHub'da, depo sahibinin hesabıyla):

1. **Settings → Pages → Build and deployment → Source:** `GitHub Actions`. Sonra **Settings → Environments → github-pages → Deployment branches and tags** altında yalnızca `main` yazdığına bak. GitHub bunu Pages açılınca kendisi ayarlar.
2. Deponun ana sayfasında **About**'un yanındaki çark:
   - **Description:** `Free, open-source download manager for Windows: download any file faster with several connections, pause and resume, and save videos in their original quality from YouTube, Instagram, TikTok, X and hundreds of other sites. Browser extension, MCP server for AI apps, 8 languages.`
   - **Website:** `https://theneopasha.github.io/yakala/`
   - **Topics:** `video-downloader` `youtube-downloader` `yt-dlp` `yt-dlp-gui` `download-manager` `ffmpeg` `windows` `windows-app` `desktop-app` `electron` `typescript` `browser-extension` `chrome-extension` `mcp` `mcp-server` `model-context-protocol` `turkish` `turkce`
3. **Settings → General → Social preview → Edit → Upload an image:** `site/github.png`.
4. İsteğe bağlı: **Settings → General → Releases → Enable release immutability**. Bundan sonra yayımlanan bir sürümün dosyaları ve etiketi değiştirilemez, GitHub sürüme doğrulanabilir bir kayıt ekler. Unuttuğun bir dosyayı da sonradan ekleyemezsin, bu yüzden hepsi taslakta olmalı.

Resimler `site/img/` içindedir ve depoda durur. Onları elle çekme: `npm run site:pictures` hepsini aynı örnek verilerle yeniden üretir. Ekran görüntüsünde gerçek bir video, kanal, kişi ya da başka bir ürünün simgesi olmaz.

Sitedeki bir soru ya da not yeni bir sürümle gelen bir şeyi anlatıyorsa sonuna o sürümü yaz (`site/text` içindeki her dilin dosyasında: `['…', '…', '1.0.6']`). Daha eski bir sürüm için üretilen site o maddeyi göstermez.

## MCP kaydı

Yapay zekâ uygulamaları MCP sunucularını resmî kayıttan (registry.modelcontextprotocol.io, önizleme aşamasında) bulabilir. Yakala'nın adı orada `io.github.TheNeoPasha/yakala` olacak. **Kayıt henüz yapılmadı ve sürüm çıkarmanın bir adımı değil.** Yayımlanan bir kayıt değiştirilemez ve geri alınamaz. Bu yüzden önce `Yakala.mcpb`, yayımlanmış Yakala'nın kurulu olduğu bir bilgisayarda gerçek bir yapay zekâ uygulamasına bir kez kurulur ve onunla bir video indirilir.

Kaydı yalnızca depo sahibi, kendi GitHub hesabıyla yapabilir:

1. Yayımlanan sürümün etiketine geç, paketi üret ve `main` dalına dön:

   ```
   git checkout v<sürüm>
   npm run mcpb
   git checkout main
   ```

   `out\mcpb\server.json` oluşur. İçindeki `fileSha256`, sürümdeki `SHA256SUMS.txt` dosyasının `Yakala.mcpb` satırındaki değerle aynı olmalı.
2. `mcp-publisher` programını [kaydın kendi sürüm sayfasından](https://github.com/modelcontextprotocol/registry/releases) indir ve `out\mcpb` klasöründe sırayla çalıştır:

   ```
   mcp-publisher validate
   mcp-publisher login github
   mcp-publisher publish
   mcp-publisher logout
   ```

   `login` bir kod gösterir. Kodu github.com/login/device adresinde kendi hesabınla onaylarsın. Yazılanlar herkese açıktır.

Sunucuları kendi bilgisayarında başlatıp araç listesini okuyan dizinlere Yakala'yı ekleme. Orada ne Windows ne de kurulu bir Yakala vardır, araçlar yalnızca Yakala'nın kurulu olmadığını söyler. Resmî kaydı okuyan dizinler Yakala'yı kendiliğinden alır.

## Bilmen gerekenler

- **Lisans.** Yakala'yı ve kurulum dosyasını herkes kullanabilir, değiştirebilir, başkalarına verebilir, hatta satabilir; ama verdiği her kopyayla birlikte lisans metinlerini ve Yakala'nın, yt-dlp'nin ve FFmpeg'in kaynak kodunu da sunmalıdır. `npm run paket` ile oluşan kurulum zip'i ve bileşen kaynakları zip'i bunların hepsini taşır; başkasına ikisini birlikte ver.
- **Kod imzası yok.** Kurulum dosyasında Windows'un tanıdığı bir imza yoktur. Windows SmartScreen "Windows kişisel bilgisayarınızı korudu" uyarısı gösterebilir ("Ek bilgi → Yine de çalıştır"). Bunu kaldırmanın yolu bir kod imzalama sertifikasıdır. Güncellemelerin projeden geldiğini Yakala kendi imzasıyla denetler ([Güncelleme imzası](#güncelleme-imzası)).
- **Eklenti kimliği.** `extension/manifest.json` içindeki `key` alanı eklentinin genel anahtarıdır ve kimliğini (`src/shared/constants.ts` → `EXTENSION_ID`) sabitler; Chrome ve onun üzerine kurulu tarayıcılarda Yakala yalnızca bu kimlikten gelen istekleri kabul eder. Eklentiyi "Paketlenmemiş öğe yükle" ile kurmak için bu yeterlidir. Özel anahtar (`keys\extension-private-key.pem`) depoda yoktur ve yalnızca imzalı bir `.crx` paketi yapmak için gerekir. Kendi kimliğiyle bir eklenti çıkarmak isteyen bir çatal `key`'i ve `EXTENSION_ID`'yi birlikte değiştirmelidir.
- **Chrome Web Store.** Eklentinin bu hâli YouTube'da çalıştığı için Chrome Web Store'a kabul edilmez. Mağaza için YouTube'da çalışmayan ayrı bir sürüm gerekir.
- **Firefox eklentisi.** Firefox ve ondan türeyen tarayıcılar yalnızca Mozilla'nın imzaladığı eklentileri kurar. `npm run firefox:build` aynı `extension/` klasöründen Firefox sürümünü üretir (`build\firefox\`); `npm run firefox:sign` onu Mozilla'ya imzalatır ve imzalı dosyayı `resources\extension-firefox\yakala-firefox.xpi` olarak bırakır, `npm run dist` de bu dosyayı kuruluma koyar. İmzalı dosya depoda tutulmaz ve imzayı yalnızca proje sahibi alabilir; dosya yoksa kurulum sayfası "Firefox sürümü yakında" der. Mozilla hesabı, API anahtarı ve her yeni eklenti sürümünde yapılacaklar: [resources/extension-firefox/README.md](resources/extension-firefox/README.md). Firefox her eklenti kurulumuna rastgele bir adres (`moz-extension://…`) verdiği için Yakala bir Firefox eklentisini ancak kullanıcı onu bir kez onayladıktan sonra kabul eder (eşleştirme: `src/main/core/pairing.ts`).
- **`npm run dev` ve kurulu Yakala.** Geliştirme modu verilerini `%APPDATA%\Yakala-dev` klasöründe tutar ve `yakala://` bağlantılarını kurulu Yakala'ya bırakır. Geliştirme sürümünün bu bağlantıları kendine almasını istersen Komut İstemi'nde önce `set YAKALA_REGISTER_PROTOCOL=1`, sonra `npm run dev` çalıştır; kurulu Yakala bir sonraki açılışında bağlantıları geri alır. Tarayıcı eklentisi bulduğu ilk Yakala'ya bağlanır; eklentiyi geliştirme sürümüyle denerken kurulu Yakala'yı "Çıkış" ile kapat.
- **Testler ve kurulu Yakala.** Testler bilgisayarda kurulu Yakala'ya, onun ayarlarına ve "Windows açılınca başlat" kaydına dokunmaz. Gerçek uygulamayı kullanan testler isteğe bağlıdır ve kurulu Yakala'nın kapalı olmasını ister. Komut İstemi'nde önce `set YAKALA_REAL_APP=1`, sonra `npx vitest run tests/extension/real-app` çalıştır. Canlı internet testleri için önce `set YAKALA_LIVE=1`, sonra `npx vitest run tests/engine/live.test.ts`. PowerShell'de bunun yerine `$env:YAKALA_LIVE='1'` yaz. Değişken o pencere kapanana kadar geçerlidir. Güncellemenin tamamını gerçek uygulamayla, geçici bir anahtarla ve hiçbir şey kurmadan denemek için: `node scripts/smoke-update.mjs` (yaklaşık bir dakika sürer, ekranda bir pencere açılır).
- **Dosya indirmenin isteğe bağlı testleri.** Üçü de kendi sunucusuyla bu bilgisayarda çalışır ve internete çıkmaz. Nasıl başlatıldıkları dosyalarının başında yazar.
  - `tests/http/ab-bench.test.ts` (`YAKALA_AB`) bu sürümün indirme hızını başka bir sürümünkiyle karşılaştırır. Yaklaşık on dakika sürer ve diske 100 GB'tan fazla yazar.
  - `tests/http/sparse-disk.bench.test.ts` (`YAKALA_DISK`) büyük dosyaların bir diske nasıl yazıldığını ölçer. Yakala 256 MB'tan büyük dosyaları boşluklu (sparse) yazar. Bunu kapatmak gerekirse `src/main/engine/http/sparse.ts` içindeki `SPARSE_PARTS` değerini `false` yap.
  - `tests/http/chaos.test.ts` (`YAKALA_CHAOS`) rastgele arıza çıkaran bir sunucudan dosya indirir. Normal testlerde birkaç saniye, değişkenle istediğin kadar dakika çalışır.
- **Parça parça inen videoların testleri.** `tests/engine` içindeki `joined-offline`, `missing-offline`, `strange-offline` ve `hands-*` gerçek yt-dlp'yi bu bilgisayardaki bir sunucuyla dener ve internete çıkmaz. `npm test` onları öteki testlerden sonra, en çok üç dosyayı birden çalıştırır (`vitest.config.ts`, yaklaşık 20 dakika) ve rastgele anlarda olanları yalnızca birkaç kez dener. Testlerin süreleri uygulamadakinden çok daha kısa olduğu için birkaçı yavaş bir bilgisayarda (dört çekirdekle denendi) takılabilir. Takılan dosyaları `npx vitest run <dosyalar> --no-file-parallelism` ile tek tek çalıştır. O zaman da geçmeyen test gerçek bir hatayı gösterir. `src/main/engine/ytdlp` içinde bir şey değiştirdiysen onları daha çok dene: `joined-offline` için `YAKALA_PAUSES=300`, ötekiler için `YAKALA_TIMES`, örneğin `missing-offline` için `YAKALA_TIMES=30`. `strange-offline` ve `hands-*` testlerinden rastgele anları olanlar bir sayı yazar, o sayıyı `YAKALA_SEED`'e verince aynı anlar yinelenir. Ayrıntısı `docs/specs/engine-media.md` dosyasının 4. bölümünde.
- **Uzun klasör yolları.** Kurulum dosyasını üreten NSIS 260 karakterden uzun yolları açamaz; `scripts\dist.mjs` bunu kısa yolla aşar, ama kısa adlar kapalı olan sürücülerde aşamaz. Depoyu `C:\src\yakala` gibi kısa bir klasöre kopyalamak en sorunsuzu.
- **Belgeler.** Mimari: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Eklenti, yapay zekâ köprüsü ve uygulama arasındaki protokol: [docs/extension-protocol.md](docs/extension-protocol.md). Arayüz: [docs/specs/ui.md](docs/specs/ui.md). Yakala'nın kendi güncellemesi: [docs/specs/app-update.md](docs/specs/app-update.md). Web sitesi, resimler ve MCP paketi: [docs/specs/site.md](docs/specs/site.md).

### Yapay zekâ bağlantısı (MCP)

`mcp\yakala-mcp.mjs`, yerel MCP sunucusu çalıştırabilen her yapay zekâ uygulamasına üç araç verir: `download`, `status`, `info`. Bunun için Yakala'nın yerel API'siyle konuşur. Kullanıcıya yönelik anlatım [README'de](README.md#yapay-zekâ-bağlantısı-mcp), araçların bütün kuralları ve her uygulamanın ayar dosyası [docs/extension-protocol.md](docs/extension-protocol.md), 7. bölümde.

- **Bulmak.** Bağlantı Yakala'daki **Ayarlar → Bağlantılar → Yapay zekâ bağlantısı** bölümünden kurulur (`src/main/core/ai-link/`). Yakala bilgisayardaki yapay zekâ uygulamalarını klasörlerine ve programlarının dosyalarına bakarak bulur. Bunun için hiçbirini başlatmaz ve yalnızca bulduklarını listeler.
- **Bağlamak.** **Bağla**'ya basılınca önce uygulamanın kendi komutu kullanılır (`claude`, `codex`, `code`, `gemini`, `copilot`). Komutu yoksa ya da kullanılamıyorsa Yakala uygulamanın ayar dosyasına yalnızca kendi kaydını (`yakala`) yazar ve dosyanın geri kalanına dokunmaz. İlk değişiklikten önce dosyanın bir kopyasını yanına koyar: `<dosya adı>.yakala-yedek` (`ai-link/settings-file.ts`, `toml-file.ts`). Okunamayan bir ayar dosyasına hiç yazmaz, böyle bir dosya için elle kurulum kullanılır.
- **Claude Desktop ve Claude Code.** Claude Desktop açıkken ayarlarını kendisi yeniden yazar, bu yüzden Yakala önce onun kapatılmasını ister. Claude Code'un ayar dosyasına (`.claude.json`) Yakala hiç yazmaz. Bunu yalnızca Claude Code'un kendi `claude mcp` komutu yapar (`src/main/core/claude-link.ts`).
- **Listede olmayan uygulamalar.** Aynı yerdeki "Listede olmayan bir uygulama" bölümü, bu kurulumun gerçek yollarıyla hazır JSON, Codex için TOML ve tek tek alanları verir (`src/shared/ai-setup.ts`).
- **Güncelleme.** Kayıt kurulu Yakala'nın yolunu gösterir, Yakala'yı güncellemek onu bozmaz. Güncelleme sırasında tek bir köprü açıksa eski dosyalarla çalışmayı sürdürür. Birden fazla köprü açıksa kurulum hepsini kapatır ve araçlar o uygulamalarda kaybolur. İki durumda da yapay zekâ uygulamasını yeniden başlatmak yeter.
- **Yerel anahtar.** Klasör seçmek ve biten dosyanın yolunu öğrenmek yerel anahtar ister. Yakala onu ilk açılışta `%APPDATA%\Yakala\api-token` dosyasına yazar, köprü oradan okur (geliştirme sürümünde `%APPDATA%\Yakala-dev`).
- **Sınırlar.** Köprü yalnızca video, ses, resim ve altyazı dosyası kaydettirir. Başlangıç klasörlerine ve ağ yollarına (`\\sunucu\paylaşım`) indirtmez. Her çağrıya 55 saniye içinde cevap verir, uzun bir indirmenin sonu `status` ile sorulur. Videonun bir kısmı istenince ve site videoyu parça parça vermiyorsa Yakala en fazla 300 MB'lık bir videonun tamamını indirip keser. Boyut bilinmiyorsa sınır 20 dakikadır.
- **Geliştirme sürümü.** `npm run dev` paketlenmemiş bir Yakala açtığı için bağlanacak bir köprüsü yoktur, bölüm orada yalnızca bunu söyler. Köprüyü bir uygulamaya bağlamadan denemek için `node mcp\yakala-mcp.mjs` çalıştır.

## Sürüm geçmişi

- **1.0.8:**
  - **İndirme yöneticisi:** Uygulama, eklenti, site ve GitHub sayfası Yakala'yı önce indirme yöneticisi olarak tanıtıyor: dosyalar birkaç bağlantıyla hızlı, videolar orijinal kalitesinde. Link kutusu "Linki yapıştır…" diyor; Hakkında, hoş geldin ekranı ve eklentinin açıklaması sekiz dilde buna göre (`src/renderer/src/i18n/`, `extension/_locales/`). Eklenti 1.3.1.
- **1.0.7:**
  - **Sekiz dil:** Uygulama, tarayıcı eklentisi, site ve yapay zekâ paketi Almanca, İspanyolca, İtalyanca, Portekizce (Brezilya), Rusça ve Endonezce de konuşuyor (`src/renderer/src/i18n/`, `extension/_locales/`, `site/text/`, `src/shared/languages.ts`). Yakala ilk açılışta Windows'un dilini seçiyor, Ayarlar'da dil artık bir liste. Çevirileri her dil için ayrı bir gözden geçirme düzeltti, ama ana dili olan biri okumadı: neye bakılacağı `docs/translations.md` dosyasında.
  - **Güncelleme dosyasındaki yenilikler:** Türkçe ve İngilizceden başka diller isteğe bağlı (`MORE_NOTES`, `src/main/update/manifest.ts`). 1.0.6 yalnızca o ikisini okuduğu için 1.0.7'nin dosyasını da kabul ediyor.
  - **Altyazılar:** Yeni dillerde altyazı seçimi arayüzün dilini izliyor (`src/shared/languages.ts`, `src/main/engine/ytdlp/qualities.ts`).
  - **Claude köprüsü 1.5.0:** Pencerenin düğme adlarını her dilde biliyor.
- **1.0.6:**
  - **Yakala kendini güncelliyor:** Yeni sürümü açıldıktan biraz sonra ve günde bir kez GitHub'dan öğreniyor, yenilikleri gösteriyor ve **Güncelle**'ye basılınca indirip kuruyor (`src/main/update/`). Güncelleme dosyası projenin Ed25519 anahtarıyla imzalı. Anahtarları `npm run update:key` yapıyor, yedek anahtar USB bellekte ya da kilitli olarak bir bulut klasöründe duruyor. Süren indirmeler bekleniyor ya da duraklatılıp güncellemeden sonra sürdürülüyor. Yakala kapanmadan hemen önce kurulum dosyasına ve boş yere bir daha bakılıyor. Kurulum başlamazsa Yakala kendini yeniden açıyor ve bunu söylüyor. Açık bir yapay zekâ oturumu yüzünden `%TEMP%` içinde kalan eski sürümü sonradan siliyor.
  - **Videonun bir kısmı:** Kalite penceresindeki **Bir kısmını indir** yalnızca yazılan aralığı ya da seçilen bölümü kaydediyor (`src/main/engine/ytdlp/clip/`). Gereken parçaları yt-dlp indiriyor, sonra tek bir ffmpeg komutu kısmı yeniden kodlamadan kesiyor. Her kesim kaynağıyla karşılaştırılıyor. Tutmayan bir kesim dosya olarak kalmıyor, indirme nedenini söyleyip başarısız oluyor. Videoyu parça parça vermeyen sitelerde önce tamamı iniyor. Pencere bunu önceden söylemediyse bu en fazla 1 GB'lık, bir programın isteğinde en fazla 300 MB'lık bir videoda oluyor. Daha büyüğü `no-parts` hatası veriyor. Videonun tamamını indiren yt-dlp komutlarını bu özellik değiştirmedi (`tests/engine/whole-video.test.ts`). Ayrıntısı `docs/specs/engine-media.md` dosyasının 2c bölümünde.
  - **Dosya indirmeleri:** Kaydedilen ilerleme yalnızca diske gerçekten yazılmış kısmı sayıyor. Elektrik kesilince yarım kalan dosya bu yüzden bozulmuyor (`src/main/engine/http/checkpoint.ts`). Sunucu dosyanın aynı kaldığını bildirmiyorsa sürdürürken her parçanın son 64 KB'ı yeniden alınıp karşılaştırılıyor. Sunucu istenen parça yerine bütün dosyayı, başka bir parçayı ya da bir web sayfasını gönderirse bu veri dosyaya karışmıyor. 256 MB'tan büyük dosyalar NTFS disklerde boşluklu (sparse) yazılıyor: hızlı bir hatta sabit diske yaklaşık dört kat çabuk iniyor ve diske yarısı kadar yazılıyor, inen dosyayı baştan sona okumak ise sabit diskte daha uzun sürüyor (ölçümler `docs/specs/download-core.md` dosyasının 1.6 bölümünde). Artık çalışmayan linkler, "robot değilim" kontrolleri ve dosya yerine gelen web sayfaları ayrı ayrı söyleniyor (`link-expired`, `browser-check`, `not-a-file`).
  - **Parça parça inen videolar:** HLS, DASH ve YouTube videolarını yt-dlp birkaç bağlantıyla parça parça indirip birleştiriyor. Nerede kaldığını yazdığı not, birden çok bağlantıda dosyada gerçekte ne olduğunu göstermiyor. Rastgele anlarda duraklatılıp sürdürülen 60 videonun 9'unda bu yüzden bir parça eksikti ya da iki kez vardı, yt-dlp de bunu söylemiyordu. 1.0.5'te de böyleydi. Artık Yakala parçaları, birleşen dosyada ve diskte olduklarından emin olana kadar saklıyor. Nerede kalındığını parçaların boyutlarından buluyor ve yt-dlp'yi her başlatışından önce dosyayı düzene sokuyor (`src/main/engine/ytdlp/joined.ts`). Elektrik kesintisinden sonra yalnızca diske gerçekten yazılmış kısmı kullanıyor. Sitenin vermediği bir parçayı yt-dlp atlayıp videonun bittiğini söylüyordu. Artık Yakala sitenin sonraki parçaları verip vermediğine bakıyor. Veriyorsa eksik parçayı atlıyor ve listede kaç parçanın eksik olduğunu yazıyor. Vermiyorsa indirme hata veriyor, kısa bir video ortaya çıkmıyor (`src/main/engine/ytdlp/missing.ts`). Site parçaların bir kısmını verip kalanını vermediyse listede "Site videonun tamamını vermedi" yazıyor (`pieces-refused`). İlk parça hiç atlanmıyor, çünkü başı olmayan bir video oynamıyor ya da sesi kayıyor. Bir parçanın yerine gelen web sayfası da gelmemiş parça sayılıyor. Önceden o sayfa videoya karışıyor, bazı videolar orada bitiyordu. Tek parça inen bir videonun yerine gelen sayfa da artık bitmiş video sayılmıyor, video yeniden isteniyor. Kapak resminin yerine sayfa gelirse dosya kapaksız tamamlanıyor, önceden indirme her denemede hata veriyordu. Bir parçası eksik olan altyazı da kalan satırlarıyla geliyor. Ayrıntısı `docs/specs/engine-media.md` dosyasının 2d bölümünde.
  - **Yarım kalan videolar:** Bir videonun dosyaları, video bitene kadar `<başlık>.yakala-<6 hane>` diye başlayan adlarla duruyor. Video kendi adını en son adımda alıyor (`src/main/engine/ytdlp/files.ts`, `finish.ts`). Önceden aynı başlıklı iki video (bir hesabın bütün Reels videoları öyle) birbirine, bir video da kişinin aynı adlı kendi dosyasına karışabiliyordu. İndirme sürdürülürken site başka bir kalite ya da başka sayıda parça verirse video baştan iniyor (`chosen.ts`). Önceden videonun duraklatmadan önceki kısmı bir kalitede, sonraki kısmı başka bir kalitede olabiliyordu. Birleştirme ya da MP3'e dönüştürme yarıda kesilirse o adım baştan yapılıyor, yarım dosya bitmiş sayılmıyor. İndirme beklerken altyazı ayarı değişirse önceki ayarla inen altyazılar videonun yanında kalmıyor. 1.0.5'in yarım bıraktığı videolar da kaldıkları yerden sürüyor, ama içlerinde hangi parçaların olduğu belli değilse baştan iniyorlar.
  - **Birden çok videolu gönderiler:** Instagram ya da X'teki bir gönderinin bütün videoları aynı adrestedir. Bu yüzden listedeki her satır ilk videoyu indirebiliyordu, 1.0.5'te de böyleydi. Artık satırın adresinin sonunda, hiçbir sunucuya gitmeyen `#yakala-video=2:<videonun kimliği>` gibi bir parça duruyor ve yt-dlp'den yalnızca o video isteniyor (`itemOf()`, `src/main/engine/ytdlp/playlist.ts`). Gönderi listelendikten sonra değiştiyse satır başka bir videoyu indirmiyor, "Video bulunamadı" diyor.
  - **Video kılığındaki listeler:** Bir sayfa video, kapak resmi ya da altyazı diye, içinde başka dosyaların adresleri yazan bir liste (DASH) gönderebiliyordu. FFmpeg bir dosyanın adına değil içine baktığı için o adresleri açıyordu. Adres başka bir bilgisayardaki paylaşılan bir klasörü gösteriyorsa Windows oraya kişinin kullanıcı adı ve parolasının özetiyle bağlanıyordu. 1.0.5'te de böyleydi. Artık küçük bir yt-dlp eklentisi (`resources/plugins/yakala/`) inen her dosyaya FFmpeg'den önce bakıyor. Böyle bir video hatayla bitiyor, böyle bir kapak ya da altyazı siliniyor ve video onsuz iniyor. Yeni bir yt-dlp, bu eklentiyle çalışmıyorsa kurulmuyor (`src/main/engine/binaries/index.ts`).
  - **Tarayıcı indirmelerini devralma:** Tarayıcının indirmesi hiç duraklatılmıyor. Yakala dosyanın ilk baytlarını alınca tarayıcınınki iptal ediliyor, alamazsa tarayıcı indirmeyi sürdürüyor (`extension/lib/handoff.js`, yerel API'de `mode: "take"`). Devralınan dosya sıra beklemeden başlıyor.
  - **Oturum bilgileri:** Site, oturumla giden bir isteğe "çok fazla istek" derse Yakala videoyu kendiliğinden yeniden denemiyor ve başka yoldan da sormuyor. Böyle bir ısrar hesabın kilitlenmesine yol açabilir (`src/main/engine/session.ts`).
  - **Eklenti (1.2.0):** Chrome, Edge ve benzeri tarayıcılarda Yakala güncellenince kendini yenileyebiliyor: bir sürüm için yalnızca bir kez, yalnızca dosyalar eksiksizse ve eklentiyi iki dakikadır kimse kullanmıyorsa. Açık duran bir tarayıcıda Yakala'ya en çok 15 dakikada bir soruyor (`extension/lib/self-update.js`). Arka planda çalışan dosyasının adı her sürümde değişiyor (`extension/background-<sürüm>.js`). Önceden tarayıcı kapalıyken güncellenen eklentinin arka planı eski kalıyordu, çünkü Chromium onu dosyanın adıyla saklıyor.
  - **Paket içinden açılan Yakala:** Paket olarak kurulmuş bir uygulamanın (Claude Desktop gibi) içinden açılan Yakala kendini onun dışında yeniden başlatıyor. Önceden orada ayrı ayarlar ve ayrı bir liste görüyordu.
  - **Kurulum dosyası:** Bir şey kapatıp silmeden önce boş yere bakıyor, yetmiyorsa söylüyor ve 112 koduyla bitiyor (`build/installer.nsh`). Pakete yalnızca `out/main`, `out/preload`, `out/renderer`, `package.json` ve programın kullandığı npm paketleri giriyor (`electron-builder.yml` → `files`). Bu paketlerden biri bulunamazsa derleme duruyor (`allowMissingDependencies: false`).
  - **Yakala'yı bulmak ve denemek:** Web sitesi (`site/`, https://theneopasha.github.io/yakala/) Türkçe ve İngilizce, hangi sürüm için üretildiyse onu anlatıyor. Arayüz orada kurmadan denenebiliyor: demo, gerçek arayüzün örnek verilerle çalışan hâli (`src/renderer/src/mock/showcase.ts`) ve hiçbir yere bağlanmıyor. README bir resim, bir cümle ve hep son sürümü veren indirme düğmesiyle başlıyor. "Bu dosya güvenli mi?" bölümü Windows'un ve tarayıcının uyarılarını ve dosyayı denetlemeyi anlatıyor. İngilizce özet `README.en.md`'de. Sorun ve fikir formları (`.github/ISSUE_TEMPLATE`) Türkçe ve İngilizce, kişisel bilgi istemiyor. `npm run yayin` sürüme konacak dosyaları tek klasörde topluyor ve `SHA256SUMS.txt`'yi yazıyor. Eksik, etiketsiz, imzasız ya da iki sürümden karışmış bir yayını hazırlamıyor.
  - **MCP köprüsü (1.4.0) ve paketi:** Köprü tek dosya olarak da var: `Yakala.mcpb` (`npm run mcpb`, `mcpb/server/index.mjs`). Kurulu Yakala'nın köprüsünü kullanıyor. O köprü güncelleme sırasında yerinde değilse ya da yarım yazılmışsa paketin kendi kopyası çalışıyor. Yakala kurulu değilse araçlar onu nereden indireceğini söylüyor. Köprü Yakala'yı başlatırken programın o anda yerinde olduğuna bakıyor ve yolu hep tırnak içinde veriyor. Güncelleme sürerken başlatmıyor, bir dakika sonra yeniden denenmesini söylüyor. `download` videonun bir kısmı için `start` ve `end` alıyor (`"1:20"`, `"1:02:03"` ya da saniye), `info` bölümleri zamanlarıyla veriyor. Yerel API'de bunun karşılığı `request.clip`. Yakala onu tanıdığını `ping` yanıtındaki `features: ["clip"]` ile söylüyor. Köprü bunu söylemeyen eski bir Yakala'dan (1.0.5) kısım istemiyor, çünkü o videonun tamamını indirirdi.
  - **Düzeltmeler:** Windows'un İndirilenler klasörü silinmişse ya da takılı olmayan bir diskteyse Yakala pencere açmadan takılıyor ve sonraki açılışları da engelliyordu. Artık açılıyor ve klasörün olağan yerini kullanıyor. Açılış başka bir nedenle yarıda kalırsa Yakala bunu bir pencerede söyleyip kapanıyor (`src/main/index.ts`). PowerShell 7'den başlatılan Yakala, çalışan programları göremiyordu: bir çökmeden kalan indirme sürüyor, açık duran Claude Desktop kapalı sanılıyordu (`src/main/util/system32.ts`). Biten bir indirmenin küçük resmi artık yanıp sönmüyor. Kalite penceresindeki canlı yayın cümlesi kalktı, çünkü Yakala canlı yayın kaydetmiyor.
  - **Belgeler:** README bugün bir video indirmek isteyen birine göre kısaldı. Bir şey çalışmazsa ne yapılacağı ve Yakala'nın internette nereye bağlandığı orada ayrı bölümlerde. Bu dosyadaki "Yeni sürüm çıkarmak" baştan yazıldı, her adımda ne yazılacağını ve ne görüneceğini anlatıyor.
- **1.0.5:**
  - **Yapay zekâ bağlantısı herkes için:** Bağlantı artık yalnızca Claude'a değil, bilgisayarda bulunan yapay zekâ uygulamalarına kuruluyor: Claude Code, Claude Desktop, ChatGPT masaüstü uygulaması ve Codex, Cursor, VS Code, Gemini CLI, GitHub Copilot CLI, LM Studio ve Windsurf (Ayarlar › Bağlantılar › **Yapay zekâ bağlantısı**, `src/main/core/ai-link/`). Yakala önce uygulamanın kendi komutunu kullanıyor (`claude`, `codex`, `code`, `gemini`, `copilot`). Komut yoksa uygulamanın ayar dosyasına yalnızca kendi `yakala` kaydını ekleyip çıkarıyor: yorumlar, öbür sunucular, satır sonları ve dosyanın biçimi korunuyor, ilk değişiklikten önce yanına `.yakala-yedek` kopyası konuyor, okunamayan bir dosyaya hiç yazılmıyor. Claude Desktop açıkken onun dosyasına yazılmıyor. Listede olmayan uygulamalar için hazır JSON, Codex TOML'u ve tek tek alanlar "Listede olmayan bir uygulama" bölümünden kopyalanabiliyor. IPC adları `yk:get-ai-links`, `yk:connect-ai` ve `yk:disconnect-ai` oldu.
  - **MCP köprüsü 1.3.0:** Modele giden metinlerde hiçbir uygulamanın adı geçmiyor. Ana kalite sözcüğü `compatible` oldu; `edit`, `kurgu`, `compat` ve `compat-best` çalışmaya devam ediyor, `uyumlu` yeni. `info`, `edit_friendly`'nin yanında `compatible` da veriyor. Arayüzden alıntılanan sözcükler (Çıkış, İndir, Sürdür) uygulamanın diline uyuyor. Hata metinlerindeki ipucu ayrı bir cümle olarak ekleniyor.
  - **Tüm tarayıcılar:** Eklenti (1.1.0) Chrome, Edge, Brave, Vivaldi, Opera, Opera GX, Opera Air, Yandex Browser, Chromium, Thorium, Comet, Naver Whale ve Cốc Cốc'ta, ayrıca Firefox'ta ve türevlerinde (LibreWolf, Waterfox, Zen, Floorp) çalışıyor. Firefox eklentisinin adresi her kurulumda değiştiği için Yakala ona bir kez eşleştirme koduyla güveniyor (`src/main/core/pairing.ts`). Kod Yakala'nın penceresinde onaylanıyor, gizli anahtar yalnızca SHA-256 özetiyle saklanıyor. Eşleşmemiş bir eklenti yalnızca `ping` ve `pair` uçlarını kullanabiliyor. `npm run firefox:build` eklentiyi Firefox için paketliyor, `npm run firefox:sign` Mozilla'ya imzalatıyor (`resources/extension-firefox/README.md`). Kurulu Firefox eklentileri yeni sürümleri depodaki `resources/extension-firefox/updates.json` listesinden kendiliğinden alıyor: `npm run firefox:update` her imzalı sürümü bu listeye ekliyor, `npm run firefox:sign` de GitHub adresi belli olmadan imzalamıyor. Firefox'ta "Tarayıcı indirmelerini devral" yalnızca Firefox'un veri paylaşımı onayıyla birlikte çalışıyor; bu onay about:addons'tan geri alınınca kapanıyor. İmzalı dosya yokken kurulum rehberi "Firefox sürümü yakında" diyor. Her tarayıcı kurulumu kendi rastgele kimliğiyle ayrı sayılıyor.
  - **Daha hızlı indirme:** YouTube'da 28 MB'lık bir video 14 saniye yerine 8,5–10,4 saniyede iniyor.
    - Ön inceleme sayfayı bir kez okuyor, indirme onun sonucunu kullanıyor (`--load-info-json`, `src/main/engine/ytdlp/infojson.ts`). YouTube'un reklam bekleme süresi böylece ikinci kez beklenmiyor.
    - YouTube videoları dört bağlantıyla parça parça iniyor (`youtube:formats=dashy`). 403, 429 ya da eksik parça hatasında indirme bir kez tek bağlantıya, sonra IPv4'e geçiyor.
    - yt-dlp'nin tek klasörlük sürümü her açılışta yaklaşık 1,2 saniye daha erken başlıyor.
    - Video motorları `engines.lock.json`'da sabitlendi (yt-dlp 2026.11.23, FFmpeg N-128251-g6d1bfd7609, deno 2.9.8). `npm run fetch-bin` tam bu sürümleri kurup her dosyayı SHA-256 ile doğruluyor. `npm run dist` derlemeden önce doğruluyor. `npm run engines:update` kilidi en son sürümlerle yeniden yazıyor.
    - Uygulamanın kendi FFmpeg ve yt-dlp indirmeleri de yayının kendi sağlama dosyasıyla doğrulanıyor.
    - Bu indirmeler ve yt-dlp güncellemesi Ayarlar'daki proxy'den geçiyor (http, https, socks4, socks5); proxy boşsa Windows'un proxy ayarları kullanılıyor (`src/main/engine/binaries/chromium-net.ts`).
  - **Kalite adı:** "Kurgu uyumlu" seçeneğinin adı **En uyumlu** oldu (İngilizcesi "Most compatible"). Açıklaması, dosyanın telefonda, televizyonda, mesajlaşma uygulamalarında, oynatıcılarda ve kurgu programlarında açıldığını anlatıyor. İlk açılıştaki soru "Senin için hangisi önemli?" oldu. Kimlikler ve kayıtlı ayarlar değişmedi.
  - **Açık kaynak:** Yakala GPL-3.0-or-later lisanslı özgür yazılım oldu (`LICENSE`); telif satırı "The Yakala Authors". Ayarlar › Hakkında'dan lisans metni ve üçüncü taraf lisansları açılabiliyor. Kurulum zip'inde Yakala'nın kendi kaynak kodu da var (`git archive`). Uygulama kimliği `app.yakala.desktop` oldu. Kurulum yine önceki sürümlerin kaldırma kaydını kullanıyor ve onların üzerine kuruluyor. Yeni belgeler: `CONTRIBUTING.md` ve `SECURITY.md`.
  - **Düzeltmeler:** Eski uygulama kimliğiyle kalan "Windows açılınca başlat" kaydı ilk açılışta siliniyor. Test profiliyle ya da geliştirme modunda çalışan Yakala bu kayda artık hiç dokunmuyor; önceden paketlenmiş bir test gerçek kaydı yeniden yazıyordu. Örnek veriler, testler ve belgeler hiç kimsenin adını ya da bilgisayarını anlatmıyor. Önizleme (mock) API'si uygulama derlemesine girmiyor. Güncellemeden sonra eski kimlikle kalan Başlat menüsü, masaüstü ve görev çubuğu kısayolları yeni kimliği alıyor; görev çubuğuna sabitlenmiş Yakala ile açık pencere yine tek düğmede birleşiyor. Kurulum kendi kopyasını (yaklaşık 220 MB) `%LOCALAPPDATA%\yakala-updater` içinde bırakmıyor. Kaldırma, "Windows açılınca başlat" kaydını ve `yakala://` bağlantısını da siliyor. Kaynak kodunun adresinde `OWNER` yer tutucusu durdukça `npm run dist` ve `npm run paket` çalışmıyor; kurulumu denemek için `npm run dist:local` var.
  - **Güvenlik düzeltmeleri:** MCP köprüsü yerel anahtarı yalnızca kendi portu için kanıt veren Yakala'ya gösteriyor (`yakala-key-proof:<port>:<nonce>`); başka bir porttan aktarılan bir kanıt artık geçmiyor. 1.0.4'ten kalıp hâlâ açık bir yapay zekâ oturumunda çalışan köprü 1.0.5'i bulamaz; o uygulamanın oturumunu yeniden başlatmak yeter. Firefox eşleştirmesinde her eklenti on dakikada 3, bütün eklentiler birlikte 10 istek gönderebiliyor; Bağla ya da Reddet'ten sonra 3 saniye yeni istek alınmıyor ve pencerede kod değişince Bağla bir saniye bekliyor. Başka bir programın tuttuğu `paired-browsers.json` boş sayılmıyor ve üzerine yazılmıyor; kaydedilemeyen bir "Bağlantıyı kaldır" başarılı görünmüyor. Eşleşmiş bir eklenti, önce yanıt veren başka bir Windows kullanıcısının Yakala'sı onu tanımadı diye gizli anahtarını silmiyor. "Eklenti bağlandı" bildirimi her tarayıcı ailesi için bir kez çıkıyor; Origin göndermeyen bir program kurulum kaydı açamıyor. Yavaş bağlantılarda YouTube indirmesi sonsuz yeniden denemeye girmiyor; saklanan sayfa bilgisi geçersizse indirme sayfayı yeniden okuyor. Saklanan sayfa bilgisine çerez yazılmıyor. Claude Desktop'un açık olup olmadığı doğru anlaşılıyor ve onun mevcut ayar dosyası gizlenmiyor.
  - **Lisanslar:** FFmpeg'in içindeki kütüphanelerin (librsvg ve rav1e'deki Rust paketleri dahil) lisans ve telif dosyaları ile listesi (`licenses\ffmpeg\COMPONENTS.txt`) kuruluma giriyor; GPL, LGPL ve MPL lisanslı olanların, yt-dlp'nin GPL parçalarının ve kurulum eklentilerinin kaynak kodu `Yakala-1.0.5-Bilesen-Kaynaklari.zip`'te (`npm run sources`). KURULUM.txt, Yakala'yı başkasına verenin bu zip'i Kurulum zip'iyle birlikte vermesini söylüyor.
  - **Geliştirme:** Aynı anda çalışan testler önbellekteki örnek videoları artık bozmuyor: dosyalar geçici adla yapılıp denetleniyor, sonra yerine taşınıyor (`tests/helpers/cache.ts`). Lisans notları motor sürümlerini `engines.lock.json`'dan okuyor; yt-dlp'nin kendi `THIRD_PARTY_LICENSES.txt` dosyası ve kurulum programının NSIS eklentileri de notlarda. `tests/engine/selection.test.ts` tek klasörlük yt-dlp'yi buluyor; 29 testi sessizce atlanıyordu.
- **1.0.4:**
  - **Yeni:** Tarayıcıdaki İndir düğmesi artık videonun dışında duruyor, sürüklenip taşınabiliyor ve yerini her site için ayrı hatırlıyor; eklenti penceresindeki "Düğme konumunu sıfırla" ile eski yerine dönüyor (eklenti 1.0.1). Ayarlar'a **Bağlantılar** bölümü geldi: tarayıcı eklentisinin kurulumu ve Claude bağlantısı ("Claude'a bağla", `src/main/core/claude-link.ts`) oradan yapılıyor. `npm run paket` kurulum dosyasını `Paketler\` klasörüne ayrıca da koyuyor.
  - **Güvenlik:** Hedef klasörü seçmek ve biten dosyanın yolunu öğrenmek artık yerel anahtar istiyor (`%APPDATA%\Yakala\api-token`, istekte `X-Yakala-Token`). 1.0.3'te bunun için istekte `Origin` başlığının olmaması yetiyordu; oysa başka bir tarayıcı eklentisi bu başlığı kendi isteğinden silebilir. Claude bağlantısı üzerinden yalnızca video, ses, resim ve altyazı dosyaları kaydediliyor; Başlangıç klasörlerine ve ağ yollarına (`\\sunucu\paylaşım`) indirilemiyor; Claude yalnızca anahtarlı programların (pratikte kendisinin) indirmelerini görüyor; kullanıcının indirmeleri, anahtarsız bir programın kuyruğa aldıkları ve 1.0.3'ten kalan program indirmeleri ona gösterilmiyor ve verilmiyor. Köprü, anahtarı göstermeden önce uygulamanın aynı anahtara sahip olduğunu bir HMAC sınamasıyla doğruluyor (aynı bilgisayardaki başka bir Windows kullanıcısının Yakala'sı anahtarı görmez). İnternetten geldi işareti Office makro şablonlarına, slayt gösterilerine ve çalma listelerine de konuyor.
  - **Claude köprüsü 1.2.0:** Oynatma listesi ve kanal linkleri topluca indirilmiyor (Claude videoları `info` ile görüp tek tek istiyor); bilinmeyen kalite sözcükleri reddediliyor; her çağrı 55 saniyede cevap veriyor (kuyruğa alma ve kuyruktaki indirmeye ilk bakış 3 saniye daha sürebilir; son anda kuyruğa alınan bir indirmenin kimliği böylece kaybolmuyor); meşgul bir Yakala kapalı sanılmıyor; aynı anda gelen çağrılar Yakala'yı bir kez başlatıyor. Daha önce indirilmiş bir video (aynı link, kalite ve klasör, dosya yerinde ve değişmemiş) sayfa yeniden okunmadan veriliyor; bunun için yerel API'nin `download` ucuna `mode: "reuse"` eklendi (yalnızca yerel anahtarla; hiçbir şey kuyruğa girmez, kullanılamayan bir klasör de yalnızca "yok" cevabı alır). Bu yolla yalnızca Claude'un kendi indirmeleri verilir (kullanıcınınkiler verilmez); eşleşme Claude'un istediği linke bakar, klasörler iki tarafta da gerçek yollarıyla karşılaştırılır, yalnızca medya dosyaları verilir. Yerel anahtarı göstermeyen bir program artık eklentiyle aynı sayılıyor (`source: "extension"`): Claude onun indirmelerini görmüyor. Sayfa önbelleğinin anahtarına çağıranın verdiği aday akışlar ve başlık ipucu da giriyor; böylece başka bir program bir link için kendi akışını önbelleğe bırakamıyor. Yakala penceresindeki **Tekrar indir**, Claude'un indirmesini Claude'un istediği biçimde yeniden istiyor (dosyası medya ise). Yöneticinin "zaten sürüyor" denetimi bir programa yalnızca anahtarlı programların indirmelerini veriyor. İndirme listesinin dosya sürümü 2 oldu: 1.0.3'ün yazdığı listede o zaman her programa 'api' verildiği için bu kayıtlar `preKey` ile işaretleniyor ve Claude'a gösterilmiyor. Sayfa okumasıyla elde edilen sonuçlar önbellekte aday akışları saymayan ikinci bir anahtarla da saklanıyor; adaylardan kurulan sonuç (`fromCandidates`) yalnızca kendi anahtarıyla eşleşiyor. Medya olmayan bir dosya reddedildiğinde (`blocked-type`) Claude, kullanıcının linki Yakala'ya kendisi yapıştırabileceğini söylüyor.
  - **Düzeltmeler:** Açılışta okunamayan (başka bir programın tuttuğu) indirme listesi ya da ayar dosyası artık boş liste sanılıp üzerine yazılmıyor; bozuk dosyaların kopyaları zaman damgalı adlarla saklanıyor; salt okunur dosyalar kaydedilebiliyor. Hız sınırı çalışan video indirmelerine de uygulanıyor ve aynı anda başlayan videolar sınırı aşmıyor. İki satırın aynı dosyayı göstermesi ve birini dosyasıyla silerken öbürünün dosyasının gitmesi önlendi. Aynı klasörün farklı yazımları tek klasör sayılıyor. Çok uzun klasör yollarında video indirme çalışıyor. Yakala yeniden başlayınca aynı video ikinci kez indirilmiyor. Bağlantısı kesilen tek parçalı indirme "(2)" adıyla baştan başlamıyor. Video motoru güncellemesi başarısız olunca "az önce denetlendi" sayılmıyor ve hata metni okunur geliyor. Deno önbelleği Yakala'nın kendi klasöründe tutuluyor. Veri klasörüne yazılamıyorsa Yakala sessizce kapanmak yerine bunu söylüyor.
  - **Geliştirme:** `YAKALA_EXT_DIR` ortam değişkeni eklenti testlerini eklentinin başka bir kopyasına karşı çalıştırır (bir değişikliği testlerin yakalayıp yakalamadığını görmek için).
- **1.0.3:** Claude bağlantısı. Yakala artık Claude'un kullanabileceği bir MCP köprüsüyle geliyor (`mcp\yakala-mcp.mjs`): Claude video indirtebiliyor ve biten dosyanın yerini öğrenebiliyor. Bunun için yerel API'ye, yalnızca bu bilgisayardaki programlara açık iki şey eklendi: biten indirmenin dosya yolu (`items`) ve hedef klasörü seçebilme.
- **1.0.2:** Güvenlik düzeltmesi. Video motoru arşivlerini açan `extract-zip` kütüphanesi kaldırıldı (bilinen güvenlik açıkları vardı). Yerine `src/main/engine/binaries/unzip.mjs` geldi: arşivden yalnızca gereken dosyaları, düz adlarıyla, hedef klasörün içine çıkarır; bağlantı (symlink) içeren ya da klasör dışına çıkmaya çalışan arşivleri reddeder.
- **1.0.1:** Lisans metinleri kurulumla birlikte dağıtılıyor (`licenses` klasörü). Geliştirme modu `yakala://` bağlantılarını kurulu Yakala'ya bırakıyor. Çerezlerle ilgili gizlilik metni gerçeğe uygun hâle getirildi.
- **1.0.0:** İlk sürüm.

## Yedekleme (bakımcılar için)

`npm run paket`'in ürettiği `Yakala-<sürüm>-Gelistirme-OZEL-YEDEK.zip` bakımcının özel yedeğidir. İçinde komutların yeniden ürettikleri dışında bütün çalışma klasörü vardır, kurulan video motorları (`resources\bin`) ve `keys\` klasörü de. `keys\` içinde eklentinin özel anahtarı ile parolayla kilitli yayın anahtarı durur. Güncelleme anahtarının yedeği bu zip'te yoktur, o USB bellekte ya da bulut klasöründedir ([Güncelleme imzası](#güncelleme-imzası)).

- Bu zip'i asla yayımlama, GitHub'a yükleme ya da bir sürüme (release) ekleme.
- Yalnızca senin açabildiğin bir yerde sakla: başka bir disk, USB bellek ya da şifreli bir bulut klasörü. Yayın parolasını zip'in yanına koyma.
- Herkese açık kaynak kodu depo ve kurulum zip'indeki `Kaynak-Kodu` klasörüdür. Bu zip onların yerine geçmez.

Kurulu Yakala'nın ayarlarını ve indirme listesini de korumak istersen önce Yakala'yı sistem tepsisindeki simgesinden "Çıkış" ile kapat, sonra `%APPDATA%\Yakala` klasörünü yedekle.
