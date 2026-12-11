# Firefox eklentisi (imzalı)

Bu klasöre Yakala eklentisinin **Mozilla tarafından imzalanmış** Firefox sürümü konur:
`yakala-firefox.xpi`. Kurulum dosyası (`npm run dist`) onu `resources\extension-firefox\` içine
kopyalar; Yakala'nın kurulum sayfası Firefox ve ondan türeyen tarayıcılar (LibreWolf, Waterfox,
Zen, Floorp) için bu dosyayı açar. Dosya yoksa sayfa "Firefox sürümü yakında" der ve Firefox için
hiçbir düğme göstermez.

Firefox'un normal ve Beta sürümleri yalnızca Mozilla'nın imzaladığı eklentileri kurar. İmzayı
yalnızca proje sahibi alabilir; `.xpi` dosyaları bu yüzden git'e girmez (`.gitignore`). Bu
klasördeki `updates.json` ise git'te durur: kurulu eklentiler yeni sürümleri ondan öğrenir
(aşağıda "Güncellemeler"). Onu ilk `npm run firefox:update` oluşturur, o güne kadar bu klasörde yoktur.

## Bir kez yapılacaklar

1. <https://addons.mozilla.org> adresinde bir Mozilla hesabı aç ve geliştirici sözleşmesini kabul
   et. Kişisel değil, projeye ait bir e-posta adresi kullanmak daha iyidir.
2. <https://addons.mozilla.org/developers/addon/api/key/> sayfasında API anahtarı oluştur: bir
   **JWT issuer** ve bir **JWT secret** alırsın. İkisini proje klasörünün dışında sakla; hiçbir
   dosyaya, zip'e ya da commit'e koyma.
3. Eklentinin kimliği `yakala@yakala-project` olarak sabittir (`scripts/build-firefox.mjs` ve
   `src/shared/constants.ts` içinde `FIREFOX_ADDON_ID`). Mozilla ilk imzada bu kimliği hesaba
   bağlar. **Sonra asla değiştirme:** güncellemeler, ayarlar ve Yakala'yla eşleştirme buna bağlıdır.
4. İlk imzadan önce projenin GitHub adresini `package.json`'daki `repository` alanına ve onunla
   aynı olması gereken öbür yerlere yaz (`GELISTIRME.md` → "Lisanslar ve kaynak kodu"). Adreste
   `OWNER` yer tutucusu durdukça `npm run firefox:sign` imzalamaz. Firefox, kurulu bir eklentinin
   güncellemelerini yalnızca o eklentinin içine yazılmış adreste (`update_url`) arar ve bu adres
   sonradan kurulu eklentilere eklenemez. Depo herkese açık olmalı.

## Güncellemeler

Eklenti Mozilla'nın mağazasında listelenmediği için Firefox yeni sürümleri mağazadan değil,
eklentinin içine yazılmış adresten öğrenir. `npm run firefox:build` bu adresi `package.json`'daki
GitHub adresinden türetir ve eklentiye `update_url` olarak yazar:

```
https://raw.githubusercontent.com/<hesap>/<depo>/main/resources/extension-firefox/updates.json
```

Adres, bu klasördeki `updates.json` dosyasının `main` dalındaki hâlini gösterir. Dosya kurulum
dosyasına girmez. İçinde her imzalı sürüm için bir kayıt bulunur: sürüm numarası, GitHub sürüm sayfasındaki
`.xpi` dosyasının bağlantısı, dosyanın SHA-256 özeti ve gereken en düşük Firefox sürümü. Firefox
bu listeye kendiliğinden, aşağı yukarı günde bir kez bakar; daha yeni bir sürüm bulursa onu indirip
kurar. Yeni sürüm yeni bir izin isterse önce kullanıcıya sorar.

## Her yeni eklenti sürümünde

Bunlar, `GELISTIRME.md` → "Yeni sürüm çıkarmak" listesindeki adımların arasına girer. İlk üçü eklentinin
numarası yükseltilirken yapılır. Dördüncü kurulum dosyasıyla, beşinci yayın klasörü ve taslakla birlikte
gelir. Son ikisi sürüm yayımlandıktan sonradır.

1. Eklentinin numarasını yükselt. `GELISTIRME.md` → "Yeni sürüm çıkarmak" listesinin 4. adımı nasıl
   yapıldığını anlatır: numarayla birlikte bir dosyanın adı da değişir ve `npm run firefox:build` bunu
   da denetler. Mozilla aynı sürüm numarasını iki kez imzalamaz.
2. Komut İstemi'nde (`cmd`) anahtarları yalnızca o pencere için ver ve imzalat:

   ```
   set AMO_JWT_ISSUER=<JWT issuer>
   set AMO_JWT_SECRET=<JWT secret>
   npm run firefox:sign
   ```

   PowerShell'de: `$env:AMO_JWT_ISSUER='<JWT issuer>'; $env:AMO_JWT_SECRET='<JWT secret>'; npm run firefox:sign`

   Komut önce `npm run firefox:build` ile `build\firefox\src` klasörünü ve imzasız
   `build\firefox\yakala-firefox-<sürüm>.xpi` dosyasını üretir. Sonra `npx --yes web-ext@10.8.0
   sign --channel=unlisted` ile eklentiyi Mozilla'ya gönderir: "unlisted" kanalda eklenti mağazada
   listelenmez, yalnızca imzalanır. Anahtarlar web-ext'e komut satırıyla değil ortam
   değişkenleriyle (`WEB_EXT_API_KEY`, `WEB_EXT_API_SECRET`) geçer.
3. Mozilla otomatik bir inceleme yapar; çoğu zaman birkaç dakika sürer, bazen bir güne kadar
   uzayabilir. İmzalı dosya gelince komut onu buraya `yakala-firefox.xpi` adıyla kopyalar.
4. Dosya buradayken `npm run dist` onu kuruluma koyar. Kurulum dosyasını daha önce yaptıysan yeniden yap.
5. `npm run yayin` dosyayı `Paketler\Yayin` klasörüne `yakala-firefox.xpi` adıyla kendisi koyar. Onu da
   oradaki öbür dosyalarla birlikte, adını değiştirmeden GitHub'daki sürüme yükle. Dosya
   `extension/manifest.json` içindeki sürümden değilse `npm run yayin` durur ve bunu söyler.
6. Sürüm yayımlandıktan sonra imzalı dosyayı güncelleme listesine ekle:

   ```
   npm run firefox:update
   ```

   Komut sürüm numarasını, eklenti kimliğini ve `update_url` adresini imzalı dosyanın içinden okur
   ve `updates.json`'a şu bağlantıyla bir kayıt ekler:
   `https://github.com/<hesap>/<depo>/releases/download/v<sürüm>/yakala-firefox.xpi`. Etiket
   `package.json`'daki uygulama sürümünden gelir; dosyayı başka bir etikete yüklediysen etiketi
   kendin ver: `npm run firefox:update -- v1.0.6`. Dosya imzasızsa ya da güncellemeleri başka bir
   adreste arıyorsa komut hiçbir şeyi değiştirmeden durur.
