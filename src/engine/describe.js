// Merapikan data produk hasil impor dan menjawab pertanyaan pembeli dari detail
// produk, tanpa AI: cukup mencocokkan kata. Dipakai server, bot, dan halaman
// pengaturan (lewat /describe.js), jadi file ini tidak boleh mengimpor apa pun.

// ---------- Varian ----------

// Tombol "Share on Messenger" dll. yang ikut terbaca sebagai varian oleh tombol bookmark lama
// Bagian nama varian yang sebenarnya tombol halaman (bagikan, tambah/kurangi jumlah)
const JUNK_PART = /^(share on\s+\S+|bagikan( ke| di)?\s*\S*|decrease|increase|kurangi|tambah|kuantitas|quantity|[-+])$/i;
const JUNK_VARIANT = /^(share on|bagikan)\b/i;

export function cleanVariantName(name) {
  return String(name || '').split(/\s*\/\s*/).map((p) => p.trim()).filter((p) => p && !JUNK_PART.test(p)).join(' / ');
}

// Bersihkan nama varian, buang yang kosong/sampah, gabungkan yang namanya sama
export function cleanVariants(list = []) {
  const seen = new Set();
  const out = [];
  for (const v of list || []) {
    const name = cleanVariantName(v?.name);
    if (!name || JUNK_VARIANT.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const changed = name !== String(v?.name || '').trim();
    // Kalau nama berubah, status 'habis' hasil membaca tombol sampah tidak bisa dipercaya
    out.push(changed ? { ...v, name, soldOut: false } : { ...v, name });
  }
  return out;
}

// "Hitam / L", "Hitam / XL", "Navy / L" -> ["Hitam, Navy", "L, XL"]
export function variantGroups(variants = []) {
  const groups = [];
  for (const v of variants) {
    String(v.name || '').split(/\s*\/\s*/).forEach((part, i) => {
      if (!part) return;
      groups[i] ||= [];
      if (!groups[i].includes(part)) groups[i].push(part);
    });
  }
  return groups.filter((g) => g.length);
}

// ---------- Deskripsi ----------

const SEO = /(harga murah di shopee|gratis ongkir|promo cod|cashback|cek review|beli .* di shopee|shopee)/i;
// Kalimat basa-basi toko yang tidak menjelaskan produk
const SHOP_TALK = /(selamat datang|toko (resmi|kami)|kami adalah|semua produk di toko|tentang (kualitas|evaluasi|pengiriman|layanan)|bintang( lima| 5)?|ulasan|komentar|terima ?kasih|ikuti toko|follow|informasi pribadi|dikirim dalam \d|pesanan anda|silakan tinggalkan|jangan ragu|happy shopping|selamat berbelanja)/i;
const SHOUT = (l) => l.length > 25 && l === l.toUpperCase() && /[A-Z]/.test(l);

function sentenceCase(l) {
  if (!SHOUT(l)) return l;
  const s = l.toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Baris-baris detail yang bersih: tanpa hashtag, tanpa teks iklan Shopee, tanpa simbol hias
export function detailLines(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .split(/\n+/)
    .map((l) => l.replace(/^[\s\-•*▪●◆◇►▶✓✔✅☑️⭐✨🔥👉➡️➤>]+/u, '').replace(/\s+/g, ' ').trim())
    .map((l) => l.replace(/^[~=_*\s]+|[~=_*\s]+$/g, '').trim())
    .filter((l) => l && !/^#/.test(l) && !SEO.test(l) && !SHOP_TALK.test(l) && !/^(#\S+\s*)+$/.test(l));
}

// Detail lengkap yang disimpan (dipakai bot menjawab pertanyaan)
export function cleanDetail(text, max = 3000) {
  return detailLines(text).join('\n').slice(0, max);
}

// Kata yang menandai baris berisi keterangan penting
const SPEC = /\b(bahan|material|kain|ukuran|size|lingkar|ld|pb|panjang|lebar|tinggi|berat|isi|kapasitas|warna|model|fitur|garansi|baterai|daya|cocok|tersedia|all ?size|fit to|bisa dipakai|ringan|adem|tebal|tipis|elastis|anti|tahan|waterproof)\b/i;
const HEADER = /^(keunggulan|deskripsi|spesifikasi|detail|informasi|catatan|note|keterangan|kelebihan)( produk)?\s*:?\s*$/i;

// Keterangan singkat (2-4 baris) untuk dikirim di bawah foto
export function shortDesc(text, name = '') {
  const lines = detailLines(text).filter((l) => !HEADER.test(l));
  const nameKey = String(name).toLowerCase().slice(0, 25);
  const useful = lines.filter((l) => !(nameKey && l.toLowerCase().startsWith(nameKey)) && !SHOUT(l));
  const picked = [];
  // Baris judul seperti "Size chart:" tidak berguna tanpa isinya
  for (const l of useful) {
    if (picked.length >= 4) break;
    if (SPEC.test(l) && l.length <= 160 && !/:\s*$/.test(l)) picked.push(l);
  }
  if (!picked.length) {
    const first = useful.find((l) => l.length > 20) || lines.map(sentenceCase).find((l) => l.length > 20) || '';
    const sentence = first.split(/(?<=[.!?])\s/)[0];
    if (sentence) picked.push(sentence.length > 160 ? sentence.slice(0, 157).replace(/\s\S*$/, '') + '…' : sentence);
  }
  return picked.map((l) => (l.length > 160 ? l.slice(0, 157).replace(/\s\S*$/, '') + '…' : l)).join('\n').slice(0, 600);
}

// ---------- Menjawab pertanyaan pembeli dari detail produk ----------

// Topik pertanyaan -> kata yang dicari di detail
const TOPICS = [
  { ask: /\b(bahan|bahannya|material|kain|kainnya|terbuat)\b/, find: /\b(bahan|material|kain|katun|cotton|polyester|linen|toyobo|wolfis|rayon|kulit|plastik|abs|stainless|besi|kayu|silikon)\b/i },
  { ask: /\b(ukuran|ukurannya|size|sizenya|lingkar|ld|panjang|lebar|muat|fit|kebesaran|kekecilan|cm|tinggi|berat badan|bb)\b/, find: /\b(ukuran|size|lingkar|ld|pb|panjang|lebar|tinggi|cm|all ?size|fit|bb|berat badan|[sml]\s*[:=]|x{0,3}l\s*[:=])\b/i },
  { ask: /\b(berat|beratnya|gram|kg)\b/, find: /\b(berat|gram|gr|kg)\b/i },
  { ask: /\b(tebal|tipis|nerawang|transparan|panas|adem|gerah|melar|luntur|kusut)\b/, find: /\b(tebal|tipis|nerawang|adem|panas|sejuk|nyaman|melar|elastis|luntur|kusut|lembut|ringan)\b/i },
  { ask: /\b(garansi|rusak|awet|tahan)\b/, find: /\b(garansi|awet|tahan|kuat)\b/i },
  { ask: /\b(baterai|batre|cas|charge|daya|watt|volt)\b/, find: /\b(baterai|battery|cas|charge|usb|daya|watt|volt|mah)\b/i },
  { ask: /\b(cara pakai|cara pemakaian|cara menggunakan|pakainya|gimana pakai)\b/, find: /\b(cara|pemakaian|penggunaan|gunakan|pakai)\b/i },
  { ask: /\b(isi|isinya|dapat apa|dapet apa|dapat berapa|dapet berapa|kelengkapan|paket|paketnya|bonus|bonusnya)\b/, find: /\b(isi|kelengkapan|paket|termasuk|sudah dapat|free|bonus)\b/i },
  { ask: /\b(cocok|buat siapa|untuk siapa|anak|dewasa|cowok|cewek|pria|wanita|remaja)\b/, find: /\b(cocok|untuk|pria|wanita|anak|dewasa|remaja|unisex)\b/i },
  { ask: /\b(model|modelnya|motif|kerah|lengan|bentuk)\b/, find: /\b(model|motif|kerah|lengan|bentuk|desain|design)\b/i },
];

// Pertanyaan jelas, dan nada bertanya yang lebih longgar (dipakai kalau topiknya jelas)
const STRONG = /\?|\b(apa|apakah|berapa|brp|gimana|gmn|bagaimana|\w+kah)\b/;
const SOFT = /nya\b|\b(gak|ga|nggak|ngga|tidak|kak|min|gan|sis|dong|ya)\b/;
const STOP = new Set('yang dan atau ini itu ada apa apakah berapa gimana bagaimana bisa kak min mas mbak gan sis dong ya ga gak nggak tidak sudah udah mau saya aku kalau kalo nya buat untuk dengan di ke dari pada juga lagi sih nih deh aja saja the for'.split(' '));

// Pertanyaan tentang produk yang sedang dibahas -> kalimat jawaban, atau null
export function answerFromDetail(question, product) {
  if (!product) return null;
  const q = ` ${String(question || '').toLowerCase().replace(/[^\p{L}\p{N}?]+/gu, ' ')} `;
  const strong = STRONG.test(q);
  if (!strong && !SOFT.test(q)) return null;
  const lines = detailLines(`${product.detail || ''}\n${product.desc || ''}`).filter((l) => !HEADER.test(l) && !SHOUT(l));

  // Warna / varian: jawab dari daftar varian
  if ((strong || /\bada\b/.test(q)) && /\b(warna|warnanya|varian|variannya|pilihan|pilihannya|ready apa)\b/.test(q) && (product.variants || []).length) {
    const groups = variantGroups((product.variants || []).filter((v) => v.stock !== 0));
    const photoHint = (product.variants || []).some((v) => v.image) ? '\nMau lihat fotonya? Sebut saja warnanya, nanti saya kirim 📸' : '';
    if (groups.length) return `Pilihan yang tersedia: ${groups.map((g) => g.join(', ')).join(' · ')}${photoHint}`;
  }

  // "Yang bagus yang mana?" / "bedanya apa?": jelaskan dari detail yang menyebut nama pilihan
  if (/\b(bagus|terbaik|rekomendasi|rekomen|rekom|recommended|laris|favorit|beda|bedanya|perbedaan|enak|cocok yang mana)\b/.test(q) && (product.variants || []).length) {
    const groups = variantGroups(product.variants);
    const names = groups.flat().map((n) => n.toLowerCase()).filter((n) => n.length >= 3);
    const about = lines.filter((l) => names.some((n) => l.toLowerCase().includes(n))).slice(0, 4);
    if (about.length) return about.join('\n');
    return `Tergantung selera Kakak 😊 Pilihannya: ${groups[0].join(', ')}.`;
  }

  if (!lines.length) return null;
  const hits = new Set();
  for (const t of TOPICS) {
    if (!t.ask.test(q)) continue;
    for (const l of lines) if (t.find.test(l)) hits.add(l);
  }
  if (!hits.size && strong) {
    // Cocokkan kata penting dari pertanyaan dengan baris detail
    const words = q.split(/\s+/).filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));
    if (!words.length) return null;
    const scored = lines
      .map((l) => ({ l, s: words.filter((w) => l.toLowerCase().includes(w)).length }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s);
    if (!scored.length || (words.length > 2 && scored[0].s < 2)) return null;
    scored.slice(0, 2).forEach((x) => hits.add(x.l));
  }
  const out = [...hits].slice(0, 4).map((l) => (l.length > 200 ? l.slice(0, 197).replace(/\s\S*$/, '') + '…' : l));
  return out.length ? out.join('\n') : null;
}

// ---------- Nama produk ----------

// Nama Shopee sering berupa deretan kata kunci dipisah "/" dan diawali promo.
// Ambil bagian yang paling menjelaskan produk, maksimal ~80 huruf.
const NAME_PROMO = /^(jual|ready|ready stock|promo|sale|diskon|cod|kirim (dalam|hari ini)|bisa cod|termurah|terlaris|best seller|original|ori|new|baru|gratis)\b/i;
export function cleanName(name) {
  const parts = String(name || '').replace(/^jual\s+/i, '').split(/\s*[/|]\s*/).map((p) => p.replace(/[\[\]【】]/g, '').trim()).filter(Boolean);
  const good = parts.filter((p) => !NAME_PROMO.test(p) && !/\b\d+\s*jam\b/i.test(p));
  let n = (good[0] || parts[0] || '').trim();
  if (n.length > 80) n = n.slice(0, 80).replace(/\s\S*$/, '');
  return n;
}
