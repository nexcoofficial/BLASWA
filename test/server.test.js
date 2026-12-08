import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createServer } from '../src/server.js';
import { createBot } from '../src/bot.js';
import { createMemoryStore } from '../src/store/jsonStore.js';

test('webhook: verifikasi, tanda tangan, pesan masuk, endpoint admin', async () => {
  const sent = [];
  const store = createMemoryStore();
  const bot = createBot({ store, sender: { sendText: async (to, text) => sent.push({ to, text }) }, adminNumbers: [] });
  const server = createServer({ bot, store, verifyToken: 'vt', appSecret: 'sec', adminKey: 'ak' });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    let res = await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=abc`);
    assert.equal(await res.text(), 'abc');
    res = await fetch(`${base}/webhook?hub.mode=subscribe&hub.verify_token=salah&hub.challenge=abc`);
    assert.equal(res.status, 403);

    const body = JSON.stringify({ entry: [{ changes: [{ value: {
      messages: [{ id: 'w1', from: '628444', type: 'text', text: { body: 'halo' } }],
    } }] }] });
    res = await fetch(`${base}/webhook`, { method: 'POST', body, headers: { 'x-hub-signature-256': 'sha256=00' } });
    assert.equal(res.status, 401);

    const sig = 'sha256=' + crypto.createHmac('sha256', 'sec').update(body).digest('hex');
    res = await fetch(`${base}/webhook`, { method: 'POST', body, headers: { 'x-hub-signature-256': sig } });
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(sent.length, 1);

    res = await fetch(`${base}/admin/leads`);
    assert.equal(res.status, 401);
    res = await fetch(`${base}/admin/leads?status=baru`, { headers: { 'x-admin-key': 'ak' } });
    const leads = await res.json();
    assert.equal(leads[0].phone, '628444');
  } finally {
    server.close();
  }
});
