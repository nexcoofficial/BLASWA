// Blast pelan untuk jalur WA biasa (scan QR). Tujuannya mengurangi risiko nomor
// diblokir: jumlah per hari dibatasi, jeda acak antar pesan, hanya di jam kerja,
// isi pesan bervariasi, dan nomor yang sudah dikirimi atau minta berhenti dilewati.
// Tetap TIDAK ADA jaminan nomor aman: WhatsApp bisa memblokir kapan saja.

import { STAGE, newLead, tierText } from './flow.js';
import { formatRupiah } from '../config/business.js';

export const BLAST_DEFAULTS = {
  perDay: 50,        // maksimal pesan blast per hari
  minDelaySec: 45,   // jeda acak antar pesan (detik)
  maxDelaySec: 120,
  startHour: 8,      // hanya kirim antara jam 08:00
  endHour: 20,       // sampai 20:00 (jam laptop)
};

// Ubah 08xx / +62 xx / 62-xx jadi 62xx. Kembalikan null kalau bukan nomor HP.
export function normalizePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  return /^62\d{8,13}$/.test(d) ? d : null;
}

// Baca daftar nomor: satu per baris, "nomor" atau "nomor,nama". Baris # diabaikan.
export function parseList(text) {
  const seen = new Set();
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const [num, ...rest] = t.split(/[,;\t]/);
    const phone = normalizePhone(num);
    if (!phone || seen.has(phone)) continue;
    seen.add(phone);
    out.push({ phone, name: rest.join(' ').trim() });
  }
  return out;
}

// Isi {nama}, {produk}, {harga}, lalu pilih acak satu dari {Halo|Hai|Permisi}
// supaya pesan tidak kembar.
export function renderMessage(template, { name = '', produk = '', harga = '' } = {}, rand = Math.random) {
  let s = String(template).replace(/\{nama\}/gi, name || 'Kak')
    .replace(/\{produk\}/gi, produk).replace(/\{harga\}/gi, harga);
  s = s.replace(/\{([^{}]*\|[^{}]*)\}/g, (_, opts) => {
    const list = opts.split('|');
    return list[Math.floor(rand() * list.length)];
  });
  return s.replace(/Kak Kak/g, 'Kak').trim();
}

export function dayKey(now) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function randomDelayMs(cfg = BLAST_DEFAULTS, rand = Math.random) {
  return Math.round((cfg.minDelaySec + rand() * (cfg.maxDelaySec - cfg.minDelaySec)) * 1000);
}

// log: { sent: { [phone]: timestamp }, invalid: { [phone]: timestamp }, perDay: { [YYYY-MM-DD]: jumlah } }
// invalid = nomor yang tidak punya WhatsApp.
// Mengembalikan { contact } untuk dikirim sekarang, atau { wait: alasan }.
export function nextToSend({ list, log, store, now = Date.now(), cfg = BLAST_DEFAULTS }) {
  const hour = new Date(now).getHours();
  if (hour < cfg.startHour || hour >= cfg.endHour) return { wait: 'di_luar_jam' };
  if ((log.perDay[dayKey(now)] || 0) >= cfg.perDay) return { wait: 'kuota_harian_habis' };
  for (const c of list) {
    if (log.sent[c.phone] || log.invalid?.[c.phone]) continue;
    const lead = store?.get(c.phone);
    if (lead && lead.stage === STAGE.OPTOUT) continue; // pernah minta berhenti
    if (lead) continue; // sudah pernah chat, biarkan bot/admin yang urus
    return { contact: c };
  }
  return { wait: 'selesai' };
}

export function markSent(log, phone, now = Date.now()) {
  log.sent[phone] = now;
  const k = dayKey(now);
  log.perDay[k] = (log.perDay[k] || 0) + 1;
  return log;
}

export function summary({ list, log, now = Date.now(), cfg = BLAST_DEFAULTS }) {
  const done = list.filter((c) => log.sent[c.phone]).length;
  const invalid = list.filter((c) => log.invalid?.[c.phone]).length;
  return `Blast: ${done}/${list.length} nomor terkirim, ${invalid} bukan nomor WA. Hari ini ${log.perDay[dayKey(now)] || 0}/${cfg.perDay}. `
    + `Jam kirim ${cfg.startHour}:00-${cfg.endHour}:00, jeda ${cfg.minDelaySec}-${cfg.maxDelaySec} detik.`;
}

// Nilai {produk} dan {harga} untuk produk yang dikirim lewat blast
export function productVars(product) {
  if (!product) return {};
  return { produk: product.name, harga: tierText(product) || formatRupiah(product.price) };
}

// Setelah blast terkirim: catat penerima sebagai lead supaya muncul di Inbox,
// dan ingat produk yang dikirim supaya balasannya langsung dilayani untuk produk itu.
export function blastLead({ store, phone, name, text, product, withPhoto = false, now = Date.now() }) {
  const lead = store.get(phone) || newLead(phone, now, null);
  if (name && !lead.name) lead.name = name;
  if (!lead.source) lead.source = { type: 'blast', name: product ? product.name : null };
  lead.blastProductId = product ? product.id : null;
  lead.lastOutboundAt = now;
  lead.history.push({ from: 'bot', text: `[blast${withPhoto ? ' + media' : ''}] ${text}`, at: now });
  return store.save(lead);
}
