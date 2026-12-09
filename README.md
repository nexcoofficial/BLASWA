# NexcoChat: CS otomatis & broadcast WhatsApp, dari chat sampai closing

Versi pertama bot penjualan WhatsApp. Bot membalas chat pelanggan, menggali
nama, mengirim katalog produk (foto + harga), menanyakan pilihan dan jumlah, melayani nego, mengambil data pengiriman sampai
closing, mengirim follow up otomatis, dan mengoper ke admin manusia kapan saja.

Butuh Node.js 20.12 ke atas. Jalur resmi tanpa dependensi; jalur gratis (scan QR) memakai library Baileys (`npm install`).

## Alur percakapan

```
Pesan pertama ──► SALAM + tanya nama          status: baru
                  (kalau langsung tanya harga / sebut produk, langsung ke KATALOG)
      │
      ▼
KATALOG: foto + harga tiap produk, "balas angka"     status: tertarik
      │  pilih angka / nama     │ "mahal", "diskon"        │ "ga jadi"
      ▼                         ▼                          ▼
PILIHAN (warna/ukuran) ──► JUMLAH ──► cek stok       NEGO (diskon bertahap)   BATAL
      │                                               lewat batas nego ──► ADMIN
      ▼
CLOSING: minta nama, alamat, no HP ──► ongkir per wilayah + total ──► notif admin
      │
      ▼
"sudah transfer" / foto bukti ──► notif admin, stok berkurang ──► SELESAI
```

Pertanyaan umum (bahan, ukuran, garansi…) dijawab dari **Buku Jawaban** di menu
Belajar, lalu bot melanjutkan obrolan. Pesan yang tidak dipahami dicatat di
menu Belajar supaya bisa Anda jawab sekali untuk seterusnya.

Kapan saja:
- Pelanggan ketik **admin / cs / komplain** → bot diam, admin dapat notifikasi.
- Bot **tidak paham 2x berturut-turut** → oper ke admin.
- Pelanggan ketik **stop / berhenti** → tidak dihubungi lagi (opt out).

Status lead: `baru`, `tertarik`, `nego`, `closing`, ditambah `batal` (tebakan,
untuk yang menolak atau minta berhenti).

## Follow up otomatis

Lead yang berhenti membalas di tengah alur dapat pengingat (diatur di
`src/config/business.js`): 3 jam, 23 jam, lalu 72 jam. Follow up berhenti
begitu pelanggan membalas, saat lead ditangani admin, sudah selesai, atau opt out.

Aturan WhatsApp: pesan bebas hanya boleh dikirim dalam **24 jam** sejak pesan
terakhir pelanggan. Follow up di luar 24 jam wajib memakai **template yang sudah
disetujui Meta**; isi nama templatenya di kolom `template`. Kalau kosong,
langkah itu dilewati.

## Perintah admin lewat WhatsApp

Dikirim dari nomor yang ada di `ADMIN_NUMBERS`:

| Perintah | Fungsi |
|---|---|
| `#leads` | Ringkasan jumlah lead per status |
| `#ambil 628xxx` | Admin ambil alih, bot diam untuk nomor itu |
| `#bot 628xxx` | Kembalikan nomor itu ke bot |
| `#status 628xxx nego` | Ubah status manual |

Daftar lead juga bisa diambil lewat `GET /admin/leads?status=nego` dengan
header `x-admin-key`.

## Coba tanpa WhatsApp

```
npm run simulasi
```

Ketik sebagai pelanggan. `/maju 4` memajukan waktu 4 jam untuk melihat follow
up, `/admin #leads` mengirim perintah admin, `/lead` melihat data lead.

## Sambungkan ke WhatsApp Cloud API

1. Buat app di Meta for Developers, tambahkan produk WhatsApp.
2. Salin `.env.example` jadi `.env`, isi token, Phone Number ID, verify token, app secret.
3. Jalankan `node --env-file=.env src/server.js` di server yang bisa diakses
   internet (HTTPS), lalu daftarkan `https://domain-anda/webhook` sebagai
   webhook dan langganan field `messages`.

