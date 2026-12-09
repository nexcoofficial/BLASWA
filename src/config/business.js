// Pengaturan bisnis yang dipakai bot.
// SEMUA nilai di sini adalah TEBAKAN / CONTOH. Ganti dengan produk, harga,
// dan gaya bahasa bisnis Anda sendiri sebelum dipakai ke pelanggan sungguhan.

export const business = {
  // TEBAKAN: nama toko dan nama bot
  storeName: 'Toko Contoh',
  botName: 'Mimi',

  // TEBAKAN: katalog produk. Diatur dari halaman pengaturan (menu Produk).
  // Pembeli memilih dengan angka urutan (1, 2, 3...) atau menyebut nama produk.
  // image: nama file foto di data/produk/ (kosong = tanpa foto)
  // stock: null = tidak dihitung; angka = sisa stok (berkurang saat pesanan lunas/COD)
  // variants: pilihan warna/ukuran; price/stock varian kosong = ikut produk
  // keywords: kata lain yang dipakai pembeli untuk menyebut produk ini
  products: [
    {
      id: '1', name: 'Tas Ransel Kanvas', price: 149000, cost: null, tiers: [], image: '', stock: null, source: null,
      desc: 'Muat laptop 14 inci, bahan kanvas tebal',
      variants: [{ name: 'Hitam', price: null, stock: null }, { name: 'Coklat', price: null, stock: null }],
      keywords: ['ransel', 'backpack'],
    },
    {
      id: '2', name: 'Tas Selempang Mini', price: 89000, cost: null, tiers: [], image: '', stock: null, source: null,
      desc: 'Ringan, cukup untuk HP dan dompet',
      variants: [],
      keywords: ['selempang', 'sling'],
    },
  ],

  // TEBAKAN: aturan margin untuk harga otomatis (dipakai saat impor Shopee /
  // tombol "Hitung dari modal"). Harga = modal x jumlah + margin, dibulatkan ke atas.
  // Contoh modal Rp20.000: 1 pcs Rp120.000, 2 pcs Rp190.000, 3 pcs Rp250.000.
  marginRules: [
    { qty: 1, margin: 100000 },
    { qty: 2, margin: 150000 },
    { qty: 3, margin: 190000 },
  ],

  // Link wa.me untuk iklan (menu Iklan & Link). Pembeli yang datang lewat link ini
  // ditandai kodenya, supaya kelihatan iklan mana yang menghasilkan closing.
  // Pembeli dari iklan Click-to-WhatsApp (CTWA) Meta ditandai otomatis.
  campaigns: [],

  // TEBAKAN: diskon maksimal yang boleh ditawarkan bot saat nego (persen).
  // Kalau pelanggan masih minta lebih murah, bot oper ke admin.
  maxDiscountPercent: 10,
  // Berapa kali bot boleh nego sendiri sebelum oper ke admin
  maxNegoRounds: 2,

  // Pembayaran: bot hanya menawarkan TRANSFER. Kalau pembeli minta COD, bot
  // membujuk dengan sopan (maksimal codPersuasionRounds kali) memakai alasan
  // yang JUJUR di bawah. Hanya tulis keuntungan yang benar-benar Anda berikan:
  // janji palsu bikin komplain dan nomor dilaporkan.
  payment: {
    // TEBAKAN: rekening
    transferInfo: 'Transfer BCA 1234567890 a.n. Toko Contoh',
    // TEBAKAN: keuntungan transfer, ditampilkan saat pembeli ragu / minta COD
    transferPerks: [
      'Pesanan langsung diproses dan dikirim hari ini (transfer sebelum jam 15.00)',
      'Nomor resi kami kirim ke sini, paket bisa Kakak lacak sendiri',
      'Rekening atas nama toko, bukti transfer kami konfirmasi di chat ini',
    ],
    // TEBAKAN: bonus kecil khusus transfer, ditawarkan di bujukan kedua. Kosongkan ('') kalau tidak ada.
    transferBonus: 'bonus 1 sachet sampel',
    // Berapa kali bot membujuk ke transfer sebelum menyerah
    codPersuasionRounds: 2,
    // true: setelah dibujuk tetap mau COD, bot terima COD. false: oper ke admin.
    codAllowed: true,
    // TEBAKAN: catatan saat COD diterima
    codNote: 'Biaya COD dari ekspedisi ditanggung pembeli dan dibayar ke kurir saat paket sampai.',
  },

  // Ongkir tetap per wilayah. Bot mencari kata kunci di alamat pembeli (huruf
  // besar/kecil tidak berpengaruh). Zona pertama yang cocok dipakai. Kalau tidak
  // ada yang cocok, bot menanyakan provinsi; masih tidak cocok, oper ke admin.
  // TEBAKAN: tarif dan pembagian zona
  shippingZones: [
    {
      name: 'Pulau Jawa',
      fee: 10000,
      keywords: [
        'jawa', 'jatim', 'jateng', 'jabar', 'dki', 'jakarta', 'banten', 'yogyakarta', 'jogja', 'yogya', 'diy',
        'surabaya', 'gresik', 'sidoarjo', 'malang', 'mojokerto', 'pasuruan', 'probolinggo', 'lamongan', 'tuban',
        'bojonegoro', 'kediri', 'blitar', 'tulungagung', 'madiun', 'ngawi', 'jember', 'banyuwangi', 'madura',
        'bangkalan', 'sampang', 'pamekasan', 'sumenep', 'semarang', 'solo', 'surakarta', 'magelang', 'purwokerto',
        'tegal', 'pekalongan', 'kudus', 'pati', 'jepara', 'klaten', 'boyolali', 'cilacap', 'bandung', 'bekasi',
        'depok', 'bogor', 'karawang', 'cirebon', 'tasikmalaya', 'sukabumi', 'cianjur', 'garut', 'purwakarta',
        'tangerang', 'serang', 'cilegon', 'sleman', 'bantul',
      ],
    },
    {
      name: 'Luar Jawa',
      fee: 25000,
      keywords: [
        'bali', 'ntb', 'ntt', 'lombok', 'sumatera', 'sumatra', 'medan', 'aceh', 'padang', 'riau', 'pekanbaru',
        'batam', 'jambi', 'palembang', 'bengkulu', 'lampung', 'bangka', 'belitung', 'kalimantan', 'pontianak',
        'banjarmasin', 'balikpapan', 'samarinda', 'palangkaraya', 'sulawesi', 'makassar', 'manado', 'palu',
        'kendari', 'gorontalo', 'maluku', 'ambon', 'ternate', 'papua', 'jayapura', 'sorong', 'denpasar', 'mataram', 'kupang',
      ],
    },
  ],

  // Follow up otomatis untuk lead yang berhenti membalas.
  // delayHours dihitung dari pesan terakhir pelanggan.
  // PENTING: WhatsApp Cloud API hanya mengizinkan pesan teks bebas dalam 24 jam
  // sejak pesan terakhir pelanggan. Di luar itu harus pakai template yang sudah
  // disetujui Meta (isi `template` dengan nama template Anda).
  followUps: [
    { delayHours: 3, text: 'Kak {name}, masih ada yang mau ditanyakan soal {package}? Saya bantu ya 😊' },
    { delayHours: 23, text: 'Kak {name}, stok {package} tinggal sedikit. Mau saya amankan satu untuk Kakak?' },
    { delayHours: 72, template: 'follow_up_1', text: 'Kak {name}, ada promo khusus minggu ini. Balas YA kalau mau info lengkapnya.' },
  ],

  // Pengingat untuk lead yang sudah kirim alamat tapi belum konfirmasi bayar
  paymentReminder: 'Kak {name}, pesanan {package} Kakak sudah kami siapkan. Tinggal transfer dan kirim buktinya di sini ya 🙏',

  // Pengaman blast (jalur gratis): jumlah per hari, jeda acak antar pesan (detik), jam kirim
  blast: { perDay: 50, minDelaySec: 45, maxDelaySec: 120, startHour: 8, endHour: 20 },

  // Buku Jawaban (menu Belajar). Diisi dari halaman pengaturan, disimpan di data/faq.json
  faq: [],

  // Kata yang membuat bot langsung oper ke admin manusia
  handoffKeywords: ['admin', 'cs', 'manusia', 'orang asli', 'komplain', 'telepon', 'telpon'],
};

export function formatRupiah(n) {
  return 'Rp' + Math.round(n).toLocaleString('id-ID');
}
