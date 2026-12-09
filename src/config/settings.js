// Pengaturan toko yang bisa diubah dari halaman pengaturan (dashboard).
// Disimpan di data/settings.json dan menimpa nilai bawaan di business.js.
// Bot membaca objek `business` setiap kali membalas, jadi perubahan langsung
// berlaku tanpa restart.

import fs from 'node:fs';
import path from 'node:path';
import { business } from './business.js';

export const EDITABLE_KEYS = [
  'storeName', 'botName', 'products', 'maxDiscountPercent', 'maxNegoRounds',
  'payment', 'shippingZones', 'followUps', 'paymentReminder', 'blast',
];

const str = (v, field, { max = 2000, required = true } = {}) => {
  const s = String(v ?? '').trim();
  if (required && !s) throw new Error(`${field} wajib diisi`);
  if (s.length > max) throw new Error(`${field} terlalu panjang (maks ${max} huruf)`);
  return s;
};
const num = (v, field, { min = 0, max = 1e9, int = true } = {}) => {
  const raw = String(v ?? '').trim();
  // "8.000" dan "Rp8.000" dibaca 8000 (titik = pemisah ribuan)
  const n = raw === '' ? NaN : Number(raw.replace(/[^\d-]/g, ''));
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${field} harus angka antara ${min} dan ${max}`);
  return int ? Math.round(n) : n;
};
const list = (v, field) => {
  if (!Array.isArray(v)) throw new Error(`${field} harus berupa daftar`);
  return v;
};

const optNum = (v, field, opts) => (v === null || v === undefined || String(v).trim() === '' ? null : num(v, field, opts));
const words = (v) => (Array.isArray(v) ? v : String(v || '').split(/[,\n]/))
  .map((k) => String(k).trim().toLowerCase()).filter(Boolean);
// Nama file foto produk: hanya huruf/angka/-/_ dan .jpg/.png/.webp (tidak boleh keluar folder)
const IMAGE_RE = /^[a-z0-9_-]{1,80}\.(jpg|jpeg|png|webp)$/i;

function cleanProduct(p, i) {
  const label = `produk ${i + 1}`;
  const image = String(p?.image || '').trim();
  if (image && !IMAGE_RE.test(image)) throw new Error(`Foto ${label} tidak valid`);
  const variants = list(p?.variants || [], `Pilihan ${label}`)
    .filter((v) => String(v?.name ?? '').trim())
    .map((v, j) => ({
      name: str(v.name, `Nama pilihan ${j + 1} ${label}`, { max: 40 }),
      price: optNum(v.price, `Harga pilihan ${j + 1} ${label}`, { min: 1 }),
      stock: optNum(v.stock, `Stok pilihan ${j + 1} ${label}`),
    }));
  return {
    id: String(i + 1),
    name: str(p?.name, `Nama ${label}`, { max: 80 }),
    price: num(p?.price, `Harga ${label}`, { min: 1 }),
    image,
    stock: optNum(p?.stock, `Stok ${label}`),
    desc: str(p?.desc, `Keterangan ${label}`, { max: 300, required: false }),
    variants: variants.slice(0, 20),
    keywords: words(p?.keywords).slice(0, 20),
  };
}

// Pengaturan versi lama memakai "packages" (paket): ubah jadi produk
function upgradeOld(saved) {
  if (saved && !saved.products && Array.isArray(saved.packages)) {
    saved.products = saved.packages.map((p) => ({ name: p.name, price: p.price, desc: p.desc, variants: [], keywords: [] }));
  }
  if (saved) delete saved.packages;
  return saved;
}

// Periksa dan rapikan masukan dari halaman pengaturan. Melempar Error berbahasa
// Indonesia kalau ada yang salah, supaya bisa ditampilkan ke pengguna.
export function validateSettings(input) {
  const s = input || {};
  const out = {
    storeName: str(s.storeName, 'Nama toko', { max: 80 }),
    botName: str(s.botName, 'Nama asisten', { max: 40 }),
    products: list(s.products, 'Produk').map((p, i) => cleanProduct(p, i)),
    maxDiscountPercent: num(s.maxDiscountPercent, 'Diskon maksimal', { max: 90 }),
    maxNegoRounds: num(s.maxNegoRounds, 'Jumlah nego', { min: 1, max: 5 }),
    payment: {
      transferInfo: str(s.payment?.transferInfo, 'Info rekening', { max: 300 }),
      transferPerks: list(s.payment?.transferPerks || [], 'Keuntungan transfer')
        .map((x) => String(x).trim()).filter(Boolean).slice(0, 6),
      transferBonus: str(s.payment?.transferBonus, 'Bonus transfer', { max: 120, required: false }),
      codPersuasionRounds: num(s.payment?.codPersuasionRounds ?? 2, 'Jumlah bujukan COD', { max: 2 }),
      codAllowed: Boolean(s.payment?.codAllowed),
      codNote: str(s.payment?.codNote, 'Catatan COD', { max: 300, required: false }),
    },
    shippingZones: list(s.shippingZones, 'Zona ongkir').map((z, i) => ({
      name: str(z.name, `Nama zona ${i + 1}`, { max: 60 }),
      fee: num(z.fee, `Ongkir zona ${i + 1}`),
      keywords: words(z.keywords),
    })),
    followUps: list(s.followUps || [], 'Follow up').map((f, i) => ({
      delayHours: num(f.delayHours, `Jeda follow up ${i + 1}`, { min: 1, max: 720 }),
      text: str(f.text, `Isi follow up ${i + 1}`, { max: 600 }),
    })),
    paymentReminder: str(s.paymentReminder, 'Pengingat bayar', { max: 600, required: false }),
    blast: {
      perDay: num(s.blast?.perDay, 'Blast per hari', { min: 1, max: 1000 }),
      minDelaySec: num(s.blast?.minDelaySec, 'Jeda minimal', { min: 5, max: 3600 }),
      maxDelaySec: num(s.blast?.maxDelaySec, 'Jeda maksimal', { min: 5, max: 3600 }),
      startHour: num(s.blast?.startHour, 'Jam mulai', { max: 23 }),
      endHour: num(s.blast?.endHour, 'Jam selesai', { min: 1, max: 24 }),
    },
  };
  if (!out.products.length) throw new Error('Minimal harus ada 1 produk');
  if (out.products.length > 30) throw new Error('Maksimal 30 produk');
  if (!out.shippingZones.length) throw new Error('Minimal harus ada 1 zona ongkir');
  for (const z of out.shippingZones) if (!z.keywords.length) throw new Error(`Zona "${z.name}" belum punya kata kunci kota/provinsi`);
  if (out.blast.minDelaySec > out.blast.maxDelaySec) throw new Error('Jeda minimal tidak boleh lebih besar dari jeda maksimal');
  if (out.blast.startHour >= out.blast.endHour) throw new Error('Jam mulai blast harus sebelum jam selesai');
  return out;
}

export function currentSettings() {
  return JSON.parse(JSON.stringify(Object.fromEntries(EDITABLE_KEYS.map((k) => [k, business[k]]))));
}

export function applySettings(clean) {
  for (const k of EDITABLE_KEYS) if (clean[k] !== undefined) business[k] = clean[k];
}

export function loadSettings(file) {
  if (!fs.existsSync(file)) return false;
  const saved = upgradeOld(JSON.parse(fs.readFileSync(file, 'utf8')));
  applySettings(validateSettings({ ...currentSettings(), ...saved }));
  return true;
}

export function saveSettings(file, input) {
  upgradeOld(input);
  const clean = validateSettings(input);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(clean, null, 2));
  fs.renameSync(`${file}.tmp`, file);
  applySettings(clean);
  return clean;
}

// Kurangi stok setelah pesanan lunas/COD. Mengembalikan true kalau ada yang berubah.
export function decrementStock(file, { productId, variant, qty }) {
  const p = (business.products || []).find((x) => x.id === productId);
  if (!p) return false;
  const v = (p.variants || []).find((x) => x.name === variant);
  let changed = false;
  if (v && v.stock != null) { v.stock = Math.max(0, v.stock - qty); changed = true; }
  if (p.stock != null) { p.stock = Math.max(0, p.stock - qty); changed = true; }
  if (changed && file) saveSettings(file, currentSettings());
  return changed;
}
