<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="site/img/pencere-en-light.webp">
    <img src="site/img/pencere-en-dark.webp" width="880" alt="The main window of Yakala with sample videos downloading in their original quality">
  </picture>
</p>

# Yakala

**A download manager for Windows: files come faster over several connections, videos in their original quality.** Free, no ads, open source. The name is Turkish for “catch it”.

<a href="https://github.com/TheNeoPasha/yakala/releases/latest/download/Yakala-Setup.exe"><img src="site/img/dugme-en.png" width="284" alt="Download for Windows"></a>

Windows 10 and 11 (64-bit), about 220 MB · [Try it without installing](https://theneopasha.github.io/yakala/demo/?lang=en) · [Website](https://theneopasha.github.io/yakala/en/) · [Did Windows warn you?](#is-this-file-safe) · [Türkçe](README.md#türkçe)

> 🇹🇷 **Türkçe:** [Bu sayfanın Türkçesi](README.md#türkçe)

This is the short English version. Every detail is in the Turkish part: [Türkçe](README.md#türkçe). The app, the extension and the website speak Turkish, English, German, Spanish, Indonesian, Italian, Portuguese (Brazil) and Russian; the app starts in the language of your Windows.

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
