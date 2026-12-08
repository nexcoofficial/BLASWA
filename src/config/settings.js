// Pengaturan toko yang bisa diubah dari halaman pengaturan (dashboard).
// Disimpan di data/settings.json dan menimpa nilai bawaan di business.js.
// Bot membaca objek `business` setiap kali membalas, jadi perubahan langsung
// berlaku tanpa restart.

import fs from 'node:fs';
import path from 'node:path';
import { business } from './business.js';

export const EDITABLE_KEYS = [
  'storeName', 'botName', 'packages', 'maxDiscountPercent', 'maxNegoRounds',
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

// Periksa dan rapikan masukan dari halaman pengaturan. Melempar Error berbahasa
// Indonesia kalau ada yang salah, supaya bisa ditampilkan ke pengguna.
export function validateSettings(input) {
  const s = input || {};
  const out = {
    storeName: str(s.storeName, 'Nama toko', { max: 80 }),
    botName: str(s.botName, 'Nama asisten', { max: 40 }),
    packages: list(s.packages, 'Paket').map((p, i) => ({
      id: String(i + 1),
      name: str(p.name, `Nama paket ${i + 1}`, { max: 80 }),
      price: num(p.price, `Harga paket ${i + 1}`, { min: 1 }),
      desc: str(p.desc, `Keterangan paket ${i + 1}`, { max: 120, required: false }),
    })),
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
      keywords: (Array.isArray(z.keywords) ? z.keywords : String(z.keywords || '').split(/[,\n]/))
        .map((k) => String(k).trim().toLowerCase()).filter(Boolean),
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
  if (!out.packages.length) throw new Error('Minimal harus ada 1 paket');
  if (out.packages.length > 9) throw new Error('Maksimal 9 paket (pembeli memilih dengan angka 1-9)');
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
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  applySettings(validateSettings({ ...currentSettings(), ...saved }));
  return true;
}

export function saveSettings(file, input) {
  const clean = validateSettings(input);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(clean, null, 2));
  fs.renameSync(`${file}.tmp`, file);
  applySettings(clean);
  return clean;
}
