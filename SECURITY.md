# Güvenlik / Security

## Türkçe

Yakala'da bir güvenlik açığı bulduysan lütfen herkese açık bir issue, tartışma ya da pull request açma. GitHub'ın özel güvenlik bildirimi yolunu kullan: deponun **Security** sekmesinde **Report a vulnerability**. Bildirimi yalnızca projenin bakımcıları görür; açık düzeltilene kadar gizli kalır.

Bildirimde şunlar yardımcı olur: Yakala'nın sürümü (**Ayarlar → Hakkında**), Windows sürümü, açığın neye izin verdiği ve adım adım nasıl tekrarlandığı. Kendi bilgisayarından kişisel bilgi (kullanıcı adı, klasör yolları, çerezler) ya da anahtar (`%APPDATA%\Yakala\api-token` gibi) gönderme.

Düzeltmeler en son sürüm için yapılır ve yeni bir sürümle gelir. Yakala'nın içerdiği yt-dlp, FFmpeg, Deno ya da Electron'daki bir açığı önce o projeye bildir.

### Bilinen bir sınır: aynı bilgisayardaki başka Windows hesapları

Tarayıcı eklentisi Yakala'yı bilgisayarın kendi adresinde (127.0.0.1) arar. Chrome, Edge ve benzeri tarayıcılarda ilk yanıt veren Yakala'yla konuşur. Firefox'taki eklenti, eşleştirildiği Yakala açıksa onunla konuşur; ama kendini o Yakala gibi gösteren bir programı ondan ayıramaz. Aynı bilgisayarda başka bir Windows hesabı da açıksa, o hesaptaki Yakala ya da kendini Yakala gibi gösteren bir program seninkinden önce yanıt verebilir. O zaman indirdiğin video ve sitedeki oturum bilgilerin (çerezler) o hesaba gidebilir. Bu yüzden Yakala'yı, güvenmediğin kişilerin de oturum açtığı bir bilgisayarda kullanma. Yapay zekâ bağlantısı bundan etkilenmez: yerel anahtarı yalnızca aynı anahtara sahip olduğunu kanıtlayan Yakala'ya gösterir.

## English

If you have found a security problem in Yakala, please do not open a public issue, discussion or pull request. Report it privately through GitHub's private vulnerability reporting: the repository's **Security** tab, **Report a vulnerability**. Only the project's maintainers see the report, and it stays private until the problem is fixed.

Helpful details: the Yakala version (**Settings → About**), the Windows version, what the problem allows and the steps to reproduce it. Do not send personal data from your computer (user name, folder paths, cookies) or keys (such as `%APPDATA%\Yakala\api-token`).

Fixes are made for the latest release and ship in a new release. Report a problem in yt-dlp, FFmpeg, Deno or Electron, which Yakala bundles, to that project first.

### A known limit: other Windows accounts on the same computer

The browser extension looks for Yakala on the computer's own address (127.0.0.1). In Chrome, Edge and similar browsers it talks to the first Yakala that answers. The Firefox add-on talks to the Yakala it was paired with when that one is running, but it cannot tell it apart from a program that pretends to be that Yakala. When another Windows account is signed in on the same computer, that account's Yakala, or a program there that pretends to be Yakala, may answer before yours. The video you download and your sign-in data for the site (cookies) can then go to that account. So do not use Yakala on a computer where people you do not trust are signed in too. The AI connection is not affected: it shows the local key only to a Yakala that proves it has the same key.
