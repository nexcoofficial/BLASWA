// Baca produk Shopee dari link yang ditempel di halaman pengaturan.
// Dijalankan dari laptop pemilik toko (bukan server luar negeri), karena
// Shopee sering menolak permintaan dari luar Indonesia.
//
// Urutan percobaan:
// 1. API produk Shopee (nama, harga, foto, varian lengkap). Kadang ditolak Shopee.
// 2. Data pratinjau link (yang dipakai WhatsApp/Facebook untuk preview):
//    biasanya nama, foto utama, dan deskripsi. Harga/varian diisi manual.
// Kalau dua-duanya gagal, pemilik toko bisa pakai tombol bookmark "Ambil ke BLASWA".

import { cleanDetail, cleanVariants, shortDesc } from './describe.js';

const SHOPEE_HOST = /(^|\.)(shopee\.co\.id|shope\.ee|shp\.ee)$/i;
const IMG = 'https://down-id.img.susercontent.com/file/';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export function isShopeeUrl(u) {
  try {
    const x = new URL(String(u).trim());
    return x.protocol === 'https:' && SHOPEE_HOST.test(x.hostname);
  } catch { return false; }
}

// ".../Nama-Produk-i.123.456" atau ".../product/123/456" -> { shopId, itemId }
export function parseIds(u) {
  const s = String(u);
  let m = s.match(/-i\.(\d+)\.(\d+)/) || s.match(/\/product\/(\d+)\/(\d+)/);
  if (m) return { shopId: m[1], itemId: m[2] };
  m = s.match(/[?&]shopid=(\d+).*?[?&]itemid=(\d+)/i);
  return m ? { shopId: m[1], itemId: m[2] } : null;
}

const money = (n) => (n > 0 ? Math.round(n / 100000) : null);
const img = (h) => (h ? (String(h).startsWith('http') ? h : IMG + h) : null);

// Ubah jawaban API Shopee (item/get atau pdp/get_pc) jadi draf produk
export function fromApi(json, url) {
  const it = json?.data?.item || json?.item || json?.data;
  if (!it || !(it.name || it.title)) return null;
  const tiers = it.tier_variations || [];
  const models = it.models || [];
  const variants = models.slice(0, 40).map((m) => {
    const idx = m.extinfo?.tier_index || m.tier_index || [];
    const firstImages = tiers[0]?.images || [];
    return {
      name: String(m.name || '').split(',').map((x) => x.trim()).filter(Boolean).join(' / '),
      cost: money(m.price),
      soldOut: m.stock === 0 || m.normal_stock === 0,
      image: img(firstImages[idx[0]]),
    };
  }).filter((v) => v.name);
  const min = money(it.price_min || it.price);
  const max = money(it.price_max || it.price);
  return {
    name: String(it.name || it.title).trim(),
    cost: min,
    costMax: max,
    desc: shortDesc(it.description, it.name || it.title),
    detail: cleanDetail(it.description),
    images: (it.images || []).map(img).filter(Boolean).slice(0, 12),
    variants: cleanVariants(variants),
    url,
    via: 'api',
  };
}

const metaRe = (prop) => new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, 'i');
const decode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

// Ambil data pratinjau link (og:title, og:image, og:description) dari HTML
export function fromMeta(html, url) {
  const get = (p) => { const m = html.match(metaRe(p)); return decode(m?.[1] ?? m?.[2] ?? ''); };
  const name = get('og:title').replace(/\s*\|\s*Shopee.*$/i, '').trim();
  if (!name) return null;
  const desc = get('og:description');
  const priceMeta = Number(get('product:price:amount')) || null;
  const priceText = desc.match(/Rp\s?([\d.]+)/);
  const cost = priceMeta || (priceText ? Number(priceText[1].replace(/\./g, '')) : null);
  const image = get('og:image');
  return { name: name.replace(/^jual\s+/i, ''), cost, costMax: cost, desc: shortDesc(desc, name), detail: cleanDetail(desc), images: image ? [image] : [], variants: [], url, via: 'preview' };
}

// Ikuti link pendek (shope.ee / id.shp.ee) sampai ke halaman produk, hanya di domain Shopee
async function resolve(url, fetchImpl) {
  let u = url;
  for (let i = 0; i < 5 && !parseIds(u); i++) {
    const r = await fetchImpl(u, { redirect: 'manual', headers: { 'User-Agent': BROWSER_UA }, signal: AbortSignal.timeout(15000) });
    const loc = r.headers.get('location');
    if (!loc) break;
    const next = new URL(loc, u).toString();
    if (!isShopeeUrl(next)) throw new Error('Link pendek itu tidak mengarah ke Shopee');
    u = next;
  }
  return u;
}

export async function readShopee(input, fetchImpl = fetch) {
  const raw = String(input || '').trim().match(/https?:\/\/\S+/)?.[0] || '';
  if (!isShopeeUrl(raw)) throw new Error('Tempel link produk Shopee (shopee.co.id atau shope.ee)');
  const url = await resolve(raw, fetchImpl);
  const ids = parseIds(url);
  const clean = ids ? `https://shopee.co.id/product/${ids.shopId}/${ids.itemId}` : url.split('?')[0];
  const notes = [];

  if (ids) {
    const headers = {
      'User-Agent': BROWSER_UA, Accept: 'application/json', 'Accept-Language': 'id-ID,id;q=0.9',
      Referer: url.split('?')[0], 'X-API-SOURCE': 'pc', 'X-Shopee-Language': 'id', 'X-Requested-With': 'XMLHttpRequest',
    };
    for (const api of [
      `https://shopee.co.id/api/v4/pdp/get_pc?item_id=${ids.itemId}&shop_id=${ids.shopId}`,
      `https://shopee.co.id/api/v4/item/get?itemid=${ids.itemId}&shopid=${ids.shopId}`,
    ]) {
      try {
        const r = await fetchImpl(api, { headers, signal: AbortSignal.timeout(15000) });
        const data = fromApi(await r.json(), clean);
        if (data) return data;
        notes.push(`api ${r.status}`);
      } catch (e) { notes.push(`api ${e.message}`); }
    }
  }

  for (const ua of ['facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)', 'WhatsApp/2.23.20.0']) {
    try {
      const r = await fetchImpl(url, { headers: { 'User-Agent': ua, 'Accept-Language': 'id-ID' }, signal: AbortSignal.timeout(15000) });
      const data = fromMeta(await r.text(), clean);
      if (data) return data;
      notes.push(`preview ${r.status}`);
    } catch (e) { notes.push(`preview ${e.message}`); }
  }
  const err = new Error('Shopee menolak membaca link ini dari bot. Pakai tombol "Ambil ke BLASWA" (cara cadangan di bawah).');
  err.detail = notes.join(', ');
  throw err;
}
