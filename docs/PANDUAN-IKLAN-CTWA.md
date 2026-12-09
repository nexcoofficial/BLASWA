# Panduan Iklan Click-to-WhatsApp (CTWA) untuk NexcoChat

Iklan CTWA = iklan di Facebook/Instagram dengan tombol "Kirim pesan WhatsApp". Orang yang klik langsung masuk ke chat WhatsApp kamu, lalu bot NexcoChat yang membalas.

**NexcoChat tidak membuat atau menayangkan iklan.** Iklannya dibuat di Meta Ads Manager (milik Facebook). NexcoChat hanya menangkap chat yang masuk dan menandai dari iklan mana asalnya.

## Baca dulu: yang pasti dan yang belum pasti

- **Pasti:** NexcoChat sudah mencoba membaca tanda "chat ini dari iklan" (judul iklan, ID iklan) dan menampilkannya di Inbox + menu Iklan & Link.
- **Belum pasti:** Nomor kamu tersambung lewat jalur tidak resmi (scan QR). Saya TIDAK menemukan keterangan resmi dari Meta bahwa jalur ini selalu menerima data iklan. Jadi kita pakai **dua pengaman** (lihat Langkah 3): tanda otomatis dari iklan, dan **kode di pesan awal** sebagai cadangan yang pasti jalan.
- **Syarat dari Meta (setahu saya, cek lagi di layar Ads Manager):** nomor yang dipakai untuk iklan biasanya harus nomor **WhatsApp Business (aplikasi hijau)** yang disambungkan ke Halaman Facebook. WhatsApp biasa (bukan Business) umumnya tidak bisa dipakai sebagai tujuan iklan. Kalau nomor bot kamu WhatsApp biasa, ganti ke aplikasi WhatsApp Business dulu (gratis, nomor tetap sama).
- **Risiko:** iklan akan mengirim orang banyak ke nomor yang tidak resmi. Kalau chat masuk banyak dan bot balas sangat cepat ke banyak orang, nomor bisa lebih rawan dibatasi WhatsApp. Pakai nomor cadangan, mulai dari anggaran kecil.

## Langkah 1: Siapkan di NexcoChat (5 menit)

1. Buka dasbor NexcoChat → menu **Iklan & Link**.
2. Buat satu link untuk iklan ini. Isi nama (contoh: `Iklan Tas Test 1`), kode pendek (contoh: `AD01`), dan pesan awal (contoh: `Halo kak, mau tanya tas ini`).
3. Salin link `wa.me` yang muncul. Pesan awalnya otomatis berisi `(kode: AD01)`.
4. Pastikan produk sudah ada di menu **Produk** dan bot sudah dites membalas dengan benar.

## Langkah 2: Buat iklan kecil di Meta Ads Manager

Ini dikerjakan sendiri oleh kamu di Facebook. Tampilan Meta sering berubah, jadi nama tombol bisa sedikit beda.

1. Buka **adsmanager.facebook.com** (butuh Halaman Facebook).
2. Klik **Buat**. Pilih tujuan **Penjualan** atau **Interaksi/Pesan**.
3. Di bagian lokasi chat/konversi, pilih **Aplikasi perpesanan → WhatsApp**.
4. Sambungkan nomor WhatsApp Business kamu ke Halaman Facebook bila diminta (akan ada kode verifikasi ke nomor itu).
5. Atur: anggaran harian kecil (contoh Rp25.000-50.000), jalankan minimal 3-7 hari, target orang Indonesia dan usia sesuai pembelimu.
6. Buat tampilan iklan: foto/video produk, teks singkat, tombol **Kirim pesan WhatsApp**.
7. **Penting:** di bagian pesan awal ("pesan selamat datang"/"pesan yang sudah terisi"), tulis pesan yang berisi kode, contoh: `Halo kak, mau tanya tas ini (kode: AD01)`. Ini pengaman supaya NexcoChat pasti tahu chat berasal dari iklan ini, walau data iklan otomatis tidak terbaca.
8. Terbitkan. Iklan biasanya perlu ditinjau Meta dulu (beberapa jam sampai 1 hari).

## Langkah 3: Cek hasilnya di NexcoChat

1. Setelah iklan tayang, tunggu ada yang klik. Atau tes sendiri: pakai HP lain, klik iklanmu, kirim pesan ke nomor bot (jangan dari nomor bot sendiri).
2. Buka **Inbox**. Chat baru dari iklan punya label **Iklan** (atau kode `AD01`). Di panel info pelanggan ada baris **Asal** berisi judul iklan atau kode.
3. Buka menu **Iklan & Link**. Di sana ada tabel: berapa chat, lead, dan closing per iklan/kode.
4. Di jendela hitam bot (JALANKAN-BOT) akan muncul tulisan seperti `Pesan dari 628xxx: ... [dari iklan: Promo Tas]` kalau data iklan terbaca otomatis.

Cara membaca:
- Label **Iklan: judul** → data otomatis terbaca. Bagus.
- Label **Link AD01** saja → data otomatis tidak terbaca, tapi kode cadangan bekerja. Tetap cukup untuk menghitung hasil.
- Label **Langsung** padahal dari iklan → pembeli menghapus kode di pesan awal, atau dia sudah pernah chat sebelumnya (asal hanya dicatat dari chat pertama).

## Langkah 4: Evaluasi (setelah 3-7 hari)

- Bandingkan di **Iklan & Link**: jumlah chat vs jumlah closing per iklan.
- Biaya per chat = uang yang terpakai di Ads Manager ÷ jumlah chat dari iklan itu.
- Kalau chat banyak tapi closing sedikit, periksa balasan bot di Inbox. Kalau chat sedikit, ganti foto/teks iklan.
- Jangan naikkan anggaran sebelum ada minimal beberapa closing.

## Hal yang tidak bisa dilakukan NexcoChat (saat ini)

- Mengirim data closing balik ke Meta supaya iklan makin pintar (butuh jalur resmi WhatsApp Business API).
- Menjamin data iklan selalu terbaca di jalur QR.
