/** Every word of the English page: the same shape as tr.mjs, which is the original. */
export default {
  lang: 'en',
  name: 'English',
  locale: 'en_US',
  meta: {
    title: 'Yakala: free, open-source video downloader for Windows',
    description:
      'Paste a link and save the video to your Windows PC in its original quality. Works on YouTube, Instagram, X, TikTok and many more sites. No ads, no account.',
    ogTitle: 'Yakala: see a video, catch it',
    ogDescription: 'A free, open-source video downloader for Windows. It works with a link, with a button in your browser, or through your AI app.',
    ogAlt: 'The Yakala window with sample videos downloading in their original quality',
    card: 'A free, open-source video downloader for Windows'
  },
  skip: 'Skip to content',
  nav: { label: 'Page', demo: 'Live demo', ai: 'AI apps', safe: 'Is it safe?', source: 'GitHub', languages: 'Language' },
  hero: {
    line1: 'See a video,',
    line2: 'catch it',
    lead: 'Paste a link, or press Download next to a video in your browser. Yakala (Turkish for “catch it”) saves the video to your Windows PC in the original quality the site offers.',
    facts: ['Free', 'No ads', 'No account', 'Open source'],
    demo: 'Try it without installing'
  },
  get: {
    title: 'Yakala {version}',
    system: 'Windows 10 and 11, 64-bit',
    size: '{size} MB',
    from: 'From GitHub',
    button: 'Download',
    started: 'Your browser is downloading it. When it is done:',
    steps: [
      'If the browser warns that the file is not commonly downloaded, keep it. In Chrome press **Download suspicious file**. In Edge open the **…** menu next to the file and choose **Keep**, then press **Show more** and **Keep anyway**.',
      'Open the file. In the “Windows protected your PC” window press **More info** first, then **Run anyway**.',
      'The installer asks nothing else, finishes by itself and opens Yakala.'
    ],
    why: 'Why is there a warning?',
    elsewhere: 'Yakala is a Windows program. Send yourself the link to this page and open it on your PC.',
    send: 'Send the link',
    copied: 'Link copied',
    anyway: 'Download the file anyway'
  },
  window: {
    alt: 'The main window of Yakala with a list of sample downloads: one is running, one is being merged, one is paused, the others are finished',
    caption: 'The real Yakala window, with sample videos.',
    try: 'Try it here',
    frame: 'Live demo of Yakala'
  },
  ways: {
    title: 'Three ways to catch a video',
    paste: {
      title: 'Paste a link',
      text: 'Copy a link and press **Ctrl+V** in Yakala. The quality you prefer is already selected, and Enter starts the download. You see the resolution, the file type and the size before you start.',
      alt: 'Short video: a link is pasted, the “Most compatible” quality is chosen, the download runs and finishes',
      note: 'The download is sped up in this video.',
      stop: 'Stop the video',
      play: 'Play the video'
    },
    browser: {
      title: 'Press Download in your browser',
      text: 'The extension puts a **Download** button next to the video. You choose the quality without leaving the page. You can drag the button wherever you like.',
      note: 'The extension comes with Yakala, not from a store. You set it up once, in a few steps that Yakala shows you. It works in Chrome, Edge, Brave, Opera and Vivaldi. The Firefox version is coming soon.',
      alt: 'The Download button above a video on a web page, with the list of qualities open'
    }
  },
  ai: {
    title: 'Tell your AI app to download it',
    lead: 'Yakala can connect to the AI app on your computer. Press **Connect** in Yakala once, then just ask for a video in the chat.',
    you: 'You',
    app: 'Your AI app',
    ask: 'Download this video with Yakala into D:\\Videos: youtube.com/watch?v=…',
    row: { title: 'Sailing the Aegean, Day One', meta: ['YouTube', '1080p60', 'H.264 · AAC', 'MP4'], lossless: 'Lossless', done: 'Completed · 742 MB' },
    answer: 'Done. The file is here:',
    path: 'D:\\Videos\\Sailing the Aegean, Day One.mp4',
    points: [
      ['It learns where the file is.', 'Your app gets the full path and can use the file in its next step.'],
      ['It gets the most compatible version.', 'Unless you ask for another quality, you get an MP4 with H.264 and AAC.'],
      ['It has clear limits.', 'Only video, audio, image and subtitle files are saved this way. No programs, and nothing is written to the folder Windows starts programs from.']
    ],
    appsTitle: 'Connected with one click',
    apps: ['Claude Code', 'Claude Desktop', 'ChatGPT desktop and Codex', 'Cursor', 'VS Code (GitHub Copilot)', 'Gemini CLI', 'GitHub Copilot CLI', 'LM Studio', 'Windsurf / Devin'],
    appsNote: 'For other apps that can add MCP servers, Yakala shows settings ready to paste. The app has to be installed on your computer, because web versions cannot start programs there.',
    developers: 'For developers: Yakala comes with a local MCP server. It has three tools: **download**, **info** and **status**. [Details in the README]({repo}/blob/main/README.en.md#ai-apps-mcp).'
  },
  quality: {
    title: 'What does lossless mean?',
    text: 'Sites usually keep a video in two parts, picture and sound. Yakala downloads both as they are and joins them in one file. The picture is never compressed again.',
    stages: [
      ['Downloading video (1/2)', 'AV1 · 4K60'],
      ['Downloading audio (2/2)', 'Opus'],
      ['Merging (lossless)', 'MKV']
    ],
    options: [
      { name: 'Best', chips: ['4K', 'AV1', 'MKV'], text: 'The highest resolution the site has. For your archive and for watching on a computer.' },
      {
        name: 'Most compatible',
        chips: ['1080p', 'H.264', 'MP4'],
        text: 'Phones, TVs, messaging apps and editing programs (such as DaVinci Resolve and Premiere) open it without converting. YouTube usually offers it up to 1080p.'
      },
      { name: 'Audio only', chips: ['Opus', 'M4A', 'MP3'], text: 'The original audio, as it is. MP3 is converted. It is the only lossy choice, and it says so.' }
    ]
  },
  limits: {
    title: 'What it cannot do',
    items: [
      ['It runs on Windows only', 'Windows 10 and 11, 64-bit. Not for phones, Mac or Linux.'],
      ['It does not download content with DRM', 'Most film, series and music subscriptions are protected. Yakala does not break the protection, and it tells you so.'],
      ['It does not record live streams', 'Try downloading the recording once the stream has ended.'],
      ['Videos behind a login need the extension', 'The extension uses the session that is open in your browser for that one download only. Yakala does not keep it.'],
      ['The installer is not signed', 'A code signing certificate costs money. So Windows shows a warning the first time. [More about it below](#safe).'],
      ['The download is big', 'The video engines (yt-dlp, FFmpeg, Deno) are inside, so it is {size} MB. Installing needs about 2 GB of free space for a moment. Then Yakala takes about 700 MB.']
    ]
  },
  safe: {
    id: 'safe',
    title: 'Is this file safe?',
    text: 'A fair question. Yakala’s [source code is public]({repo}), and the installer comes from GitHub.',
    canCheck: 'You can check yourself that the file you got is the one that was published there.',
    whyTitle: 'Why does Windows warn me?',
    why: 'The file has no digital signature, which costs money. It is also new, so Microsoft and the browsers do not know it yet. The warning does not mean that a virus was found, and it does not prove that the file is clean either. So get Yakala only from this page or from GitHub.',
    sac: 'When **Smart App Control** is on in Windows 11, Windows never runs an unsigned program and offers no “anyway”. Yakala cannot be installed on that PC. We do not recommend turning this protection off for Yakala.',
    antivirus: 'Some antivirus programs wrongly find yt-dlp.exe, which Yakala uses, suspicious and quarantine it. If you want to be sure, send the file to your antivirus company and have it checked.',
    doTitle: 'What do I press?',
    dialogs: {
      browser: { title: 'Browser', text: 'This file isn’t commonly downloaded and it may be dangerous', link: 'Download suspicious file', hint: 'The words in Chrome. In Edge: … › Keep › Show more › Keep anyway' },
      windows: { title: 'Windows protected your PC', text: 'Press “More info” first. The button appears after that.', link: 'More info', button: 'Run anyway', hint: 'The blue Windows dialog' }
    },
    checkTitle: 'Check the file yourself',
    check: 'Download [SHA256SUMS.txt]({repo}/releases/latest/download/SHA256SUMS.txt) into the same folder. Type **powershell** into the folder’s address bar, press Enter and paste this:',
    command: "if (Select-String (Get-FileHash Yakala-Setup.exe).Hash SHA256SUMS.txt -Quiet) { 'The file is right.' } else { 'The file is different: do not run it.' }",
    copy: 'Copy',
    copied: 'Copied',
    checkNote: '“The file is right.” means that your file is the one uploaded to GitHub. If you see a red error, make sure that both files are in this folder under exactly these names. What the program does, you can see in its source code.',
    updates: [
      'Updates do not need this',
      'This check is for the first installation, when you download the file by hand. Since version 1.0.6 Yakala updates itself. When you press **Update**, it downloads the new version, checks with the project’s own signature that it really comes from Yakala, and only then installs it. If the signature is wrong, the file is not run.',
      '1.0.6'
    ]
  },
  privacy: {
    id: 'privacy',
    title: 'Privacy',
    items: [
      ['Yakala', 'It asks for no account, reports your use to nobody and shows no ads. It goes online only for the sites you download from and for updates. Cookies that the extension sends are used for that one download only and are deleted when it is done.'],
      [
        'Updates',
        'Yakala looks on GitHub for a new version when it starts and once a day. It sends nothing about you with that. GitHub sees your IP address, as any site you visit does. If you do not want it, switch off **Look for new versions automatically** in Settings › About.',
        '1.0.6'
      ],
      ['This page', 'No cookies, no ads, no trackers. GitHub hosts the page and records visitors’ IP addresses for security.']
    ]
  },
  faq: {
    title: 'Common questions',
    items: [
      ['Is it really free?', 'Yes. There is no trial, no paid version and no advertising. Yakala is free software under the GPL-3.0.'],
      [
        'Which sites does it work on?',
        'YouTube, Instagram, X, TikTok, Facebook, Vimeo, Twitch, Reddit, SoundCloud and hundreds of other sites that yt-dlp supports. On other pages the extension tries to catch the video the page plays. Sites change often, so the video engine updates itself once a day.'
      ],
      [
        'Which languages does it speak?',
        'Turkish, English, German, Spanish, Italian, Portuguese (Brazil), Russian and Indonesian. Yakala starts in the language of your Windows; change it in Settings › General › Language. The browser extension uses the same language.',
        '1.0.7'
      ],
      [
        'Can I download only a part of a video?',
        'Yes. In the window that opens when you paste a link, press **Download a part** and write where it starts and ends. Where a site serves a video in pieces, as YouTube does, usually only that part is downloaded. Where it serves one file, Yakala downloads all of it and cuts your part out. To keep the quality, the video may start a few seconds before the moment you chose.',
        '1.0.6'
      ],
      [
        'Is it legal to download videos?',
        'Your own videos, openly licensed videos and videos whose owner allows it are fine. For other people’s videos, copyright and the site’s terms apply. Following them is your responsibility.'
      ],
      ['Why does my phone not open the video?', 'The highest quality often comes as AV1 or VP9, which some devices cannot play. Choose **Most compatible** in the list of qualities.'],
      ['Does it download Instagram Reels?', 'Public Reels usually download when you paste the link. When Instagram asks for a login, use the browser extension. It downloads with the session that is open in your browser.']
    ]
  },
  end: {
    title: 'Get Yakala',
    legal: 'Only download content you have the right to download. Yakala is not connected with the sites and apps named here. The names belong to their owners.',
    links: [
      ['Source code', '{repo}'],
      ['Releases', '{repo}/releases'],
      ['Report a problem', '{repo}/issues/new/choose'],
      ['User guide', '{repo}/blob/main/README.en.md'],
      ['Security', '{repo}/security/policy'],
      ['Licence', '{repo}/blob/main/LICENSE'],
      ['Third-party licences', '{root}lisanslar.txt']
    ]
  },
  notFound: { title: 'There is no such page', text: 'The link may be old or mistyped.', home: 'Go to the home page' }
}
