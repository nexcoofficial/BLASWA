// Alur penjualan bot: salam -> tanya nama -> katalog -> pilih produk/varian/jumlah
// -> nego -> alamat & ongkir -> bayar, dengan handoff ke admin kapan saja.
//
// handleMessage adalah fungsi murni: menerima lead + pesan, mengembalikan lead
// yang sudah diperbarui, balasan untuk pelanggan, dan notifikasi untuk admin.
// Tidak ada pengiriman pesan atau penyimpanan di sini, supaya mudah diuji.
//
// Balasan bisa berupa teks biasa, atau { image, caption } untuk foto produk
// (image = nama file di data/produk/).

import { business, formatRupiah } from '../config/business.js';
import { answerFromDetail, variantGroups } from './describe.js';
import { detectIntents, pickVariant, normalize, has, bareNumber } from './intents.js';
import { matchFaq } from './learn.js';
import { priceFor, sortedTiers } from './pricing.js';

// Status lead yang terlihat di laporan
export const STATUS = {
  BARU: 'baru',
  TERTARIK: 'tertarik',
  NEGO: 'nego',
  CLOSING: 'closing',
  BATAL: 'batal', // TEBAKAN: status tambahan untuk lead yang menolak atau minta berhenti
};

// Posisi lead di dalam alur percakapan
export const STAGE = {
  NEW: 'new',
  ASK_NAME: 'ask_name',
  ASK_NEED: 'ask_need', // lama, tidak dipakai lagi (dipindah ke OFFER)
  OFFER: 'offer',
  ASK_VARIANT: 'ask_variant',
  ASK_QTY: 'ask_qty',
  NEGO: 'nego',
  ASK_ADDRESS: 'ask_address',
  ASK_PROVINCE: 'ask_province',
  WAIT_PAYMENT: 'wait_payment',
  DONE: 'done',
  HANDOFF: 'handoff',
  LOST: 'lost',
  OPTOUT: 'optout',
};

// Tahap di mana bot masih aktif mengejar lead (dipakai follow up)
export const ACTIVE_STAGES = new Set([
  STAGE.ASK_NAME, STAGE.OFFER, STAGE.ASK_VARIANT, STAGE.ASK_QTY, STAGE.NEGO,
  STAGE.ASK_ADDRESS, STAGE.ASK_PROVINCE, STAGE.WAIT_PAYMENT,
]);

// Setelah sekian pesan berturut-turut yang tidak dimengerti, bot oper ke admin
const MAX_CONFUSED = 2;
// Katalog dikirim per foto kalau jumlah produk sebanyak ini atau kurang; kalau lebih
// banyak, dikirim daftar ringkas (nama + harga) supaya chat tidak banjir
const MAX_PHOTO_PRODUCTS = 3;

export function newLead(phone, now = Date.now(), profileName = null) {
  return {
    phone,
    profileName,
    name: null,
    status: STATUS.BARU,
    stage: STAGE.NEW,
    stageBeforeHandoff: null,
    productId: null,
    variant: null,
    quantity: null,
    negoRounds: 0,
    discountPercent: 0,
    address: null,
    codAsks: 0,
    shippingZone: null,
    shippingFee: null,
    payment: null, // 'transfer' | 'cod'
    confused: 0,
    followUpCount: 0,
    createdAt: now,
    lastInboundAt: null,
    lastOutboundAt: null,
    history: [],
  };
}

// ---------- Produk, varian, stok, harga ----------

const products = () => business.products || [];

export function productOf(lead) {
  return products().find((p) => p.id === lead.productId) || null;
}

function variantOf(p, name) {
  return (p?.variants || []).find((v) => v.name === name) || null;
}

// Varian yang masih ada stoknya (stok kosong/null = tidak dihitung = tersedia)
function availableVariants(p) {
  return (p?.variants || []).filter((v) => v.stock == null || v.stock > 0);
}

// Sisa stok untuk produk (+ varian). null = tidak dihitung.
export function stockLeft(p, variantName = null) {
  const v = variantOf(p, variantName);
  if (v && v.stock != null) return v.stock;
  return p?.stock ?? null;
}

function soldOut(p) {
  if (!p) return true;
  if (p.stock != null && p.stock <= 0) return true;
  return (p.variants || []).length > 0 && availableVariants(p).length === 0;
}

function unitPrice(lead) {
  const p = productOf(lead);
  if (!p) return null;
  return variantOf(p, lead.variant)?.price ?? p.price;
}

function finalPrice(lead) {
  const p = productOf(lead);
  if (!p) return null;
  const sub = priceFor(p, lead.variant, lead.quantity || 1);
  if (!lead.discountPercent) return sub;
  // TEBAKAN: harga setelah diskon dibulatkan ke ribuan terdekat
  return Math.round((sub * (1 - lead.discountPercent / 100)) / 1000) * 1000;
}

