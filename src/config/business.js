// Pengaturan bisnis yang dipakai bot.
// SEMUA nilai di sini adalah TEBAKAN / CONTOH. Ganti dengan produk, harga,
// dan gaya bahasa bisnis Anda sendiri sebelum dipakai ke pelanggan sungguhan.

export const business = {
  // TEBAKAN: nama toko dan nama bot
  storeName: 'Toko Contoh',
  botName: 'Mimi',

  // TEBAKAN: daftar paket. id dipakai pelanggan untuk memilih (balas "1", "2", "3").
  packages: [
    { id: '1', name: 'Paket Hemat', price: 99000, desc: '1 pcs, cocok untuk coba dulu' },
    { id: '2', name: 'Paket Reguler', price: 179000, desc: '2 pcs, paling laris' },
    { id: '3', name: 'Paket Reseller', price: 399000, desc: '5 pcs, untuk dijual lagi' },
  ],

  // TEBAKAN: diskon maksimal yang boleh ditawarkan bot saat nego (persen).
  // Kalau pelanggan masih minta lebih murah, bot oper ke admin.
  maxDiscountPercent: 10,
  // Berapa kali bot boleh nego sendiri sebelum oper ke admin
  maxNegoRounds: 2,

  // TEBAKAN: cara bayar yang ditawarkan saat closing
  paymentInfo: 'Transfer BCA 1234567890 a.n. Toko Contoh, atau COD (bayar di tempat).',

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
  paymentReminder: 'Kak {name}, pesanan {package} Kakak sudah kami siapkan. Tinggal konfirmasi transfer atau COD ya 🙏',

  // Kata yang membuat bot langsung oper ke admin manusia
  handoffKeywords: ['admin', 'cs', 'manusia', 'orang asli', 'komplain', 'telepon', 'telpon'],
};

export function formatRupiah(n) {
  return 'Rp' + Math.round(n).toLocaleString('id-ID');
}