Jalur WhatsApp ada di `src/channels/whatsappCloud.js`. Alur bot tidak
bergantung padanya, jadi jalur lain bisa ditambah tanpa mengubah alur.

## Jalur gratis: WA biasa (scan QR) di laptop sendiri

Tanpa biaya hosting dan tanpa biaya per pesan. Bot berjalan di laptop/PC dan
tersambung ke WhatsApp seperti WhatsApp Web.

> ⚠️ Jalur ini TIDAK RESMI. WhatsApp bisa membatasi atau memblokir nomor,
> terutama kalau kirim ke banyak nomor. Pakai **nomor cadangan**, jangan nomor utama.
> Kalau hasilnya bagus, pindah ke jalur resmi (bagian Cloud API di bawah).

1. Pasang Node.js versi 20 atau lebih baru (nodejs.org, pilih LTS).
2. Unduh repo ini, buka terminal di foldernya, jalankan `npm install`.
3. Salin `.env.example` jadi `.env`. Untuk jalur gratis cukup isi `ADMIN_NUMBERS`
   (nomor HP utamamu, format 628...). Kolom `WA_...` biarkan kosong.
4. Jalankan `npm run wa`. Muncul QR di layar: di HP nomor cadangan buka
   WhatsApp > Perangkat tertaut > Tautkan perangkat, lalu scan.
5. Sesudah muncul "Tersambung", coba chat nomor cadangan dari HP lain. Bot membalas.

Setelah `npm run wa`, browser otomatis membuka **halaman pengaturan** di
`http://localhost:3000` (hanya bisa dibuka dari laptop itu). Di sana:
- **Beranda**: status WhatsApp, QR untuk ditautkan, ringkasan lead dan blast.
- **Inbox**: semua chat pembeli di satu tempat, tanpa buka WA Web. Balas, kirim
  foto produk, jawaban cepat dari Buku Jawaban, ubah status, ambil alih atau
  kembalikan ke bot. Foto dari pembeli (mis. bukti transfer) ikut tampil
  (`data/media/`). Membalas dari Inbox otomatis membuat bot diam untuk pembeli itu.
- **Iklan & Link**: pembeli dari iklan Click-to-WhatsApp (CTWA) Meta ditandai
  otomatis dengan nama iklannya; link wa.me berkode untuk tiap promosi; tabel
  pembeli dan closing per sumber.
- **Toko**, **Bayar & Ongkir**, **Follow up**: ubah nama toko, nego, rekening,
  bujukan COD, ongkir per wilayah. Langsung berlaku tanpa restart
  (tersimpan di `data/settings.json`).
- **Produk**: katalog dengan foto (disimpan di `data/produk/`), harga modal,
  harga bertingkat (1 pcs, 2 pcs, ...), keterangan, kata kunci, varian, dan stok.
  **Impor dari Shopee**: seret tombol "Ambil ke BLASWA" ke bookmark bar Chrome,
  buka halaman produk Shopee, klik tombolnya. Nama, foto, varian, dan harga
  seller masuk sebagai draf; harga jual dihitung dari **aturan margin**
  (modal x jumlah + margin, dibulatkan ke atas per Rp1.000) dan bisa diedit.
- **Belajar**: pertanyaan yang belum bisa dijawab bot, usulan dari balasan yang
  admin ketik langsung di HP, dan Buku Jawaban (`data/faq.json`).
- **Blast**: isi daftar nomor dan pesan, mulai/hentikan, lihat progres.
- **Lead**: daftar pembeli, isi chat, ambil alih atau kembalikan ke bot.

Laptop harus tetap nyala dan online. Kalau ditutup, bot berhenti; jalankan
`npm run wa` lagi (tidak perlu scan ulang).

