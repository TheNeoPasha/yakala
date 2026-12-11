<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="site/img/pencere-en-light.webp">
    <img src="site/img/pencere-en-dark.webp" width="880" alt="The main window of Yakala with sample videos downloading in their original quality">
  </picture>
</p>

# Yakala

**A download manager for Windows: files come faster over several connections, videos in their original quality.** Free, no ads, open source. The name is Turkish for “catch it”.

<a href="https://github.com/TheNeoPasha/yakala/releases/latest/download/Yakala-Setup.exe"><img src="site/img/dugme-en.png" width="284" alt="Download for Windows"></a>

Windows 10 and 11 (64-bit), about 220 MB · [Try it without installing](https://theneopasha.github.io/yakala/demo/?lang=en) · [Website](https://theneopasha.github.io/yakala/en/) · [Did Windows warn you?](#is-this-file-safe) · [Türkçe](#türkçe)

> 🇹🇷 **Türkçe:** [Bu sayfanın Türkçesi](#türkçe)

This is the short English version. Every detail is in the Turkish part: [Türkçe](#türkçe). The app, the extension and the website speak Turkish, English, German, Spanish, Indonesian, Italian, Portuguese (Brazil) and Russian; the app starts in the language of your Windows.

## What it does

- **Any kind of file.** Programs, documents, archives, not only videos. The extension can hand your browser's downloads over to Yakala.
- **Lossless.** Yakala downloads the original streams a site offers and joins them. Nothing is re-encoded, except when you choose MP3, and that option says so.
- **Three ways in.** Paste a link in the app, press **Download** next to a video in your browser, or ask the AI app on your computer.
- **A version for other devices.** “Most compatible” gives you H.264 + AAC in MP4, which phones, TVs, messaging apps and editing programs open without converting.
- **Only the part you need.** Press **Download a part** in the app and type where it starts and ends, or pick a chapter. The picture is not re-encoded, so it may start a few seconds before the moment you chose. Sound alone starts exactly there. Where a site serves a video only as one file, Yakala downloads all of it, cuts your part out and deletes the rest.
- **Hundreds of sites.** YouTube, Instagram, X, TikTok, Facebook, Vimeo, Twitch, Reddit, SoundCloud and hundreds of other sites that yt-dlp supports. On other pages the extension tries to catch the video the page plays.
- **Sturdy.** Parallel connections, pause and resume, a queue, retries and a speed limit. Your list is still there after you close the app. An unfinished download usually goes on where it stopped when you press **Resume**, even after a power cut, and sometimes it starts over. When a site does not give a piece of a video, the list says so.
- **Private.** No account, no tracking, no ads. Yakala goes online for the sites you download from and for [updates](#updates). Cookies from the extension are used for the requested download only. They lie in a temporary file while it runs, and that file is deleted as soon as it is done.

<p align="center"><img src="site/img/film-en.webp" width="800" alt="Short video: a link is pasted, the Most compatible quality is chosen, the download runs and finishes (the download is sped up)"></p>

## Is this file safe?

A fair question. The source code is here, and the installer comes from this repository's [release page](https://github.com/TheNeoPasha/yakala/releases/latest). Do not run an installer that came from anywhere else.

**Why do Windows and the browser warn me?** The file has no digital signature, which costs money. It is also new, so Microsoft and the browsers do not know it yet. The warning does not mean that a virus was found, and it does not prove that the file is clean either.

| Where | What it says | What to press |
| --- | --- | --- |
| Chrome | “Suspicious download blocked” | The file in the list of downloads, then **Download suspicious file** |
| Edge | “Make sure you trust … before you open it” | **…** → **Keep** → **Show more** → **Keep anyway** |
| Windows | “Windows protected your PC” | **More info** → **Run anyway** |

When **Smart App Control** is on in Windows 11, Windows never runs an unsigned program. Yakala cannot be installed on that PC, and we do not recommend turning the protection off for it.

**Check the file yourself.** Download [SHA256SUMS.txt](https://github.com/TheNeoPasha/yakala/releases/latest/download/SHA256SUMS.txt) next to the installer, type `powershell` into the folder's address bar, press Enter and paste this:

```powershell
if (Select-String (Get-FileHash Yakala-Setup.exe).Hash SHA256SUMS.txt -Quiet) { 'The file is right.' } else { 'The file is different: do not run it.' }
```

“The file is right.” means that your file is the one uploaded to GitHub. If it says that the file is different, delete both files and download them again. A red error means that PowerShell did not find one of them: both have to be in this folder, under exactly these names. What the program does, you can see in its source code.

**Updates do not need this.** Since version 1.0.6 Yakala updates itself. It checks with the project's own signature that a new version really comes from Yakala, and does not run the file if that check fails. The details are in [SECURITY.md](SECURITY.md).

## Install

1. Run `Yakala-Setup.exe`. It needs no administrator rights and asks nothing. Installing needs about 2 GB of free space for a moment, and afterwards Yakala takes about 700 MB. If there is too little room, the installer says so before it changes anything.
2. On the first start, choose the download folder and what matters more to you: **Highest quality** or **Works everywhere**.
3. For the **Download** button in your browser, press **Install the extension** in Yakala and follow the steps. The extension comes with Yakala, not from a store. It works in Chrome, Edge, Brave, Opera, Vivaldi and other Chromium browsers. The Firefox version is coming soon.

**To remove Yakala,** press **Remove connection** for the AI apps you connected, uninstall Yakala in the Windows settings under **Apps**, and remove the extension in your browser. Your videos stay, and so does the folder `%APPDATA%\Yakala` with your settings and your list.

## Updates

Yakala looks for a new version when it starts and once a day, and tells you at the top of its window. Nothing is downloaded or installed until you press **Update**. Then Yakala downloads the installer (about 220 MB), closes, installs the new version and opens again. Closing and installing usually take a minute or two. If downloads are running, you choose whether Yakala waits for them or pauses them and goes on afterwards. Your settings and your list stay as they are.

- **Version 1.0.5 and older** cannot update themselves. Install the new version once by hand, then close your browser and open it again so that the extension is renewed too. Edge and Chrome can go on running in the background after you close them. If **Settings → Connections** still names an old version of the extension, restart the computer or press Yakala's reload button on the browser's extensions page.
- **The browser extension** renews itself after later updates. While the browser is open this usually happens within 15 minutes, when you are not using the extension.
- **What the check sends:** one request to GitHub that is the same for everybody. GitHub sees your IP address, as any site you visit does. You can switch the check off in **Settings → About**.
- **The video engine** (yt-dlp) is updated separately, once a day and only while nothing is downloading, because sites change often. You can switch that off in **Settings → Engine**.

## If something does not work

- **The video does not open, or it has no sound.** The highest quality often comes as AV1 or VP9 with Opus sound. Download the video again and choose **Most compatible**. A 4K video saved as MKV with Opus sound opens in DaVinci Resolve with a picture and without sound. If you need more than 1080p there, set **Settings → General → Container** to **MP4**. Yakala then prefers sound that editing programs read.
- **A site no longer works.** Press **Settings → Engine → Update now** and try again.
- **“The download engine isn’t ready”.** Press **Try again**. If that does not help, look whether your antivirus program has put `yt-dlp.exe` into quarantine, and restore it.
- **“This link no longer works.”** Some sites make links that work only for a short time or only while you are signed in. Open the page you got the link from in your browser and start the download there.
- **Pieces of a video are missing.** “Done, but the site did not have 2 pieces of it” means that picture or sound may jump there. The video may be whole if you download it again in another quality. After “The site didn’t give all of this video.” press **Try again** a little later, and the download goes on where it stopped. If that does not help, paste the link again and choose another quality, or use the browser extension.
- **There is no Download button in the browser.** Reload the page. If the extension is switched off, look whether **Developer mode** is still on in the browser's extensions page.
- **Yakala does not start after an interrupted update.** Download the installer and run it again. Your settings and your list are still there.

## AI apps (MCP)

Yakala comes with a local MCP server. In Yakala, open **Settings → Connections → AI apps** and press **Connect** next to your app: Claude Code, Claude Desktop, ChatGPT desktop and Codex, Cursor, VS Code (GitHub Copilot), Gemini CLI, GitHub Copilot CLI, LM Studio, Windsurf / Devin. Then say “download this video with Yakala”. For any other app that can start local MCP servers, open **An app that isn’t listed** in the same place and copy the settings from there.

| Tool | What it does |
| --- | --- |
| `download` | Downloads one video, only a part of it, or its audio, and returns the path of the file. You can name a quality and a folder. Without a quality you get the most compatible version. |
| `status` | Progress and result of the downloads asked for through this connection. |
| `info` | Title, length, chapters and qualities of a page, or the videos of a playlist, without downloading. |

Only video, audio, image and subtitle files are saved this way. The server runs on your computer and talks to Yakala there; nothing goes through another service. Yakala has to be installed, because the server only passes the requests on to it. [docs/extension-protocol.md](docs/extension-protocol.md) (section 7) has all the rules.

After Yakala has updated itself, restart your AI app. The installation can close its connection to Yakala. The entry in the app's settings stays, so you do not have to connect again.

Apps that install MCP Bundles can also use [Yakala.mcpb](https://github.com/TheNeoPasha/yakala/releases/latest/download/Yakala.mcpb). You do not need it when you pressed **Connect**.

## What it cannot do

- It runs on Windows only.
- It does not download DRM-protected content and never tries to get around the protection.
- It does not pass “I’m not a robot” checks. Open the page in your browser, pass the check and start the download there.
- It does not record live streams. Try downloading the recording once the stream has ended.
- Videos behind a login need the browser extension, which uses your open session.

Only download content you have the right to download. Copyright and the terms of each site apply, and following them is your responsibility.

## Source, licence, help

Yakala is free software under the [GPL-3.0-or-later](LICENSE). How to build it: [GELISTIRME.md](GELISTIRME.md) (Turkish), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (English). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md). Found a problem? [Report it](https://github.com/TheNeoPasha/yakala/issues/new/choose). Security problems are reported in private, [SECURITY.md](SECURITY.md) says how.

Yakala is not connected with the sites and apps named on this page. The names belong to their owners.

---

## Türkçe

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="site/img/pencere-tr-light.webp">
    <img src="site/img/pencere-tr-dark.webp" width="880" alt="Yakala'nın ana penceresinde örnek videolar orijinal kalitede iniyor">
  </picture>
</p>

**Windows için indirme yöneticisi: dosyalar birkaç bağlantıyla hızlı, videolar orijinal kalitesinde iner.** Ücretsiz, reklamsız, açık kaynak.

<a href="https://github.com/TheNeoPasha/yakala/releases/latest/download/Yakala-Setup.exe"><img src="site/img/dugme-tr.png" width="252" alt="Windows için indir"></a>

Windows 10 ve 11 (64 bit), yaklaşık 220 MB · [Kurmadan dene](https://theneopasha.github.io/yakala/demo/) · [Web sitesi](https://theneopasha.github.io/yakala/) · [Windows uyarı mı verdi?](#bu-dosya-güvenli-mi)

Videoyu üç yoldan indirebilirsin. Linkini Yakala'ya yapıştırırsın, tarayıcıda videonun yanında çıkan **İndir** düğmesine basarsın ya da bilgisayarındaki yapay zekâ uygulamasından istersin.

- **Her türlü dosya:** Yalnızca video değil; program, belge, arşiv, ne olursa indirir. Tarayıcı eklentisi tarayıcının indirmelerini de Yakala'ya devredebilir.
- **Kayıpsız:** Video sitenin verdiği görüntü ve sesle iner, yeniden kodlanmaz. Tek istisna, üzerinde "Dönüştürülür" yazan MP3 seçeneğidir.
- **Yüzlerce site:** YouTube, Instagram, X, TikTok, Facebook, Vimeo, Dailymotion, Twitch, SoundCloud, Reddit ve Yakala'nın kullandığı açık kaynak video motorunun (yt-dlp) desteklediği yüzlerce site daha. Desteklenmeyen bir sayfada tarayıcı eklentisi, sayfanın oynattığı videoyu yakalamayı dener.
- **En uyumlu sürüm:** Telefonlar, televizyonlar, mesajlaşma uygulamaları, DaVinci Resolve ve Premiere gibi kurgu programları bu seçeneği dönüştürmeden açar. H.264 görüntülü, AAC sesli bir MP4 dosyasıdır.
- **Yalnızca istediğin kısım:** Videonun tamamı gerekmiyorsa başlangıcı ve bitişi yazarsın ya da bölümlerinden birini seçersin ([nasıl](#videonun-bir-kısmını-indirmek)).
- **Hızlı ve sağlam:** Dosyalar birkaç bağlantıyla birden, videolar parça parça iner. İndirmeleri duraklatıp sürdürebilir, sıraya koyabilir, hızlarını sınırlayabilirsin. Bağlantı koparsa Yakala yeniden dener. Kapatıp açtığında listen yerinde durur. Yarım kalan bir indirme, elektrik kesilmiş olsa bile **Sürdür**'e basınca genelde kaldığı yerden devam eder, bazen baştan iner. Site videonun bir parçasını vermezse bunu listede görürsün.
- **Gizli:** Hesap ve reklam yoktur. Yakala seni izlemez, kullanımını kimseye bildirmez. Ayrıntısı [Gizlilik](#gizlilik) bölümünde.
- **Sekiz dilde:** Uygulama, tarayıcı eklentisi ve site Türkçe, İngilizce, Almanca, İspanyolca, İtalyanca, Portekizce (Brezilya), Rusça ve Endonezce konuşur. Yakala, Windows hangi dildeyse o dilde açılır.

**Bu sayfada:** [Güvenli mi?](#bu-dosya-güvenli-mi) · [Kurulum](#kurulum) · [Tarayıcı eklentisi](#tarayıcı-eklentisi) · [Kullanım](#kullanım) · [Kalite](#kalite-seçenekleri) · [Neyi yapamaz](#neyi-yapamaz) · [Bir şey çalışmazsa](#bir-şey-çalışmazsa) · [Güncellemeler](#güncellemeler) · [Yapay zekâ](#yapay-zekâ-bağlantısı-mcp) · [Gizlilik](#gizlilik) · [Dosyalar ve kaldırma](#dosyalar-nerede-nasıl-kaldırılır) · [Lisans](#lisans)

## Bu dosya güvenli mi?

Haklı bir soru. Yakala'nın kaynak kodu bu depoda açık duruyor, kurulum dosyası da bu deponun [sürüm sayfasından](https://github.com/TheNeoPasha/yakala/releases/latest) iniyor. Sana başka bir yerden gelen kurulum dosyasını çalıştırma, buradan indir.

**Windows ve tarayıcı neden uyarıyor?** Dosyada parayla alınan dijital imza yok. Dosya yeni olduğu için Microsoft ve tarayıcılar onu henüz tanımıyor. Uyarı, virüs bulunduğu anlamına gelmez ama dosyanın temiz olduğunu da göstermez.

**Nereye basacaksın?** Tarayıcıların yazıları sürümden sürüme biraz değişebilir.

| Nerede | Ne yazıyor | Neye basılır |
| --- | --- | --- |
| Chrome | "Şüpheli indirme işlemi engellendi" | İndirme listesinde dosyaya, sonra **Şüpheli dosyayı indir**'e |
| Edge | "Açmadan önce … dosyasının güvenilir olduğundan emin olun" | **…** → **Sakla** → **Daha fazla göster** → **Yine de sakla** |
| Windows | "Windows kişisel bilgisayarınızı korudu" | **Ek bilgi** → **Yine de çalıştır** |

Windows 11'de **Akıllı Uygulama Denetimi** açıksa Windows imzasız programı hiç çalıştırmaz ve "yine de" seçeneği sunmaz. O bilgisayara Yakala kurulamaz. Yakala için bu korumayı kapatmanı önermeyiz.

**Dosyayı kendin denetlemek istersen:**

1. [SHA256SUMS.txt](https://github.com/TheNeoPasha/yakala/releases/latest/download/SHA256SUMS.txt) dosyasını da kurulum dosyasının yanına indir.
2. O klasörü aç, adres çubuğuna `powershell` yaz ve Enter'a bas.
3. Açılan pencereye şunu yapıştır ve Enter'a bas:

   ```powershell
   if (Select-String (Get-FileHash Yakala-Setup.exe).Hash SHA256SUMS.txt -Quiet) { 'Dosya doğru.' } else { 'Dosya farklı: çalıştırma.' }
   ```

- "Dosya doğru." yazarsa dosyan GitHub'a yüklenenle aynıdır.
- "Dosya farklı: çalıştırma." yazarsa iki dosyayı da sil ve sürüm sayfasından yeniden indir.
- Kırmızı bir hata çıkarsa PowerShell dosyalardan birini bulamamıştır. İkisi aynı klasörde olmalı. Tarayıcı kurulum dosyasına `Yakala-Setup (1).exe` gibi bir ad verdiyse adını `Yakala-Setup.exe` yap.

Aynı SHA-256 değerleri sürüm sayfasında dosyaların yanında da yazar. Bu denetim programın ne yaptığını göstermez. Onu kaynak kodundan görebilirsin, istersen kurulum dosyasını [kendin derleyebilirsin](GELISTIRME.md).

**Güncellemelerde bunu yapman gerekmez.** Yakala 1.0.6'dan beri kendini günceller. İndirdiği yeni sürümün gerçekten Yakala'dan geldiğini projenin kendi imzasıyla denetler ve denetim tutmazsa dosyayı çalıştırmaz. Ayrıntısı [SECURITY.md](SECURITY.md) dosyasında.

**Antivirüs programın yt-dlp.exe'yi karantinaya aldıysa:** Bazı antivirüs programları Yakala'nın kullandığı bu dosyayı yanlışlıkla şüpheli bulur. Dosyayı karantinadan geri yükle ve Yakala'da **Tekrar dene**'ye bas. Emin olmak istersen dosyayı antivirüs firmasına gönderip denetletebilirsin.

## Kurulum

1. [Yakala-Setup.exe](https://github.com/TheNeoPasha/yakala/releases/latest/download/Yakala-Setup.exe) dosyasını indir ve çalıştır. Sürüm sayfasındaki öbür dosyalara ihtiyacın yok.
2. Windows **"Windows kişisel bilgisayarınızı korudu"** uyarısını gösterirse **Ek bilgi → Yine de çalıştır**'a bas ([uyarının nedeni](#bu-dosya-güvenli-mi)).
3. Kurulum bitince Yakala kendiliğinden açılır ve videoların hangi klasöre ineceğini sorar. Hazır gelen yer, İndirilenler klasörünün içindeki `Yakala` klasörüdür.
4. Yakala bir de senin için hangisinin önemli olduğunu sorar. Videoyu telefonda izleyecek, birine gönderecek ya da kurguda kullanacaksan **Her yerde açılsın**'ı seç. Çözünürlük daha önemliyse **En yüksek kalite**'yi seç. İkisini de sonradan **Ayarlar → Genel**'den değiştirebilirsin.
5. Son adımda tarayıcı eklentisini kurmayı önerir. Onu sonra da kurabilirsin, nasıl olduğu aşağıda yazıyor.

Kurulum yönetici izni istemez ve masaüstüne bir kısayol koyar. Kurulum sırasında yaklaşık 2 GB boş yer gerekir, bittiğinde Yakala yaklaşık 700 MB yer kaplar. Yer yetmezse kurulum bunu en başta söyler ve bilgisayarında hiçbir şeyi değiştirmez.

### Tarayıcı eklentisi

Eklenti, tarayıcıda izlediğin videonun yanına bir **İndir** düğmesi koyar. Giriş gerektiren videoları da onunla indirirsin. Chrome, Edge, Brave, Opera, Opera GX, Opera Air, Vivaldi, Yandex Browser, Chromium, Thorium, Comet, Naver Whale ve Cốc Cốc'ta çalışır. Firefox sürümü yakında çıkacak.

Eklenti mağazalarda yok, Yakala'yla birlikte geliyor. Bu yüzden onu bir kez kendin yüklersin. Bu yaklaşık bir dakika sürer ve Yakala her adımı ekranda da gösterir:

1. Yakala'da sol alttaki **Eklentiyi kur** kartına bas. Aynı sayfa **Ayarlar → Bağlantılar → Eklentiyi kur** ile de açılır.
2. Kullandığın tarayıcının adına tıkla. Yakala onu yeni bir pencerede açar ve uzantılar sayfasının adresini kopyalar. O pencerede adres çubuğuna tıkla, **Ctrl+V** ile yapıştır ve **Enter**'a bas.
3. **Geliştirici modu**'nu aç. Edge'de sol menünün en altında, diğer tarayıcılarda sağ üsttedir.
4. Yakala'da **Yolu kopyala**'ya bas. Tarayıcıda **Paketlenmemiş öğe yükle**'ye bas. Bu düğmenin adı Edge'de **Açılmışı yükle**'dir, Opera, Yandex, Whale ve Cốc Cốc'ta da biraz farklı olabilir. Açılan pencerede alttaki **Klasör** kutusuna **Ctrl+V** ile yapıştır ve **Klasör Seç**'e bas.

Yakala "Harika! Eklenti bağlandı." deyince eklenti hazırdır. İkinci bir tarayıcı için aynı sayfada **Başka bir tarayıcıya kur**'a bas.

- **Geliştirici modu açık kalsın.** Kapatırsan tarayıcı eklentiyi de kapatır. Edge arada bir geliştirici modundaki uzantıları kapatmayı önerir, o zaman **2 hafta içinde anımsat**'ı seç.
- **Yandex Browser** yeniden başladığında bu yolla yüklenen eklentileri kapatır. Orada eklentiyi her açılışta uzantılar sayfasından yeniden açman gerekir. Bunu istemiyorsan başka bir tarayıcı kullan.
- **Eklenti hangi izinleri istiyor?** Sitelerdeki verileri okuma ve değiştirme izni, sayfadaki videoyu bulup yanına düğmeyi koymak içindir. Göz atma geçmişini okuma izni, sayfa değişince video listesini sıfırlamaya yarar. Eklenti geçmişini kaydetmez ve hiçbir yere göndermez.

## Kullanım

<p align="center"><img src="site/img/film-tr.webp" width="800" alt="Kısa video: link yapıştırılıyor, En uyumlu kalite seçiliyor, indirme başlıyor ve tamamlanıyor (indirme hızlandırıldı)"></p>

| Ne yaparsın | Ne olur |
| --- | --- |
| Linki Yakala'da herhangi bir yere **Ctrl+V** ile yapıştırırsın ya da pencereye sürükleyip bırakırsın | Kalite listesi açılır. Varsayılan kaliten seçili gelir, **İndir**'e basman yeter |
| Bir video linki kopyalarsın | Yakala "Panoda bir video linki var" der. **İndir**'e basınca kalite listesi açılır. İstemiyorsan **Ayarlar → Uygulama → Panoyu izle**'yi kapat |
| Tarayıcıda videonun üstüne gelir, **İndir**'e basarsın | Kalite listesi sayfanın içinde açılır. Seçtiğin anda inmeye başlar |
| **İndir** düğmesini başka bir yere sürüklersin | Düğme orada kalır, her sitedeki yerini ayrı hatırlar. Eski yerine dönsün istersen eklenti penceresinde **Düğme konumunu sıfırla**'ya bas |
| Videoya ya da linke sağ tıklayıp **Yakala ile indir** dersin | Kalite sormadan varsayılan kalitenle iner. Kaliteyi seçmek için aynı menüde **Yakala'da aç…** var |
| Tarayıcıda **Alt+Shift+Y**'ye basarsın | Sayfadaki video Yakala'da açılır |
| Oynatma listesi ya da kanal linki yapıştırırsın | Videoları tek tek ya da topluca seçersin. Hepsi listenin adını taşıyan bir klasöre iner |
| Eklenti penceresinde **Tarayıcı indirmelerini devral**'ı açarsın | Tarayıcıda başlattığın büyük dosyaları sıra beklemeden Yakala indirir. Yakala bir dosyayı alamazsa tarayıcın onu indirmeyi sürdürür. Bu seçenek kapalı gelir, açınca tarayıcı ayrıca izin ister |

Eklenti penceresi, tarayıcının araç çubuğundaki Yakala simgesine tıklayınca açılır. Simge görünmüyorsa yapboz simgesinin altındadır.

Yakala'nın listesinde **Boşluk** indirmeyi duraklatır ve sürdürür, **Enter** dosyayı açar, **Delete** listeden kaldırır, **Ctrl+F** arar, **Ctrl+A** hepsini seçer.

### Videonun bir kısmını indirmek

1. Linki Yakala'ya yapıştır. Açılan pencerede videonun adının altındaki **Bir kısmını indir**'e bas.
2. **Başlangıç** ve **Bitiş** kutularına zamanı `1:20` ya da `1:02:03` gibi yaz. Altındaki çubuğu da sürükleyebilirsin. Video bölümlere ayrılmışsa **Bölüm seç**'ten birini seçebilirsin.
3. **İndir**'e bas. Yakala yalnızca o kısmı kaydeder ve zamanları dosyanın adına ekler, örneğin `Videonun adı (1.20-1.50).mp4`. Bir bölüm seçtiysen bölümün adını ekler.

Videonun tamamını istersen **Bir kısmını indir**'e yeniden bas, seçim kapanır.

- **Görüntü birkaç saniye erken başlayabilir.** Yakala videoyu yeniden kodlamaz, bu yüzden görüntü ancak belli karelerden başlayabilir. Baştaki fazlalığı istersen bir kurgu programında kesersin. **Sadece ses** ve **MP3** tam yazdığın anda başlar.
- **Bazı sitelerde önce videonun tamamı iner.** YouTube gibi videoyu parça parça veren sitelerde genelde yalnızca istediğin kısım iner. Videoyu tek dosya olarak veren sitelerde Yakala tamamını indirir, istediğin kısmı keser ve büyük dosyayı siler. Video büyükse pencere bunu önceden söyler.
- **Tarayıcıdaki bir video için** videoya sağ tıklayıp **Yakala'da aç…**'ı seç ya da **Alt+Shift+Y**'ye bas. Sayfanın içinde açılan kalite listesinde bu seçenek yok.
- Bir oynatma listesini topluca indirirken ve doğrudan dosya linklerinde kısım seçilemez.

## Kalite seçenekleri

| Seçenek | Ne verir | Ne zaman |
| --- | --- | --- |
| **En iyi** (önerilen) | Sitedeki en yüksek çözünürlük, orijinal görüntü ve ses | İzlemek ve saklamak için |
| **4K, 1440p, 1080p, 720p …** | Seçtiğin çözünürlükte orijinal görüntü ve ses | Dosya daha küçük olsun diye |
| **En uyumlu** (H.264 · AAC) | Orijinal H.264 görüntü ve AAC ses, MP4 dosyasında | Telefon, televizyon, mesajlaşma ve kurgu programı için |
| **Sadece ses** | Orijinal ses (Opus ya da AAC), dönüştürülmeden | Müzik ve podcast için |
| **MP3** | 320 kbps MP3. Ses **dönüştürülür**, kalite biraz düşer | Yalnızca MP3 çalan cihazlar için |

### Video açılmıyor ya da sesi çıkmıyor

YouTube'un en yüksek kalitesi çoğu zaman AV1 ya da VP9 görüntü ve Opus sesle gelir. Bazı telefonlar, televizyonlar ve programlar bunları açamaz. Videoyu kalite listesindeki **En uyumlu** satırıyla yeniden indir. Hep böyle insin istiyorsan **Ayarlar → Genel → Varsayılan kalite**'yi **En uyumlu** yap. Bu da sitenin kendi videosudur, yeniden kodlanmaz. YouTube bu sürümü genelde en fazla 1080p verir.

**Kurgu programında 4K videonun sesi yoksa:** 4K videolar çoğu zaman Opus sesli bir MKV dosyası olarak iner. DaVinci Resolve bu dosyanın görüntüsünü açar ama sesini okumaz. **Ayarlar → Genel → Kapsayıcı**'yı **MP4** yap ve videoyu yeniden indir. Yakala o zaman kurgu programlarının okuduğu sesi (AAC) tercih eder. Çözünürlük daha düşük olabilir, kalite listesinde görürsün.

### MP4 mü, MKV mi?

**Otomatik** ayarında Yakala videoyu MP4 olarak kaydeder. Görüntüsü ya da sesi MP4'e uygun değilse MKV yapar. Hangisi olacağı kalite satırında yazar. **Ayarlar → Genel → Kapsayıcı**'dan hep MP4 ya da hep MKV de seçebilirsin. Hiçbirinde görüntü ve ses yeniden kodlanmaz.

Videonun küçük resmi ses dosyalarına ve MKV videolara kapak olarak eklenir. MP4'e eklenmez, çünkü kurgu programları onu fazladan bir video izi sanabilir. **En uyumlu** dosyalarda bölüm işaretleri de bulunmaz.

## Neyi yapamaz

- **Windows dışında çalışmaz.** Mac, Linux ve telefon sürümü yok.
- **DRM korumalı videoları indiremez.** Netflix, Disney+, Amazon Prime Video, Spotify ve Apple TV+ gibi servisler içeriklerini şifreler. Yakala bu korumayı aşmaya çalışmaz, videonun korumalı olduğunu söyler.
- **Giriş gerektiren videoları linkle indiremez.** Gizli bir Instagram ya da Facebook videosu böyledir. Onu tarayıcıda eklentinin **İndir** düğmesiyle indir, eklenti oradaki oturumunu kullanır.
- **"Robot değilim" kontrolünü geçemez.** Site önce bu kontrolü isterse Yakala bunu söyler. Sayfayı tarayıcıda aç, kontrolü geç ve indirmeyi oradan başlat.
- **Canlı yayını kaydetmez.** Yayın bittikten sonra kaydı indirmeyi dene.

Site ve video sahiplerinin haklarına ve kullanım koşullarına uymak senin sorumluluğunda.

## Bir şey çalışmazsa

| Ne oluyor | Ne yapmalı |
| --- | --- |
| Video indi ama açılmıyor ya da sesi çıkmıyor | Kalite listesinden **En uyumlu**'yu seçip yeniden indir ([ayrıntısı](#video-açılmıyor-ya-da-sesi-çıkmıyor)) |
| Önceden inen bir siteden artık video inmiyor | Siteler sık değişir. **Ayarlar → Motor → Şimdi güncelle**'ye bas ve videoyu yeniden dene. Düzelmezse aynı yerde **Güncelleme kanalı**'nı **Nightly** yapıp yeniden güncelle, en yeni düzeltmeler oradadır |
| Site oturum açmanı istiyor | Videoyu tarayıcıda aç ve [eklentinin](#tarayıcı-eklentisi) **İndir** düğmesiyle indir |
| "Bu link artık çalışmıyor" ya da "Bu link dosya yerine bir web sayfası verdi" yazıyor | Linki aldığın sayfayı tarayıcıda aç ve indirmeyi oradan başlat. Bazı sitelerin linkleri yalnızca kısa bir süre ya da oturumun açıkken çalışır |
| "Tamamlandı, ama sitede 2 parçası yoktu" yazıyor | Site videonun o parçalarını vermedi. O yerlerde görüntü ya da ses atlayabilir. Videoyu başka bir kalitede yeniden indir, orada tam olabilir. Yalnızca bir kısmını indirdiysen eksik parçalar o kısmın dışında da olabilir |
| "Site videonun tamamını vermedi" yazıyor | Biraz sonra **Tekrar dene**'ye bas, indirme kaldığı yerden sürer. Olmazsa linki yeniden yapıştırıp başka bir kalite seç ya da videoyu tarayıcıda aç ve [eklentinin](#tarayıcı-eklentisi) **İndir** düğmesiyle indir |
| "İndirme motoru hazır değil" yazıyor | **Tekrar dene**'ye bas. Geçmezse antivirüs programının karantinasına bak ([nasıl](#bu-dosya-güvenli-mi)) |
| Tarayıcıda **İndir** düğmesi çıkmıyor | Sayfayı yenile. Eklenti penceresinde **Videolarda "İndir" düğmesi** ve **Bu sitede göster** açık olmalı. Eklenti kapanmışsa uzantılar sayfasında **Geliştirici modu**'nun açık olduğuna bak |
| Kurulum "yeterli boş yer yok" diyor | Yazdığı diskte yaklaşık 2 GB yer aç ve yeniden dene. Bilgisayarında hiçbir şey değişmemiştir |
| Güncelleme yarıda kaldı ve Yakala açılmıyor | [Yakala-Setup.exe](https://github.com/TheNeoPasha/yakala/releases/latest/download/Yakala-Setup.exe) dosyasını indirip çalıştır. Ayarların ve indirme listen yerinde durur |

Bunlar yetmezse [sorunu bildir](https://github.com/TheNeoPasha/yakala/issues/new/choose). Listede indirmenin **Ayrıntılar** düğmesinde çıkan hata metnini de eklersen nedeni daha çabuk bulunur.

## Güncellemeler

Yakala açılınca ve günde bir kez yeni bir sürüm çıkıp çıkmadığına bakar. Çıktıysa penceresinin üstünde "Yakala 1.0.7 çıktı" gibi bir haber görürsün. **Yenilikler**'e basınca nelerin değiştiği yazar. Sen **Güncelle** demeden hiçbir şey inmez ve kurulmaz.

**Güncelle**'ye basınca Yakala kurulum dosyasını indirir (yaklaşık 220 MB). Sonra kapanır, yeni sürümü kurar ve yeniden açılır. Bu genelde bir iki dakika sürer. O sırada küçük bir pencere görünür, senin bir şey yapman gerekmez. Ayarların ve indirme listen olduğu gibi kalır.

- **İndirmelerin sürüyorsa** Yakala ne yapacağını sorar. **İndirmeler bitince güncelle** onları bekler. **Şimdi güncelle** onları duraklatır, Yakala yeniden açılınca kendiliğinden sürerler. Tarayıcıdaki oturumunla inen bir video süremezse onu tarayıcıda eklentiyle yeniden indir.
- **Boş yer:** Güncelleme sırasında yaklaşık 2 GB boş yer gerekir. Yetmezse Yakala bunu kapanmadan önce söyler.
- **1.0.5 ya da daha eski bir sürüm kullanıyorsan** yeni sürümü bir kez kendin kur, çünkü o sürümler kendini güncelleyemez. [Yakala-Setup.exe](https://github.com/TheNeoPasha/yakala/releases/latest/download/Yakala-Setup.exe) dosyasını indirip çalıştır. Ayarların ve indirme listen korunur. Sonra eklentinin de yenilenmesi için tarayıcını bir kez kapatıp aç. Edge ve Chrome kapandıktan sonra arka planda çalışmayı sürdürebilir. **Ayarlar → Bağlantılar** eklentinin eski sürümünden söz ediyorsa bilgisayarını yeniden başlat ya da uzantılar sayfasında Yakala'nın yenile düğmesine bas.
- **Tarayıcı eklentisi** 1.0.6'dan sonraki güncellemelerde kendiliğinden yenilenir. Tarayıcın açıksa bu genelde 15 dakika içinde, sen eklentiyi kullanmıyorken olur. Açık bir sayfadaki düğme "Eklenti güncellendi" derse sayfayı yenile.
- **Yapay zekâ uygulaman Yakala'ya bağlıysa** güncellemeden sonra onu yeniden başlat ([nedeni](#yapay-zekâ-bağlantısı-mcp)).
- **Yeni sürüme kendin bakmak istersen** **Ayarlar → Hakkında → Güncellemeleri denetle**'ye bas.

Siteler sık değiştiği için video motoru (yt-dlp) ayrıca güncellenir. Yakala ona günde bir kez bakar ve indirme yokken yenisini sessizce kurar. Elle güncellemek için **Ayarlar → Motor → Şimdi güncelle**'ye bas.

## Yapay zekâ bağlantısı (MCP)

Bilgisayarındaki yapay zekâ uygulaması Yakala'yla video indirebilir. Onu bir kez bağlarsan "şu videoyu Yakala ile indir" demen yeter. Yakala kapalıysa açılır, videoyu indirir ve bitince dosyanın yerini uygulamaya söyler. Başka bir şey kurman gerekmez.

1. Yakala'da **Ayarlar → Bağlantılar → Yapay zekâ bağlantısı** bölümünü aç. Bu bilgisayarda bulunan uygulamalar orada listelenir.
2. Uygulamanın yanındaki **Bağla**'ya bas. Claude Desktop'ı bağlamadan önce sistem tepsisindeki simgesinden tamamen kapat.
3. Satırda yazanı yap. Çoğunda yeni bir oturum açman ya da uygulamayı yeniden başlatman gerekir.

Tek tıkla bağlananlar: Claude Code, Claude Desktop, ChatGPT masaüstü uygulaması ve Codex, Cursor, VS Code (GitHub Copilot), Gemini CLI, GitHub Copilot CLI, LM Studio, Windsurf / Devin.

**Uygulaman listede yoksa** aynı yerde **Listede olmayan bir uygulama** bölümünü aç. MCP sunucusu ekleyebilen her uygulama için kopyalayacağın hazır ayarlar oradadır. JetBrains AI Assistant, Visual Studio, Cline, Antigravity, Qwen Code, opencode, Kilo, Warp ve AnythingLLM için kısa notlar da var. ChatGPT'nin ve Gemini'nin web sürümleri ile Microsoft Copilot uygulaması bilgisayardaki programları başlatamadığı için bağlanamaz.

Uygulama Yakala'da üç araç görür:

| Araç | Ne yapar |
| --- | --- |
| `download` | Videoyu, yalnızca bir kısmını ya da sesini indirir. Kaliteyi ve klasörü uygulama seçebilir. Seçmezse video en uyumlu sürümde (H.264 · AAC, MP4) Yakala'nın indirme klasörüne iner |
| `status` | İndirmenin ne durumda, biten dosyanın nerede olduğunu söyler |
| `info` | İndirmeden videonun başlığını, süresini, bölümlerini ve kalitelerini ya da bir oynatma listesinin videolarını okur |

- **Bu yolla yalnızca video, ses, resim ve altyazı dosyaları iner.** Program, belge ya da arşiv gerekiyorsa linki Yakala'ya kendin yapıştır.
- **Her istekte bir video iner.** Oynatma listesindeki videoları uygulama tek tek ister.
- **Videonun bir kısmını da isteyebilirsin.** "Bu videonun 1:20 ile 1:50 arasını indir" ya da "son bir dakikasını indir" demen yeter. Videoyu tek dosya olarak veren sitelerde bu yolla en fazla 300 MB'lık bir videonun kısmı iner. Daha büyük videolarda kısmı Yakala'nın penceresinden seç.
- **Giriş gerektiren videolar bu yolla inmez.** Onları tarayıcıda eklentiyle indir.
- **Yakala güncellenince uygulamanı yeniden başlat.** Açık kalan uygulamada Yakala'nın araçları kaybolabilir ya da eski sürümle çalışmayı sürdürebilir. Kayıt yerinde kalır, yeniden **Bağla**'ya basman gerekmez.
- **Ayar dosyası:** Yakala uygulamanın ayarlarına yalnızca kendi kaydını ekler ve dosyayı ilk kez değiştirmeden önce bir kopyasını yanına koyar. Kaydı silmek için aynı yerde **Bağlantıyı kaldır**'a bas.
- **Yakala.mcpb:** MCP paketi (MCP Bundle) kurabilen uygulamalar için aynı bağlantı tek dosya olarak da iniyor: [Yakala.mcpb](https://github.com/TheNeoPasha/yakala/releases/latest/download/Yakala.mcpb). Yakala'nın kurulu olması yine gerekir. **Bağla**'ya bastıysan bu dosyaya ihtiyacın yok, ikisini birden kurarsan aynı araçlar iki kez görünür.

Kayıtların nereye ve nasıl yazıldığı [GELISTIRME.md](GELISTIRME.md#yapay-zekâ-bağlantısı-mcp) dosyasında, araçların bütün kuralları [docs/extension-protocol.md](docs/extension-protocol.md) dosyasının 7. bölümünde.

## Gizlilik

Yakala internete iki nedenle bağlanır:

- **İndirmek için** videonun bulunduğu siteye bağlanır. Listedeki küçük resimler de o sitelerden gelir.
- **Güncel kalmak için** yeni sürümünü ve video motorunun yenisini GitHub'a sorar. Bu isteklerde senin ya da indirdiklerin hakkında bir bilgi bulunmaz. GitHub, girdiğin her sitede olduğu gibi IP adresini görür. İstemezsen **Ayarlar → Hakkında → Yeni sürümleri kendiliğinden denetle** ve **Ayarlar → Motor → Otomatik güncelle** seçeneklerini kapat.

**Oturum bilgilerin (çerezler):** Eklentiyle indirdiğinde yalnızca o indirme için kullanılırlar. İndirme listesine, ayarlara ya da günlüğe yazılmazlar. Sayfa okunurken ve video inerken `%TEMP%\yakala` klasöründe geçici bir dosyada dururlar, iş biter bitmez bu dosya silinir.

**Videonun bilgileri:** İndirme hemen başlasın diye sayfadan okunan başlık, kaliteler ve indirme bağlantıları aynı klasörde en fazla bir saat tutulur. Bu dosyada çerez bulunmaz. Sayfa oturumunla okunduysa dosya, indirme onu okur okumaz silinir. Yakala kapanınca klasördeki her şey silinir. Elektrik kesilirse Yakala onları bir sonraki açılışında siler.

**Yakala'ya kim komut verebilir?** Eklenti ve yapay zekâ uygulaman Yakala'ya bilgisayarın içinden (`127.0.0.1`) bağlanır. Web siteleri ona komut veremez. Bilgisayarı başka Windows hesaplarıyla paylaşıyorsan bilinen bir sınır var, [SECURITY.md](SECURITY.md) dosyasında yazıyor.

## Dosyalar nerede, nasıl kaldırılır?

| Ne | Nerede |
| --- | --- |
| İndirdiğin videolar | Seçtiğin klasörde. Hazır gelen yer `İndirilenler\Yakala` |
| Bitmemiş indirmelerin dosyaları | Aynı klasörde. Adlarında `.yakala-` geçer ya da adları `.part` ile biter. İndirme bitince, iptal edilince ya da listeden kaldırılınca Yakala onları siler |
| Ayarlar, indirme listesi, günlük | `%APPDATA%\Yakala` |
| Programın kendisi | `%LOCALAPPDATA%\Programs\yakala` |

Son ikisini açmak için klasörün adını Dosya Gezgini'nin adres çubuğuna yapıştır ve Enter'a bas.

Pencereyi kapatınca Yakala saatin yanındaki simgelerin arasında (sistem tepsisinde) çalışmaya devam eder. Tamamen kapatmak için oradaki simgesine sağ tıkla ve **Çıkış**'a bas.

**Yakala'yı kaldırmak için:**

1. Yapay zekâ uygulaması bağladıysan önce Yakala'da **Ayarlar → Bağlantılar**'ı aç ve bağlı uygulamaların **Bağlantıyı kaldır** düğmesine bas.
2. Windows 11'de **Ayarlar → Uygulamalar → Yüklü uygulamalar**'da Yakala'nın yanındaki **…** düğmesine, sonra **Kaldır**'a bas. Windows 10'da aynı yer **Ayarlar → Uygulamalar → Uygulamalar ve özellikler**'dir.
3. Eklentiyi tarayıcının uzantılar sayfasından kaldır.

İndirdiğin videolar ve `%APPDATA%\Yakala` klasörü yerinde kalır. O klasörü istersen sonra kendin sil.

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

## Geliştirmek ve katkıda bulunmak

- Kaynak kodundan derlemek, testler, sürüm çıkarmak: [GELISTIRME.md](GELISTIRME.md)
- Katkı kuralları: [CONTRIBUTING.md](CONTRIBUTING.md)
- Güvenlik açığı bildirmek: [SECURITY.md](SECURITY.md)
- Programın yapısı: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Eklentinin ve yapay zekâ köprüsünün Yakala'yla nasıl konuştuğu: [docs/extension-protocol.md](docs/extension-protocol.md)