// Nama pendek untuk chat: nama dari Shopee sering panjang ("Kondom X - Pilihan ... - 10X ...")
export function chatName(p) {
  let n = String(p?.name || 'produk').split(/\s+[-|–]\s+|\s*[|(\[]/)[0].trim();
  const words = n.split(/\s+/);
  if (words.length > 6) n = words.slice(0, 6).join(' ');
  return n || p?.name || 'produk';
}

function itemName(lead) {
  const p = productOf(lead);
  if (!p) return 'produk';
  return `${chatName(p)}${lead.variant ? ` (${lead.variant})` : ''}`;
}

// ---------- Foto per varian (warna) ----------
const SIZE_PART = /^(xxs|xs|s|m|l|xl|xxl|xxxl|\d+(\s?(cm|gr|kg|ml|pcs?))?)$/i;
const partsOf = (name) => String(name || '').split(/\s*\/\s*/).map((x) => x.trim()).filter(Boolean);
const PHOTO_WORD = /\b(foto|fotonya|gambar|gambarnya|pic|pict|picture|lihat|liat|lihatin|kirim|kirimin|share|contoh|keliatan|tunjuk|tunjukin|perlihatkan)\b/i;

// Foto varian: foto varian itu sendiri, atau foto varian lain yang warna/jenisnya sama
function photoFor(p, name) {
  const vs = (p?.variants || []).filter((v) => v.image);
  const exact = vs.find((v) => v.name === name);
  if (exact) return exact.image;
  for (const part of partsOf(name)) {
    if (part.length < 3 || SIZE_PART.test(part)) continue;
    const m = vs.find((v) => partsOf(v.name).some((x) => normalize(x) === normalize(part)));
    if (m) return m.image;
  }
  return null;
}

function variantPhotoReply(p, name) {
  const image = photoFor(p, name);
  return image ? { image, caption: `${chatName(p)} – ${name} 😊` } : null;
}

// Pembeli menyebut warna (atau minta foto warna): kirim foto warna itu.
// Mengembalikan daftar balasan foto, atau null kalau bukan permintaan foto.
function colorPhotoReplies(lead, text, d, { selecting = false } = {}) {
  const p = productOf(lead);
  if (!p || !(p.variants || []).some((v) => v.image)) return null;
  const wantsPhoto = PHOTO_WORD.test(text);
  const asking = wantsPhoto || /\bada\b|\?/.test(String(text).toLowerCase());
  if (!asking || (selecting && !wantsPhoto)) return null;
  // semua nama warna/jenis yang punya foto
  const names = [];
  for (const v of p.variants) for (const part of partsOf(v.name)) {
    if (part.length >= 3 && !SIZE_PART.test(part) && photoFor(p, part) && !names.some((n) => normalize(n) === normalize(part))) names.push(part);
  }
  const named = names.filter((n) => has(d.norm, normalize(n)));
  if (named.length) return named.slice(0, 4).map((n) => variantPhotoReply(p, n));
  if (wantsPhoto && /\b(semua|semuanya|all|warna|warnanya|varian|variannya|pilihan|pilihannya)\b/i.test(text)) {
    return names.slice(0, 6).map((n) => variantPhotoReply(p, n));
  }
  return null;
}

// Varian dua bagian yang banyak (mis. Jenis x Paket = 40 pilihan): ditanya dua langkah
function twoStep(p) {
  const vars = availableVariants(p);
  if (vars.length <= 8) return null;
  const groups = variantGroups(vars);
  if (groups.length !== 2 || !vars.every((v) => v.name.split(/\s*\/\s*/).length === 2)) return null;
  return { vars, first: groups[0], secondFor: (a) => vars.filter((v) => v.name.split(/\s*\/\s*/)[0] === a).map((v) => v.name.split(/\s*\/\s*/)[1]) };
}

// Varian berupa paket ("1 pc + bonus", "1 box"): jumlah otomatis 1 paket
const PACKAGE = /\b\d*\s*(pc|pcs|box|paket|pack|lusin|set|bundle)\b/i;

function orderSummary(lead) {
  const disc = lead.discountPercent ? ` (sudah diskon ${lead.discountPercent}%)` : '';
  return `${itemName(lead)} x${lead.quantity || 1}: ${formatRupiah(finalPrice(lead))}${disc}`;
}

// Rincian pesanan yang rapi untuk pembeli (beberapa baris)
function orderBlock(lead, { cod = false } = {}) {
  const p = productOf(lead);
  const qty = lead.quantity || 1;
  const lines = [`🛍️ *${chatName(p)}*`];
  if (lead.variant) lines.push(`Pilihan: ${lead.variant}`);
  lines.push(`Jumlah: ${qty}${lead.variant && PACKAGE.test(lead.variant) ? ' paket' : ' pcs'}`);
  lines.push(`Harga: ${formatRupiah(finalPrice(lead))}${lead.discountPercent ? ` (sudah diskon ${lead.discountPercent}%)` : ''}`);
  if (lead.shippingFee != null) {
    lines.push(`Ongkir ${lead.shippingZone}: ${formatRupiah(lead.shippingFee)}`);
    lines.push(`*${cod ? 'Total bayar ke kurir' : 'Total transfer'}: ${formatRupiah(finalPrice(lead) + lead.shippingFee)}*`);
  }
  return lines.join('\n');
}

function payBlock() {
  return `💳 *Pembayaran*\n${business.payment.transferInfo}`;
}

function callName(lead) {
  return lead.name ? `Kak ${lead.name}` : 'Kak';
}

// "1 pcs Rp120.000 · 2 pcs Rp190.000"
export function tierText(p, variantName = null) {
  const tiers = sortedTiers(p);
  if (tiers.length < 2) return null;
  return tiers.map((t) => `${t.qty} pcs ${formatRupiah(priceFor(p, variantName, t.qty))}`).join(' · ');
}

function productLine(p, i) {
  const habis = soldOut(p) ? ' (stok habis)' : '';
  const vars = (p.variants || []).length ? `\n   Pilihan: ${variantGroups(p.variants).map((g) => g.join(', ')).join(' · ')}` : '';
  const tiers = tierText(p);
  const price = tiers ? `\n   ${tiers}` : `: ${formatRupiah(p.price)}`;
  return `${i + 1}. *${p.name}*${tiers ? '' : price}${habis}${tiers ? price : ''}${p.desc ? `\n   ${p.desc}` : ''}${vars}`;
}

// Potong teks panjang di batas kata
function clip(text, max) {
  const t = String(text || '').trim();
  return t.length > max ? t.slice(0, max - 1).replace(/\s\S*$/, '') + '…' : t;
}

// Daftar ringkas: "1. Nama - mulai Rp159.000"
function compactLine(p, i) {
  const habis = soldOut(p) ? ' (stok habis)' : '';
  const tiers = sortedTiers(p);
  const price = tiers.length ? `mulai ${formatRupiah(priceFor(p, null, tiers[0].qty))}` : formatRupiah(p.price);
  return `${i + 1}. *${p.name}* - ${price}${habis}`;
}

// Keterangan foto bergaya kartu produk: nama, harga, pilihan, dan cara memesan.
// Dibuat pendek: maksimal 2 baris keterangan dan 1 baris pilihan.
function cardCaption(p, i) {
  const tiers = tierText(p);
  const lines = [`*${p.name}*`, tiers || formatRupiah(p.price)];
  if (p.desc) lines.push(clip(p.desc.split('\n').slice(0, 2).join('\n'), 200));
  if ((p.variants || []).length) lines.push(`Pilihan: ${clip(variantGroups(p.variants).map((g) => g.join(', ')).join(' · '), 90)}`);
  if (soldOut(p)) lines.push('(stok habis)');
  else lines.push(`🛒 Mau pesan? Balas *${i + 1}*`);
  return lines.join('\n');
}

// Katalog: kalau produk sedikit dan ada fotonya, kirim foto satu per satu
// dengan keterangan; sisanya sebagai daftar teks.
export function catalogReplies(lead) {
  const list = products();
  const out = [];
  const usePhotos = list.length <= MAX_PHOTO_PRODUCTS;
  const textLines = [];
  list.forEach((p, i) => {
    if (usePhotos && p.image) out.push({ image: p.image, caption: cardCaption(p, i) });
    else textLines.push(usePhotos ? productLine(p, i) : compactLine(p, i));
  });
  const head = out.length ? '' : `${callName(lead)}, ini produk kami:\n`;
  out.push(
    `${head}${textLines.join('\n')}${textLines.length ? '\n\n' : ''}` +
    (usePhotos
      ? 'Balas *angka* produk yang Kakak mau (misal: 1), atau sebut namanya ya 😊'
      : 'Kakak tertarik yang mana? Balas *angka*-nya (misal: 1), nanti saya kirim foto dan detailnya 😊'),
  );
  return out;
}

// ---------- Ongkir ----------

// Cari zona ongkir dari teks alamat
export function detectZone(text) {
  const norm = ` ${String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  return business.shippingZones.find((z) => z.keywords.some((k) => norm.includes(` ${k.toLowerCase()} `))) || null;
}

function shippingList() {
  return 'Ongkir: ' + business.shippingZones.map((z) => `${z.name} ${formatRupiah(z.fee)}`).join(', ') + '.';
}

// "Ongkir (Pulau Jawa): Rp10.000\nTotal transfer: Rp189.000"
function totalText(lead) {
  if (lead.shippingFee == null) return '';
  return `Ongkir (${lead.shippingZone}): ${formatRupiah(lead.shippingFee)}\n*Total transfer: ${formatRupiah(finalPrice(lead) + lead.shippingFee)}*`;
}

// Ambil nama dari jawaban seperti "saya budi", "nama aku Siti Aminah"
export function extractName(text) {
  let t = String(text).trim()
    .replace(/^(halo|hai|hi)[,\s]+/i, '')
    .replace(/^(nama\s+)?(saya|aku|sy|gue|gw)\s+/i, '')
    .replace(/^nama(ku|nya)?\s*(adalah)?\s*/i, '')
    .replace(/[^\p{L}\s'.-]/gu, '')
    .trim();
  const words = t.split(/\s+/).filter(Boolean).slice(0, 2);
  if (!words.length || words.join(' ').length > 30) return null;
  return words.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

function toHandoff(lead, reason, out) {
  if (lead.stage !== STAGE.HANDOFF) lead.stageBeforeHandoff = lead.stage;
  lead.stage = STAGE.HANDOFF;
  out.replies.push(`Baik ${callName(lead)}, saya sambungkan ke admin kami ya. Mohon ditunggu sebentar 🙏`);
  out.notifyAdmin.push(
    `🔔 HANDOFF ${lead.phone} (${lead.name || lead.profileName || 'tanpa nama'})\n` +
    `Alasan: ${reason}\nStatus: ${lead.status}\n` +
    `Balas langsung ke pelanggan. Ketik "#bot ${lead.phone}" untuk mengembalikan ke bot.`,
  );
}

function greeting() {
  return `Halo Kak, terima kasih sudah menghubungi ${business.storeName} 😊 Saya ${business.botName}, asisten di sini.`;
}

// Lead lama (versi paket) dipindah ke alur katalog
function migrate(lead) {
  if (lead.stage === STAGE.ASK_NEED) lead.stage = STAGE.OFFER;
  if (lead.productId === undefined) {
    lead.productId = products().some((p) => p.id === lead.selectedPackage) ? lead.selectedPackage : null;
    lead.variant = null;
  }
}

export function handleMessage(lead, text, now = Date.now()) {
  migrate(lead);
  const out = { lead, replies: [], notifyAdmin: [], unanswered: null, decrementStock: null };
  const d = detectIntents(text);
  const { intents, productId } = d;
  const isFirst = lead.stage === STAGE.NEW;

  lead.lastInboundAt = now;
  lead.followUpCount = 0;
  lead.history.push({ from: 'customer', text, at: now });

  // Lead yang sedang ditangani admin: bot diam, admin yang membalas
  if (lead.stage === STAGE.HANDOFF) return finish(out, now);

  // Berhenti dihubungi berlaku di tahap apa pun
  if (intents.has('optout')) {
    lead.stage = STAGE.OPTOUT;
    lead.status = STATUS.BATAL;
    out.replies.push('Baik Kak, kami tidak akan mengirim pesan lagi. Terima kasih 🙏');
    return finish(out, now);
  }
  if (lead.stage === STAGE.OPTOUT) {
    // Pelanggan menghubungi lagi setelah opt out: mulai ulang dengan sopan
    lead.stage = STAGE.NEW;
    lead.status = STATUS.BARU;
  }

  if (intents.has('handoff')) {
    toHandoff(lead, `Pelanggan minta admin: "${text}"`, out);
    return finish(out, now);
  }

  // "nama saya Fira" di tengah obrolan: perbarui nama tanpa mengganggu alur
  const NAME_CHANGE = /^\s*(nama\s*(saya|aku|ku|gue|gw)|namaku|panggil\s*(saja|aja)?\s*(saya|aku)?)\s+\S/i;
  if (lead.stage !== STAGE.ASK_NAME && lead.stage !== STAGE.NEW && NAME_CHANGE.test(text)) {
    const name = extractName(text.replace(/^\s*panggil\s*(saja|aja)?\s*(saya|aku)?\s*/i, ''));
    if (name) {
      lead.name = name;
      out.replies.push(`Siap, salam kenal Kak ${name} 🙌`);
      const next = stagePrompt(lead);
      if (next) out.replies.push(next);
      return finish(out, now);
    }
  }

  const confused = (again) => {
    lead.confused += 1;
    out.unanswered = text;
    if (lead.confused >= MAX_CONFUSED) {
      toHandoff(lead, `Bot tidak paham ${lead.confused}x. Pesan terakhir: "${text}"`, out);
      return true;
    }
    if (again) out.replies.push(again);
    return false;
  };

  const PRE_PAYMENT = [
    STAGE.OFFER, STAGE.ASK_VARIANT, STAGE.ASK_QTY, STAGE.NEGO,
    STAGE.ASK_ADDRESS, STAGE.ASK_PROVINCE, STAGE.WAIT_PAYMENT,
  ];
  if (PRE_PAYMENT.includes(lead.stage) && intents.has('cod') && !intents.has('paid')) {
    return persuadeTransfer(lead, text, out, now);
  }
  if (PRE_PAYMENT.includes(lead.stage) && intents.has('ongkir') && !productId) {
    lead.confused = 0;
    const info = lead.shippingFee != null
      ? `Ongkir ke ${lead.shippingZone}: ${formatRupiah(lead.shippingFee)} 🙏`
      : `${shippingList()} Total pastinya saya hitungkan setelah Kakak kirim alamat ya.`;
    out.replies.push(`${info}\n\n${stagePrompt(lead)}`);
    return finish(out, now);
  }

  // Buku Jawaban (menu Belajar): pertanyaan umum dijawab sesuai isian pemilik toko
  if (faqAllowed(lead, text, d)) {
    const faq = matchFaq(text);
    if (faq) {
      lead.confused = 0;
      if (lead.stage === STAGE.NEW || lead.stage === STAGE.LOST) {
        lead.stage = STAGE.ASK_NAME;
        out.replies.push(`${greeting()}\n\n${faq.answer}\n\nBoleh tahu nama Kakak siapa?`);
      } else {
        const next = stagePrompt(lead);
        out.replies.push(next ? `${faq.answer}\n\n${next}` : faq.answer);
      }
      return finish(out, now);
    }
  }

  // Minta foto warna ("ada yang navy?", "lihat fotonya yang hitam"): kirim fotonya, lanjut alur
  if ([STAGE.OFFER, STAGE.ASK_VARIANT, STAGE.ASK_QTY, STAGE.NEGO].includes(lead.stage) && productOf(lead)) {
    const photos = colorPhotoReplies(lead, text, d, { selecting: lead.stage === STAGE.ASK_VARIANT });
    if (photos?.length) {
      lead.confused = 0;
      out.replies.push(...photos);
      const next = stagePrompt(lead);
      if (next) out.replies.push(next);
      return finish(out, now);
    }
  }

  // Pertanyaan tentang produk (bahan, ukuran, warna, model...): dijawab dari
  // detail produk yang sedang dibahas, lalu lanjut ke langkah berikutnya
  if (productQaAllowed(lead, text, d)) {
    const blastP = isFirst && lead.blastProductId ? products().find((x) => x.id === lead.blastProductId) : null;
    const p = (productId && products().find((x) => x.id === productId)) || blastP || productOf(lead);
    const answer = answerFromDetail(text, p);
    if (answer) {
      lead.confused = 0;
      if (lead.stage === STAGE.NEW || lead.stage === STAGE.LOST || lead.stage === STAGE.ASK_NAME) {
        lead.blastProductId = null;
        lead.stage = STAGE.OFFER;
        if (!isFirst || !blastP) out.replies.push(greeting());
        out.replies.push(answer);
        return chooseProduct(lead, { ...d, productId: p.id }, out, now);
      }
      const next = stagePrompt(lead);
      out.replies.push(next ? `${answer}

${next}` : answer);
      return finish(out, now);
    }
  }

  switch (lead.stage) {
    case STAGE.NEW:
    case STAGE.LOST:
    case STAGE.OPTOUT: {
      lead.stage = STAGE.ASK_NAME;
      if (lead.status === STATUS.BATAL) lead.status = STATUS.BARU;
      // Balasan pertama dari penerima blast produk: langsung lanjut ke produk itu
      // (kecuali pembeli menyebut produk lain atau menolak)
      const blastP = isFirst && lead.blastProductId ? products().find((x) => x.id === lead.blastProductId) : null;
      lead.blastProductId = null;
      if (blastP && !intents.has('reject')) {
        lead.status = STATUS.TERTARIK;
        lead.stage = STAGE.OFFER;
        out.replies.push(`Halo ${callName(lead)}, makasih sudah balas 😊`);
        return chooseProduct(lead, { ...d, productId: productId || blastP.id }, out, now);
      }
      // Pesan pertama yang sudah menyebut produk / tanya harga: langsung dilayani
      if (isFirst && (productId || intents.has('price') || intents.has('buy') || intents.has('catalog'))) {
        lead.status = STATUS.TERTARIK;
        lead.stage = STAGE.OFFER;
        out.replies.push(greeting());
        if (productId) return chooseProduct(lead, d, out, now);
        out.replies.push(...catalogReplies(lead));
        break;
      }
      out.replies.push(`${greeting()}\nBoleh tahu nama Kakak siapa?`);
      break;
    }

    case STAGE.ASK_NAME: {
      if (productId || intents.has('price') || intents.has('buy') || intents.has('catalog')) {
        // Langsung tanya harga/produk: lewati tanya nama
        return handleOffer(lead, text, d, out, now, true);
      }
      lead.name = extractName(text);
      lead.stage = STAGE.OFFER;
      lead.status = STATUS.TERTARIK;
      lead.confused = 0;
      out.replies.push(`Salam kenal ${callName(lead)} 🙌`, ...catalogReplies(lead));
      break;
    }

    case STAGE.OFFER:
      return handleOffer(lead, text, d, out, now, false);

    case STAGE.ASK_VARIANT: {
      if (intents.has('reject')) return markLost(lead, out, now);
      const p = productOf(lead);
      const two = twoStep(p);
      let sentPhoto = false;
      if (two) {
        const split = (v) => v.name.split(/\s*\/\s*/);
        const longest = (list) => [...list].sort((a, b) => b.length - a.length).find((x) => has(d.norm, normalize(x)));
        // Disebut lengkap (mis. "osb tipis 1 pc")
        const both = two.vars.find((v) => { const [a, b] = split(v); return has(d.norm, normalize(a)) && has(d.norm, normalize(b)); });
        let chosen = both ? both.name : null;
        if (!chosen && !lead.variantPart) {
          const n = bareNumber(d.norm);
          const a = n != null ? two.first[n - 1] : longest(two.first);
          if (a) {
            lead.variantPart = a;
            lead.confused = 0;
            const seconds = two.secondFor(a);
            const ph = variantPhotoReply(p, a);
            if (ph) { out.replies.push(ph); sentPhoto = true; }
            if (seconds.length === 1) chosen = `${a} / ${seconds[0]}`;
            else { out.replies.push(stagePrompt(lead)); return finish(out, now); }
          }
        } else if (!chosen && lead.variantPart) {
          const seconds = two.secondFor(lead.variantPart);
          const n = bareNumber(d.norm);
          const b = n != null ? seconds[n - 1] : longest(seconds);
          if (b) chosen = `${lead.variantPart} / ${b}`;
          else {
            const a = longest(two.first); // ganti jenis
            if (a && a !== lead.variantPart) {
              lead.variantPart = a;
              const ph = variantPhotoReply(p, a);
              if (ph) out.replies.push(ph);
              out.replies.push(stagePrompt(lead));
              return finish(out, now);
            }
          }
        }
        if (chosen) {
          if (!sentPhoto) { const ph = variantPhotoReply(p, chosen); if (ph) out.replies.push(ph); }
          lead.variant = chosen;
          lead.variantPart = null;
          if (d.quantity && !PACKAGE.test(chosen)) lead.quantity = d.quantity;
          lead.confused = 0;
          return advance(lead, out, now);
        }
      }
      const v = pickVariant(d.norm, availableVariants(p));
      if (v) {
        lead.variant = v;
        if (d.quantity) lead.quantity = d.quantity;
        lead.confused = 0;
        const ph = variantPhotoReply(p, v);
        if (ph) out.replies.push(ph);
        return advance(lead, out, now);
      }
      // Ganti produk dengan menyebut namanya
      if (productId && productId !== lead.productId && d.number == null) return chooseProduct(lead, d, out, now);
      if (intents.has('nego')) return negotiate(lead, text, out, now);
      const soldVariant = (p?.variants || []).find((x) => new RegExp(`(^|\\s)${normalize(x.name)}(\\s|$)`).test(d.norm));
      if (soldVariant) {
        lead.confused = 0;
        out.replies.push(`Maaf ${callName(lead)}, ${p.name} ${soldVariant.name} sedang habis 🙏\n${stagePrompt(lead)}`);
        break;
      }
      confused(`Maaf ${callName(lead)}, saya belum paham 🙏 ${stagePrompt(lead)}`);
      break;
    }

    case STAGE.ASK_QTY: {
      if (intents.has('reject')) return markLost(lead, out, now);
      if (productId && productId !== lead.productId && d.number == null) return chooseProduct(lead, d, out, now);
      const qty = d.quantity ?? d.number ?? (/^\s*(satu|se(buah|biji)?)\s*$/i.test(d.norm) ? 1 : null);
      if (qty && qty > 0 && qty <= 999) {
        lead.quantity = qty;
        lead.confused = 0;
        return advance(lead, out, now);
      }
      if (intents.has('nego')) return negotiate(lead, text, out, now);
      if (intents.has('yes') || intents.has('buy')) {
        lead.quantity = 1;
        return advance(lead, out, now);
      }
      confused(`Maaf ${callName(lead)}, mau pesan berapa pcs? Balas angkanya saja ya (misal: 2) 🙏`);
      break;
    }

    case STAGE.NEGO: {
      if (productId && productId !== lead.productId) return chooseProduct(lead, d, out, now);
      if (intents.has('nego') || intents.has('no')) return negotiate(lead, text, out, now);
      if (intents.has('yes') || intents.has('buy') || intents.has('choose')) return advance(lead, out, now);
      if (intents.has('reject')) return markLost(lead, out, now);
      confused(`${callName(lead)}, harga spesial ${orderSummary(lead)} masih berlaku. Mau saya proses sekarang? (balas YA)`);
      break;
    }

    case STAGE.ASK_ADDRESS: {
      if (intents.has('reject')) return markLost(lead, out, now);
      const clean = String(text).trim();
      if (clean.length < 15) {
        confused('Mohon kirim nama penerima, alamat lengkap (jalan, kecamatan, kota) dan nomor HP ya Kak 🙏');
        break;
      }
      lead.address = clean;
      lead.confused = 0;
      const zone = detectZone(clean);
      if (!zone) {
        lead.stage = STAGE.ASK_PROVINCE;
        out.replies.push(`Terima kasih ${callName(lead)}! Untuk hitung ongkir, alamatnya di kota/provinsi mana ya Kak?`);
        break;
      }
      afterAddress(lead, zone, out);
      break;
    }

    case STAGE.ASK_PROVINCE: {
      if (intents.has('reject')) return markLost(lead, out, now);
      const zone = detectZone(text);
      if (!zone) {
        confused(`Maaf ${callName(lead)}, mohon tulis nama kota atau provinsinya ya (misal: Surabaya, Jawa Timur) 🙏`);
        break;
      }
      lead.address = `${lead.address} (${String(text).trim()})`;
      lead.confused = 0;
      afterAddress(lead, zone, out);
      break;
    }

    case STAGE.WAIT_PAYMENT: {
      if (intents.has('reject')) return markLost(lead, out, now);
      if (intents.has('paid')) {
        lead.stage = STAGE.DONE;
        lead.payment = 'transfer';
        out.decrementStock = stockChange(lead);
        out.replies.push(`Terima kasih ${callName(lead)} 🙏 Bukti transfer kami cek, lalu pesanan langsung diproses. Resi kami kirim di sini ya.`);
        out.notifyAdmin.push(`💰 KONFIRMASI TRANSFER dari ${lead.phone} (${lead.name || '-'}): "${text}"\n${orderSummary(lead)}\nMohon dicek.`);
        break;
      }
      if (/\b(sudah|udah|sdh|dah|done)\b/.test(d.norm)) {
        lead.confused = 0;
        out.replies.push(`Baik ${callName(lead)} 🙏 Mohon kirim *foto bukti transfernya* di sini ya, supaya bisa langsung kami cek dan proses.`);
        break;
      }
      if (intents.has('yes') || intents.has('buy')) {
        lead.confused = 0;
        out.replies.push(`Siap ${callName(lead)} 🙏\n\n${payBlock()}\n${totalText(lead).split('\n').pop()}\n\nKirim foto bukti transfernya di sini ya.`);
        break;
      }
      confused(stagePrompt(lead));
      break;
    }

    case STAGE.DONE: {
      // Pertanyaan setelah order (resi, status kirim) lebih baik ditangani manusia
      toHandoff(lead, `Pesan setelah order: "${text}"`, out);
      break;
    }

    default:
      break;
  }

  return finish(out, now);
}

// Kapan Buku Jawaban boleh menjawab: bukan saat pembeli sedang memilih produk,
// mengirim angka, membayar, nego, atau menolak. Di tahap isian (nama, alamat)
// hanya kalau pesannya berupa pertanyaan.
function productQaAllowed(lead, text, d) {
  if ((d.number != null || d.quantity) && !String(text).includes('?')) return false;
  if (['paid', 'nego', 'reject', 'optout', 'ongkir', 'cod'].some((i) => d.intents.has(i))) return false;
  if (/\b(harga|hrg|price|katalog|pricelist|diskon|potongan|ongkir|transfer|rekening)\b/i.test(text)) return false;
  if ([STAGE.ASK_ADDRESS, STAGE.ASK_PROVINCE].includes(lead.stage) && !String(text).includes('?')) return false;
  // Lagi memilih varian dan yang disebut memang nama varian: biarkan alur varian
  if (lead.stage === STAGE.ASK_VARIANT && pickVariant(d.norm, availableVariants(productOf(lead)))) return false;
  return true;
}

function faqAllowed(lead, text, d) {
  if (!(business.faq || []).length) return false;
  if (d.productId || d.number != null || d.quantity) return false;
  if (['paid', 'nego', 'reject', 'optout'].some((i) => d.intents.has(i))) return false;
  const FILL_STAGES = [STAGE.ASK_NAME, STAGE.ASK_ADDRESS, STAGE.ASK_PROVINCE];
  if (FILL_STAGES.includes(lead.stage) && !String(text).includes('?')) return false;
  return true;
}

function stockChange(lead) {
  if (!lead.productId) return null;
  return { productId: lead.productId, variant: lead.variant || null, qty: lead.quantity || 1 };
}

// Alamat dan zona ongkir sudah diketahui: kirim ringkasan + cara bayar
function afterAddress(lead, zone, out) {
  lead.shippingZone = zone.name;
  lead.shippingFee = zone.fee;
  const clean = lead.address;
  if (lead.payment === 'cod') {
    // Sudah sepakat COD sebelumnya
    lead.stage = STAGE.DONE;
    out.decrementStock = stockChange(lead);
    out.replies.push(
      `Terima kasih ${callName(lead)} 🙏 Ini rincian pesanan COD Kakak:\n\n${orderBlock(lead, { cod: true })}\n\n📦 *Dikirim ke*\n${clean}\n\n` +
      `${business.payment.codNote}\nResi kami kirim di sini setelah paket dikirim.`,
    );
    out.notifyAdmin.push(`📦 PESANAN COD ${lead.phone} (${lead.name || '-'})\n${orderSummary(lead)}\n${totalText(lead)}\nAlamat: ${clean}`);
    return;
  }
  lead.stage = STAGE.WAIT_PAYMENT;
  out.replies.push(
    `Terima kasih ${callName(lead)} 🙏 Ini rincian pesanannya:\n\n${orderBlock(lead)}\n\n📦 *Dikirim ke*\n${clean}\n\n${payBlock()}\n\n` +
    'Kirim foto bukti transfer di sini ya Kak, pesanan langsung kami proses 🚀',
  );
  out.notifyAdmin.push(`🛒 PESANAN BARU ${lead.phone} (${lead.name || '-'})\n${orderSummary(lead)}\n${totalText(lead)}\nAlamat: ${clean}`);
}

// Kalimat untuk melanjutkan tahap yang sedang berjalan
function stagePrompt(lead) {
  const p = productOf(lead);
  switch (lead.stage) {
    case STAGE.ASK_NAME:
      return 'Boleh tahu nama Kakak siapa?';
    case STAGE.OFFER:
      return `Mau ambil produk yang mana, ${callName(lead)}? Balas angka produknya (1-${products().length}) ya.`;
    case STAGE.ASK_VARIANT: {
      const two = twoStep(p);
      if (two && !lead.variantPart) {
        return `Untuk ${chatName(p)} ada ${two.first.length} jenis, Kak:\n${two.first.map((a, i) => `${i + 1}. ${a}`).join('\n')}\n\nMau jenis yang mana? Balas angkanya aja ya 😊`;
      }
      if (two) {
        return `Oke, ${lead.variantPart} 👍 Mau ambil paket yang mana, Kak?\n${two.secondFor(lead.variantPart).map((b, i) => {
          const v = variantOf(p, `${lead.variantPart} / ${b}`);
          return `${i + 1}. ${b}${v?.price != null && v.price !== p.price ? ` (${formatRupiah(v.price)})` : ''}`;
        }).join('\n')}\n\nBalas angkanya aja ya.`;
      }
      return `Untuk ${chatName(p)} ada beberapa pilihan, Kak:\n` +
        availableVariants(p).map((v, i) => `${i + 1}. ${v.name}${v.price != null && v.price !== p.price ? ` (${formatRupiah(v.price)})` : ''}`).join('\n') +
        '\n\nMau yang mana? Balas angkanya aja ya 😊';
    }
    case STAGE.ASK_QTY: {
      const tiers = tierText(p, lead.variant);
      return `Mau ambil berapa, Kak?${tiers ? `\nHarganya: ${tiers}` : ''}\n\nBalas angkanya aja, misal: 2`;
    }
    case STAGE.NEGO:
      return `${orderSummary(lead)}. Mau saya proses sekarang? (balas YA)`;
    case STAGE.ASK_ADDRESS:
      return 'Silakan kirim nama penerima, alamat lengkap, dan no HP ya Kak 🙏';
    case STAGE.WAIT_PAYMENT:
      return `${payBlock()}\n${totalText(lead).split('\n').pop()}\n\nKirim foto bukti transfernya di sini ya Kak 🙏`;
    case STAGE.ASK_PROVINCE:
      return 'Alamatnya di kota/provinsi mana ya Kak? Supaya ongkirnya bisa saya hitungkan.';
    default:
      return '';
  }
}

// Pembeli minta COD: bujuk ke transfer dengan alasan jujur, bertahap.
// Bujukan 1: pahami keraguannya + rasa aman + keuntungan transfer.
// Bujukan 2: bonus kecil khusus transfer (kalau ada).
// Setelah itu: terima COD (kalau codAllowed) atau oper ke admin.
function persuadeTransfer(lead, text, out, now) {
  const pay = business.payment;
  lead.codAsks = (lead.codAsks || 0) + 1;
  lead.confused = 0;
  const perks = pay.transferPerks.map((p) => `✅ ${p}`).join('\n');
  const next = lead.stage === STAGE.WAIT_PAYMENT ? 'Mau saya bantu proses dengan transfer sekarang, Kak?' : stagePrompt(lead);

  if (lead.codAsks === 1 && pay.codPersuasionRounds >= 1) {
    out.replies.push(
      `Bisa dimengerti ${callName(lead)}, banyak pembeli awalnya juga ragu transfer 🙏\n` +
      `Supaya Kakak tenang, ini yang Kakak dapat kalau transfer:\n${perks}\n\n${next}`,
    );
    return finish(out, now);
  }
  if (lead.codAsks === 2 && pay.codPersuasionRounds >= 2) {
    const bonus = pay.transferBonus
      ? `Khusus ${callName(lead)}, kalau transfer hari ini saya tambahkan ${pay.transferBonus} 🎁\n`
      : '';
    out.replies.push(
      `${bonus}Pesanan transfer kami dahulukan, jadi sampainya juga lebih cepat dibanding COD.\n` +
      (lead.stage === STAGE.WAIT_PAYMENT ? `${pay.transferInfo}\nBoleh saya tunggu bukti transfernya, Kak?` : next),
    );
    return finish(out, now);
  }
  if (!pay.codAllowed) {
    toHandoff(lead, `Pembeli tetap minta COD setelah dibujuk ${lead.codAsks - 1}x: "${text}"`, out);
    return finish(out, now);
  }
  lead.payment = 'cod';
  if (lead.stage === STAGE.WAIT_PAYMENT) {
    lead.stage = STAGE.DONE;
    out.decrementStock = stockChange(lead);
    out.replies.push(
      `Baik ${callName(lead)}, pesanan kami proses dengan COD ya 🙏\n${orderSummary(lead)}\n` +
      `${totalText(lead).replace('Total transfer', 'Total bayar ke kurir')}\n${pay.codNote}\nResi kami kirim di sini setelah paket dikirim.`,
    );
    out.notifyAdmin.push(`📦 PESANAN COD dari ${lead.phone} (${lead.name || '-'})\n${orderSummary(lead)}\nAlamat: ${lead.address}`);
  } else {
    out.replies.push(`Baik ${callName(lead)}, COD bisa kami bantu 🙏 ${pay.codNote}\n\n${stagePrompt(lead)}`);
  }
  return finish(out, now);
}

// Tahap katalog: pembeli memilih produk, minta katalog, nego, atau menolak
function handleOffer(lead, text, d, out, now, skippedName) {
  const { intents, productId } = d;
  if (productId) return chooseProduct(lead, d, out, now);
  if (intents.has('reject')) return markLost(lead, out, now);
  if (intents.has('nego')) return negotiate(lead, text, out, now);
  if (d.number != null) {
    lead.confused = 0;
    out.replies.push(`Maaf ${callName(lead)}, produk nomor ${d.number} tidak ada 🙏 ${stagePrompt(lead)}`);
    return finish(out, now);
  }
  if (skippedName || intents.has('catalog') || intents.has('price') || intents.has('buy') || intents.has('yes')) {
    lead.stage = STAGE.OFFER;
    lead.status = STATUS.TERTARIK;
    lead.confused = 0;
    out.replies.push(...catalogReplies(lead));
    return finish(out, now);
  }
  lead.confused += 1;
  out.unanswered = text;
  if (lead.confused >= MAX_CONFUSED) {
    toHandoff(lead, `Bot tidak paham ${lead.confused}x. Pesan terakhir: "${text}"`, out);
  } else {
    out.replies.push(
      `Maaf ${callName(lead)}, saya belum paham 🙏 Balas angka produk (1-${products().length}) ` +
      'untuk pesan, ketik KATALOG untuk lihat produk, atau ketik ADMIN untuk bicara dengan admin.',
    );
  }
  return finish(out, now);
}

// Pembeli menyebut produk (angka, nama, atau kata kunci). Varian dan jumlah di
// pesan yang sama ikut dibaca: "ransel hitam 2 pcs".
function chooseProduct(lead, d, out, now) {
  const p = products().find((x) => x.id === d.productId);
  lead.status = lead.status === STATUS.NEGO ? STATUS.NEGO : STATUS.TERTARIK;
  lead.confused = 0;
  if (soldOut(p)) {
    lead.stage = STAGE.OFFER;
    out.replies.push(`Maaf ${callName(lead)}, ${p?.name || 'produk itu'} sedang habis 🙏 Silakan pilih produk lain ya.`);
    return finish(out, now);
  }
  const isNew = lead.productId !== p.id;
  if (isNew) {
    lead.variant = null;
    lead.variantPart = null;
    lead.quantity = null;
  }
  lead.productId = p.id;
  // Katalog ringkas (produk banyak) tidak memuat foto: kirim kartu produk yang dipilih
  if (isNew && p.image && products().length > MAX_PHOTO_PRODUCTS) {
    out.replies.push({ image: p.image, caption: cardCaption(p, products().indexOf(p)) });
  }
  const v = pickVariant(d.norm.replace(/^(?:no|nomor|nmr|produk|paket|pilih|yang)?\s*\d{1,2}$/, ''), availableVariants(p));
  if (v) {
    lead.variant = v;
    const ph = variantPhotoReply(p, v);
    if (ph) out.replies.push(ph);
  }
  if (d.quantity) lead.quantity = d.quantity;
  if (d.intents.has('nego')) return negotiate(lead, '', out, now);
  return advance(lead, out, now);
}

// Lanjut ke langkah berikutnya yang belum lengkap: varian -> jumlah -> alamat
function advance(lead, out, now) {
  const p = productOf(lead);
  if (!p) {
    lead.stage = STAGE.OFFER;
    out.replies.push(...catalogReplies(lead));
    return finish(out, now);
  }
  const vars = availableVariants(p);
  if ((p.variants || []).length && !variantOf(p, lead.variant)) {
    if (vars.length === 1) {
      lead.variant = vars[0].name;
    } else {
      lead.stage = STAGE.ASK_VARIANT;
      out.replies.push(stagePrompt(lead));
      return finish(out, now);
    }
  }
  if (!lead.quantity && lead.variant && PACKAGE.test(lead.variant)) lead.quantity = 1;
  if (!lead.quantity) {
    lead.stage = STAGE.ASK_QTY;
    const intro = tierText(p, lead.variant) ? `Siap, ${itemName(lead)} 👍` : `Siap, ${itemName(lead)} harganya ${formatRupiah(unitPrice(lead))} per pcs.`;
    out.replies.push(`${intro}\n${stagePrompt(lead)}`);
    return finish(out, now);
  }
  const left = stockLeft(p, lead.variant);
  if (left != null && lead.quantity > left) {
    lead.quantity = null;
    lead.stage = STAGE.ASK_QTY;
    out.replies.push(`Maaf ${callName(lead)}, stok ${itemName(lead)} tinggal ${left} pcs 🙏 Mau ambil ${left} pcs saja? Balas angkanya ya.`);
    return finish(out, now);
  }
  return startClosing(lead, out, now);
}

function negotiate(lead, text, out, now) {
  if (!productOf(lead)) {
    lead.stage = STAGE.OFFER;
    lead.confused = 0;
    out.replies.push(`Boleh ${callName(lead)}, pilih dulu produknya ya, nanti saya bantu harga terbaiknya 😊\n${stagePrompt(lead)}`);
    return finish(out, now);
  }
  lead.status = STATUS.NEGO;
  lead.stage = STAGE.NEGO;
  lead.negoRounds += 1;
  lead.confused = 0;
  if (lead.negoRounds > business.maxNegoRounds) {
    toHandoff(lead, `Nego lebih dari ${business.maxNegoRounds}x, minta harga di bawah batas bot. Pesan: "${text}"`, out);
    return finish(out, now);
  }
  // Ronde pertama setengah diskon maksimal, ronde terakhir diskon penuh
  const step = business.maxDiscountPercent / business.maxNegoRounds;
  lead.discountPercent = Math.min(business.maxDiscountPercent, Math.round(step * lead.negoRounds));
  const last = lead.negoRounds === business.maxNegoRounds;
  out.replies.push(
    `${callName(lead)}, khusus untuk Kakak saya kasih diskon ${lead.discountPercent}% 🎁\n` +
    `${orderSummary(lead)}\n` +
    (last ? 'Ini harga paling mentok dari saya ya. ' : '') +
    'Mau saya proses sekarang? (balas YA)',
  );
  return finish(out, now);
}

function startClosing(lead, out, now) {
  lead.status = STATUS.CLOSING;
  lead.stage = STAGE.ASK_ADDRESS;
  lead.confused = 0;
  out.replies.push(
    `Siap ${callName(lead)}, pesanannya:\n\n${orderBlock(lead)}\n\n` +
    'Untuk pengiriman, mohon balas dengan format ini ya 🙏\nNama penerima:\nAlamat lengkap (jalan, kecamatan, kota):\nNo HP:',
  );
  return finish(out, now);
}

function markLost(lead, out, now) {
  lead.stage = STAGE.LOST;
  lead.status = STATUS.BATAL;
  out.replies.push(`Baik ${callName(lead)}, tidak apa-apa. Kalau suatu saat butuh, chat saja di sini ya 😊`);
  return finish(out, now);
}

// Teks dari balasan (foto produk dicatat sebagai "[foto] keterangan")
export function replyText(r) {
  return typeof r === 'string' ? r : `[foto] ${r.caption || ''}`;
}

function finish(out, now) {
  for (const r of out.replies) out.lead.history.push({ from: 'bot', text: replyText(r), at: now });
  if (out.replies.length) out.lead.lastOutboundAt = now;
  return out;
}