### Blast pelan

1. Salin `blast/daftar.contoh.txt` jadi `blast/daftar.txt`, isi nomor tujuan.
2. Salin `blast/pesan.contoh.txt` jadi `blast/pesan.txt`, tulis pesannya.
   `{nama}` diganti nama dari daftar, `{Halo|Hai}` dipilih acak supaya pesan tidak kembar.
3. Dari nomor admin (atau chat "pesan ke diri sendiri" di HP nomor cadangan) kirim `#blast`.
   `#blast status` melihat progres, `#blast stop` menghentikan.

Pengaman bawaan (bisa diubah di `.env`): maksimal 50 pesan per hari
(`BLAST_PER_HARI`), jeda acak 45-120 detik (`BLAST_JEDA_MIN`, `BLAST_JEDA_MAX`),
hanya jam 08.00-20.00, nomor tanpa WhatsApp dilewati, dan nomor yang pernah
balas STOP atau sudah pernah chat tidak dikirimi. Yang membalas blast langsung
dilayani bot sampai closing. Nomor baru sebaiknya mulai 20-30 per hari dulu,
dan kirim hanya ke orang yang kenal tokomu.

## Yang masih TEBAKAN (wajib disesuaikan)

Semua ada di `src/config/business.js` kecuali disebut lain:
- Nama toko, nama bot, contoh produk dan harga.
- Diskon maksimal 10% dalam 2 ronde nego; harga diskon dibulatkan ke ribuan.
- Katalog dikirim per foto kalau produk 6 atau kurang (`MAX_PHOTO_PRODUCTS` di `src/engine/flow.js`).
- Stok berkurang saat pembeli konfirmasi transfer atau pesanan COD (belum menunggu admin cek mutasi).
- Pembayaran (`payment`): rekening, keuntungan dan bonus transfer, bujukan COD, COD diterima atau tidak.
- Ongkir per wilayah (`shippingZones`): tarif dan kata kunci kota/provinsi.
- Jadwal dan isi follow up, nama template `follow_up_1`.
- Kata kunci deteksi maksud di `src/engine/intents.js` (berbasis kata kunci, belum AI).
- Status tambahan `batal`.

## Struktur

```
src/config/business.js     pengaturan bisnis (produk, harga, follow up)
src/engine/intents.js      deteksi maksud pesan
src/engine/flow.js         alur penjualan dan status lead
src/engine/followup.js     jadwal follow up
src/engine/admin.js        perintah admin
src/bot.js                 menyatukan alur, penyimpanan, pengirim
src/channels/whatsappCloud.js  jalur resmi: kirim pesan + baca webhook
src/channels/baileys.js        jalur gratis: WA biasa lewat scan QR
src/engine/blast.js            aturan blast pelan (kuota, jeda, jam)
src/wa.js                      jalankan bot jalur gratis + blast (npm run wa)
src/dashboard/                 halaman pengaturan di browser (localhost:3000)
src/config/settings.js         simpan/validasi pengaturan dari halaman
src/engine/learn.js            Buku Jawaban: kata kunci, pencocokan, catat pesan tak terjawab
src/store/learnStore.js        simpan Buku Jawaban, pesan tak terjawab, usulan admin
src/store/jsonStore.js     penyimpanan lead (file JSON)
src/server.js              server webhook + endpoint admin
src/cli/simulate.js        simulator di terminal
test/                      tes otomatis (npm test)
```

## Update dan menyalakan bot di Windows (klik dua kali)

- `JALANKAN-BOT.bat`: menyalakan bot (sama dengan `npm run wa`).
- `UPDATE-BOT.bat`: tutup dulu jendela bot, lalu klik dua kali. Mengunduh versi
  terbaru dari GitHub, memasangnya tanpa menyentuh `data\` (toko, produk, lead,
  login WhatsApp) dan `.env`, menjalankan `npm install`, lalu menyalakan bot lagi.
