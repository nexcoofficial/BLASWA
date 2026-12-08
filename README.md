# BLASWA: bot balas WhatsApp sampai closing

Versi pertama bot penjualan WhatsApp. Bot membalas chat pelanggan, menggali
kebutuhan, menawarkan paket, melayani nego, mengambil data pengiriman sampai
closing, mengirim follow up otomatis, dan mengoper ke admin manusia kapan saja.

Tanpa dependensi tambahan: cukup Node.js 20 ke atas.

## Alur percakapan

```
Pesan pertama ──► SALAM + tanya nama          status: baru
                  (kalau langsung tanya harga, langsung ke PENAWARAN)
      │
      ▼
KUALIFIKASI: pakai sendiri / jual lagi, berapa pcs   status: tertarik
      │
      ▼
PENAWARAN: daftar paket + rekomendasi ⭐
      │  pilih angka            │ "mahal", "diskon"        │ "ga jadi"
      ▼                         ▼                          ▼
CLOSING ◄── "ya/deal" ── NEGO (diskon bertahap)      BATAL
status: closing          status: nego
      │                  lewat batas nego ──► ADMIN
      ▼
Minta nama, alamat, no HP ──► kirim ringkasan + cara bayar ──► notif admin
      │
      ▼
"sudah transfer" / foto bukti ──► notif admin untuk cek ──► SELESAI
```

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

## Pasang di Railway (server online)

GitHub Pages tidak bisa menjalankan bot ini karena hanya untuk halaman statis.
Railway menjalankan `node src/server.js` langsung dari repo ini (`railway.json`).

1. Di railway.com: New Project > Deploy from GitHub repo > pilih repo ini, branch `main`.
2. Tab Variables: isi `WA_TOKEN`, `WA_PHONE_NUMBER_ID`, `WA_VERIFY_TOKEN`,
   `WA_APP_SECRET`, `ADMIN_NUMBERS`, `ADMIN_KEY`. Jangan isi `PORT`, Railway yang mengatur.
3. Klik kanan service > Attach Volume, mount path bebas (mis. `/data`).
   Bot otomatis menyimpan `leads.json` di volume itu, jadi lead tidak hilang saat deploy ulang.
4. Settings > Networking > Generate Domain. Webhook = `https://<domain>/webhook`.
5. Cek `https://<domain>/health` harus menjawab `{"ok": true}`.

## Yang masih TEBAKAN (wajib disesuaikan)

Semua ada di `src/config/business.js` kecuali disebut lain:
- Nama toko, nama bot, daftar paket dan harga.
- Diskon maksimal 10% dalam 2 ronde nego; harga diskon dibulatkan ke ribuan.
- Aturan rekomendasi paket (jual lagi atau ≥5 pcs → paket reseller; 1 pcs → paket hemat) di `src/engine/flow.js`.
- Info pembayaran (rekening contoh dan COD).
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
src/channels/whatsappCloud.js  kirim pesan + baca webhook WhatsApp
src/store/jsonStore.js     penyimpanan lead (file JSON)
src/server.js              server webhook + endpoint admin
src/cli/simulate.js        simulator di terminal
test/                      tes otomatis (npm test)
```
