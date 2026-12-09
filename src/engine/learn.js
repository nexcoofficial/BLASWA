// "Belajar": Buku Jawaban (FAQ) yang diisi pemilik toko, dan catatan pesan
// pembeli yang belum bisa dijawab bot. Tanpa AI: dicocokkan lewat kata kunci.

import { business } from '../config/business.js';
import { normalize } from './intents.js';

// Kata yang terlalu umum untuk jadi kata kunci. Juga kata-kata urusan jualan
// (harga, ongkir, cod...) supaya Buku Jawaban tidak menyerobot aturan jualan.
const STOP = new Set(`
  kak ka kakak min admin gan sis bro mas mbak bang bu pak om tante
  apa apakah ya yah yaa iya ga gak nggak tidak tdk bisa bs boleh mau ingin pengen
  ini itu yang yg dan dan atau di ke dari dengan dgn untuk utk buat sama aja saja
  ada adakah gimana bagaimana gmn kenapa mengapa kapan dimana mana siapa berapa brp
  saya aku sy gue gw kamu anda kalian kita kami nya sih dong deh kok lah kah nih tuh
  udah sudah belum blm masih lagi juga jg tapi tp kalau kalo klo jika
  halo hai hallo permisi pagi siang sore malam assalamualaikum terima kasih makasih thanks
  harga hrg ongkir ongkos cod transfer tf bayar diskon murah mahal nego order pesan beli
`.split(/\s+/).filter(Boolean));

// Buang akhiran umum supaya "bahannya" cocok dengan "bahan"
function stem(w) {
  return w.replace(/(nya|kah|lah|pun)$/, '') || w;
}

function words(text) {
  return normalize(text).split(' ').filter(Boolean).map(stem);
}

// Kata kunci otomatis dari pertanyaan pembeli (dipakai saat menyimpan jawaban)
export function extractKeywords(text, max = 4) {
  const out = [];
  for (const w of words(text)) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w) || out.includes(w)) continue;
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

// Cari jawaban terbaik di Buku Jawaban. Kata kunci boleh berupa frasa ("kirim besok").
export function matchFaq(text, faq = business.faq || []) {
  const ws = words(text);
  const joined = ` ${ws.join(' ')} `;
  let best = null;
  for (const f of faq) {
    let score = 0;
    for (const k of f.keywords || []) {
      const kw = words(k).join(' ');
      if (kw && joined.includes(` ${kw} `)) score += kw.includes(' ') ? 2 : 1;
    }
    if (score > 0 && (!best || score > best.score)) best = { faq: f, score };
  }
  return best ? best.faq : null;
}

// Catat pesan yang tidak dipahami. Pesan yang sama (setelah dinormalkan) digabung.
export function recordUnanswered(list, { text, phone, now = Date.now() }) {
  const key = words(text).join(' ');
  if (!key) return list;
  let item = list.find((x) => x.key === key);
  if (!item) {
    item = { id: `u${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, key, text, count: 0, phones: [], firstAt: now };
    list.push(item);
  }
  item.count += 1;
  item.lastAt = now;
  item.text = text;
  if (phone && !item.phones.includes(phone)) item.phones = [...item.phones, phone].slice(-20);
  return list;
}
