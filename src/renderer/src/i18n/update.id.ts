/** Indonesian texts of Yakala's own updates. Must mirror update.tr.ts. */
import type { updateTr } from './update.tr'

export const updateId: typeof updateTr = {
  whatsNew: 'Yang baru',
  update: 'Perbarui',
  updateNow: 'Perbarui sekarang',
  updateWhenDone: 'Perbarui setelah unduhan selesai',
  later: 'Nanti',
  stop: 'Batal',
  releasePage: 'Halaman rilis',
  restart: 'Mulai ulang Yakala',
  ok: 'OK',

  banner: {
    offer: (v) => `Yakala ${v} sudah tersedia`,
    offerHint: 'Lihat yang baru, atau langsung perbarui. Pengaturan dan daftar unduhan Anda tetap seperti semula.',
    downloading: (v) => `Mengunduh Yakala ${v}`,
    downloadingHint: (done, total) => `${done} dari ${total} · Sementara itu, Anda tetap bisa menggunakan Yakala.`,
    verifying: 'Memeriksa file penginstal',
    verifyingHint: 'Memastikan file itu lengkap dan benar-benar berasal dari Yakala.',
    waiting: (v) => `Yakala ${v} siap diinstal`,
    waitingHint: 'Setelah unduhan Anda selesai, Yakala akan ditutup, diperbarui, lalu terbuka lagi.'
  },

  dialog: {
    title: (v) => `Yakala ${v}`,
    list: 'Yang baru',
    what: 'Yakala akan ditutup, versi baru diinstal, lalu Yakala terbuka lagi. Biasanya ini memerlukan satu atau dua menit. Pengaturan dan daftar unduhan Anda tetap seperti semula.',
    running: (n) =>
      n === 1
        ? 'Ada satu unduhan yang sedang berjalan. Anda bisa menunggu sampai unduhan itu selesai. Jika Anda memperbarui sekarang, unduhan itu akan dijeda dan otomatis berlanjut setelah Yakala terbuka lagi. Video yang menggunakan login browser Anda mungkin tidak bisa dilanjutkan dari titik terakhir; unduh lagi video seperti itu di browser dengan ekstensi.'
        : `Ada ${n} unduhan yang sedang berjalan. Anda bisa menunggu sampai semuanya selesai. Jika Anda memperbarui sekarang, unduhan-unduhan itu akan dijeda dan otomatis berlanjut setelah Yakala terbuka lagi. Video yang menggunakan login browser Anda mungkin tidak bisa dilanjutkan dari titik terakhir; unduh lagi video seperti itu di browser dengan ekstensi.`,
    ai: 'Setelah pembaruan, mulai ulang aplikasi AI yang sedang Anda buka: koneksinya ke Yakala bisa terputus selama instalasi.'
  },

  countdown: {
    title: (s) => `Yakala akan ditutup dan diperbarui dalam ${s} detik`,
    hint: 'Yakala akan terbuka lagi secara otomatis setelah instalasi selesai.'
  },

  installing: {
    title: 'Memperbarui Yakala',
    hint: 'Yakala akan segera ditutup, lalu terbuka lagi secara otomatis setelah instalasi selesai.',
    slow: 'Windows sedang memeriksa file penginstal. Ini mungkin memerlukan waktu sebentar.'
  },

  news: {
    title: (v) => `Yakala ${v} sudah terinstal`,
    hint: 'Pengaturan dan daftar unduhan Anda masih seperti yang Anda tinggalkan.'
  },

  about: {
    title: 'Pembaruan',
    upToDate: 'Yakala sudah versi terbaru',
    checking: 'Memeriksa…',
    never: 'Belum pernah diperiksa',
    lastCheck: (rel) => `Pemeriksaan terakhir: ${rel}`,
    check: 'Periksa pembaruan',
    auto: 'Cari versi baru secara otomatis',
    autoHint:
      'Saat dibuka dan sekali sehari, Yakala mencari versi baru di GitHub, situs tempat Yakala diterbitkan. Yakala tidak mengirim informasi apa pun tentang Anda; GitHub melihat alamat IP Anda, seperti situs mana pun yang Anda kunjungi. Tidak ada yang diunduh atau diinstal sampai Anda menekan “Perbarui”.',
    off: {
      development: 'Build pengembangan tidak memperbarui dirinya sendiri.',
      test: 'Yakala yang dijalankan dengan profil uji tidak memperbarui dirinya sendiri.',
      'not-installed': 'Yakala ini berjalan tanpa diinstal, jadi tidak bisa memperbarui dirinya sendiri.',
      'no-key': 'Yakala ini tidak memperbarui dirinya sendiri.'
    }
  },

  blocked: {
    windows: (v, need) => ({
      title: `Yakala ${v} memerlukan Windows yang lebih baru`,
      hint: `Versi ini memerlukan Windows ${need} atau yang lebih baru. Yakala yang Anda gunakan sekarang tetap berfungsi.`
    }),
    byHand: (v) => ({
      title: `Yakala ${v} harus diinstal secara manual`,
      hint: 'Untuk beralih ke versi ini, unduh file penginstal dari halaman rilis sekali saja, lalu jalankan. Pengaturan dan daftar unduhan Anda tetap tersimpan.'
    })
  },

  problems: {
    offline: { title: 'Tidak ada koneksi internet', hint: 'Periksa koneksi Anda, lalu coba lagi.' },
    unreachable: { title: 'GitHub tidak bisa dijangkau', hint: 'Situs tempat versi baru diterbitkan ini tidak merespons, atau jaringan Anda memblokirnya. Coba lagi nanti.' },
    'not-found': { title: 'Pembaruan tidak ditemukan', hint: 'File versi baru mungkin belum diunggah, atau sudah dihapus. Coba lagi nanti.' },
    unreadable: { title: 'Informasi pembaruan tidak bisa dibaca', hint: 'Di jaringan hotel atau kafe, Anda mungkin harus login ke jaringan itu terlebih dahulu. Setelah itu, coba lagi.' },
    untrusted: { title: 'Informasi pembaruan tidak bisa diverifikasi', hint: 'Belum pasti informasi itu berasal dari Yakala, jadi informasi itu tidak digunakan dan tidak ada yang diunduh. Jika ini terus terjadi selama berminggu-minggu, lihat apakah halaman GitHub Yakala menjelaskan alasannya.' },
    mismatch: { title: 'File penginstal tidak bisa diverifikasi', hint: 'File yang diunduh bukan file yang diterbitkan Yakala: mungkin rusak dalam perjalanan, atau sudah diubah. File itu dihapus tanpa dijalankan. Anda bisa mencoba lagi.' },
    'disk-full': { title: 'Ruang disk tidak cukup', hint: 'Untuk sementara, pembaruan memerlukan lebih banyak ruang kosong. Kosongkan sebagian ruang, lalu coba lagi.' },
    'cannot-write': { title: 'File penginstal tidak bisa disimpan', hint: 'Yakala tidak bisa menulis ke foldernya sendiri; antivirus Anda mungkin memblokirnya. Coba lagi, atau unduh versi baru dari halaman rilis dan instal sendiri.' },
    gone: { title: 'File penginstal hilang', hint: 'Antivirus Anda mungkin memasukkannya ke karantina. Coba lagi, atau unduh versi baru dari halaman rilis dan instal sendiri.' },
    'start-failed': { title: 'File penginstal tidak bisa dijalankan', hint: 'Windows atau antivirus Anda mungkin memblokirnya. Anda bisa mengunduh versi baru dari halaman rilis dan menginstalnya sendiri.' },
    'install-failed': { title: 'Pembaruan tidak selesai', hint: 'Yakala masih menjalankan versi lama dan tidak ada yang hilang. Coba lagi, atau unduh versi baru dari halaman rilis dan instal sendiri.' },
    'inside-package': { title: 'Yakala tidak bisa diperbarui dari sini', hint: 'Anda perlu memulai ulang Yakala. Tekan tombol di samping teks ini, lalu perbarui lagi.' }
  },
  diskNeeds: (bytes) => `Untuk sementara, pembaruan memerlukan sekitar ${bytes} ruang kosong; sebagian besar akan kosong lagi setelahnya. Kosongkan sebagian ruang, lalu coba lagi.`,

  extensionOld: (browser, version) =>
    `${browser} menjalankan versi lama ekstensi (${version}). Tutup browser itu, lalu buka lagi. Jika tidak membantu, mulai ulang komputer atau tekan tombol muat ulang Yakala di halaman ekstensi browser.`
}
