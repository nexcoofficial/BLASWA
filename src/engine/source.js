// Dari mana pembeli datang: iklan Click-to-WhatsApp (CTWA) Meta, atau link
// wa.me yang dibuat di menu Iklan & Link (berisi kode, mis. "kode: IG01").

import { business } from '../config/business.js';

// ad: info iklan dari pesan WhatsApp (externalAdReply), kalau ada
export function detectSource({ text, ad } = {}, campaigns = business.campaigns || []) {
  if (ad && (ad.title || ad.sourceId || ad.sourceUrl || ad.ctwaClid)) {
    const src = { type: 'ctwa', title: ad.title || null, id: ad.sourceId || null, url: ad.sourceUrl || null };
    if (ad.ctwaClid) src.clid = ad.ctwaClid;
    return src;
  }
  const upper = ` ${String(text || '').toUpperCase().replace(/[^A-Z0-9-]+/g, ' ')} `;
  const c = campaigns.find((x) => upper.includes(` ${x.code} `));
  return c ? { type: 'link', code: c.code, name: c.name } : null;
}

// Label singkat untuk tampilan
export function sourceLabel(src) {
  if (!src) return 'Langsung';
  if (src.type === 'ctwa') return `Iklan CTWA${src.title ? `: ${src.title}` : ''}`;
  if (src.type === 'link') return `Link ${src.code}: ${src.name}`;
  if (src.type === 'blast') return `Blast${src.name ? `: ${src.name}` : ''}`;
  return 'Lainnya';
}

export function sourceKey(src) {
  if (!src) return 'langsung';
  if (src.type === 'ctwa') return `ctwa:${src.id || src.title || '-'}`;
  if (src.type === 'blast') return `blast:${src.name || '-'}`;
  return `link:${src.code}`;
}

// Link wa.me dengan pesan awal yang berisi kode
export function waLink(number, campaign) {
  const digits = String(number || '').replace(/\D/g, '').replace(/^0/, '62');
  const text = `${campaign.text} (kode: ${campaign.code})`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
