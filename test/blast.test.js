import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, parseList, renderMessage, nextToSend, markSent, BLAST_DEFAULTS } from '../src/engine/blast.js';
import { createMemoryStore } from '../src/store/jsonStore.js';
import { toIncoming, messageText } from '../src/channels/baileys.js';
import { dueFollowUp } from '../src/engine/followup.js';

const at = (h) => new Date(2026, 11, 8, h, 0, 0).getTime();
const emptyLog = () => ({ sent: {}, invalid: {}, perDay: {} });

test('nomor dinormalkan ke 62', () => {
  assert.equal(normalizePhone('0812-3456-7890'), '6281234567890');
  assert.equal(normalizePhone('+62 857 1111 2222'), '6285711112222');
  assert.equal(normalizePhone('812345678'), '62812345678');
  assert.equal(normalizePhone('12345'), null);
});

test('daftar: komentar dilewati, duplikat dibuang, nama dibaca', () => {
  const list = parseList('# catatan\n081234567890,Budi\n6281234567890\n\nabc\n085711112222;Sari Dewi');
  assert.deepEqual(list, [
    { phone: '6281234567890', name: 'Budi' },
    { phone: '6285711112222', name: 'Sari Dewi' },
  ]);
});

test('pesan: {nama} diisi dan variasi dipilih', () => {
  assert.equal(renderMessage('{Halo|Hai} Kak {nama}', { name: 'Budi' }, () => 0.9), 'Hai Kak Budi');
  assert.equal(renderMessage('Halo Kak {nama}', {}, () => 0), 'Halo Kak');
});

test('blast: jam kerja, kuota harian, lewati yang sudah kirim / opt out / sudah chat', () => {
  const store = createMemoryStore();
  store.save({ phone: '6281111111111', stage: 'optout', history: [] });
  store.save({ phone: '6282222222222', stage: 'offer', history: [] });
  const list = parseList('6281111111111\n6282222222222\n6283333333333\n6284444444444');
  const cfg = { ...BLAST_DEFAULTS, perDay: 1 };
  const log = emptyLog();
  assert.equal(nextToSend({ list, log, store, now: at(6), cfg }).wait, 'di_luar_jam');
  assert.equal(nextToSend({ list, log, store, now: at(10), cfg }).contact.phone, '6283333333333');
  markSent(log, '6283333333333', at(10));
  assert.equal(nextToSend({ list, log, store, now: at(11), cfg }).wait, 'kuota_harian_habis');
  const tomorrow = at(10) + 24 * 3600 * 1000;
  assert.equal(nextToSend({ list, log, store, now: tomorrow, cfg }).contact.phone, '6284444444444');
  log.invalid['6284444444444'] = 1;
  assert.equal(nextToSend({ list, log, store, now: tomorrow, cfg }).wait, 'selesai');
});

test('baileys: pesan teks, foto jadi bukti, LID dipetakan ke nomor', async () => {
  assert.equal(messageText({ extendedTextMessage: { text: 'halo' } }), 'halo');
  assert.equal(messageText({ imageMessage: {} }), 'bukti');
  assert.equal(messageText({ stickerMessage: {} }), null);

  const pn = await toIncoming({ key: { remoteJid: '6281234@s.whatsapp.net', id: 'A' }, message: { conversation: 'hai' }, pushName: 'Budi', messageTimestamp: 10 });
  assert.deepEqual(pn, { id: 'A', from: '6281234', jid: '6281234@s.whatsapp.net', text: 'hai', fromMe: false, profileName: 'Budi', ad: null, hasImage: false, now: 10000 });

  const lid = await toIncoming({ key: { remoteJid: '999@lid', id: 'B' }, message: { conversation: 'hai' } }, { getPNForLID: async () => '6285555@s.whatsapp.net' });
  assert.equal(lid.from, '6285555');
  assert.equal(lid.jid, '999@lid');

  const alt = await toIncoming({ key: { remoteJid: '999@lid', remoteJidAlt: '6287777@s.whatsapp.net', id: 'C' }, message: { conversation: 'x' } });
  assert.equal(alt.from, '6287777');

  const fromAd = await toIncoming({
    key: { remoteJid: '6281@s.whatsapp.net', id: 'D' },
    message: { extendedTextMessage: { text: 'Halo, saya mau tanya', contextInfo: { conversionSource: 'FB_Ads', externalAdReply: { title: 'Promo Tas', sourceId: '1202', sourceUrl: 'https://fb.me/x', sourceType: 'ad' } } } },
  });
  assert.deepEqual(fromAd.ad, { title: 'Promo Tas', sourceId: '1202', sourceUrl: 'https://fb.me/x' });
  assert.equal(await toIncoming({ key: { remoteJid: '123@g.us' }, message: { conversation: 'grup' } }), null);
});

test('jalur gratis: follow up lewat 24 jam tetap teks biasa', () => {
  const lead = { stage: 'offer', lastInboundAt: 0, followUpCount: 2, history: [] };
  const steps = [{ delayHours: 1, text: 'a' }, { delayHours: 2, text: 'b' }, { delayHours: 72, template: 'follow_up_1', text: 'promo' }];
  const now = 73 * 3600 * 1000;
  assert.equal(dueFollowUp(lead, now, steps).template, 'follow_up_1');
  const free = dueFollowUp(lead, now, steps, { ignoreServiceWindow: true });
  assert.equal(free.template, null);
  assert.equal(free.text, 'promo');
});
