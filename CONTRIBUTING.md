# Katkıda bulunmak / Contributing

## Türkçe

Katkın için teşekkürler. Yakala, GNU Genel Kamu Lisansı'nın 3. sürümü ya da (dilersen) daha sonraki herhangi bir sürümü (GPL-3.0-or-later) altında dağıtılır.

- **Lisans:** Gönderdiğin her katkı (kod, belge, çeviri, test) projenin geri kalanıyla aynı lisansla, GPL-3.0-or-later ile kabul edilir (gelen katkı, giden lisansla aynıdır: *inbound = outbound*). Bir pull request açtığında bunu kabul etmiş ve katkıyı bu lisansla verme hakkın olduğunu söylemiş olursun. Telif hakkı senin kalır; ayrıca bir sözleşme (CLA) imzalaman gerekmez. Telif satırındaki "The Yakala Authors", katkıda bulunan herkesi anlatır.
- **Başka bir projeden kod:** Kaynağını ve lisansını yaz. Lisansı GPL-3.0-or-later ile uyumlu olmalı.
- **Kişisel veri yok:** Kodda, testlerde ve belgelerde gerçek kişi adı, e-posta adresi, Windows kullanıcı adı ya da kendi klasör yolların olmasın; `C:\Users\Kullanici` ya da `D:\Videolar` gibi örnekler kullan.
- **Resimler:** Ekran görüntülerinde gerçek bir video, kanal, kişi ya da başka bir ürünün simgesi olmasın. README'nin ve sitenin resimlerini elle çekme, `npm run site:pictures` onları örnek verilerle üretir ([docs/specs/site.md](docs/specs/site.md)).
- **Güvenlik açıkları** için herkese açık bir issue açma; [SECURITY.md](SECURITY.md)'deki yolu izle.

### Testler

Geliştirme ortamının kurulumu [GELISTIRME.md](GELISTIRME.md) dosyasında (Windows 10/11 x64, Node.js 24.18, npm 11.16). Sonra proje klasöründe:

```
npm ci
npm run fetch-bin
npm run typecheck
npm test
```

`npm run fetch-bin` çalışmadıysa video motorlarına ihtiyaç duyan testler, `npx playwright install chromium` çalışmadıysa arayüz ve eklenti testleri hata vermeden atlanır. Pull request açmadan önce `npm run typecheck` ve `npm test` temiz geçmeli. `npm test` yaklaşık 25 dakika sürer, çünkü videoları gerçek yt-dlp ile de dener. `src/main/engine` içinde bir şey değiştirmediysen `npx vitest run --project tests` yeter, o birkaç dakika sürer. Uygulamanın metinleri `src/renderer/src/i18n` klasöründe, eklentininkiler `extension/lib/i18n.js` ve `extension/_locales` içinde, sitenin metinleri `site/text` içindedir. Asıl metin Türkçesidir; bir metin değişince bütün dillerde birlikte değişir (Türkçe, İngilizce, Almanca, İspanyolca, Endonezce, İtalyanca, Portekizce (Brezilya) ve Rusça). Dilini ana dili olarak konuşuyorsan çevirileri düzeltmen çok işe yarar.

## English

Thank you for contributing. Yakala is distributed under the GNU General Public License, version 3 or (at your option) any later version (GPL-3.0-or-later).

- **Licence:** every contribution you submit (code, documentation, translations, tests) is accepted under the same licence as the rest of the project, GPL-3.0-or-later (*inbound = outbound*). By opening a pull request you agree to this and confirm that you have the right to contribute it under that licence. You keep your copyright; no contributor licence agreement (CLA) is needed. "The Yakala Authors" in the copyright line means everyone who contributed.
- **Code from another project:** say where it comes from and under which licence. The licence must be compatible with GPL-3.0-or-later.
- **No personal data:** no real people's names, e-mail addresses, Windows user names or your own folder paths in code, tests or documentation; use examples such as `C:\Users\Kullanici` or `D:\Videolar`.
- **Pictures:** no real videos, channels, people or other products' marks in screenshots. Do not take the pictures of the README and the site by hand: `npm run site:pictures` makes them from sample data ([docs/specs/site.md](docs/specs/site.md)).
- **Security problems:** do not open a public issue; follow [SECURITY.md](SECURITY.md).

### Tests

Set up the development environment as described in [GELISTIRME.md](GELISTIRME.md) (Windows 10/11 x64, Node.js 24.18, npm 11.16). Then, in the project folder:

```
npm ci
npm run fetch-bin
npm run typecheck
npm test
```

Without `npm run fetch-bin`, the tests that need the video engines are skipped; without `npx playwright install chromium`, the UI and extension tests are skipped. Before opening a pull request, `npm run typecheck` and `npm test` should pass. `npm test` takes about 25 minutes, because it also tries videos with the real yt-dlp. If you have changed nothing in `src/main/engine`, `npx vitest run --project tests` is enough; it takes a few minutes. The texts of the app are in `src/renderer/src/i18n`, those of the extension in `extension/lib/i18n.js` and `extension/_locales`, those of the website in `site/text`. Turkish is the original; a text changes in every language together (Turkish, English, German, Spanish, Indonesian, Italian, Portuguese (Brazil) and Russian). If one of them is your native language, corrections to its translation help a lot.
