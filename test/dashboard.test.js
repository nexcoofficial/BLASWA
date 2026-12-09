import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDashboard } from '../src/dashboard/server.js';
import { currentSettings, validateSettings, saveSettings, loadSettings } from '../src/config/settings.js';
import { business } from '../src/config/business.js';
import { createMemoryStore } from '../src/store/jsonStore.js';
import { createLearnStore } from '../src/store/learnStore.js';
import { handleMessage, newLead } from '../src/engine/flow.js';

const original = currentSettings();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'blaswa-'));

test('pengaturan: validasi menolak isian salah dengan pesan jelas', () => {
  assert.throws(() => validateSettings({ ...original, storeName: '' }), /Nama toko wajib/);
  assert.throws(() => validateSettings({ ...original, products: [] }), /Minimal harus ada 1 produk/);
  assert.throws(() => validateSettings({ ...original, products: [{ name: 'A', price: 'abc' }] }), /Harga produk 1/);
  assert.throws(() => validateSettings({ ...original, products: [{ name: 'A', price: 1, image: '../x.jpg' }] }), /Foto produk 1/);
  const p = validateSettings({ ...original, products: [{ name: 'Kaos', price: '75.000', stock: '', keywords: 'kaos, tshirt', variants: [{ name: 'XL', price: '', stock: '3' }, { name: '' }] }] }).products[0];
  assert.deepEqual(p, {
    id: '1', name: 'Kaos', price: 75000, cost: null, tiers: [], image: '', stock: null, desc: '', detail: '', video: '',
    variants: [{ name: 'XL', price: null, cost: null, stock: 3, image: '' }], keywords: ['kaos', 'tshirt'], source: null,
  });
  const t = validateSettings({ ...original, products: [{ name: 'Kaos', price: 1, tiers: [{ qty: 2, price: '190.000' }, { qty: 1, price: 120000 }, { qty: 2, price: 5 }] }] }).products[0];
  assert.equal(t.price, 120000);
  assert.deepEqual(t.tiers, [{ qty: 1, price: 120000 }, { qty: 2, price: 190000 }]);
  assert.throws(() => validateSettings({ ...original, campaigns: [{ code: 'a b', name: 'x', text: 'y' }] }), /Kode link 1/);
  assert.throws(() => validateSettings({ ...original, blast: { ...original.blast, minDelaySec: 200, maxDelaySec: 100 } }), /Jeda minimal/);
});

test('pengaturan: disimpan, langsung dipakai bot, dan dibaca lagi saat mulai', () => {
  const file = path.join(tmp, 'settings.json');
  const input = { ...original, storeName: 'Toko Fira', shippingZones: [{ name: 'Jatim', fee: '8.000', keywords: 'gresik, surabaya' }] };
  const clean = saveSettings(file, input);
  assert.equal(clean.shippingZones[0].fee, 8000);
  assert.deepEqual(clean.shippingZones[0].keywords, ['gresik', 'surabaya']);
  const lead = newLead('62899', 0);
  const r = handleMessage(lead, 'halo', 0);
  assert.match(r.replies[0], /Toko Fira/);

  business.storeName = 'lain';
  assert.equal(loadSettings(file), true);
  assert.equal(business.storeName, 'Toko Fira');
  saveSettings(file, original); // kembalikan untuk tes lain
});

test('pengaturan lama (paket) diubah jadi produk; stok berkurang setelah pesanan', async () => {
  const { decrementStock } = await import('../src/config/settings.js');
  const file = path.join(tmp, 'old.json');
  const { products, ...rest } = original;
  fs.writeFileSync(file, JSON.stringify({ ...rest, packages: [{ id: '1', name: 'Paket Hemat', price: 99000, desc: '1 pcs' }] }));
  assert.equal(loadSettings(file), true);
  assert.equal(business.products[0].name, 'Paket Hemat');
  assert.equal(business.packages, undefined);

  saveSettings(file, { ...original, products: [{ name: 'Kaos', price: 75000, stock: 5, variants: [{ name: 'XL', stock: 2 }] }] });
  decrementStock(file, { productId: '1', variant: 'XL', qty: 2 });
  assert.equal(business.products[0].stock, 3);
  assert.equal(business.products[0].variants[0].stock, 0);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).products[0].stock, 3);
  saveSettings(file, original);
});

