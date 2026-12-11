/** Indonesian UI copy. Must mirror tr.ts exactly (checked by the Dict type and by tests). */
import type { Dict } from './tr'
import { updateId } from './update.id'

/** Counts with thousands separators as Indonesian writes them: 2.000 item. Indonesian has no plural forms. */
const num = (n: number): string => n.toLocaleString('id-ID')

export const id: Dict = {
  langName: 'Bahasa Indonesia',

  common: {
    cancel: 'Batal',
    close: 'Tutup',
    change: 'Ubah',
    open: 'Buka',
    retry: 'Coba lagi',
    details: 'Detail',
    copy: 'Salin',
    copied: 'Disalin',
    back: 'Kembali',
    next: 'Lanjutkan',
    done: 'Selesai',
    remove: 'Hapus',
    delete: 'Hapus',
    keep: 'Biarkan',
    saved: 'Tersimpan',
    unknown: 'Tak diketahui',
    loading: 'Memuat…',
    reload: 'Muat ulang'
  },

  titlebar: {
    toggleTheme: 'Ganti tema',
    shortcuts: 'Pintasan keyboard',
    collapse: 'Ciutkan bilah samping',
    expand: 'Luaskan bilah samping'
  },

  nav: {
    section: 'Unduhan',
    types: 'Jenis',
    all: 'Semua',
    active: 'Berjalan',
    completed: 'Selesai',
    problems: 'Bermasalah',
    video: 'Video',
    audio: 'Audio',
    file: 'File',
    settings: 'Pengaturan',
    extension: 'Ekstensi browser',
    downloads: 'Unduhan'
  },

  sidebar: {
    extConnected: 'Ekstensi terhubung',
    extInstall: 'Instal ekstensi',
    extInstallHint: 'Menambahkan tombol “Unduh” ke video',
    activeSummary: (n, speed) => `${num(n)} unduhan · ${speed}`,
    activeCount: (n) => `${num(n)} unduhan berjalan`,
    queuedSummary: (n) => `${num(n)} unduhan dalam antrean`,
    engine: {
      ready: 'siap',
      upToDate: 'terbaru',
      checking: 'memeriksa…',
      installing: 'menginstal…',
      updating: 'memperbarui…',
      error: 'perlu perhatian'
    }
  },

  paste: {
    placeholder: 'Tempel link…',
    aria: 'Link video',
    button: 'Tangkap',
    buttonTip: 'Periksa link dan tampilkan pilihan kualitas',
    helper: 'Berfungsi di YouTube, Instagram, TikTok, X, dan ratusan situs lain · Kualitas asli, lossless',
    invalid: 'Sepertinya itu bukan link. Tempel alamat yang diawali https://.',
    clipboardEmpty: 'Tidak ada link di papan klip. Salin link terlebih dahulu.',
    pasteHint: 'tempel'
  },

  toolbar: {
    search: 'Cari…',
    searchAria: 'Cari unduhan',
    sort: 'Urutkan',
    sortNewest: 'Terbaru',
    sortName: 'Menurut nama',
    sortSize: 'Menurut ukuran',
    pauseAll: 'Jeda semua',
    resumeAll: 'Lanjutkan semua',
    clearFinished: 'Bersihkan yang selesai',
    selected: (n) => `${num(n)} dipilih`,
    clearSelection: 'Batalkan pilihan',
    pause: 'Jeda',
    resume: 'Lanjutkan',
    retry: 'Coba lagi',
    remove: 'Hapus dari daftar',
    count: (n) => `${num(n)} item`
  },

  row: {
    probing: 'Mengambil info…',
    queued: 'Mengantre',
    queuedPos: (n) => `Antrean ke-${n}`,
    downloading: 'Mengunduh',
    video: (i, n) => `Mengunduh video (${i}/${n})`,
    audio: (i, n) => `Mengunduh audio (${i}/${n})`,
    merging: 'Menggabungkan (lossless)…',
    processing: 'Sentuhan akhir…',
    paused: (p) => (p ? `Dijeda · ${p}` : 'Dijeda'),
    completed: 'Selesai',
    canceled: 'Dibatalkan',
    fileMissing: 'File dipindahkan atau dihapus',
    missingPieces: (n) => `Selesai, tetapi ${num(n)} bagian tidak tersedia di situs`,
    missingPiecesTip: (n, ofPart) =>
      (n === 1
        ? 'Situs tidak memberikan bagian video ini. Gambar atau suara mungkin melompat di titik itu. Video mungkin utuh jika Anda mengunduhnya lagi dengan kualitas lain.'
        : 'Situs tidak memberikan bagian-bagian video ini. Gambar atau suara mungkin melompat di titik-titik itu. Video mungkin utuh jika Anda mengunduhnya lagi dengan kualitas lain.') +
      (ofPart ? ' Bagian yang hilang juga mungkin berada di luar potongan yang Anda unduh.' : ''),
    remaining: (eta) => `${eta} lagi`,
    connections: (n) => `${num(n)} koneksi`,
    starting: 'Memulai…',
    restarted: 'Tidak cocok dengan file di server, memulai dari awal',
    lossless: 'Lossless',
    losslessTip: 'Video dan audio asli, disimpan tanpa dikompres ulang.',
    converted: 'Dikonversi',
    convertedDone: 'Dikonversi',
    clipTip: 'Hanya bagian ini dari video.',
    convertedTip: 'Audio dikonversi ke MP3 (kualitasnya sedikit turun); semua pilihan lain asli.',
    pause: 'Jeda',
    resume: 'Lanjutkan',
    cancel: 'Batalkan',
    open: 'Buka',
    openFile: 'Buka file',
    showInFolder: 'Tampilkan di folder',
    copyLink: 'Salin link',
    retry: 'Coba lagi',
    redownload: 'Unduh lagi',
    removeFromList: 'Hapus dari daftar',
    deleteWithFile: 'Hapus beserta file',
    details: 'Detail',
    more: 'Tindakan lainnya',
    listAria: 'Unduhan',
    many: (n) => `${num(n)} item`,
    more_n: (n) => `+${num(n)} lagi`
  },

  empty: {
    title: 'Belum ada unduhan',
    subtitle: 'Menangkap video pertama Anda cukup dengan tiga langkah:',
    steps: [
      { title: 'Salin link-nya', text: 'Dari bilah alamat browser Anda' },
      { title: 'Tempel di Yakala', text: 'Ctrl+V atau seret dan lepas' },
      { title: 'Pilih kualitas', text: 'Yang paling sesuai sudah dipilihkan' }
    ],
    cta: 'Instal ekstensi browser',
    ctaHint: 'Ekstensi ini menempatkan tombol Unduh di samping video.',
    filtered: {
      active: 'Tidak ada yang sedang diunduh.',
      completed: 'Belum ada unduhan yang selesai.',
      problems: 'Tidak ada masalah. Semuanya lancar!',
      video: 'Belum ada video yang diunduh.',
      audio: 'Belum ada audio yang diunduh.',
      file: 'Belum ada file yang diunduh.'
    },
    search: (q) => `Tidak ada hasil untuk “${q}”`,
    searchHint: 'Coba kata lain atau ubah filternya.',
    showAll: 'Tampilkan semua'
  },

  toast: {
    started: 'Unduhan dimulai',
    startedMany: (n) => `${num(n)} unduhan masuk antrean`,
    startedHint: 'Anda bisa memantaunya di daftar.',
    completed: 'Unduhan selesai',
    completedMissing: (n) => `Sudah diunduh, tetapi ${num(n)} bagian hilang`,
    completedSomeMissing: (n) => `Sudah diunduh, tetapi ${num(n)} di antaranya kehilangan bagian`,
    clipboard: 'Ada link video di papan klip',
    download: 'Unduh',
    removed: (n) => (n === 1 ? 'Dihapus dari daftar' : `${num(n)} item dihapus dari daftar`),
    removedHint: 'File tetap ada di disk.',
    deleted: (n) => (n === 1 ? 'File dipindahkan ke Keranjang Sampah' : `${num(n)} file dipindahkan ke Keranjang Sampah`),
    cleared: 'Unduhan yang selesai sudah dibersihkan',
    fileMissing: 'File tidak ditemukan',
    fileMissingHint: 'Mungkin sudah dipindahkan atau dihapus.',
    linkCopied: 'Link disalin',
    actionFailed: 'Tidak berhasil',
    engineUpdated: 'Mesin pengunduh diperbarui',
    engineUpdateFailed: 'Gagal memperbarui mesin',
    extensionConnected: 'Ekstensi browser terhubung',
    dismiss: 'Tutup'
  },

  engineBanner: {
    checking: 'Memeriksa mesin pengunduh…',
    installing: (component) => `Menginstal ${component}`,
    updating: (component) => `Memperbarui ${component}`,
    hint: 'Unduhan mungkin harus menunggu sebentar.',
    error: 'Mesin pengunduh belum siap',
    retry: 'Coba lagi'
  },

  drop: {
    title: 'Lepaskan, Yakala akan mengurusnya',
    subtitle: 'Lepaskan link atau teks apa pun yang berisi link.'
  },

  add: {
    titleProbing: 'Mencari video',
    titleVideo: 'Siap diunduh',
    titlePlaylist: 'Playlist',
    titleFile: 'Unduh file',
    titleError: 'Tidak bisa diunduh',
    titleIdle: 'Tambahkan link',
    microcopy: ['Mencari video…', 'Membaca pilihan kualitas…', 'Mencocokkan audio dan video…', 'Hampir selesai…'],
    fetch: 'Ambil info',
    live: 'Siaran langsung',
    quality: 'Kualitas',
    audioOnly: 'Audio saja',
    allFormats: 'Semua format',
    hideFormats: 'Sembunyikan format',
    recommended: 'Disarankan',
    recommendedTip: 'Kualitas tertinggi, stream asli.',
    defaultBadge: 'Default',
    defaultTip: 'Kualitas default Anda dari Pengaturan.',
    compatible: 'Paling kompatibel',
    compatibleTip: 'Video H.264 + audio AAC dalam MP4: ponsel, TV, aplikasi pesan, pemutar, dan program edit video seperti DaVinci Resolve dan Premiere bisa membukanya tanpa konversi. Tidak pernah dikompres ulang.',
    editHint: (label) => `Ponsel, TV, aplikasi pesan, dan program edit video bisa membuka versi ${label} · H.264 · AAC tanpa konversi.`,
    editPick: 'Pilih ini',
    editMakeDefault: 'Jadikan default',
    editDefaultSaved: 'Tersimpan: mulai sekarang, versi paling kompatibel selalu langsung terpilih.',
    fallbackCompat: 'Video ini tidak memiliki versi “Paling kompatibel” (H.264 · AAC · MP4); kualitas terbaik yang dipilih.',
    fallbackOther: (label) => `Kualitas default Anda (${label}) tidak tersedia untuk video ini; kualitas terbaik yang dipilih.`,
    compatibleAudio: 'Diputar di mana saja',
    hdr: 'HDR',
    converted: 'Dikonversi',
    convertedTip: 'Pilihan ini mengonversi audio ke MP3, jadi kualitasnya sedikit turun. Semua pilihan lain asli.',
    losslessNote: 'Setiap pilihan adalah stream asli; tidak ada yang dikompres ulang.',
    sizeUnknown: 'Ukuran tak diketahui',
    subtitles: 'Subtitel',
    embed: 'Sematkan di video',
    autoCaption: 'otomatis',
    destination: 'Simpan ke',
    download: 'Unduh',
    summaryFormat: (format) => `Format ${format}`,
    bestAudioMerged: 'dengan audio terbaik',
    clip: {
      open: 'Unduh sebagian',
      openTip: 'Unduh hanya rentang yang Anda inginkan, misalnya 1:20–⁠1:50.',
      closeTip: 'Mematikan pilihan ini: seluruh video akan diunduh.',
      start: 'Awal',
      end: 'Akhir',
      length: (t: string) => `Durasi: ${t}`,
      chapter: 'Pilih bab',
      noteVideo: 'Agar kualitas tetap terjaga, video mungkin dimulai beberapa detik lebih awal dari waktu yang Anda pilih.',
      noteAudio: 'Suara dimulai tepat pada waktu yang Anda pilih.',
      noteWhole: (size: string) => `Di situs ini, seluruh video${size ? ` (${size})` : ''} mungkin harus diunduh terlebih dahulu; bagian yang Anda pilih kemudian dipotong dari video itu.`,
      badTime: 'Tulis waktu seperti 1:20 atau 1:02:03.',
      badOrder: 'Akhir harus setelah awal.',
      tooLate: (d: string) => `Durasi video ini ${d}.`
    },
    by: (name) => name,
    formats: {
      id: 'ID',
      resolution: 'Resolusi',
      fps: 'FPS',
      codecs: 'Codec',
      size: 'Ukuran',
      protocol: 'Protokol',
      note: 'Catatan',
      audioOnly: 'audio saja',
      videoOnly: 'video saja',
      hint: 'Pilih satu baris untuk mengunduh persis format itu. Format yang hanya berisi video digabungkan dengan audio terbaik.'
    },
    playlist: {
      count: (n) => `${num(n)} video`,
      onlyThis: 'Video ini saja',
      wholeList: (n) => `Seluruh playlist (${num(n)})`,
      selectAll: 'Pilih semua',
      selectNone: 'Batalkan pilihan',
      selectedOf: (a, b) => `${num(a)}/${num(b)} dipilih`,
      partial: (listed, total) => `Playlist ini berisi ${num(total)} video; ${num(listed)} di antaranya tercantum di sini.`,
      unavailable: 'Tidak tersedia',
      preset: 'Kualitas',
      presets: { best: 'Terbaik', compat: 'Paling kompatibel', h1080: '1080p', h720: '720p', audio: 'Audio', mp3: 'MP3' },
      presetMp3Tip: 'MP3 dikonversi; yang lain berkualitas asli.',
      presetBestTip: 'Resolusi tertinggi dengan codec asli (bisa AV1 atau VP9).',
      presetCompatTip: 'H.264 · AAC (MP4): ponsel, TV, aplikasi pesan, pemutar, dan program edit video seperti DaVinci Resolve dan Premiere bisa membukanya tanpa konversi. Video yang tidak memiliki versi ini diunduh dalam kualitas terbaik.',
      downloadN: (n) => `Unduh ${num(n)} video`,
      subfolder: (name) => `Disimpan ke folder “${name}”`
    },
    file: {
      name: 'Nama file',
      size: 'Ukuran',
      accelerated: (n) => `Dipercepat dengan ${n} koneksi`,
      resumable: 'Bisa dilanjutkan',
      notResumable: 'Tidak bisa dilanjutkan',
      notResumableTip: 'Server tidak bisa melanjutkan dari titik terakhir; jika dijeda, unduhan akan dimulai lagi dari awal.',
      invalidChars: 'Nama file tidak boleh berisi karakter berikut: < > : " / \\ | ? *',
      emptyName: 'Ketik nama file.'
    },
    error: {
      tryAgain: 'Coba lagi',
      installExtension: 'Instal ekstensi',
      openInBrowser: 'Buka di browser',
      sessionConnected: 'Buka videonya di browser Anda, lalu tekan tombol Unduh di sampingnya. Ekstensi menggunakan sesi Anda dengan aman, hanya untuk unduhan ini.',
      sessionInstall: 'Instal ekstensi browser; saat Anda membuka video di browser dan menekan Unduh, sesi Anda digunakan dengan aman, hanya untuk unduhan ini.',
      setProxy: 'Atur proxy',
      engineSettings: 'Pengaturan mesin',
      folderSettings: 'Ganti folder'
    }
  },

  errors: {
    'blocked-type': { title: 'Koneksi AI tidak menyimpan jenis file ini.', hint: 'Lewat aplikasi AI, hanya file video, audio, gambar, dan subtitel yang diunduh. Jika Anda memerlukan file ini, tempel sendiri link-nya di Yakala.' },
    unsupported: { title: 'Tidak ada video yang bisa diunduh di halaman ini.', hint: 'Pastikan link-nya mengarah langsung ke video, atau coba halaman itu dengan ekstensi browser.' },
    drm: { title: 'Video ini dilindungi DRM dan tidak bisa diunduh.', hint: 'Layanan seperti Netflix, Disney+, dan Spotify mengenkripsi kontennya. Yakala tidak pernah membobol perlindungan itu.' },
    'no-parts': { title: 'Video ini hanya bisa diunduh secara utuh.', hint: 'Situsnya tidak menyediakan video ini per bagian, dan ukurannya besar. Tempel lagi link-nya, lalu unduh semuanya, atau pilih kualitas yang lebih rendah.' },
    'login-required': { title: 'Video ini mengharuskan Anda login.', hint: 'Unduh dengan ekstensi browser: ekstensi menggunakan sesi browser Anda dengan aman, hanya untuk unduhan ini.' },
    private: { title: 'Video ini privat atau sudah dihapus.', hint: 'Hanya orang yang diizinkan pemiliknya yang bisa menontonnya. Jika Anda memiliki akses, unduh dengan ekstensi browser.' },
    'age-restricted': { title: 'Video ini dibatasi usia.', hint: 'Login di browser Anda, lalu unduh dengan ekstensi; sesi Anda akan mengonfirmasi usia Anda.' },
    'geo-blocked': { title: 'Video ini tidak tersedia di negara Anda.', hint: 'Anda bisa mengatur proxy di Pengaturan › Unduhan.' },
    'not-found': { title: 'Video tidak ditemukan.', hint: 'Mungkin sudah dihapus, atau link-nya salah.' },
    'rate-limited': { title: 'Situs ini menyatakan sedang menerima terlalu banyak permintaan.', hint: 'Tunggu beberapa menit, lalu coba lagi, atau unduh dengan ekstensi browser menggunakan sesi Anda sendiri.' },
    network: { title: 'Tidak bisa terhubung.', hint: 'Periksa koneksi internet Anda. Jika koneksinya lancar, masalahnya mungkin ada di pihak situs; coba lagi nanti.' },
    'pieces-refused': { title: 'Situs tidak memberikan seluruh video ini.', hint: 'Coba lagi nanti; unduhan akan berlanjut dari titik terakhir. Jika masih tidak berhasil, tempel lagi link-nya dan pilih kualitas lain, atau gunakan ekstensi browser.' },
    live: { title: 'Siaran langsung ini tidak bisa diunduh sekarang.', hint: 'Coba unduh rekamannya setelah siaran selesai.' },
    'disk-full': { title: 'Disk penuh.', hint: 'Kosongkan sebagian ruang atau pilih folder lain di Pengaturan.' },
    permission: { title: 'Tidak bisa menyimpan ke folder ini.', hint: 'Jika file itu sedang terbuka di program lain, tutup file di sana, lalu coba lagi. Jika tidak, pilih folder unduhan lain di Pengaturan.' },
    'engine-missing': { title: 'Mesin pengunduh belum siap.', hint: 'Coba perbarui di Pengaturan › Mesin.' },
    'invalid-url': { title: 'Sepertinya itu bukan link.', hint: 'Tempel alamat yang diawali https://.' },
    'link-expired': { title: 'Link ini sudah tidak berlaku.', hint: 'Beberapa situs membuat link yang hanya berlaku sebentar atau hanya selama Anda login. Buka halaman tempat Anda mendapatkannya di browser, lalu mulai unduhan dari sana.' },
    'browser-check': { title: 'Situs ini ingin memeriksa browser Anda terlebih dahulu.', hint: 'Buka halamannya di browser Anda, selesaikan pemeriksaan “Saya bukan robot”, lalu mulai unduhan dari sana. Yakala tidak bisa menyelesaikan pemeriksaan itu.' },
    'not-a-file': { title: 'Link ini memberikan halaman web, bukan file-nya.', hint: 'Link-nya mungkin sudah kedaluwarsa, atau situsnya meminta Anda login. Buka halamannya di browser dan coba unduh dari sana.' },
    paused: { title: 'Dijeda.', hint: '' },
    canceled: { title: 'Dibatalkan.', hint: '' },
    unknown: { title: 'Terjadi kesalahan yang tidak terduga.', hint: 'Coba lagi; jika terus terjadi, lihat bagian Detail.' }
  },

  details: {
    title: 'Detail kesalahan',
    code: 'Kode',
    message: 'Pesan teknis',
    log: 'Detail',
    noDetail: 'Tidak ada detail lain.',
    copyAll: 'Salin semua'
  },

  confirm: {
    deleteTitle: (n) => (n === 1 ? 'Hapus juga file-nya?' : `Hapus juga ${num(n)} file?`),
    deleteText: (name) => `“${name}” akan dipindahkan ke Keranjang Sampah dan dihapus dari daftar.`,
    deleteTextMany: (n) => `${num(n)} file akan dipindahkan ke Keranjang Sampah dan dihapus dari daftar.`,
    deleteConfirm: 'Hapus',
    removeActiveTitle: (n) => (n === 1 ? 'Batalkan unduhan ini?' : `Batalkan ${num(n)} unduhan?`),
    removeActiveText: 'Unduhan yang sedang berjalan akan dihentikan dan dihapus dari daftar. Data yang belum selesai diunduh juga dihapus.',
    removeActiveConfirm: 'Batalkan dan hapus'
  },

  settings: {
    title: 'Pengaturan',
    saved: 'Tersimpan',
    sections: {
      general: 'Umum',
      connections: 'Koneksi',
      downloads: 'Unduhan',
      subtitles: 'Subtitel',
      files: 'File',
      app: 'Aplikasi',
      engine: 'Mesin',
      about: 'Tentang'
    },
    general: {
      language: 'Bahasa',
      languageHint: 'Bahasa antarmuka.',
      theme: 'Tema',
      themeHint: 'Sistem mengikuti pengaturan mode terang/gelap Windows.',
      themeSystem: 'Sistem',
      themeDark: 'Gelap',
      themeLight: 'Terang',
      folder: 'Folder unduhan',
      folderHint: 'Unduhan baru disimpan di sini.',
      folderNotSet: 'Belum dipilih',
      openFolder: 'Buka folder',
      defaultQuality: 'Kualitas default',
      defaultQualityHint: 'Langsung terpilih di jendela unduhan dan digunakan oleh tombol Unduh di browser.',
      qualities: {
        ask: 'Tanyakan setiap kali',
        best: 'Kualitas terbaik (asli)',
        'compat-best': 'Paling kompatibel (H.264 · AAC · MP4)',
        h2160: '4K (2160p)',
        h1440: '1440p',
        h1080: '1080p',
        h720: '720p',
        h480: '480p',
        audio: 'Audio saja (asli)',
        'audio-mp3': 'MP3 (dikonversi)'
      },
      container: 'Kontainer',
      containerAuto: 'Otomatis',
      containerHints: {
        auto: 'Kualitas terbaik. Disimpan sebagai MP4 jika codec-nya memungkinkan, jika tidak sebagai MKV. Tidak pernah dikompres ulang.',
        mp4: 'Mengutamakan stream yang cocok untuk MP4 (H.264, H.265, atau AV1 + AAC); tidak pernah dikompres ulang. Agar file bisa dibuka di mana saja, pilihan paling aman adalah kualitas default “Paling kompatibel”.',
        mkv: 'Selalu MKV. Bisa menampung semua codec; pemutar seperti VLC membukanya tanpa masalah. Untuk ponsel, TV, aplikasi pesan, dan program edit video, MP4 (H.264 · AAC) adalah pilihan yang lebih aman.'
      }
    },
    connections: {
      extension: 'Ekstensi browser',
      extensionHint: 'Menempatkan tombol Unduh di samping video di browser Anda.',
      extensionConnected: (browser) => (browser ? `Terhubung: ${browser}` : 'Terhubung'),
      extensionInstall: 'Instal ekstensi',
      ai: 'Aplikasi AI',
      aiChecking: 'Memeriksa…',
      aiHint: 'Aplikasi AI Anda bisa mengunduh video dengan Yakala: cukup katakan “unduh video ini”.',
      aiNone: 'Tidak ada aplikasi AI di komputer ini yang bisa dihubungkan dengan satu klik. Anda bisa menghubungkan aplikasi Anda secara manual dengan pengaturan di bawah.',
      aiUnavailable: 'Hanya tersedia di versi yang terinstal.',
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
        connected: 'Terhubung',
        restart: 'Terhubung · mulai ulang aplikasinya',
        'not-connected': 'Tidak terhubung',
        'other-install': 'Terhubung ke instalasi Yakala lain',
        unreadable: 'File pengaturannya tidak bisa dibaca',
        'no-cli': 'Programnya tidak ditemukan'
      },
      aiIncomplete: 'Belum lengkap · hubungkan ulang',
      aiAfter: {
        'claude-code': 'Sesi Claude Code yang Anda buka mulai sekarang bisa menggunakan Yakala; sesi yang sedang terbuka baru melihatnya setelah dimulai ulang.',
        'claude-desktop': 'Alat-alat Yakala siap saat Anda membuka Claude lagi.',
        codex: 'Mulai ulang aplikasi ChatGPT atau Codex, lalu Yakala akan muncul; di Codex CLI, mulai sesi baru.',
        cursor: 'Jika Cursor sedang terbuka, tutup lalu buka lagi; Yakala akan muncul di bagian MCP pada pengaturannya.',
        vscode: 'Yakala mulai bekerja pada pesan berikutnya di chat Copilot; VS Code mungkin meminta Anda memercayainya sekali.',
        gemini: 'Mulai sesi Gemini CLI baru, atau ketik /mcp reload di sesi yang sedang terbuka.',
        'copilot-cli': 'Mulai sesi Copilot CLI baru.',
        lmstudio: 'LM Studio memuat pengaturan itu secara otomatis dan bertanya terlebih dahulu sebelum menggunakan alat-alat Yakala.',
        windsurf: 'Muat ulang daftar MCP aplikasinya, atau buka ulang aplikasinya.'
      },
      aiNoCli: 'Program Claude Code tidak ditemukan. Jika sudah terinstal, Anda bisa menyalin perintahnya dan menjalankannya di terminal.',
      aiUnreadable: 'File pengaturannya tidak bisa dibaca, jadi Yakala tidak menyentuhnya. Anda bisa menggunakan penyiapan manual di bawah.',
      aiConnect: 'Hubungkan',
      aiReconnect: 'Hubungkan ulang',
      aiConnecting: 'Menghubungkan…',
      aiDisconnect: 'Hapus koneksi',
      aiDisconnecting: 'Menghapus…',
      aiCopy: 'Salin perintah',
      aiManualButton: 'Atur manual',
      aiReplaces: 'Perintah ini menghapus koneksi lama terlebih dahulu, lalu menghubungkan instalasi ini.',
      aiConnected: (app) => `${app} terhubung`,
      aiDisconnected: (app) => `Koneksi ${app} dihapus`,
      aiConnectFailed: (app) => `Tidak bisa menghubungkan ${app}`,
      aiDisconnectFailed: (app) => `Tidak bisa menghapus koneksi ${app}`,
      aiFailures: {
        unavailable: 'Hanya tersedia di versi yang terinstal.',
        'not-found': 'Aplikasinya sudah tidak ada di komputer ini.',
        'no-cli': 'Claude Code tidak ditemukan di komputer ini.',
        'unsafe-path': 'Ada karakter khusus di nama sebuah folder, jadi program aplikasinya tidak bisa dijalankan dari sini. Anda bisa menyalin perintahnya dan menjalankannya di terminal.',
        'start-failed': 'Program aplikasinya tidak bisa dijalankan.',
        timeout: 'Program aplikasinya tidak merespons tepat waktu.',
        'cli-failed': 'Program aplikasinya melaporkan kesalahan.',
        'not-applied': 'Programnya menyatakan sudah selesai, tetapi pendaftarannya tidak berubah.',
        unreadable: 'File pengaturannya tidak bisa dibaca atau diubah dengan aman; tidak ada yang ditulis. Anda bisa menggunakan penyiapan manual.',
        'write-failed': 'File pengaturannya tidak bisa disimpan.',
        'app-running': 'Selama Claude terbuka, Claude menulis ulang pengaturannya sendiri. Tutup Claude sepenuhnya lewat ikonnya di baki sistem terlebih dahulu, lalu coba lagi.',
        'foreign-entry': 'Entri ini milik instalasi Yakala lain.'
      },
      aiForeign: 'Entri ini menjalankan instalasi Yakala lain. Tetap hapus?',
      aiForeignConfirm: 'Tetap hapus',
      aiForeignCancel: 'Batal',
      manual: {
        title: 'Aplikasi yang tidak ada di daftar',
        intro: 'Aplikasi AI apa pun yang bisa menjalankan program di komputer ini dapat terhubung dengan pengaturan berikut: tambahkan ke pengaturan MCP aplikasi tersebut, lalu mulai ulang aplikasinya.',
        json: 'Pengaturan MCP (JSON)',
        toml: 'ChatGPT desktop dan Codex (config.toml)',
        fields: 'Per kolom',
        command: 'Perintah',
        argument: 'Argumen',
        env: 'Variabel lingkungan',
        copy: 'Salin',
        others: 'Aplikasi lain',
        apps: [
          'JetBrains AI Assistant: tempel JSON di Settings › Tools › AI Assistant › Model Context Protocol (MCP), atau ambil dari Claude Desktop dengan “Import from Claude”.',
          'Visual Studio: di %USERPROFILE%\\.mcp.json, tulis "servers" sebagai pengganti "mcpServers" dan tambahkan "type": "stdio" ke entrinya.',
          'Cline: tambahkan entri dari JSON ke file yang dibuka lewat MCP Servers › Configure › Configure MCP Servers.',
          'Antigravity: tambahkan JSON ke %USERPROFILE%\\.gemini\\config\\mcp_config.json.',
          'Qwen Code: tambahkan JSON ke %USERPROFILE%\\.qwen\\settings.json.',
          'opencode dan Kilo: bentuknya berbeda; perintah dan argumen ada dalam satu daftar ("command": [perintah, argumen]), dan variabel lingkungan ada di "environment".',
          'Warp: tempel JSON di Settings › Agents › MCP servers › + Add.',
          'AnythingLLM: tambahkan JSON ke %APPDATA%\\anythingllm-desktop\\storage\\plugins\\anythingllm_mcp_servers.json, lalu muat ulang halaman Agent Skills.'
        ],
        web: 'ChatGPT dan Gemini versi web serta aplikasi Microsoft Copilot tidak bisa menjalankan program di komputer ini; aplikasi desktop ChatGPT bisa, lewat pengaturan Codex-nya.'
      },
      apiPort: 'Port ekstensi',
      apiPortHint: 'Ekstensi browser menghubungi Yakala lewat port lokal ini.'
    },
    downloads: {
      concurrent: 'Unduhan bersamaan',
      concurrentHint: 'Jumlah unduhan yang berjalan pada waktu yang sama.',
      connections: 'Koneksi',
      connectionsHint: 'Koneksi paralel untuk file dan fragmen HLS/DASH. Biasanya 8 sudah ideal.',
      speedLimit: 'Batas kecepatan',
      speedLimitHint: 'Perlambat unduhan jika Anda berbagi koneksi.',
      unlimited: 'Tanpa batas',
      custom: 'Kustom',
      customUnit: 'MB/dtk',
      customAria: 'Batas kecepatan kustom (MB/dtk)',
      proxy: 'Proxy',
      proxyHint: 'Biarkan kosong jika tidak diperlukan. Alamat http, https, socks4, atau socks5.',
      proxyPlaceholder: 'http://127.0.0.1:8080',
      proxyInvalid: 'Bukan alamat proxy yang valid. Contoh: socks5://127.0.0.1:1080'
    },
    subtitles: {
      enabled: 'Unduh subtitel',
      enabledHint: 'Subtitel dalam bahasa yang dipilih ikut diunduh jika tersedia.',
      langs: 'Bahasa',
      langsHint: 'Bahasa-bahasa ini langsung terpilih di jendela unduhan.',
      embed: 'Sematkan di video',
      embedHint: 'Subtitel dimasukkan ke dalam file video (lossless). Jika dinonaktifkan, subtitel disimpan sebagai file .srt di sebelahnya.',
      auto: 'Subtitel otomatis',
      autoHint: 'Gunakan subtitel yang dibuat otomatis jika tidak ada subtitel buatan manusia.',
      addLang: 'Tambahkan kode bahasa (mis. pt-BR)'
    },
    files: {
      embedThumbnail: 'Sematkan gambar sampul',
      embedThumbnailHint: 'Thumbnail video disimpan di dalam file audio dan video MKV. Video MP4 tidak mendapatkannya: pada MP4, program edit video bisa menampilkannya sebagai track video tambahan.',
      embedMetadata: 'Tambahkan metadata',
      embedMetadataHint: 'Judul, channel, tanggal, dan deskripsi ditulis ke dalam file.',
      embedChapters: 'Tambahkan bab',
      embedChaptersHint: 'Penanda bab video tetap disimpan.',
      playlistSubfolder: 'Folder untuk playlist',
      playlistSubfolderHint: 'Video dari playlist disimpan ke folder yang diberi nama sesuai playlist itu.'
    },
    app: {
      clipboardWatch: 'Pantau papan klip',
      clipboardWatchHint: 'Saat Anda menyalin link video, Yakala menampilkan saran kecil.',
      notify: 'Notifikasi',
      notifyHint: 'Tampilkan notifikasi Windows saat unduhan selesai.',
      closeToTray: 'Kecilkan ke baki sistem saat ditutup',
      closeToTrayHint: 'Unduhan tetap berjalan di latar belakang saat Anda menutup jendela.',
      launchAtStartup: 'Jalankan bersama Windows',
      launchAtStartupHint: 'Yakala menunggu di baki sistem saat komputer Anda dinyalakan.'
    },
    engine: {
      title: 'Mesin pengunduh',
      states: {
        checking: 'Memeriksa',
        installing: 'Menginstal',
        updating: 'Memperbarui',
        ready: 'Siap',
        error: 'Perlu perhatian'
      },
      components: {
        'yt-dlp': 'Dukungan situs dan pengunduhan',
        ffmpeg: 'Penggabungan lossless',
        ffprobe: 'Info media',
        deno: 'JavaScript untuk YouTube'
      },
      sources: { bundled: 'Bawaan aplikasi', downloaded: 'Diunduh', system: 'Terinstal di sistem' },
      missing: 'Tidak ada',
      nodeFallback: (source) => (source === 'electron' ? 'Cadangan: Node bawaan Yakala' : 'Cadangan: Node sistem'),
      updateNow: 'Perbarui sekarang',
      updating: 'Memperbarui…',
      lastCheck: (rel) => `Terakhir diperiksa ${rel}`,
      neverChecked: 'Belum pernah diperiksa',
      lastCheckFailed: (rel) => `Pemeriksaan terakhir gagal; akan dicoba lagi (${rel})`,
      autoUpdate: 'Perbarui otomatis',
      autoUpdateHint: 'Situs sering berubah; menjaga yt-dlp tetap terbaru membuat unduhan tetap lancar.',
      channel: 'Saluran pembaruan',
      channelHint: 'Nightly langsung membawa perbaikan terbaru dan sesekali bisa bermasalah.',
      stable: 'Stabil',
      nightly: 'Nightly'
    },
    about: {
      version: (v) => `Versi ${v}`,
      tagline: 'Unduh apa pun dari internet: file lebih cepat, video dalam kualitas aslinya.',
      credits: 'Terima kasih',
      creditsText: 'Yakala didukung oleh proyek open source luar biasa berikut:',
      creditItems: {
        ytdlp: 'Dukungan situs dan pengunduhan',
        ffmpeg: 'Penggabungan lossless',
        deno: 'Runtime JavaScript',
        electron: 'Kerangka aplikasi desktop'
      },
      license: 'Lisensi',
      licenseText:
        'Yakala adalah perangkat lunak bebas: Anda boleh mendistribusikan ulang dan/atau mengubahnya berdasarkan ketentuan GNU General Public License sebagaimana diterbitkan oleh Free Software Foundation, baik versi 3 dari Lisensi tersebut maupun (sesuai pilihan Anda) versi apa pun yang lebih baru. Yakala didistribusikan TANPA JAMINAN APA PUN; lihat teks lisensi untuk detailnya.',
      licenseFile: 'Teks lisensi',
      thirdPartyLicenses: 'Lisensi pihak ketiga',
      sourceCode: 'Kode sumber',
      licensesMissing: 'File lisensi tidak ditemukan',
      privacy: 'Privasi',
      privacyText:
        'Sesi browser Anda (cookie) hanya digunakan untuk unduhan yang Anda minta dan tidak pernah disimpan: Yakala tidak menyimpannya dan tidak mencatatnya di log. Selama halaman dibaca dan video diunduh, sesi itu berada di file sementara yang dihapus begitu langkah tersebut selesai. Agar unduhan bisa langsung dimulai, detail video yang dibaca dari halaman (judul, pilihan kualitas, link unduhan) disimpan di folder sementara paling lama satu jam selama Yakala terbuka; file yang menyimpannya tidak berisi cookie. Semua file ini dihapus saat Yakala ditutup atau saat Windows dimatikan. Jika Yakala tidak sempat melakukannya, misalnya karena Windows menutupnya tanpa menunggu atau listrik padam, Yakala akan menghapusnya saat dijalankan berikutnya.',
      shortcuts: 'Pintasan keyboard'
    }
  },

  update: updateId,

  shortcuts: {
    paste: 'Tempel link, lalu tangkap videonya',
    settings: 'Pengaturan',
    search: 'Cari di daftar',
    selectAll: 'Pilih semua',
    pauseResume: 'Jeda / lanjutkan',
    remove: 'Hapus dari daftar',
    open: 'Buka file',
    menu: 'Menu tindakan',
    escape: 'Batalkan pilihan / tutup'
  },

  extension: {
    title: 'Ekstensi browser',
    heroTitle: 'Tombol “Unduh” di samping video',
    heroText: 'Setelah ekstensi terinstal, tombol Unduh yang tidak mengganggu akan muncul di samping video yang Anda tonton; Anda bisa menyeretnya ke mana saja. Dengan sekali klik, video dikirim ke Yakala dalam kualitas aslinya.',
    notConnected: 'Belum terhubung',
    waiting: 'Menunggu ekstensi…',
    connected: 'Ekstensi terhubung',
    connectedDetail: (parts) => parts,
    lastSeen: (rel) => `terakhir aktif ${rel}`,
    stepLabel: (n) => `Langkah ${n}`,
    step1: 'Buka halaman ekstensi',
    step1Text:
      'Klik browser yang Anda gunakan. Yakala akan membukanya di jendela baru dan menyalin alamat halaman ekstensinya. Di jendela baru itu, klik bilah alamat, tempel dengan Ctrl+V, lalu tekan Enter.',
    noBrowsers: 'Browser tidak ditemukan. Buka sendiri halaman ekstensi di browser Anda: di Chrome dan sebagian besar browser yang berbasis Chrome, cukup ketik chrome://extensions di bilah alamat.',
    defaultBrowser: 'Default',
    pasteTitle: (browser) => `${browser} sedang dibuka di jendela baru`,
    pasteSteps: 'Klik bilah alamat, tempel dengan “Ctrl+V”, lalu tekan “Enter”. Halaman ekstensi akan terbuka.',
    typeTitle: (browser) => `Alamat untuk ${browser}`,
    typeStepsOpen: 'Ketik alamat ini di bilah alamat, atau salin dengan “Salin alamat” lalu tempel, kemudian tekan “Enter”.',
    typeStepsManual: 'Buka sendiri browser Anda, ketik atau tempel alamat ini di bilah alamat, lalu tekan “Enter”.',
    pasteWhy: 'Browser tidak mengizinkan program lain membuka halaman ini, jadi Anda harus menempelkan alamatnya sendiri.',
    copyAddress: 'Salin alamat',
    step2: 'Aktifkan “Mode developer”',
    step2Text: 'Di kanan atas di Chrome dan Brave; di Edge, di bagian bawah menu kiri, dengan nama “Mode pengembang”. Dengan ini, Anda bisa memuat ekstensi dari komputer Anda.',
    step2TextRight: 'Di kanan atas halaman ekstensi. Dengan ini, Anda bisa memuat ekstensi dari komputer Anda.',
    step2TextEdge: 'Di bagian paling bawah menu kiri, dengan nama “Mode pengembang”. Dengan ini, Anda bisa memuat ekstensi dari komputer Anda.',
    developerMode: 'Mode developer',
    step3: (button) => `Pilih folder di bawah dengan “${button}”`,
    step3Text: (button) =>
      `Pertama, tekan “Salin jalur” di bawah. Kemudian tekan “${button}” di browser Anda, tempel ke kotak “Folder” di bagian bawah jendela yang terbuka (Ctrl+V), lalu tekan “Pilih Folder”.`,
    step3Drag: 'Atau tekan “Tampilkan folder”, lalu seret folder “extension” yang sudah terpilih ke halaman ekstensi.',
    step3EdgeNote: 'Di Edge, tombol “Muat yang belum dibuka” bernama “Muat paket dibongkar”.',
    step3ChromeNote: 'Di Chrome dan Brave, tombol “Muat paket dibongkar” bernama “Muat yang belum dibuka”.',
    loadUnpacked: 'Muat yang belum dibuka',
    loadUnpackedEdge: 'Muat paket dibongkar',
    showFolder: 'Tampilkan folder',
    copyPath: 'Salin jalur',
    successTitle: 'Berhasil! Ekstensi sudah terhubung.',
    successText: 'Arahkan kursor ke video di browser Anda, dan tombol Unduh akan muncul.',
    backToDownloads: 'Kembali ke unduhan',
    anotherBrowser: 'Siapkan di browser lain',
    privacy:
      'Ekstensi hanya berkomunikasi dengan Yakala untuk unduhan yang Anda mulai, dan untuk memperbarui dirinya. Sesi Anda (cookie) hanya digunakan untuk unduhan itu dan tidak pernah disimpan; file sementara tempat sesi itu berada selama halaman dibaca dan video diunduh akan dihapus begitu langkah itu selesai. Setelah kejadian seperti listrik padam, Yakala menghapus file itu saat dijalankan berikutnya.',
    openFailed: 'Browser tidak bisa dibuka. Buka sendiri, lalu tempel alamatnya di bilah alamat.',
    step3LabelNote: 'Nama tombolnya mungkin sedikit berbeda di browser ini. Carilah tombol “Muat …” yang muncul di bagian atas setelah “Mode developer” diaktifkan.',
    yandexNote:
      'Yandex Browser menonaktifkan ekstensi yang tidak berasal dari Chrome Web Store atau add-on Opera setiap kali browser dimulai ulang. Anda kemudian harus mengaktifkan ekstensinya lagi di halaman ekstensi; jika tidak ingin begitu, gunakan browser lain seperti Chrome, Edge, atau Opera.',
    firefox: {
      comingTitle: 'Versi Firefox segera hadir',
      comingText: (browsers) => `Ekstensi Yakala untuk ${browsers} sedang disiapkan. Sementara itu, gunakan browser seperti Chrome, Edge, Brave, atau Opera.`,
      step1: (browser) => `Tambahkan ekstensi ke ${browser}`,
      step1Text: (browser) => `Klik ${browser} di bawah. Yakala akan membuka file ekstensinya di ${browser}.`,
      openingTitle: (browser) => `${browser} sedang dibuka`,
      openingText: (browser) =>
        `${browser} akan bertanya apakah Anda ingin menambahkan ekstensi ini. Jika tidak ada pertanyaan, tekan “Tampilkan file”, lalu seret file yang sudah terpilih ke jendela ${browser}.`,
      failedText: (browser) => `${browser} tidak bisa dibuka. Tekan “Tampilkan file”, lalu seret file yang sudah terpilih ke jendela ${browser}.`,
      showFile: 'Tampilkan file',
      step2: (browser) => `Klik “Tambahkan” di ${browser}`,
      step2Text: (browser) =>
        `${browser} menampilkan izin apa saja yang diminta Yakala dan bertanya apakah Anda ingin menambahkan ekstensi ini. Anda juga bisa mengizinkannya berjalan di jendela pribadi dan menyematkan tombolnya ke toolbar.`,
      step3: 'Konfirmasi koneksinya',
      step3Text: (browser) =>
        `Klik ikon Yakala di toolbar ${browser}, lalu tekan “Hubungkan”. Ekstensi akan menampilkan kode pendek, dan Yakala menampilkan kode yang sama serta meminta konfirmasi Anda. Jika kodenya sama, tekan “Hubungkan”.`
    },
    pairing: {
      title: (browser) => (browser ? `Ekstensi Yakala di ${browser} ingin terhubung` : 'Ekstensi Yakala di sebuah browser ingin terhubung'),
      codeLabel: 'Kode di browser:',
      text: 'Jika kode ini sama dengan kode yang ditampilkan ekstensi Yakala di browser Anda, tekan “Hubungkan”. Jika Anda tidak memulai ini, atau kodenya berbeda, tekan “Tolak”.',
      allow: 'Hubungkan',
      deny: 'Tolak',
      expiresIn: (time) => `Berakhir dalam ${time}`,
      connected: (browser) => `${browser} terhubung`,
      denied: 'Permintaan koneksi ditolak',
      expired: 'Permintaan koneksi sudah kedaluwarsa',
      failed: 'Permintaan koneksi tidak bisa dijawab'
    },
    paired: {
      title: 'Browser yang dipasangkan',
      hint: 'Browser seperti Firefox terhubung ke Yakala setelah Anda menyetujuinya. Jika Anda menghapus koneksinya, ekstensi di browser itu akan meminta persetujuan lagi.',
      unpair: 'Hapus koneksi',
      unpaired: (browser) => `${browser} terputus`,
      unpairFailed: 'Tidak bisa menghapus koneksi',
      unknownBrowser: 'Ekstensi browser'
    }
  },

  onboarding: {
    stepOf: (i, n) => `Langkah ${i} dari ${n}`,
    welcomeTitle: 'Selamat datang di Yakala',
    welcomeText: 'Unduh apa pun dari internet dengan sekali klik: file lebih cepat, video dalam kualitas aslinya.',
    features: [
      { title: 'Kualitas asli', text: 'Tanpa kompresi ulang, tanpa penurunan kualitas.' },
      { title: 'Sekali klik', text: 'Tempel link-nya; kualitas yang sesuai sudah dipilihkan.' },
      { title: 'Di mana saja', text: 'Ratusan situs, dari YouTube sampai Instagram.' }
    ],
    folderTitle: 'Di mana unduhan akan disimpan?',
    folderText: 'Anda bisa mengubahnya kapan saja di Pengaturan.',
    useTitle: 'Mana yang lebih penting bagi Anda?',
    useWatch: 'Kualitas tertinggi',
    useEdit: 'Berfungsi di mana saja',
    useWatchHint: 'Stream asli, resolusi tertinggi. Codec-nya bisa AV1 atau VP9, yang tidak bisa dibuka oleh sebagian ponsel, TV, dan program.',
    useEditHint: 'H.264 · AAC dalam MP4: ponsel, TV, aplikasi pesan, dan program edit video seperti DaVinci Resolve bisa membukanya tanpa konversi. Di YouTube biasanya sampai 1080p.',
    extTitle: 'Instal ekstensi browser',
    extText: 'Ekstensi ini menempatkan tombol Unduh di samping video. Penyiapannya hanya memakan waktu satu menit.',
    install: 'Instal ekstensi',
    later: 'Nanti saja',
    doneTitle: 'Semua siap!',
    doneText: 'Salin link video, lalu tekan Ctrl+V di Yakala. Serahkan sisanya kepada kami.',
    start: 'Ayo mulai',
    finish: 'Mulai menangkap'
  },

  crash: {
    title: 'Terjadi kesalahan',
    text: 'Antarmuka mengalami kesalahan yang tidak terduga. Unduhan Anda tetap berjalan di latar belakang.',
    reload: 'Muat ulang antarmuka'
  }
}
