// Alur penjualan bot: salam -> kualifikasi -> penawaran -> nego -> closing,
// dengan handoff ke admin kapan saja.
//
// handleMessage adalah fungsi murni: menerima lead + pesan, mengembalikan lead
// yang sudah diperbarui, balasan untuk pelanggan, dan notifikasi untuk admin.
// Tidak ada pengiriman pesan atau penyimpanan di sini, supaya mudah diuji.

import { business, formatRupiah } from '../config/business.js';
import { detectIntents } from './intents.js';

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
  ASK_NEED: 'ask_need',
  OFFER: 'offer',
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
  STAGE.ASK_NAME, STAGE.ASK_NEED, STAGE.OFFER, STAGE.NEGO, STAGE.ASK_ADDRESS, STAGE.ASK_PROVINCE, STAGE.WAIT_PAYMENT,
]);

// Setelah sekian pesan berturut-turut yang tidak dimengerti, bot oper ke admin
const MAX_CONFUSED = 2;

export function newLead(phone, now = Date.now(), profileName = null) {
  return {
    phone,
    profileName,
    name: null,
    status: STATUS.BARU,
    stage: STAGE.NEW,
    stageBeforeHandoff: null,
    need: null,
    quantity: null,
    recommendedPackage: null,
    selectedPackage: null,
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

function pkg(id) {
  return business.packages.find((p) => p.id === id) || null;
}

function finalPrice(lead) {
  const p = pkg(lead.selectedPackage || lead.recommendedPackage);
  if (!p) return null;
  // TEBAKAN: harga setelah diskon dibulatkan ke ribuan terdekat
  return Math.round((p.price * (1 - lead.discountPercent / 100)) / 1000) * 1000;
}

function callName(lead) {
  return lead.name ? `Kak ${lead.name}` : 'Kak';
}

function offerText(lead) {
  const lines = business.packages.map((p) => {
    const star = p.id === lead.recommendedPackage ? ' ⭐ cocok untuk Kakak' : '';
    return `${p.id}. ${p.name}: ${formatRupiah(p.price)} (${p.desc})${star}`;
  });
  return [
    `${callName(lead)}, ini pilihan paket kami:`,
    ...lines,
    '',
    'Balas dengan angka paketnya ya (misal: 2).',
  ].join('\n');
}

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

function orderSummary(lead) {
  const p = pkg(lead.selectedPackage);
  const price = finalPrice(lead);
  const disc = lead.discountPercent ? ` (sudah diskon ${lead.discountPercent}%)` : '';
  return `${p.name}: ${formatRupiah(price)}${disc}`;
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

export function handleMessage(lead, text, now = Date.now()) {
  const out = { lead, replies: [], notifyAdmin: [] };
  const { intents, packageId, quantity } = detectIntents(text);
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
      if (lead.stage === STAGE.OFFER || lead.stage === STAGE.NEGO) {
        out.replies.push('Silakan balas angka paket yang Kakak pilih ya.');
      }
      return finish(out, now);
    }
  }

  const confused = () => {
    lead.confused += 1;
    if (lead.confused >= MAX_CONFUSED) {
      toHandoff(lead, `Bot tidak paham ${lead.confused}x. Pesan terakhir: "${text}"`, out);
      return true;
    }
    return false;
  };

  const PRE_PAYMENT = [STAGE.OFFER, STAGE.NEGO, STAGE.ASK_ADDRESS, STAGE.ASK_PROVINCE, STAGE.WAIT_PAYMENT];
  if (PRE_PAYMENT.includes(lead.stage) && intents.has('cod') && !intents.has('paid')) {
    return persuadeTransfer(lead, text, out, now);
  }
  if (PRE_PAYMENT.includes(lead.stage) && intents.has('ongkir') && !packageId) {
    lead.confused = 0;
    const info = lead.shippingFee != null
      ? `Ongkir ke ${lead.shippingZone}: ${formatRupiah(lead.shippingFee)} 🙏`
      : `${shippingList()} Total pastinya saya hitungkan setelah Kakak kirim alamat ya.`;
    out.replies.push(`${info}\n\n${stagePrompt(lead)}`);
    return finish(out, now);
  }

  switch (lead.stage) {
    case STAGE.NEW:
    case STAGE.LOST:
    case STAGE.OPTOUT: {
      lead.stage = STAGE.ASK_NAME;
      if (lead.status === STATUS.BATAL) lead.status = STATUS.BARU;
      out.replies.push(
        `Halo Kak, terima kasih sudah menghubungi ${business.storeName} 😊 Saya ${business.botName}, asisten di sini.\n` +
        'Boleh tahu nama Kakak siapa?',
      );
      // Pertanyaan harga di pesan pertama tetap dijawab, sambil tanya nama
      if (isFirst && (intents.has('price') || intents.has('buy'))) {
        lead.status = STATUS.TERTARIK;
        lead.recommendedPackage = business.packages[1]?.id || business.packages[0].id;
        lead.stage = STAGE.OFFER;
        out.replies.pop();
        out.replies.push(
          `Halo Kak, terima kasih sudah menghubungi ${business.storeName} 😊 Saya ${business.botName}.`,
          offerText(lead),
        );
      }
      break;
    }

    case STAGE.ASK_NAME: {
      if (intents.has('price') || intents.has('choose') || intents.has('buy')) {
        // Langsung tanya harga: lewati kualifikasi
        return handleOfferStage(lead, text, { intents, packageId }, out, now, true);
      }
      lead.name = extractName(text);
      lead.stage = STAGE.ASK_NEED;
      lead.confused = 0;
      out.replies.push(
        `Salam kenal ${callName(lead)} 🙌\n` +
        'Produknya untuk dipakai sendiri atau mau dijual lagi? Kira-kira butuh berapa pcs?',
      );
      break;
    }

    case STAGE.ASK_NEED: {
      lead.need = intents.has('reseller') ? 'jual lagi' : 'pakai sendiri';
      lead.quantity = quantity;
      lead.status = STATUS.TERTARIK;
      lead.confused = 0;
      // TEBAKAN: aturan rekomendasi paket. Sesuaikan dengan produk Anda.
      const last = business.packages[business.packages.length - 1];
      if (lead.need === 'jual lagi' || (quantity && quantity >= 5)) lead.recommendedPackage = last.id;
      else if (quantity === 1) lead.recommendedPackage = business.packages[0].id;
      else lead.recommendedPackage = business.packages[1]?.id || business.packages[0].id;
      lead.stage = STAGE.OFFER;
      out.replies.push(offerText(lead));
      break;
    }

    case STAGE.OFFER:
      return handleOfferStage(lead, text, { intents, packageId }, out, now, false);

    case STAGE.NEGO: {
      if (packageId) lead.selectedPackage = packageId;
      if (intents.has('nego') || intents.has('no')) {
        return negotiate(lead, text, out, now);
      }
      if (intents.has('yes') || intents.has('buy') || intents.has('choose')) {
        return startClosing(lead, out, now);
      }
      if (intents.has('reject')) return markLost(lead, out, now);
      if (!confused()) {
        out.replies.push(`${callName(lead)}, harga spesial ${orderSummary(withSelected(lead))} masih berlaku. Mau saya proses sekarang? (balas YA)`);
      }
      break;
    }

    case STAGE.ASK_ADDRESS: {
      if (intents.has('reject')) return markLost(lead, out, now);
      const clean = String(text).trim();
      if (clean.length < 15) {
        if (!confused()) {
          out.replies.push('Mohon kirim nama penerima, alamat lengkap (jalan, kecamatan, kota) dan nomor HP ya Kak 🙏');
        }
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
        if (!confused()) out.replies.push(`Maaf ${callName(lead)}, mohon tulis nama kota atau provinsinya ya (misal: Surabaya, Jawa Timur) 🙏`);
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
        out.replies.push(`Terima kasih ${callName(lead)} 🙏 Bukti transfer kami cek, lalu pesanan langsung diproses. Resi kami kirim di sini ya.`);
        out.notifyAdmin.push(`💰 KONFIRMASI TRANSFER dari ${lead.phone} (${lead.name || '-'}): "${text}"\nMohon dicek.`);
        break;
      }
      if (intents.has('yes') || intents.has('buy')) {
        lead.confused = 0;
        out.replies.push(`Siap ${callName(lead)}! Silakan ${business.payment.transferInfo}.\n${orderSummary(lead)}\n${totalText(lead)}\nKirim foto bukti transfernya di sini ya 🙏`);
        break;
      }
      if (!confused()) out.replies.push(stagePrompt(lead));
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

// Alamat dan zona ongkir sudah diketahui: kirim ringkasan + cara bayar
function afterAddress(lead, zone, out) {
  lead.shippingZone = zone.name;
  lead.shippingFee = zone.fee;
  const clean = lead.address;
  if (lead.payment === 'cod') {
    // Sudah sepakat COD sebelumnya
    lead.stage = STAGE.DONE;
    out.replies.push(
      `Terima kasih ${callName(lead)}! Pesanan COD Kakak:\n${orderSummary(lead)}\n${totalText(lead).replace('Total transfer', 'Total bayar ke kurir')}\nDikirim ke: ${clean}\n\n` +
      `${business.payment.codNote}\nResi kami kirim di sini setelah paket dikirim 🙏`,
    );
    out.notifyAdmin.push(`📦 PESANAN COD ${lead.phone} (${lead.name || '-'})\n${orderSummary(lead)}\n${totalText(lead)}\nAlamat: ${clean}`);
    return;
  }
  lead.stage = STAGE.WAIT_PAYMENT;
  out.replies.push(
    `Terima kasih ${callName(lead)}! Pesanan Kakak:\n${orderSummary(lead)}\n${totalText(lead)}\nDikirim ke: ${clean}\n\n` +
    `Pembayaran: ${business.payment.transferInfo}\n` +
    'Begitu bukti transfer dikirim di sini, pesanan langsung kami proses 🚀',
  );
  out.notifyAdmin.push(`🛒 PESANAN BARU ${lead.phone} (${lead.name || '-'})\n${orderSummary(lead)}\n${totalText(lead)}\nAlamat: ${clean}`);
}

// Kalimat untuk melanjutkan tahap yang sedang berjalan
function stagePrompt(lead) {
  switch (lead.stage) {
    case STAGE.OFFER:
    case STAGE.NEGO:
      return `Mau ambil paket yang mana, ${callName(lead)}? Balas angka paketnya (${business.packages.map((p) => p.id).join('/')}) ya.`;
    case STAGE.ASK_ADDRESS:
      return 'Silakan kirim nama penerima, alamat lengkap, dan no HP ya Kak 🙏';
    case STAGE.WAIT_PAYMENT:
      return `Untuk pembayarannya: ${business.payment.transferInfo}.\n${orderSummary(lead)}\n${totalText(lead)}\nKirim foto bukti transfernya di sini ya Kak 🙏`;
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

function withSelected(lead) {
  if (!lead.selectedPackage) lead.selectedPackage = lead.recommendedPackage || business.packages[0].id;
  return lead;
}

function handleOfferStage(lead, text, { intents, packageId }, out, now, skippedQualify) {
  if (packageId) {
    lead.selectedPackage = packageId;
    if (intents.has('nego')) return negotiate(lead, text, out, now);
    return startClosing(lead, out, now);
  }
  if (intents.has('nego')) return negotiate(lead, text, out, now);
  if (intents.has('reject')) return markLost(lead, out, now);
  if (intents.has('buy') || intents.has('yes')) {
    if (skippedQualify || !lead.recommendedPackage) {
      lead.recommendedPackage = lead.recommendedPackage || business.packages[1]?.id || business.packages[0].id;
    }
    lead.stage = STAGE.OFFER;
    lead.status = STATUS.TERTARIK;
    out.replies.push(offerText(lead));
    return finish(out, now);
  }
  if (intents.has('price') || skippedQualify) {
    lead.stage = STAGE.OFFER;
    lead.status = STATUS.TERTARIK;
    lead.recommendedPackage = lead.recommendedPackage || business.packages[1]?.id || business.packages[0].id;
    out.replies.push(offerText(lead));
    return finish(out, now);
  }
  lead.confused += 1;
  if (lead.confused >= MAX_CONFUSED) {
    toHandoff(lead, `Bot tidak paham ${lead.confused}x. Pesan terakhir: "${text}"`, out);
  } else {
    out.replies.push(
      `Maaf ${callName(lead)}, saya belum paham 🙏 Balas angka paket (${business.packages.map((p) => p.id).join('/')}) ` +
      'untuk pesan, atau ketik ADMIN untuk bicara dengan admin.',
    );
  }
  return finish(out, now);
}

function negotiate(lead, text, out, now) {
  withSelected(lead);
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
  withSelected(lead);
  lead.status = STATUS.CLOSING;
  lead.stage = STAGE.ASK_ADDRESS;
  lead.confused = 0;
  out.replies.push(
    `Mantap ${callName(lead)}! ${orderSummary(lead)} 🙌\n` +
    'Mohon kirim data pengiriman:\nNama penerima:\nAlamat lengkap:\nNo HP:',
  );
  return finish(out, now);
}

function markLost(lead, out, now) {
  lead.stage = STAGE.LOST;
  lead.status = STATUS.BATAL;
  out.replies.push(`Baik ${callName(lead)}, tidak apa-apa. Kalau suatu saat butuh, chat saja di sini ya 😊`);
  return finish(out, now);
}

function finish(out, now) {
  for (const r of out.replies) out.lead.history.push({ from: 'bot', text: r, at: now });
  if (out.replies.length) out.lead.lastOutboundAt = now;
  return out;
}
