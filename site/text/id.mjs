/** Every word of the Indonesian page: the same shape as tr.mjs, which is the original. */
export default {
  lang: 'id',
  name: 'Bahasa Indonesia',
  locale: 'id_ID',
  meta: {
    title: 'Yakala: pengunduh video gratis dan open source untuk Windows',
    description:
      'Tempel link dan simpan video ke PC Windows Anda dalam kualitas asli. Berfungsi di YouTube, Instagram, X, TikTok, dan banyak situs lain. Tanpa iklan, tanpa akun.',
    ogTitle: 'Yakala: lihat video, langsung tangkap',
    ogDescription: 'Pengunduh video gratis dan open source untuk Windows. Berfungsi lewat link, tombol di browser, atau aplikasi AI Anda.',
    ogAlt: 'Jendela Yakala dengan video contoh yang sedang diunduh dalam kualitas aslinya',
    card: 'Pengunduh video gratis dan open source untuk Windows'
  },
  skip: 'Langsung ke konten',
  nav: { label: 'Halaman', demo: 'Demo langsung', ai: 'Aplikasi AI', safe: 'Apakah aman?', source: 'GitHub', languages: 'Bahasa' },
  hero: {
    line1: 'Lihat video,',
    line2: 'langsung tangkap',
    lead: 'Tempel link, atau tekan Unduh di samping video di browser Anda. Yakala (bahasa Turki untuk “tangkap”) menyimpan video ke PC Windows Anda dalam kualitas asli dari situsnya.',
    facts: ['Gratis', 'Tanpa iklan', 'Tanpa akun', 'Open source'],
    demo: 'Coba tanpa menginstal'
  },
  get: {
    title: 'Yakala {version}',
    system: 'Windows 10 dan 11, 64-bit',
    size: '{size} MB',
    from: 'Dari GitHub',
    button: 'Unduh',
    started: 'Browser Anda sedang mengunduhnya. Setelah selesai:',
    steps: [
      'Jika browser memperingatkan bahwa file ini tidak biasa diunduh, simpan saja file itu. Di Chrome, tekan **Download file yang mencurigakan**. Di Edge, buka menu **…** di samping file, lalu pilih **Simpan**, kemudian tekan **Tampilkan selengkapnya** dan **Tetap simpan**.',
      'Buka file itu. Di jendela “Windows melindungi PC Anda”, tekan **Info selengkapnya** terlebih dahulu, lalu **Tetap jalankan**.',
      'Penginstal tidak menanyakan apa pun lagi, selesai dengan sendirinya, lalu membuka Yakala.'
    ],
    why: 'Mengapa ada peringatan?',
    elsewhere: 'Yakala adalah program Windows. Kirim link halaman ini ke diri Anda sendiri, lalu buka di PC Anda.',
    send: 'Kirim link',
    copied: 'Link disalin',
    anyway: 'Tetap unduh file-nya'
  },
  window: {
    alt: 'Jendela utama Yakala dengan daftar unduhan contoh: satu sedang berjalan, satu sedang digabungkan, satu dijeda, sisanya sudah selesai',
    caption: 'Jendela Yakala yang asli, dengan video contoh.',
    try: 'Coba di sini',
    frame: 'Demo langsung Yakala'
  },
  ways: {
    title: 'Tiga cara menangkap video',
    paste: {
      title: 'Tempel link',
      text: 'Salin link, lalu tekan **Ctrl+V** di Yakala. Kualitas pilihan Anda sudah terpilih, dan tombol Enter memulai unduhan. Anda bisa melihat resolusi, jenis file, dan ukurannya sebelum mulai.',
      alt: 'Video pendek: link ditempel, kualitas “Paling kompatibel” dipilih, unduhan berjalan dan selesai',
      note: 'Unduhan dalam video ini dipercepat.',
      stop: 'Hentikan video',
      play: 'Putar video'
    },
    browser: {
      title: 'Tekan Unduh di browser',
      text: 'Ekstensi menempatkan tombol **Unduh** di samping video. Anda memilih kualitas tanpa meninggalkan halaman. Anda bisa menyeret tombolnya ke mana saja.',
      note: 'Ekstensi ini disertakan bersama Yakala, bukan dari toko ekstensi. Anda cukup menyiapkannya sekali, dalam beberapa langkah yang ditunjukkan Yakala. Ekstensi ini berfungsi di Chrome, Edge, Brave, Opera, dan Vivaldi. Versi Firefox segera hadir.',
      alt: 'Tombol Unduh di atas video di sebuah halaman web, dengan daftar kualitas terbuka'
    }
  },
  ai: {
    title: 'Minta aplikasi AI Anda mengunduhnya',
    lead: 'Yakala bisa terhubung ke aplikasi AI di komputer Anda. Tekan **Hubungkan** di Yakala sekali, lalu cukup minta video di chat.',
    you: 'Anda',
    app: 'Aplikasi AI Anda',
    ask: 'Unduh video ini dengan Yakala ke D:\\Video: youtube.com/watch?v=…',
    row: { title: 'Berlayar di Laut Aegea, Hari Pertama', meta: ['YouTube', '1080p60', 'H.264 · AAC', 'MP4'], lossless: 'Lossless', done: 'Selesai · 742 MB' },
    answer: 'Selesai. File-nya ada di sini:',
    path: 'D:\\Video\\Berlayar di Laut Aegea, Hari Pertama.mp4',
    points: [
      ['Mengetahui letak file-nya.', 'Aplikasi Anda mendapat jalur lengkap file itu dan bisa menggunakannya di langkah berikutnya.'],
      ['Mendapat versi paling kompatibel.', 'Kecuali Anda meminta kualitas lain, Anda mendapatkan MP4 dengan H.264 dan AAC.'],
      ['Batasnya jelas.', 'Lewat cara ini, hanya file video, audio, gambar, dan subtitel yang disimpan. Tidak ada program, dan tidak ada yang ditulis ke folder yang isinya dijalankan Windows saat dimulai.']
    ],
    appsTitle: 'Terhubung dengan satu klik',
    apps: ['Claude Code', 'Claude Desktop', 'ChatGPT desktop dan Codex', 'Cursor', 'VS Code (GitHub Copilot)', 'Gemini CLI', 'GitHub Copilot CLI', 'LM Studio', 'Windsurf / Devin'],
    appsNote: 'Untuk aplikasi lain yang bisa menambahkan server MCP, Yakala menampilkan pengaturan yang siap ditempel. Aplikasinya harus terinstal di komputer Anda, karena versi web tidak bisa menjalankan program di sana.',
    developers: 'Untuk pengembang: Yakala dilengkapi server MCP lokal dengan tiga alat: **download**, **info**, dan **status**. [Detail di README (dalam bahasa Inggris)]({repo}/blob/main/README.en.md#ai-apps-mcp).'
  },
  quality: {
    title: 'Apa arti lossless?',
    text: 'Situs biasanya menyimpan video dalam dua bagian, gambar dan suara. Yakala mengunduh keduanya apa adanya dan menggabungkannya dalam satu file. Gambarnya tidak pernah dikompres ulang.',
    stages: [
      ['Mengunduh video (1/2)', 'AV1 · 4K60'],
      ['Mengunduh audio (2/2)', 'Opus'],
      ['Menggabungkan (lossless)', 'MKV']
    ],
    options: [
      { name: 'Terbaik', chips: ['4K', 'AV1', 'MKV'], text: 'Resolusi tertinggi yang tersedia di situs. Untuk arsip Anda dan untuk ditonton di komputer.' },
      {
        name: 'Paling kompatibel',
        chips: ['1080p', 'H.264', 'MP4'],
        text: 'Ponsel, TV, aplikasi pesan, dan program edit video (seperti DaVinci Resolve dan Premiere) bisa membukanya tanpa konversi. YouTube biasanya menyediakannya sampai 1080p.'
      },
      { name: 'Audio saja', chips: ['Opus', 'M4A', 'MP3'], text: 'Audio asli, apa adanya. MP3 dikonversi. Hanya pilihan itu yang menurunkan kualitas, dan hal itu dinyatakan dengan jelas.' }
    ]
  },
  limits: {
    title: 'Yang tidak bisa dilakukan Yakala',
    items: [
      ['Hanya untuk Windows', 'Windows 10 dan 11, 64-bit. Tidak untuk ponsel, Mac, atau Linux.'],
      ['Tidak mengunduh konten ber-DRM', 'Sebagian besar langganan film, serial, dan musik dilindungi. Yakala tidak membobol perlindungan itu, dan akan memberi tahu Anda dengan jelas.'],
      ['Tidak merekam siaran langsung', 'Coba unduh rekamannya setelah siaran selesai.'],
      ['Video di balik login memerlukan ekstensi', 'Ekstensi menggunakan sesi yang terbuka di browser Anda hanya untuk unduhan itu. Yakala tidak menyimpannya.'],
      ['File penginstal tidak ditandatangani', 'Sertifikat penandatanganan kode itu berbayar, jadi Windows menampilkan peringatan saat pertama kali. [Selengkapnya di bawah](#safe).'],
      ['File unduhannya besar', 'Mesin videonya (yt-dlp, FFmpeg, Deno) sudah disertakan, jadi ukurannya {size} MB. Instalasi memerlukan sekitar 2 GB ruang kosong untuk sementara. Setelah itu, Yakala menggunakan sekitar 700 MB.']
    ]
  },
  safe: {
    id: 'safe',
    title: 'Apakah file ini aman?',
    text: 'Pertanyaan yang wajar. [Kode sumber Yakala terbuka untuk umum]({repo}), dan file penginstalnya berasal dari GitHub.',
    canCheck: 'Anda bisa memeriksa sendiri bahwa file yang Anda dapatkan sama dengan file yang diterbitkan di sana.',
    whyTitle: 'Mengapa Windows memberi peringatan?',
    why: 'File ini tidak memiliki tanda tangan digital, karena tanda tangan itu berbayar. File ini juga masih baru, jadi Microsoft dan browser belum mengenalnya. Peringatan itu tidak berarti ada virus yang ditemukan, tetapi juga tidak membuktikan bahwa file itu bersih. Jadi, unduh Yakala hanya dari halaman ini atau dari GitHub.',
    sac: 'Jika **Kontrol Aplikasi Cerdas** aktif di Windows 11, Windows tidak pernah menjalankan program yang tidak ditandatangani dan tidak menawarkan pilihan “Tetap jalankan”. Yakala tidak bisa diinstal di PC tersebut. Kami tidak menyarankan Anda menonaktifkan perlindungan ini demi Yakala.',
    antivirus: 'Sebagian program antivirus keliru menganggap yt-dlp.exe, yang digunakan Yakala, mencurigakan dan memasukkannya ke karantina. Jika ingin yakin, kirim file itu ke perusahaan antivirus Anda untuk diperiksa.',
    doTitle: 'Tombol mana yang harus ditekan?',
    dialogs: {
      browser: { title: 'Browser', text: 'File ini tidak biasa didownload dan mungkin berbahaya', link: 'Download file yang mencurigakan', hint: 'Teks di Chrome. Di Edge: … › Simpan › Tampilkan selengkapnya › Tetap simpan' },
      windows: { title: 'Windows melindungi PC Anda', text: 'Tekan “Info selengkapnya” terlebih dahulu. Tombolnya akan muncul setelah itu.', link: 'Info selengkapnya', button: 'Tetap jalankan', hint: 'Dialog biru Windows' }
    },
    checkTitle: 'Periksa sendiri file-nya',
    check: 'Unduh [SHA256SUMS.txt]({repo}/releases/latest/download/SHA256SUMS.txt) ke folder yang sama. Ketik **powershell** di bilah alamat folder itu, tekan Enter, lalu tempel perintah ini:',
    command: "if (Select-String (Get-FileHash Yakala-Setup.exe).Hash SHA256SUMS.txt -Quiet) { 'File ini sesuai.' } else { 'File ini berbeda: jangan dijalankan.' }",
    copy: 'Salin',
    copied: 'Disalin',
    checkNote: '“File ini sesuai.” berarti file Anda sama dengan file yang diunggah ke GitHub. Jika muncul pesan kesalahan berwarna merah, pastikan kedua file ada di folder ini dengan nama yang persis seperti ini. Apa yang dilakukan program ini bisa Anda lihat di kode sumbernya.',
    updates: [
      'Pembaruan tidak memerlukan ini',
      'Pemeriksaan ini untuk instalasi pertama, saat Anda mengunduh file secara manual. Sejak versi 1.0.6, Yakala memperbarui dirinya sendiri. Saat Anda menekan **Perbarui**, Yakala mengunduh versi baru, memeriksa dengan tanda tangan milik proyek ini bahwa file itu benar-benar berasal dari Yakala, dan baru setelah itu menginstalnya. Jika tanda tangannya salah, file itu tidak dijalankan.',
      '1.0.6'
    ]
  },
  privacy: {
    id: 'privacy',
    title: 'Privasi',
    items: [
      ['Yakala', 'Yakala tidak meminta akun, tidak melaporkan penggunaan Anda kepada siapa pun, dan tidak menampilkan iklan. Yakala hanya terhubung ke internet untuk situs tempat Anda mengunduh dan untuk pembaruan. Cookie yang dikirim ekstensi hanya digunakan untuk unduhan itu dan dihapus setelah selesai.'],
      [
        'Pembaruan',
        'Yakala mencari versi baru di GitHub saat dibuka dan sekali sehari. Saat melakukannya, Yakala tidak mengirim informasi apa pun tentang Anda. GitHub melihat alamat IP Anda, seperti situs mana pun yang Anda kunjungi. Jika tidak menginginkannya, nonaktifkan **Cari versi baru secara otomatis** di Pengaturan › Tentang.',
        '1.0.6'
      ],
      ['Halaman ini', 'Tanpa cookie, tanpa iklan, tanpa pelacak. GitHub meng-hosting halaman ini dan mencatat alamat IP pengunjung demi keamanan.']
    ]
  },
  faq: {
    title: 'Pertanyaan umum',
    items: [
      ['Benarkah gratis?', 'Ya. Tidak ada masa uji coba, versi berbayar, atau iklan. Yakala adalah perangkat lunak bebas dengan lisensi GPL-3.0.'],
      [
        'Di situs apa saja Yakala bisa digunakan?',
        'YouTube, Instagram, X, TikTok, Facebook, Vimeo, Twitch, Reddit, SoundCloud, dan ratusan situs lain yang didukung yt-dlp. Di halaman lain, ekstensi mencoba menangkap video yang diputar halaman itu. Situs sering berubah, jadi mesin videonya memperbarui diri sekali sehari.'
      ],
      [
        'Tersedia dalam bahasa apa saja?',
        'Turki, Inggris, Jerman, Spanyol, Italia, Portugis (Brasil), Rusia, dan Indonesia. Yakala terbuka dalam bahasa Windows Anda; ubah di Pengaturan › Umum › Bahasa. Ekstensi browser menggunakan bahasa yang sama.',
        '1.0.7'
      ],
      [
        'Bisakah saya mengunduh sebagian video saja?',
        'Bisa. Di jendela yang terbuka saat Anda menempelkan link, tekan **Unduh sebagian**, lalu tulis titik awal dan akhirnya. Jika situs menyajikan video per bagian, seperti YouTube, biasanya hanya bagian itu yang diunduh. Jika situs menyajikannya sebagai satu file, Yakala mengunduh semuanya, lalu memotong bagian yang Anda pilih. Agar kualitas tetap terjaga, video mungkin dimulai beberapa detik lebih awal dari waktu yang Anda pilih.',
        '1.0.6'
      ],
      [
        'Apakah mengunduh video itu legal?',
        'Video milik Anda sendiri, video berlisensi terbuka, dan video yang diizinkan pemiliknya boleh diunduh. Untuk video orang lain, berlaku hak cipta dan ketentuan situsnya. Mematuhinya adalah tanggung jawab Anda.'
      ],
      ['Mengapa ponsel saya tidak bisa membuka videonya?', 'Kualitas tertinggi sering menggunakan AV1 atau VP9, yang tidak bisa diputar oleh sebagian perangkat. Pilih **Paling kompatibel** di daftar kualitas.'],
      ['Apakah Reels Instagram bisa diunduh?', 'Reels publik biasanya bisa diunduh dengan menempelkan link-nya. Jika Instagram meminta login, gunakan ekstensi browser. Ekstensi mengunduh dengan sesi yang terbuka di browser Anda.']
    ]
  },
  end: {
    title: 'Dapatkan Yakala',
    legal: 'Unduh hanya konten yang berhak Anda unduh. Yakala tidak berafiliasi dengan situs dan aplikasi yang disebut di sini. Nama-nama itu milik pemiliknya masing-masing.',
    links: [
      ['Kode sumber', '{repo}'],
      ['Rilis', '{repo}/releases'],
      ['Laporkan masalah', '{repo}/issues/new/choose'],
      ['Panduan pengguna (bahasa Inggris)', '{repo}/blob/main/README.en.md'],
      ['Keamanan', '{repo}/security/policy'],
      ['Lisensi', '{repo}/blob/main/LICENSE'],
      ['Lisensi pihak ketiga', '{root}lisanslar.txt']
    ]
  },
  notFound: { title: 'Halaman ini tidak ada', text: 'Link-nya mungkin sudah usang atau salah ketik.', home: 'Ke beranda' }
}
