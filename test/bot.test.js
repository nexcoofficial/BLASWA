import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBot } from '../src/bot.js';
import { createMemoryStore } from '../src/store/jsonStore.js';
import { dueFollowUp } from '../src/engine/followup.js';
import { parseWebhook } from '../src/channels/whatsappCloud.js';
import { STAGE } from '../src/engine/flow.js';

const H = 3600 * 1000;

function setup() {
  const sent = [];
  const sender = {
    sendText: async (to, text) => sent.push({ to, text }),
    sendTemplate: async (to, name) => sent.push({ to, template: name }),
  };
  const store = createMemoryStore();
  const bot = createBot({ store, sender, adminNumbers: ['628999'], log: { error() {} } });
  return { bot, store, sent };
}

test('handoff mengirim notifikasi ke admin, #bot mengembalikan', async () => {
  const { bot, store, sent } = setup();
  await bot.onIncoming({ from: '628111', text: 'halo' });
  await bot.onIncoming({ from: '628111', text: 'mau ngobrol sama admin' });
  assert.ok(sent.some((m) => m.to === '628999' && /HANDOFF/.test(m.text)));
  assert.equal(store.get('628111').stage, STAGE.HANDOFF);

  await bot.onIncoming({ from: '628999', text: '#bot 628111' });
  assert.equal(store.get('628111').stage, STAGE.ASK_NAME);

  await bot.onIncoming({ from: '628999', text: '#leads' });
  assert.match(sent.at(-1).text, /baru: 1/);
});

test('follow up: teks dalam 24 jam, template setelahnya, berhenti saat dibalas', async () => {
  const { bot, store, sent } = setup();
  const t0 = Date.UTC(2026, 0, 1);
  await bot.onIncoming({ from: '628222', text: 'halo', now: t0 });
  await bot.onIncoming({ from: '628222', text: 'Joko', now: t0 });

  assert.equal((await bot.runFollowUps(t0 + 1 * H)).length, 0);
  let s = await bot.runFollowUps(t0 + 3 * H);
  assert.equal(s.length, 1);
  assert.match(sent.at(-1).text, /Kak Joko/);

  s = await bot.runFollowUps(t0 + 23 * H);
  assert.equal(s.length, 1);

  s = await bot.runFollowUps(t0 + 72 * H);
  assert.equal(s[0].template, 'follow_up_1');
  assert.equal(sent.at(-1).template, 'follow_up_1');

  assert.equal((await bot.runFollowUps(t0 + 200 * H)).length, 0);

  await bot.onIncoming({ from: '628222', text: 'sendiri', now: t0 + 201 * H });
  assert.equal(store.get('628222').followUpCount, 0);
});

test('tidak follow up lead yang ditangani admin atau sudah opt out', () => {
  const base = { lastInboundAt: 0, followUpCount: 0, history: [] };
  assert.equal(dueFollowUp({ ...base, stage: STAGE.HANDOFF }, 10 * H), null);
  assert.equal(dueFollowUp({ ...base, stage: STAGE.OPTOUT }, 10 * H), null);
  assert.ok(dueFollowUp({ ...base, stage: STAGE.OFFER }, 10 * H));
});

test('parse webhook WhatsApp', () => {
  const body = {
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: '628333', profile: { name: 'Sari' } }],
      messages: [
        { id: 'wamid.1', from: '628333', timestamp: '1767225600', type: 'text', text: { body: 'halo' } },
        { id: 'wamid.2', from: '628333', timestamp: '1767225601', type: 'image', image: {} },
      ],
    } }] }],
  };
  const msgs = parseWebhook(body);
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].profileName, 'Sari');
  assert.equal(msgs[0].text, 'halo');
  assert.equal(msgs[1].text, 'bukti');
});

test('foto produk dikirim lewat sendImage, kalau gagal jadi teks; hook belajar & stok jalan', async () => {
  const { business } = await import('../src/config/business.js');
  const saved = JSON.parse(JSON.stringify(business.products));
  business.products[0].image = 'tas.jpg';
  business.products[1].image = 'hilang.jpg';
  const sent = [];
  const unanswered = [];
  const orders = [];
  const sender = {
    sendText: async (to, text) => sent.push({ to, text }),
    sendImage: async (to, image, caption) => {
      if (image === 'hilang.jpg') throw new Error('tidak ada');
      sent.push({ to, image, caption });
    },
    sendTemplate: async () => {},
  };
  const bot = createBot({
    store: createMemoryStore(), sender, log: { error() {} },
    hooks: { onUnanswered: (u) => unanswered.push(u), onOrderDone: (o) => orders.push(o) },
  });
  try {
    await bot.onIncoming({ from: '628444', text: 'halo' });
    await bot.onIncoming({ from: '628444', text: 'Nina' });
    assert.ok(sent.some((m) => m.image === 'tas.jpg' && /Ransel/.test(m.caption)));
    assert.ok(sent.some((m) => m.text && /Selempang/.test(m.text))); // foto gagal -> teks

    await bot.onIncoming({ from: '628444', text: 'blablabla' });
    assert.equal(unanswered[0].text, 'blablabla');

    for (const t of ['2', '1', 'Nina, Jl. Kenanga 4 Sidoarjo 0812', 'sudah tf']) await bot.onIncoming({ from: '628444', text: t });
    assert.deepEqual(orders, [{ phone: '628444', productId: '2', variant: null, qty: 1 }]);
  } finally {
    business.products = saved;
  }
});

test('sumber pembeli: iklan CTWA dan link berkode, pesan belum dibaca dihitung', async () => {
  const { business } = await import('../src/config/business.js');
  const { waLink, sourceLabel } = await import('../src/engine/source.js');
  business.campaigns = [{ code: 'IG01', name: 'Story IG', text: 'Halo kak, mau info tas' }];
  try {
    const { bot, store } = setup();
    await bot.onIncoming({ from: '628555', text: 'Halo', ad: { title: 'Promo Tas', sourceId: '99', ctwaClid: 'abc' } });
    assert.equal(sourceLabel(store.get('628555').source), 'Iklan CTWA: Promo Tas');
    assert.equal(store.get('628555').source.clid, 'abc');
    await bot.onIncoming({ from: '628666', text: 'Halo kak, mau info tas (kode: IG01)' });
    assert.deepEqual(store.get('628666').source, { type: 'link', code: 'IG01', name: 'Story IG' });
    await bot.onIncoming({ from: '628666', text: 'Rina', media: 'm1.jpg' });
    assert.equal(store.get('628666').unread, 2);
    assert.equal(store.get('628666').history.filter((h) => h.from === 'customer').at(-1).media, 'm1.jpg');
    assert.equal(waLink('0812-3', business.campaigns[0]), 'https://wa.me/628123?text=Halo%20kak%2C%20mau%20info%20tas%20(kode%3A%20IG01)');
  } finally {
    business.campaigns = [];
  }
});
