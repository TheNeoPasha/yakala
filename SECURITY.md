# Güvenlik / Security

[Türkçe](#türkçe) · [English](#english)

## Türkçe

### Bir açık bulduysan

Lütfen herkese açık bir issue, tartışma ya da pull request açma. GitHub'ın özel güvenlik bildirimi yolunu kullan: [bildirim sayfasını aç](https://github.com/TheNeoPasha/yakala/security/advisories/new) ya da deponun **Security** sekmesinde **Report a vulnerability**'ye bas. Bunun için bir GitHub hesabı gerekir. Bildirimi yalnızca projenin bakımcıları görür ve açık düzeltilene kadar gizli kalır.

Bildirimde şunlar yardımcı olur: Yakala'nın sürümü (**Ayarlar → Hakkında**), Windows sürümü, açığın neye izin verdiği ve adım adım nasıl tekrarlandığı. Kendi bilgisayarından kişisel bilgi (kullanıcı adı, klasör yolları, çerezler) ya da anahtar (`%APPDATA%\Yakala\api-token` gibi) gönderme.

Düzeltmeler en son sürüm için yapılır ve yeni bir sürümle gelir. Yakala'nın içerdiği yt-dlp, FFmpeg, Deno ya da Electron'daki bir açığı önce o projeye bildir.

### Yakala'nın güncellemeleri nasıl korunur

Kurulum dosyasında Windows'un tanıdığı bir kod imzası yok. Yakala 1.0.6'dan beri kendi güncellemelerini projenin imzasıyla (Ed25519) denetler. İmzaya kendi içindeki anahtarlarla bakar ve yalnızca SHA-256 değeri imzalı bilgide yazan kurulum dosyasını çalıştırır. Dosyayı çalıştırmadan hemen önce bir daha denetler. Ağı, GitHub'ı ya da projenin GitHub hesabını ele geçiren biri, kurulu bir Yakala'ya bu yoldan başka bir program kurduramaz ama yeni sürümlerin sana ulaşmasını engelleyebilir. Yakala bunu kendiliğinden haber vermez. En son ne zaman denetleyebildiği **Ayarlar → Hakkında** sayfasında yazar.

İki anahtar vardır. Yayın anahtarı bakımcının bilgisayarında, parolayla kilitli durur. Yedek anahtar, yayın anahtarı kaybolur ya da çalınırsa onun yerine geçer. Bakımcının bilgisayarında hiçbir zaman kilitsiz durmaz: ya bir USB bellektedir ya da kendi parolasıyla kilitlenmiş olarak bir bulut klasöründedir. Bulut hesabını ele geçiren biri orada yalnızca kilitli bir dosya bulur. Parolası başka yerde saklanır, yeni sürümlerde yazılan parola da onu açmaz. Anahtarlarla ilgili bir şüphen varsa yukarıdaki özel yoldan bildir.

Bu imza iki şeyi kapsamaz:

- **Elle indirdiğin kurulum dosyası.** Onu yalnızca [sürüm sayfasından](https://github.com/TheNeoPasha/yakala/releases/latest) indir. [README](README.md#bu-dosya-güvenli-mi) dosyayı `SHA256SUMS.txt` ile nasıl denetleyeceğini gösterir. O liste de aynı sayfada durduğu için GitHub hesabını ele geçirmiş birine karşı korumaz.
- **Video motoru (yt-dlp).** Yakala onu günde bir kez kendi projesinin GitHub sürümlerinden günceller ve orada yayımlanan SHA-256 listesiyle denetler. Burada HTTPS'e, GitHub'a ve o projenin hesabına güvenir. Bu güncellemeyi **Ayarlar → Motor → Otomatik güncelle** ile kapatabilirsin.

### Bilinen bir sınır: aynı bilgisayardaki başka Windows hesapları

Tarayıcı eklentisi Yakala'yı bilgisayarın kendi adresinde (127.0.0.1) arar. Chrome, Edge ve benzeri tarayıcılarda ilk yanıt veren Yakala'yla konuşur. Firefox'taki eklenti, eşleştirildiği Yakala açıksa onunla konuşur ama kendini o Yakala gibi gösteren bir programı ondan ayıramaz. Aynı bilgisayarda başka bir Windows hesabı da açıksa, o hesaptaki Yakala ya da kendini Yakala gibi gösteren bir program seninkinden önce yanıt verebilir. O zaman indirdiğin video ve sitedeki oturum bilgilerin (çerezler) o hesaba gidebilir. Bu yüzden Yakala'yı, güvenmediğin kişilerin de oturum açtığı bir bilgisayarda kullanma. Yapay zekâ bağlantısı bundan etkilenmez: yerel anahtarı yalnızca aynı anahtara sahip olduğunu kanıtlayan Yakala'ya gösterir.

Ters yönde de böyle: o hesaptaki bir program, tarayıcı eklentisi gibi davranıp senin Yakala'na bağlanabilir. Varsayılan klasörüne indirme başlatabilir, pencereyi açabilir ve son indirmelerinden en çok beşinin adını okuyabilir.

## English

### If you have found a problem

Please do not open a public issue, discussion or pull request. Use GitHub's private vulnerability reporting: [open the report form](https://github.com/TheNeoPasha/yakala/security/advisories/new), or press **Report a vulnerability** in the repository's **Security** tab. You need a GitHub account for this. Only the project's maintainers see the report, and it stays private until the problem is fixed.

Helpful details: the Yakala version (**Settings → About**), the Windows version, what the problem allows and the steps to reproduce it. Do not send personal data from your computer (user name, folder paths, cookies) or keys (such as `%APPDATA%\Yakala\api-token`).

Fixes are made for the latest release and ship in a new release. Report a problem in yt-dlp, FFmpeg, Deno or Electron, which Yakala bundles, to that project first.

### How Yakala's own updates are protected

The installer has no code signature that Windows knows. Since version 1.0.6 Yakala checks its own updates with the project's signature (Ed25519). It does this with the keys it carries, and it runs only an installer whose SHA-256 is part of the signed information. The file is checked once more right before it runs. Somebody who controls the network, GitHub or the project's GitHub account cannot make an installed Yakala install another program this way, but can keep new versions from reaching you. Yakala does not tell you about that by itself. **Settings → About** shows when it was last able to check.

There are two keys. The release key is on the maintainer's computer, locked with a pass phrase. The backup key takes over when the release key is lost or stolen. It never lies unlocked on the maintainer's computer: it is either on a USB stick or, locked with a pass phrase of its own, in a cloud folder. Somebody who takes over the cloud account finds only a locked file there. Its pass phrase is kept elsewhere, and the one that is typed for new releases does not open it. If you suspect a problem with the keys, report it privately as described above.

This signature does not cover two things:

- **An installer that you download by hand.** Get it only from the [release page](https://github.com/TheNeoPasha/yakala/releases/latest). The [README](README.en.md#is-this-file-safe) shows how to check it with `SHA256SUMS.txt`. That list is on the same page, so it does not protect you from somebody who has taken over the GitHub account.
- **The video engine (yt-dlp).** Once a day Yakala updates it from that project's own GitHub releases and checks it with the SHA-256 list published there. This trusts HTTPS, GitHub and that project's account. You can switch it off with **Settings → Engine → Update automatically**.

### A known limit: other Windows accounts on the same computer

The browser extension looks for Yakala on the computer's own address (127.0.0.1). In Chrome, Edge and similar browsers it talks to the first Yakala that answers. The Firefox add-on talks to the Yakala it was paired with when that one is running, but it cannot tell it apart from a program that pretends to be that Yakala. When another Windows account is signed in on the same computer, that account's Yakala, or a program there that pretends to be Yakala, may answer before yours. The video you download and your sign-in data for the site (cookies) can then go to that account. So do not use Yakala on a computer where people you do not trust are signed in too. The AI connection is not affected: it shows the local key only to a Yakala that proves it has the same key.

The same is true the other way round: a program in that account can talk to your Yakala as the browser extension does. It can start downloads into your default folder, open the window and read the titles of up to five recent downloads.
