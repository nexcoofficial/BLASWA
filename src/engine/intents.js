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
  catalog: ['katalog', 'produk', 'koleksi', 'pilihan', 'list', 'daftar', 'foto', 'gambar', 'model', 'ada apa saja', 'ada apa aja', 'jual apa'],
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
export function has(norm, phrase) {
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

  // "tanya produk ini" menunjuk satu produk dari iklan, bukan minta katalog
  const normCat = norm.replace(/\bprodu[ck]\s*(ini|itu|tersebut|nya|yg ini)\b/g, ' ');
  if (hasAny(normCat, LIST.catalog)) out.add('catalog');

  const productId = pickProduct(norm);
  if (productId) out.add('choose');

  return { norm, intents: out, productId, quantity: pickQuantity(norm), number: bareNumber(norm) };
}

// "2", "no 2", "nomor 2", "produk 2" -> 2
export function bareNumber(norm) {
  const m = norm.match(/^(?:no|nomor|nmr|produk|paket|pilih|yang)?\s*(\d{1,2})$/);
  return m ? Number(m[1]) : null;
}

// Pelanggan memilih produk dengan angka urutan, nama produk, atau kata kuncinya.
export function pickProduct(norm, products = business.products) {
  const n = bareNumber(norm);
  if (n != null) return products[n - 1]?.id ?? null;
  for (const p of products) {
    if (norm.includes(normalize(p.name))) return p.id;
  }
  for (const p of products) {
    if ((p.keywords || []).some((k) => k && normalize(k).length >= 3 && has(norm, normalize(k)))) return p.id;
  }
  return null;
}

// Varian dengan angka urutan atau nama ("hitam", "yang coklat")
export function pickVariant(norm, variants = []) {
  const n = bareNumber(norm);
  if (n != null) return variants[n - 1]?.name ?? null;
  const v = variants.find((x) => has(norm, normalize(x.name)));
  return v ? v.name : null;
}

export function pickQuantity(norm) {
  const m = norm.match(/(\d+)\s*(pcs|pc|buah|biji|unit|botol|box|pak|lusin)/);
  if (m) return Number(m[1]) * (m[2] === 'lusin' ? 12 : 1);
  return null;
}