7. `updates.json` dosyasını commit'le ve `main` dalına gönder (`git push`). Kurulu eklentiler yeni
   sürümü genellikle bir gün içinde kendiliğinden alır.

   Bu ilk imzalı sürümse commit'ten önce `README.md`, `README.en.md`, `site/text/tr.mjs` ve
   `site/text/en.mjs` dosyalarından Firefox sürümünün yakında çıkacağını söyleyen cümleyi çıkar ve
   yerine Firefox'un da desteklendiğini yaz. `updates.json` içinde bir sürüm olduğu andan sonra o cümle
   yanlıştır ve `npm test` hata verir.

Kaynak kodu yüklemek gerekmez: eklentinin JavaScript'i derlenmeden ve küçültülmeden gider.
Mozilla'nın eklenti kuralları listelenmeyen eklentiler için de geçerlidir ve Mozilla imzalı bir
sürümü sonradan devre dışı bırakabilir.

## Denemek için (imzasız)

`npm run firefox:build` yeterli. Firefox'ta `about:debugging#/runtime/this-firefox` sayfasında
**Geçici Eklenti Yükle…** ile `build\firefox\src\manifest.json` dosyasını seç. Geçici eklenti
Firefox kapanınca kaybolur ve her yüklemede yeni bir kimlikle gelir; Yakala'yla her seferinde
yeniden eşleştirmek gerekir.
