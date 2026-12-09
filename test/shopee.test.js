import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readShopee, parseIds, isShopeeUrl, fromMeta } from '../src/engine/shopee.js';

const json = (o, status = 200) => ({ status, headers: new Map(), json: async () => o, text: async () => JSON.stringify(o) });
const html = (t) => ({ status: 200, headers: new Map(), text: async () => t, json: async () => { throw new Error('bukan json'); } });

test('kenali link Shopee dan ambil id toko/produk', () => {
  assert.ok(isShopeeUrl('https://shopee.co.id/Tas-i.11.22?sp_atk=x'));
  assert.ok(isShopeeUrl('https://id.shp.ee/abc'));
  assert.ok(!isShopeeUrl('https://evil.com/shopee.co.id'));
  assert.deepEqual(parseIds('https://shopee.co.id/Tas-Wanita-i.123.456?x=1'), { shopId: '123', itemId: '456' });
  assert.deepEqual(parseIds('https://shopee.co.id/product/123/456'), { shopId: '123', itemId: '456' });
});

test('baca dari API Shopee: harga, foto, varian', async () => {
  const fetchImpl = async (u) => {
    assert.match(u, /pdp\/get_pc\?item_id=456&shop_id=123/);
    return json({ data: { item: {
      name: 'Tas Wanita', price_min: 2500000000, price_max: 3000000000, description: 'Bahan kulit',
      images: ['aaa', 'bbb'], tier_variations: [{ name: 'Warna', options: ['Hitam', 'Coklat'], images: ['h1', 'c1'] }],
      models: [{ name: 'Hitam', price: 2500000000, stock: 5, extinfo: { tier_index: [0] } }, { name: 'Coklat', price: 3000000000, stock: 0, extinfo: { tier_index: [1] } }],
    } } });
  };
  const d = await readShopee('lihat ini https://shopee.co.id/Tas-i.123.456?sp=1', fetchImpl);
  assert.equal(d.name, 'Tas Wanita');
  assert.equal(d.cost, 25000);
  assert.equal(d.costMax, 30000);
  assert.deepEqual(d.images, ['https://down-id.img.susercontent.com/file/aaa', 'https://down-id.img.susercontent.com/file/bbb']);
  assert.deepEqual(d.variants[1], { name: 'Coklat', cost: 30000, soldOut: true, image: 'https://down-id.img.susercontent.com/file/c1' });
  assert.equal(d.url, 'https://shopee.co.id/product/123/456');
});

test('API ditolak: pakai data pratinjau link; link pendek diikuti', async () => {
  const fetchImpl = async (u, opt) => {
    if (u.startsWith('https://id.shp.ee/')) return { status: 302, headers: new Map([['location', 'https://shopee.co.id/Tas-i.1.2']]) };
    if (u.includes('/api/')) return json({ error: 90309999 }, 403);
    assert.match(opt.headers['User-Agent'], /facebookexternalhit/);
    return html('<meta property="og:title" content="Tas Kulit &amp; Kanvas | Shopee Indonesia"><meta property="og:image" content="https://down-id.img.susercontent.com/file/zzz"><meta property="og:description" content="Harga Rp45.000. Bahan bagus">');
  };
  const d = await readShopee('https://id.shp.ee/abc', fetchImpl);
  assert.equal(d.via, 'preview');
  assert.equal(d.name, 'Tas Kulit & Kanvas');
  assert.equal(d.cost, 45000);
  assert.deepEqual(d.images, ['https://down-id.img.susercontent.com/file/zzz']);
});

test('link pendek ke luar Shopee ditolak, semua gagal memberi pesan jelas', async () => {
  await assert.rejects(readShopee('https://id.shp.ee/x', async () => ({ status: 302, headers: new Map([['location', 'https://evil.com/']]) })), /tidak mengarah ke Shopee/);
  await assert.rejects(readShopee('https://shopee.co.id/T-i.1.2', async () => html('<html></html>')), /Ambil ke NexcoChat/);
  await assert.rejects(readShopee('https://tokopedia.com/x'), /link produk Shopee/);
  assert.equal(fromMeta('<meta name="og:title" content="">', 'u'), null);
});
