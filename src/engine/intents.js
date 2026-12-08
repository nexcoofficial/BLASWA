// Deteksi maksud pesan pelanggan dengan kata kunci Bahasa Indonesia.
// Sederhana dan bisa diprediksi. Kalau nanti butuh lebih pintar, ganti fungsi
// detectIntents dengan model AI tanpa mengubah alur di flow.js.

import { business } from '../config/business.js';

const LIST = {
  optout: ['stop', 'berhenti', 'jangan hubungi', 'unsubscribe', 'jangan kirim'],
  reject: [
    'tidak jadi', 'gak jadi', 'ga jadi', 'nggak jadi', 'enggak jadi', 'batal',
    'tidak tertarik', 'gak tertarik', 'ga tertarik', 'nggak tertarik', 'ga minat',
    'gak minat', 'tidak minat', 'nanti saja', 'nanti aja', 'lain kali',
  ],
  nego: [
    'mahal', 'kurang', 'diskon', 'nego', 'potongan', 'murahin', 'lebih murah',
    'korting', 'promo', 'harga pas', 'bisa turun',
  ],
  buy: [
    'order', 'pesan', 'beli', 'ambil', 'deal', 'checkout', 'jadi', 'mau yang',
    'kirim', 'gas', 'langsung', 'transfer', 'sepakat',
  ],
  price: ['harga', 'berapa', 'brp', 'hrg', 'price', 'pricelist', 'katalog', 'paket'],
  paid: ['sudah transfer', 'udah transfer', 'sudah tf', 'udah tf', 'sudah bayar', 'udah bayar', 'bukti'],
  yes: ['ya', 'iya', 'iyaa', 'yaa', 'boleh', 'mau', 'oke', 'ok', 'okey', 'siap', 'yes', 'y', 'setuju', 'bisa'],
  no: ['tidak', 'gak', 'ga', 'nggak', 'engga', 'enggak', 'no', 'tdk', 'ndak'],
  greeting: [
    'halo', 'hallo', 'hai', 'hi', 'assalamualaikum', 'assalamu', 'pagi', 'siang',
    'sore', 'malam', 'permisi', 'info', 'min', 'kak',
  ],
  cod: ['cod', 'codnya', 'bayar di tempat', 'bayar ditempat', 'cash on delivery', 'bayar dirumah', 'bayar di rumah', 'bayar pas sampai', 'bayar kalau sampai'],
  ongkir: ['ongkir', 'ongkirnya', 'ongkosnya', 'ongkos kirim', 'ongkos', 'biaya kirim', 'biaya pengiriman', 'ekspedisi', 'kurir'],
  reseller: ['reseller', 'jual lagi', 'dijual', 'dropship', 'grosir', 'partai', 'usaha'],
};

export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Cocokkan kata utuh atau frasa, supaya "ga" tidak cocok dengan "harga".
function has(norm, phrase) {
  const re = new RegExp(`(^|\\s)${phrase.replace(/\s+/g, '\\s+')}(\\s|$)`);
  return re.test(norm);
}

function hasAny(norm, list) {
  return list.some((p) => has(norm, p));
}

export function detectIntents(text) {
  const norm = normalize(text);
  const out = new Set();

  if (hasAny(norm, LIST.optout)) out.add('optout');
  if (hasAny(norm, business.handoffKeywords)) out.add('handoff');
  if (hasAny(norm, LIST.paid)) out.add('paid');

  const rejected = hasAny(norm, LIST.reject);
  if (rejected) out.add('reject');
  if (hasAny(norm, LIST.nego)) out.add('nego');
  // "ga jadi" mengandung "jadi": jangan dianggap mau beli
  if (!rejected && hasAny(norm, LIST.buy)) out.add('buy');
  if (hasAny(norm, LIST.price)) out.add('price');
  if (!rejected && hasAny(norm, LIST.yes)) out.add('yes');
  if (hasAny(norm, LIST.no)) out.add('no');
  if (hasAny(norm, LIST.greeting)) out.add('greeting');
  if (hasAny(norm, LIST.reseller)) out.add('reseller');
  if (hasAny(norm, LIST.cod)) out.add('cod');
  if (hasAny(norm, LIST.ongkir)) out.add('ongkir');

  const pkg = pickPackage(norm);
  if (pkg) out.add('choose');

  return { norm, intents: out, packageId: pkg, quantity: pickQuantity(norm) };
}

// Pelanggan memilih paket dengan angka ("2", "paket 2", "no 2") atau nama paket.
export function pickPackage(norm) {
  for (const p of business.packages) {
    if (norm === p.id || has(norm, `paket ${p.id}`) || has(norm, `no ${p.id}`) || has(norm, `nomor ${p.id}`)) {
      return p.id;
    }
    if (norm.includes(normalize(p.name))) return p.id;
  }
  return null;
}

export function pickQuantity(norm) {
  const m = norm.match(/(\d+)\s*(pcs|pc|buah|biji|unit|botol|box|pak|lusin)/);
  if (m) return Number(m[1]) * (m[2] === 'lusin' ? 12 : 1);
  return null;
}