async function withServer(fn) {
  const store = createMemoryStore();
  store.save({ ...newLead('6281111', 1), name: 'Budi', status: 'nego', history: [{ from: 'customer', text: 'mahal', at: 1 }] });
  let started = false;
  const files = { list: '', message: '' };
  const server = createDashboard({
    store,
    settingsFile: path.join(tmp, 's2.json'),
    photosDir: path.join(tmp, 'produk'),
    learn: createLearnStore(null),
    wa: { status: async () => ({ connected: true, number: '6280000' }), logout: async () => {} },
    blast: {
      files: () => files, saveFiles: (b) => Object.assign(files, b),
      start: () => { started = true; return 'Blast dimulai.'; }, stop: () => 'stop',
      status: () => ({ running: started, total: 0, sent: 0, invalid: 0, today: 0, cfg: business.blast }),
    },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://localhost:${server.address().port}`;
  try { await fn(base, { store, files, isStarted: () => started }); } finally { server.close(); }
}

test('halaman: status, lead, ambil alih, blast lewat API', async () => {
  await withServer(async (base, ctx) => {
    const page = await fetch(base + '/');
    assert.match(await page.text(), /Pengaturan Bot/);

    const state = await (await fetch(base + '/api/state')).json();
    assert.equal(state.wa.connected, true);
    assert.equal(state.counts.nego, 1);

    const leads = await (await fetch(base + '/api/leads')).json();
    assert.equal(leads[0].name, 'Budi');
    assert.equal(leads[0].history, undefined);

    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const take = await (await post('/api/leads/6281111/ambil', {})).json();
    assert.match(take.message, /ditangani admin/);
    assert.equal(ctx.store.get('6281111').stage, 'handoff');

    await post('/api/blast', { list: '0812345678,Ani', message: 'Halo {nama}' });
    assert.equal(ctx.files.list, '0812345678,Ani');
    await post('/api/blast/start', {});
    assert.equal(ctx.isStarted(), true);

    const bad = await post('/api/settings', { ...currentSettings(), botName: '' });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /Nama asisten/);
  });
});

test('halaman: tolak POST bukan JSON dan host asing', async () => {
  await withServer(async (base) => {
    const form = await fetch(base + '/api/blast/start', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
    assert.equal(form.status, 415);
    const port = new URL(base).port;
    const http = await import('node:http');
    const status = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port, path: '/api/state', headers: { Host: 'evil.example' } }, (res) => resolve(res.statusCode));
    });
    assert.equal(status, 403);
  });
});

test('halaman: unggah foto produk, lihat fotonya, dan menu Belajar', async () => {
  await withServer(async (base) => {
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const up = await (await post('/api/produk/foto', { dataUrl: `data:image/png;base64,${png.toString('base64')}` })).json();
    assert.match(up.image, /^p[a-z0-9]+\.png$/);
    const img = await fetch(`${base}/foto/${up.image}`);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await img.arrayBuffer()), png);
    assert.equal((await fetch(`${base}/foto/..%2Fs2.json`)).status, 404);
    assert.equal((await post('/api/produk/foto', { dataUrl: 'data:text/html;base64,PGI+' })).status, 400);

    const saved = await (await post('/api/learn/faq', { question: 'bahannya apa?', keywords: '', answer: 'Kanvas Kak' })).json();
    assert.deepEqual(saved.faq.keywords, ['bahan']);
    let learn = await (await fetch(base + '/api/learn')).json();
    assert.equal(learn.faq.length, 1);
    await post(`/api/learn/faq/${saved.faq.id}/hapus`, {});
    learn = await (await fetch(base + '/api/learn')).json();
    assert.equal(learn.faq.length, 0);
  });
});

test('halaman: inbox, kirim dari dashboard, statistik iklan, tolak simpan dari tab lama', async () => {
  await withServer(async (base, ctx) => {
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const inbox = await (await fetch(base + '/api/inbox')).json();
    assert.equal(inbox[0].phone, '6281111');
    assert.equal(inbox[0].last.text, 'mahal');

    const noSend = await post('/api/leads/6281111/kirim', { text: 'halo' });
    assert.equal(noSend.status, 400); // tanpa koneksi WA (deps.inbox) ditolak

    const st = await (await post('/api/leads/6281111/status', { status: 'closing' })).json();
    assert.match(st.message, /closing/);
    const iklan = await (await fetch(base + '/api/iklan')).json();
    assert.equal(iklan.stats[0].label, 'Langsung');
    assert.equal(iklan.stats[0].closing, 1);

    const s1 = await (await fetch(base + '/api/settings')).json();
    assert.ok(s1._rev);
    const ok = await post('/api/settings', { ...s1, storeName: 'Toko A' });
    assert.equal(ok.status, 200);
    const stale = await post('/api/settings', { ...s1, storeName: 'Toko B' });
    assert.equal(stale.status, 409);
    const { _rev, ...back } = s1;
    await post('/api/settings', back);
    assert.equal((await post('/api/produk/foto-url', { url: 'https://evil.example/x.jpg' })).status, 400);
    assert.match((await (await fetch(base + '/api/bookmarklet')).json()).href, /^javascript:/);
  });
});

test('produk dihapus: ID produk lain tetap, produk baru dapat ID baru', async () => {
  const { validateSettings } = await import('../src/config/settings.js');
  const base = JSON.parse(JSON.stringify(business));
  const prod = (id, name) => ({ id, name, price: 10000, variants: [], keywords: [] });
  const out = validateSettings({ ...base, products: [prod('2', 'B'), prod('3', 'C'), prod('', 'Baru')] });
  assert.deepEqual(out.products.map((p) => p.id), ['2', '3', '4']);
});

test('video produk: hanya MP4, disimpan di folder produk', async () => {
  await withServer(async (base) => {
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(100)]);
    const ok = await fetch(base + '/api/produk/video', { method: 'POST', headers: { 'Content-Type': 'video/mp4' }, body: mp4 });
    const j = await ok.json();
    assert.equal(ok.status, 200);
    assert.match(j.video, /^v[a-z0-9]+\.mp4$/);
    const got = await fetch(base + '/foto/' + j.video);
    assert.equal(got.headers.get('content-type'), 'video/mp4');
    const bad = await fetch(base + '/api/produk/video', { method: 'POST', headers: { 'Content-Type': 'video/mp4' }, body: Buffer.from('bukan video sama sekali') });
    assert.equal(bad.status, 400);
    const form = await fetch(base + '/api/produk/video', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' });
    assert.equal(form.status, 415);
  });
});
