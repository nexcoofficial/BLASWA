import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDashboard } from '../src/dashboard/server.js';
import { currentSettings, validateSettings, saveSettings, loadSettings } from '../src/config/settings.js';
import { business } from '../src/config/business.js';
import { createMemoryStore } from '../src/store/jsonStore.js';
import { handleMessage, newLead } from '../src/engine/flow.js';

const original = currentSettings();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'blaswa-'));

test('pengaturan: validasi menolak isian salah dengan pesan jelas', () => {
  assert.throws(() => validateSettings({ ...original, storeName: '' }), /Nama toko wajib/);
  assert.throws(() => validateSettings({ ...original, packages: [] }), /Minimal harus ada 1 paket/);
  assert.throws(() => validateSettings({ ...original, packages: [{ name: 'A', price: 'abc' }] }), /Harga paket 1/);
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

async function withServer(fn) {
  const store = createMemoryStore();
  store.save({ ...newLead('6281111', 1), name: 'Budi', status: 'nego', history: [{ from: 'customer', text: 'mahal', at: 1 }] });
  let started = false;
  const files = { list: '', message: '' };
  const server = createDashboard({
    store,
    settingsFile: path.join(tmp, 's2.json'),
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
