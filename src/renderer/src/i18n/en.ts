/** English UI copy. Must mirror tr.ts exactly (checked by the Dict type and by tests). */
import type { Dict } from './tr'
import { updateEn } from './update.en'

/** Counts with thousands separators: 2,000 items. */
const num = (n: number): string => n.toLocaleString('en-US')
const plural = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${num(n)} ${many}`)

export const en: Dict = {
  langName: 'English',

  common: {
    cancel: 'Cancel',
    close: 'Close',
    change: 'Change',
    open: 'Open',
    retry: 'Try again',
    details: 'Details',
    copy: 'Copy',
    copied: 'Copied',
    back: 'Back',
    next: 'Continue',
    done: 'Done',
    remove: 'Remove',
    delete: 'Delete',
    keep: 'Keep',
    saved: 'Saved',
    unknown: 'Unknown',
    loading: 'Loading…',
    reload: 'Reload'
  },

  titlebar: {
    toggleTheme: 'Switch theme',
    shortcuts: 'Keyboard shortcuts',
    collapse: 'Collapse sidebar',
    expand: 'Expand sidebar'
  },

  nav: {
    section: 'Downloads',
    types: 'Types',
    all: 'All',
    active: 'In progress',
    completed: 'Completed',
    problems: 'Problems',
    video: 'Video',
    audio: 'Audio',
    file: 'Files',
    settings: 'Settings',
    extension: 'Browser extension',
    downloads: 'Downloads'
  },

  sidebar: {
    extConnected: 'Extension connected',
    extInstall: 'Install the extension',
    extInstallHint: 'Adds a “Download” button to videos',
    activeSummary: (n, speed) => `${plural(n, 'download', 'downloads')} · ${speed}`,
    activeCount: (n) => `${plural(n, 'download', 'downloads')} running`,
    queuedSummary: (n) => `${plural(n, 'download', 'downloads')} queued`,
    engine: {
      ready: 'ready',
      upToDate: 'up to date',
      checking: 'checking…',
      installing: 'installing…',
      updating: 'updating…',
      error: 'needs attention'
    }
  },

  paste: {
    placeholder: 'Paste a link…',
    aria: 'Video link',
    button: 'Catch it',
    buttonTip: 'Resolve the link and show the qualities',
    helper: 'Works on YouTube, Instagram, TikTok, X and hundreds of other sites · Original quality, lossless',
    invalid: 'That doesn’t look like a link. Paste an address that starts with https://.',
    clipboardEmpty: 'There’s no link on the clipboard. Copy a link first.',
    pasteHint: 'paste'
  },

  toolbar: {
    search: 'Search…',
    searchAria: 'Search downloads',
    sort: 'Sort',
    sortNewest: 'Newest first',
    sortName: 'By name',
    sortSize: 'By size',
    pauseAll: 'Pause all',
    resumeAll: 'Resume all',
    clearFinished: 'Clear finished',
    selected: (n) => `${num(n)} selected`,
    clearSelection: 'Clear selection',
    pause: 'Pause',
    resume: 'Resume',
    retry: 'Try again',
    remove: 'Remove',
    count: (n) => plural(n, 'item', 'items')
  },

  row: {
    probing: 'Fetching info…',
    queued: 'Queued',
    queuedPos: (n) => `Queued · #${n}`,
    downloading: 'Downloading',
    video: (i, n) => `Downloading video (${i}/${n})`,
    audio: (i, n) => `Downloading audio (${i}/${n})`,
    merging: 'Merging (lossless)…',
    processing: 'Finishing touches…',
    paused: (p) => (p ? `Paused · ${p}` : 'Paused'),
    completed: 'Completed',
    canceled: 'Canceled',
    fileMissing: 'File was moved or deleted',
    missingPieces: (n) => `Done, but the site did not have ${plural(n, 'piece', 'pieces')} of it`,
    missingPiecesTip: (n, ofPart) =>
      (n === 1
        ? 'The site did not give this piece of the video. Picture or sound may jump there. It may be whole if you download it again in another quality.'
        : 'The site did not give these pieces of the video. Picture or sound may jump there. It may be whole if you download it again in another quality.') +
      (ofPart ? ' What is missing may also lie outside of the part you downloaded.' : ''),
    remaining: (eta) => `${eta} left`,
    connections: (n) => plural(n, 'connection', 'connections'),
    starting: 'Starting…',
    restarted: 'Didn’t match the server’s file, starting over',
    lossless: 'Lossless',
    losslessTip: 'Original video and audio, saved without re-encoding.',
    converted: 'Converted',
    convertedDone: 'Converted',
    clipTip: 'Only this part of the video.',
    convertedTip: 'Audio is converted to MP3 (lossy); every other option is the original.',
    pause: 'Pause',
    resume: 'Resume',
    cancel: 'Cancel',
    open: 'Open',
    openFile: 'Open file',
    showInFolder: 'Show in folder',
    copyLink: 'Copy link',
    retry: 'Try again',
    redownload: 'Download again',
    removeFromList: 'Remove from list',
    deleteWithFile: 'Delete with file',
    details: 'Details',
    more: 'More actions',
    listAria: 'Downloads',
    many: (n) => plural(n, 'item', 'items'),
    more_n: (n) => `+${num(n)} more`
  },

  empty: {
    title: 'No downloads yet',
    subtitle: 'Catching your first video takes three steps:',
    steps: [
      { title: 'Copy the link', text: 'From your browser’s address bar' },
      { title: 'Paste it into Yakala', text: 'Ctrl+V or drag & drop' },
      { title: 'Pick a quality', text: 'The right one is already selected' }
    ],
    cta: 'Install the browser extension',
    ctaHint: 'The extension puts a Download button next to videos.',
    filtered: {
      active: 'Nothing is downloading right now.',
      completed: 'No completed downloads yet.',
      problems: 'No problems. All good!',
      video: 'No videos downloaded yet.',
      audio: 'No audio downloaded yet.',
      file: 'No files downloaded yet.'
    },
    search: (q) => `No results for “${q}”`,
    searchHint: 'Try another word or change the filter.',
    showAll: 'Show all'
  },

  toast: {
    started: 'Download started',
    startedMany: (n) => `${plural(n, 'download', 'downloads')} queued`,
    startedHint: 'You can follow it in the list.',
    completed: 'Download complete',
    completedMissing: (n) => `Downloaded, but ${plural(n, 'piece is', 'pieces are')} missing`,
    completedSomeMissing: (n) => `Downloaded, but ${num(n)} ${n === 1 ? 'is' : 'are'} missing pieces`,
    clipboard: 'There’s a video link on your clipboard',
    download: 'Download',
    removed: (n) => (n === 1 ? 'Removed from the list' : `${num(n)} items removed from the list`),
    removedHint: 'The files are still on disk.',
    deleted: (n) => (n === 1 ? 'File moved to the Recycle Bin' : `${num(n)} files moved to the Recycle Bin`),
    cleared: 'Finished downloads cleared',
    fileMissing: 'File not found',
    fileMissingHint: 'It may have been moved or deleted.',
    linkCopied: 'Link copied',
    actionFailed: 'That didn’t work',
    engineUpdated: 'Download engine updated',
    engineUpdateFailed: 'Engine update failed',
    extensionConnected: 'Browser extension connected',
    dismiss: 'Dismiss'
  },

  engineBanner: {
    checking: 'Checking the download engine…',
    installing: (component) => `Installing ${component}`,
    updating: (component) => `Updating ${component}`,
    hint: 'Downloads may wait for a moment.',
    error: 'The download engine isn’t ready',
    retry: 'Try again'
  },

  drop: {
    title: 'Drop it, Yakala will handle it',
    subtitle: 'Drop a link or any text that contains one.'
  },

  add: {
    titleProbing: 'Looking for the video',
    titleVideo: 'Ready to download',
    titlePlaylist: 'Playlist',
    titleFile: 'Download file',
    titleError: 'Can’t download this',
    titleIdle: 'Add a link',
    microcopy: ['Looking for the video…', 'Reading the qualities…', 'Matching audio and video…', 'Almost there…'],
    fetch: 'Fetch info',
    live: 'Live stream',
    quality: 'Quality',
    audioOnly: 'Audio only',
    allFormats: 'All formats',
    hideFormats: 'Hide formats',
    recommended: 'Recommended',
    recommendedTip: 'Highest quality, original streams.',
    defaultBadge: 'Default',
    defaultTip: 'Your default quality from Settings.',
    compatible: 'Most compatible',
    compatibleTip: 'H.264 video + AAC audio in MP4: phones, TVs, messaging apps, players and editing programs such as DaVinci Resolve and Premiere open it without converting. Never re-encoded.',
    editHint: (label) => `Phones, TVs, messaging apps and editing programs open the ${label} · H.264 · AAC version without converting.`,
    editPick: 'Pick it',
    editMakeDefault: 'Make default',
    editDefaultSaved: 'Saved: the most compatible version is now preselected every time.',
    fallbackCompat: 'This video has no “Most compatible” (H.264 · AAC · MP4) version; the best quality is selected.',
    fallbackOther: (label) => `Your default quality (${label}) isn’t available for this video; the best quality is selected.`,
    compatibleAudio: 'Plays anywhere',
    hdr: 'HDR',
    converted: 'Converted',
    convertedTip: 'This option converts the audio to MP3, losing a little quality. Every other option is the original.',
    losslessNote: 'Every option is an original stream; nothing is re-encoded.',
    sizeUnknown: 'Size unknown',
    subtitles: 'Subtitles',
    embed: 'Embed in video',
    autoCaption: 'auto',
    destination: 'Save to',
    download: 'Download',
    summaryFormat: (id) => `Format ${id}`,
    bestAudioMerged: 'with best audio',
    clip: {
      open: 'Download a part',
      openTip: 'Download only the range you want, for example 1:20–\u20601:50.',
      closeTip: 'Switches this off: the whole video is downloaded.',
      start: 'Start',
      end: 'End',
      length: (t: string) => `Length: ${t}`,
      chapter: 'Pick a chapter',
      noteVideo: 'To keep the quality, the video may start a few seconds before the moment you chose.',
      noteAudio: 'The sound starts exactly where you chose.',
      noteWhole: (size: string) => `On this site the whole video${size ? ` (${size})` : ''} may have to be downloaded first; your part is then cut out of it.`,
      badTime: 'Write the time like 1:20 or 1:02:03.',
      badOrder: 'The end must come after the start.',
      tooLate: (d: string) => `This video is ${d} long.`
    },
    by: (name) => name,
    formats: {
      id: 'ID',
      resolution: 'Resolution',
      fps: 'FPS',
      codecs: 'Codecs',
      size: 'Size',
      protocol: 'Protocol',
      note: 'Note',
      audioOnly: 'audio only',
      videoOnly: 'video only',
      hint: 'Pick a row to download exactly that format. Video-only formats get the best audio merged in.'
    },
    playlist: {
      count: (n) => plural(n, 'video', 'videos'),
      onlyThis: 'Just this video',
      wholeList: (n) => `Whole playlist (${num(n)})`,
      selectAll: 'Select all',
      selectNone: 'Select none',
      selectedOf: (a, b) => `${num(a)}/${num(b)} selected`,
      partial: (listed, total) => `This list has ${num(total)} videos; ${num(listed)} of them are listed here.`,
      unavailable: 'Unavailable',
      preset: 'Quality',
      presets: { best: 'Best', compat: 'Most compatible', h1080: '1080p', h720: '720p', audio: 'Audio', mp3: 'MP3' },
      presetMp3Tip: 'MP3 is converted; everything else is original quality.',
      presetBestTip: 'Highest resolution with the original codecs (may be AV1 or VP9).',
      presetCompatTip: 'H.264 · AAC (MP4): phones, TVs, messaging apps, players and editing programs such as DaVinci Resolve and Premiere open it without converting. Videos without such a version download in the best quality.',
      downloadN: (n) => `Download ${plural(n, 'video', 'videos')}`,
      subfolder: (name) => `Saved into the “${name}” folder`
    },
    file: {
      name: 'File name',
      size: 'Size',
      accelerated: (n) => `Accelerated with ${n} connections`,
      resumable: 'Resumable',
      notResumable: 'Not resumable',
      notResumableTip: 'The server can’t continue where it left off; pausing restarts from the beginning.',
      invalidChars: 'These characters can’t be used in file names: < > : " / \\ | ? *',
      emptyName: 'Type a file name.'
    },
    error: {
      tryAgain: 'Try again',
      installExtension: 'Install the extension',
      openInBrowser: 'Open in browser',
      sessionConnected: 'Open the video in your browser and press the Download button next to it. The extension uses your session safely, only for this download.',
      sessionInstall: 'Install the browser extension; when you open the video in your browser and press Download, your session is used safely, only for this download.',
      setProxy: 'Set up a proxy',
      engineSettings: 'Engine settings',
      folderSettings: 'Change folder'
    }
  },

  errors: {
    'blocked-type': { title: 'The AI connection does not save this kind of file.', hint: 'Through an AI app only video, audio, image and subtitle files are downloaded. If you need this file, paste the link into Yakala yourself.' },
    unsupported: { title: 'No downloadable video was found on this page.', hint: 'Make sure the link points to the video itself, or try the page with the browser extension.' },
    drm: { title: 'This video is DRM protected and can’t be downloaded.', hint: 'Services like Netflix, Disney+ and Spotify encrypt their content. Yakala never breaks that protection.' },
    'no-parts': { title: 'This video can only be downloaded as a whole.', hint: 'The site does not serve it in parts, and it is large. Paste the link again and download all of it, or choose a lower quality.' },
    'login-required': { title: 'This video requires you to be signed in.', hint: 'Download it with the browser extension: it uses your browser session safely, only for this download.' },
    private: { title: 'This video is private or was removed.', hint: 'Only people the owner allows can watch it. If you have access, download it with the browser extension.' },
    'age-restricted': { title: 'This video is age-restricted.', hint: 'Sign in in your browser and download it with the extension; your session confirms your age.' },
    'geo-blocked': { title: 'This video isn’t available in your country.', hint: 'You can set up a proxy under Settings › Downloads.' },
    'not-found': { title: 'Video not found.', hint: 'It may have been deleted, or the link is wrong.' },
    'rate-limited': { title: 'The site says it’s getting too many requests.', hint: 'Wait a few minutes and try again, or download it with the browser extension using your own session.' },
    network: { title: 'Couldn’t connect.', hint: 'Check your internet connection. If it works, the problem may be on the site’s side; try again later.' },
    'pieces-refused': { title: 'The site didn’t give all of this video.', hint: 'Try again later; the download goes on where it stopped. If that doesn’t help, paste the link again and choose another quality, or use the browser extension.' },
    live: { title: 'This live stream can’t be downloaded right now.', hint: 'Try downloading the recording once the stream has ended.' },
    'disk-full': { title: 'The disk is full.', hint: 'Free up some space or choose another folder in Settings.' },
    permission: { title: 'Can’t save to this folder.', hint: 'If the file is open in another program, close it there and try again. Otherwise choose another download folder in Settings.' },
    'engine-missing': { title: 'The download engine isn’t ready.', hint: 'Try updating it under Settings › Engine.' },
    'invalid-url': { title: 'That doesn’t look like a link.', hint: 'Paste an address that starts with https://.' },
    'link-expired': { title: 'This link no longer works.', hint: 'Some sites make links that work only for a short time or only while you are signed in. Open the page you got it from in your browser and start the download from there.' },
    'browser-check': { title: 'The site wants to check your browser first.', hint: 'Open the page in your browser, pass the “I’m not a robot” check and start the download from there. Yakala can’t pass that check.' },
    'not-a-file': { title: 'This link gave a web page instead of the file.', hint: 'The link may have expired, or the site may want you to sign in. Open the page in your browser and try downloading it from there.' },
    paused: { title: 'Paused.', hint: '' },
    canceled: { title: 'Canceled.', hint: '' },
    unknown: { title: 'Something unexpected went wrong.', hint: 'Try again; if it keeps happening, look at the Details.' }
  },

  details: {
    title: 'Error details',
    code: 'Code',
    message: 'Technical message',
    log: 'Details',
    noDetail: 'No further details.',
    copyAll: 'Copy all'
  },

  confirm: {
    deleteTitle: (n) => (n === 1 ? 'Delete the file too?' : `Delete ${num(n)} files too?`),
    deleteText: (name) => `“${name}” will be moved to the Recycle Bin and removed from the list.`,
    deleteTextMany: (n) => `${num(n)} files will be moved to the Recycle Bin and removed from the list.`,
    deleteConfirm: 'Delete',
    removeActiveTitle: (n) => (n === 1 ? 'Cancel this download?' : `Cancel ${num(n)} downloads?`),
    removeActiveText: 'Running downloads will be stopped and removed from the list. Partial data is deleted.',
    removeActiveConfirm: 'Cancel and remove'
  },

  settings: {
    title: 'Settings',
    saved: 'Saved',
    sections: {
      general: 'General',
      connections: 'Connections',
      downloads: 'Downloads',
      subtitles: 'Subtitles',
      files: 'Files',
      app: 'App',
      engine: 'Engine',
      about: 'About'
    },
    general: {
      language: 'Language',
      languageHint: 'The language of the interface.',
      theme: 'Theme',
      themeHint: 'System follows the Windows light/dark setting.',
      themeSystem: 'System',
      themeDark: 'Dark',
      themeLight: 'Light',
      folder: 'Download folder',
      folderHint: 'New downloads are saved here.',
      folderNotSet: 'Not chosen yet',
      openFolder: 'Open folder',
      defaultQuality: 'Default quality',
      defaultQualityHint: 'Preselected in the download window and used by the browser’s Download button.',
      qualities: {
        ask: 'Ask every time',
        best: 'Best quality (original)',
        'compat-best': 'Most compatible (H.264 · AAC · MP4)',
        h2160: '4K (2160p)',
        h1440: '1440p',
        h1080: '1080p',
        h720: '720p',
        h480: '480p',
        audio: 'Audio only (original)',
        'audio-mp3': 'MP3 (converted)'
      },
      container: 'Container',
      containerAuto: 'Automatic',
      containerHints: {
        auto: 'Best quality. Saved as MP4 when the codecs allow it, otherwise MKV. Never re-encoded.',
        mp4: 'Prefers streams that fit MP4 (H.264, H.265 or AV1 + AAC); never re-encoded. For files that open everywhere, the safest choice is the “Most compatible” default quality.',
        mkv: 'Always MKV. Holds every codec; players like VLC open it fine. For phones, TVs, messaging apps and editing programs, MP4 (H.264 · AAC) is the safer choice.'
      }
    },
    connections: {
      extension: 'Browser extension',
      extensionHint: 'Puts a Download button next to videos in your browser.',
      extensionConnected: (browser) => (browser ? `Connected: ${browser}` : 'Connected'),
      extensionInstall: 'Install the extension',
      ai: 'AI apps',
      aiChecking: 'Checking…',
      aiHint: 'Your AI apps can download videos with Yakala: just say “download this video”.',
      aiNone: 'No AI app that connects with one click was found on this computer. You can connect yours by hand with the settings below.',
      aiUnavailable: 'Only available in the installed version.',
      aiApps: {
        'claude-code': 'Claude Code',
        'claude-desktop': 'Claude Desktop',
        codex: 'ChatGPT & Codex',
        cursor: 'Cursor',
        vscode: 'VS Code (GitHub Copilot)',
        gemini: 'Gemini CLI',
        'copilot-cli': 'GitHub Copilot CLI',
        lmstudio: 'LM Studio',
        windsurf: 'Windsurf / Devin'
      },
      aiStates: {
        connected: 'Connected',
        restart: 'Connected · restart the app',
        'not-connected': 'Not connected',
        'other-install': 'Connected to another Yakala install',
        unreadable: 'Its settings file couldn’t be read',
        'no-cli': 'Its program wasn’t found'
      },
      aiIncomplete: 'Incomplete · reconnect',
      aiAfter: {
        'claude-code': 'Claude Code sessions you open from now on can use Yakala; open sessions see it after a restart.',
        'claude-desktop': 'Yakala’s tools are ready the next time you open Claude.',
        codex: 'Restart the ChatGPT app or Codex and Yakala shows up; in the Codex CLI, start a new session.',
        cursor: 'If Cursor is open, close and reopen it; Yakala shows up in the MCP section of its settings.',
        vscode: 'It starts with your next message in Copilot chat; VS Code may ask you to trust it once.',
        gemini: 'Start a new Gemini CLI session, or type /mcp reload in an open one.',
        'copilot-cli': 'Start a new Copilot CLI session.',
        lmstudio: 'LM Studio loads the setting by itself and asks before it uses Yakala’s tools.',
        windsurf: 'Refresh the app’s MCP list, or reopen the app.'
      },
      aiNoCli: 'Claude Code’s program wasn’t found. If it is installed, you can copy the command and run it in a terminal.',
      aiUnreadable: 'Its settings file couldn’t be read, so Yakala leaves it alone. You can use the manual setup below.',
      aiConnect: 'Connect',
      aiReconnect: 'Reconnect',
      aiConnecting: 'Connecting…',
      aiDisconnect: 'Remove connection',
      aiDisconnecting: 'Removing…',
      aiCopy: 'Copy command',
      aiManualButton: 'Set up by hand',
      aiReplaces: 'The command removes the old connection first, then connects this install.',
      aiConnected: (app) => `${app} connected`,
      aiDisconnected: (app) => `${app} connection removed`,
      aiConnectFailed: (app) => `Couldn’t connect ${app}`,
      aiDisconnectFailed: (app) => `Couldn’t remove the ${app} connection`,
      aiFailures: {
        unavailable: 'Only available in the installed version.',
        'not-found': 'The app is no longer on this computer.',
        'no-cli': 'Claude Code wasn’t found on this computer.',
        'unsafe-path': 'A special character in a folder name keeps the app’s program from running from here. You can copy the command and run it in a terminal.',
        'start-failed': 'The app’s program couldn’t be started.',
        timeout: 'The app’s program didn’t answer in time.',
        'cli-failed': 'The app’s program reported an error.',
        'not-applied': 'The program said it was done, but the registration didn’t change.',
        unreadable: 'Its settings file couldn’t be read or safely changed; nothing was written. You can use the manual setup.',
        'write-failed': 'Its settings file couldn’t be saved.',
        'app-running': 'While Claude is open it rewrites its settings itself. Quit Claude completely from its tray icon first, then try again.',
        'foreign-entry': 'This entry belongs to another Yakala install.'
      },
      aiForeign: 'This entry starts another Yakala install. Remove it anyway?',
      aiForeignConfirm: 'Remove anyway',
      aiForeignCancel: 'Cancel',
      manual: {
        title: 'An app that isn’t listed',
        intro: 'Any AI app that can start programs on this computer connects with these settings: add them to the app’s MCP settings, then restart the app.',
        json: 'MCP setting (JSON)',
        toml: 'ChatGPT desktop and Codex (config.toml)',
        fields: 'Field by field',
        command: 'Command',
        argument: 'Argument',
        env: 'Environment variable',
        copy: 'Copy',
        others: 'Other apps',
        apps: [
          'JetBrains AI Assistant: paste the JSON in Settings › Tools › AI Assistant › Model Context Protocol (MCP), or take it from Claude Desktop with “Import from Claude”.',
          'Visual Studio: in %USERPROFILE%\\.mcp.json write "servers" instead of "mcpServers" and add "type": "stdio" to the entry.',
          'Cline: add the entry from the JSON to the file that MCP Servers › Configure › Configure MCP Servers opens.',
          'Antigravity: add the JSON to %USERPROFILE%\\.gemini\\config\\mcp_config.json.',
          'Qwen Code: add the JSON to %USERPROFILE%\\.qwen\\settings.json.',
          'opencode and Kilo: the shape differs; the command and the argument go in one list ("command": [command, argument]), and the environment variable goes in "environment".',
          'Warp: paste the JSON in Settings › Agents › MCP servers › + Add.',
          'AnythingLLM: add the JSON to %APPDATA%\\anythingllm-desktop\\storage\\plugins\\anythingllm_mcp_servers.json, then refresh the Agent Skills page.'
        ],
        web: 'ChatGPT and Gemini on the web and the Microsoft Copilot app can’t start programs on this computer; the ChatGPT desktop app can, through its Codex settings.'
      },
      apiPort: 'Extension port',
      apiPortHint: 'The browser extension reaches Yakala through this local port.'
    },
    downloads: {
      concurrent: 'Simultaneous downloads',
      concurrentHint: 'How many downloads run at the same time.',
      connections: 'Connections',
      connectionsHint: 'Parallel connections for files and HLS/DASH fragments. 8 is ideal most of the time.',
      speedLimit: 'Speed limit',
      speedLimitHint: 'Slow downloads down if you share your connection.',
      unlimited: 'Unlimited',
      custom: 'Custom',
      customUnit: 'MB/s',
      customAria: 'Custom speed limit (MB/s)',
      proxy: 'Proxy',
      proxyHint: 'Leave empty unless you need it. An http, https, socks4 or socks5 address.',
      proxyPlaceholder: 'http://127.0.0.1:8080',
      proxyInvalid: 'Not a valid proxy address. Example: socks5://127.0.0.1:1080'
    },
    subtitles: {
      enabled: 'Download subtitles',
      enabledHint: 'Subtitles in the selected languages are downloaded when available.',
      langs: 'Languages',
      langsHint: 'These languages are pre-selected in the download window.',
      embed: 'Embed in video',
      embedHint: 'Subtitles go inside the video file (lossless). When off, they’re saved as .srt next to it.',
      auto: 'Automatic captions',
      autoHint: 'Use auto-generated captions when there are no hand-made subtitles.',
      addLang: 'Add a language code (e.g. pt-BR)'
    },
    files: {
      embedThumbnail: 'Embed cover image',
      embedThumbnailHint: 'The video’s thumbnail is stored inside audio files and MKV videos. MP4 videos don’t get it: there, video editors can show it as an extra video track.',
      embedMetadata: 'Add metadata',
      embedMetadataHint: 'Title, channel, date and description are written into the file.',
      embedChapters: 'Add chapters',
      embedChaptersHint: 'Chapter markers of the video are kept.',
      playlistSubfolder: 'Folder for playlists',
      playlistSubfolderHint: 'Playlist videos are saved into a folder named after the playlist.'
    },
    app: {
      clipboardWatch: 'Watch the clipboard',
      clipboardWatchHint: 'When you copy a video link, Yakala shows a small suggestion.',
      notify: 'Notifications',
      notifyHint: 'Show a Windows notification when a download finishes.',
      closeToTray: 'Minimize to tray on close',
      closeToTrayHint: 'Downloads keep running in the background when you close the window.',
      launchAtStartup: 'Start with Windows',
      launchAtStartupHint: 'Yakala waits in the tray when your computer starts.'
    },
    engine: {
      title: 'Download engine',
      states: {
        checking: 'Checking',
        installing: 'Installing',
        updating: 'Updating',
        ready: 'Ready',
        error: 'Needs attention'
      },
      components: {
        'yt-dlp': 'Site support and downloading',
        ffmpeg: 'Lossless merging',
        ffprobe: 'Media info',
        deno: 'JavaScript for YouTube'
      },
      sources: { bundled: 'Bundled', downloaded: 'Downloaded', system: 'Installed on system' },
      missing: 'Missing',
      nodeFallback: (source) => (source === 'electron' ? 'Fallback: Yakala’s built-in Node' : 'Fallback: system Node'),
      updateNow: 'Update now',
      updating: 'Updating…',
      lastCheck: (rel) => `Last checked ${rel}`,
      neverChecked: 'Not checked yet',
      lastCheckFailed: (rel) => `The last check failed; it will try again (${rel})`,
      autoUpdate: 'Update automatically',
      autoUpdateHint: 'Sites change often; keeping yt-dlp current keeps downloads working.',
      channel: 'Update channel',
      channelHint: 'Nightly brings the newest fixes right away and can occasionally break.',
      stable: 'Stable',
      nightly: 'Nightly'
    },
    about: {
      version: (v) => `Version ${v}`,
      tagline: 'Download anything from the web: files fast, videos in their original quality.',
      credits: 'Thanks',
      creditsText: 'Yakala is powered by these wonderful open-source projects:',
      creditItems: {
        ytdlp: 'Site support and downloading',
        ffmpeg: 'Lossless merging',
        deno: 'JavaScript runtime',
        electron: 'Desktop shell'
      },
      license: 'License',
      licenseText:
        'Yakala is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed WITHOUT ANY WARRANTY; see the license text for details.',
      licenseFile: 'License text',
      thirdPartyLicenses: 'Third-party licenses',
      sourceCode: 'Source code',
      licensesMissing: 'The license files were not found',
      privacy: 'Privacy',
      privacyText:
        'Your browser session (cookies) is used only for the download you asked for and is never kept: Yakala doesn’t save it or write it to the log. While the page is read and the video downloads, it sits in a temporary file that is deleted as soon as that step ends. So the download can start at once, the video details read from the page (title, qualities, download links) stay in the temporary folder for up to an hour while Yakala is open; the file that holds them has no cookies. All these files are deleted when Yakala closes or while Windows shuts down. If Yakala couldn’t do that, say because Windows ended it without waiting or the power went out, it deletes them the next time it starts.',
      shortcuts: 'Keyboard shortcuts'
    }
  },

  update: updateEn,

  shortcuts: {
    paste: 'Paste a link and catch it',
    settings: 'Settings',
    search: 'Search the list',
    selectAll: 'Select all',
    pauseResume: 'Pause / resume',
    remove: 'Remove from list',
    open: 'Open file',
    menu: 'Actions menu',
    escape: 'Clear selection / close'
  },

  extension: {
    title: 'Browser extension',
    heroTitle: 'A “Download” button next to videos',
    heroText: 'With the extension installed, a subtle Download button appears next to the videos you watch; drag it anywhere you like. One click sends them to Yakala in their original quality.',
    notConnected: 'Not connected yet',
    waiting: 'Waiting for the extension…',
    connected: 'Extension connected',
    connectedDetail: (parts) => parts,
    lastSeen: (rel) => `seen ${rel}`,
    stepLabel: (n) => `Step ${n}`,
    step1: 'Open the extensions page',
    step1Text:
      'Click the browser you use. Yakala opens it in a new window and copies the address of its extensions page. In the new window, click the address bar, paste with Ctrl+V and press Enter.',
    noBrowsers: 'No browser found. Open your browser’s extensions page yourself: in Chrome and most browsers built on it, typing chrome://extensions into the address bar does it.',
    defaultBrowser: 'Default',
    pasteTitle: (browser) => `${browser} is opening in a new window`,
    pasteSteps: 'Click the address bar, paste with “Ctrl+V” and press “Enter”. The extensions page opens.',
    typeTitle: (browser) => `Address for ${browser}`,
    typeStepsOpen: 'Type this address into the address bar, or copy it with “Copy address” and paste it, then press “Enter”.',
    typeStepsManual: 'Open your browser yourself, type or paste this address into the address bar and press “Enter”.',
    pasteWhy: 'Browsers don’t let other programs open this page, so the address has to be pasted by you.',
    copyAddress: 'Copy address',
    step2: 'Turn on “Developer mode”',
    step2Text: 'Top right in Chrome and Brave; at the bottom of the left menu in Edge. It lets you load an extension from your computer.',
    step2TextRight: 'Top right of the extensions page. It lets you load an extension from your computer.',
    step2TextEdge: 'At the bottom of the left menu. It lets you load an extension from your computer.',
    developerMode: 'Developer mode',
    step3: (button) => `Choose the folder below with “${button}”`,
    step3Text: (button) =>
      `First press “Copy path” below. Then press “${button}” in your browser, paste into the “Folder” box at the bottom of the window that opens (Ctrl+V) and press “Select Folder”.`,
    step3Drag: 'Or press “Show folder” and drag the selected “extension” folder onto the extensions page.',
    // Edge's English button is also "Load unpacked": the guide only shows these notes when the two
    // labels differ, so in English it never does.
    step3EdgeNote: 'In Edge, “Load unpacked” is called “Load unpacked”.',
    step3ChromeNote: 'In Chrome and Brave, “Load unpacked” is called “Load unpacked”.',
    loadUnpacked: 'Load unpacked',
    loadUnpackedEdge: 'Load unpacked',
    showFolder: 'Show folder',
    copyPath: 'Copy path',
    successTitle: 'Great! The extension is connected.',
    successText: 'Hover a video in your browser and you’ll see the Download button.',
    backToDownloads: 'Back to downloads',
    anotherBrowser: 'Set up another browser',
    privacy:
      'The extension only talks to Yakala for downloads you start, and to keep itself up to date. Your session (cookies) is used only for that download and never kept; the temporary file it sits in while the page is read and the video downloads is deleted as soon as that step ends. After something like a power cut, Yakala deletes that file the next time it starts.',
    openFailed: 'Couldn’t open the browser. Open it yourself and paste the address into its address bar.',
    step3LabelNote: 'The button may be named a little differently in this browser: it is the “Load …” button that appears at the top once “Developer mode” is on.',
    yandexNote:
      'Yandex Browser turns off extensions that do not come from the Chrome Web Store or Opera add-ons every time it restarts. You would then have to switch the extension back on on its extensions page; if you don’t want that, use another browser such as Chrome, Edge or Opera.',
    firefox: {
      comingTitle: 'The Firefox version is coming soon',
      comingText: (browsers) => `The Yakala extension for ${browsers} is on its way. Until then, use a browser such as Chrome, Edge, Brave or Opera.`,
      step1: (browser) => `Add the extension to ${browser}`,
      step1Text: (browser) => `Click ${browser} below. Yakala opens the extension file in ${browser}.`,
      openingTitle: (browser) => `${browser} is opening`,
      openingText: (browser) =>
        `${browser} asks whether to add the extension. If it doesn’t, press “Show file” and drag the selected file onto a ${browser} window.`,
      failedText: (browser) => `${browser} could not be opened. Press “Show file” and drag the selected file onto a ${browser} window.`,
      showFile: 'Show file',
      step2: (browser) => `Click “Add” in ${browser}`,
      step2Text: (browser) =>
        `${browser} shows which permissions Yakala asks for and whether to add the extension. You can also let it run in private windows and pin its button to the toolbar.`,
      step3: 'Confirm the connection',
      step3Text: (browser) =>
        `Click the Yakala icon in ${browser}’s toolbar and press “Connect”. The extension shows a short code, and Yakala shows the same code and asks you to confirm. If the codes match, press “Connect”.`
    },
    pairing: {
      title: (browser) => (browser ? `The Yakala extension in ${browser} wants to connect` : 'A browser’s Yakala extension wants to connect'),
      codeLabel: 'Code in the browser:',
      text: 'If this code is the one the Yakala extension shows in your browser, press “Connect”. If you didn’t start this, or the codes differ, press “Deny”.',
      allow: 'Connect',
      deny: 'Deny',
      expiresIn: (time) => `Expires in ${time}`,
      connected: (browser) => `${browser} connected`,
      denied: 'Connection request denied',
      expired: 'The connection request expired',
      failed: 'The connection request could not be answered'
    },
    paired: {
      title: 'Paired browsers',
      hint: 'Browsers such as Firefox connect to Yakala once you approve them. If you remove the connection, the extension in that browser asks for approval again.',
      unpair: 'Remove connection',
      unpaired: (browser) => `${browser} disconnected`,
      unpairFailed: 'Couldn’t remove the connection',
      unknownBrowser: 'Browser extension'
    }
  },

  onboarding: {
    stepOf: (i, n) => `Step ${i} of ${n}`,
    welcomeTitle: 'Welcome to Yakala',
    welcomeText: 'Download anything from the web with one click: files fast, videos in their original quality.',
    features: [
      { title: 'Original quality', text: 'No re-encoding, no loss.' },
      { title: 'One click', text: 'Paste the link; the right quality is already picked.' },
      { title: 'Everywhere', text: 'Hundreds of sites, from YouTube to Instagram.' }
    ],
    folderTitle: 'Where should downloads go?',
    folderText: 'You can change this anytime in Settings.',
    useTitle: 'What matters more to you?',
    useWatch: 'Highest quality',
    useEdit: 'Works everywhere',
    useWatchHint: 'Original streams, highest resolution. The codec may be AV1 or VP9, which some phones, TVs and programs can’t open.',
    useEditHint: 'H.264 · AAC in MP4: phones, TVs, messaging apps and editing programs such as DaVinci Resolve open it without converting. On YouTube usually up to 1080p.',
    extTitle: 'Install the browser extension',
    extText: 'The extension puts a Download button next to videos. Setup takes a minute.',
    install: 'Install the extension',
    later: 'Skip for now',
    doneTitle: 'You’re all set!',
    doneText: 'Copy a video link and press Ctrl+V in Yakala. We’ll take care of the rest.',
    start: 'Let’s go',
    finish: 'Start catching'
  },

  crash: {
    title: 'Something went wrong',
    text: 'The interface hit an unexpected error. Your downloads keep running in the background.',
    reload: 'Reload the interface'
  }
}
