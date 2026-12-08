import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleMessage, newLead, extractName, STATUS, STAGE } from '../src/engine/flow.js';
import { detectIntents } from '../src/engine/intents.js';

function chat(lines, lead = newLead('628111')) {
  let last;
  for (const l of lines) last = handleMessage(lead, l);
  return { lead, last };
}

test('alur lengkap: salam, kualifikasi, penawaran, closing', () => {
  const lead = newLead('628111');
  let r = handleMessage(lead, 'halo kak');
  assert.equal(lead.stage, STAGE.ASK_NAME);
  assert.equal(lead.status, STATUS.BARU);
  assert.match(r.replies[0], /nama/i);

  r = handleMessage(lead, 'nama saya budi santoso');
  assert.equal(lead.name, 'Budi Santoso');
  assert.equal(lead.stage, STAGE.ASK_NEED);

  r = handleMessage(lead, 'pakai sendiri, 2 pcs');
  assert.equal(lead.status, STATUS.TERTARIK);
  assert.equal(lead.stage, STAGE.OFFER);
  assert.equal(lead.recommendedPackage, '2');
  assert.match(r.replies[0], /Paket Reguler/);

  r = handleMessage(lead, '2');
  assert.equal(lead.status, STATUS.CLOSING);
  assert.equal(lead.stage, STAGE.ASK_ADDRESS);

  r = handleMessage(lead, 'Budi, Jl. Melati 5 Kec. Coblong Bandung, 08123456789');
  assert.equal(lead.stage, STAGE.WAIT_PAYMENT);
  assert.equal(r.notifyAdmin.length, 1);
  assert.match(r.notifyAdmin[0], /PESANAN BARU/);

  r = handleMessage(lead, 'sudah transfer kak');
  assert.equal(lead.stage, STAGE.DONE);
  assert.match(r.notifyAdmin[0], /KONFIRMASI/);
});

test('tanya harga di pesan pertama langsung dapat penawaran', () => {
  const { lead, last } = chat(['permisi kak, harganya berapa?']);
  assert.equal(lead.stage, STAGE.OFFER);
  assert.equal(lead.status, STATUS.TERTARIK);
  assert.match(last.replies.join('\n'), /Paket Hemat/);
});

test('reseller direkomendasikan paket reseller', () => {
  const { lead } = chat(['halo', 'Siti', 'mau buat dijual lagi']);
  assert.equal(lead.recommendedPackage, '3');
});

test('nego: diskon bertahap lalu handoff ke admin', () => {
  const { lead } = chat(['halo', 'Andi', 'sendiri', 'kok mahal ya']);
  assert.equal(lead.status, STATUS.NEGO);
  assert.equal(lead.discountPercent, 5);

  handleMessage(lead, 'masih kurang kak');
  assert.equal(lead.discountPercent, 10);

  const r = handleMessage(lead, 'kurang lagi dong');
  assert.equal(lead.stage, STAGE.HANDOFF);
  assert.match(r.notifyAdmin[0], /HANDOFF/);
});

test('nego lalu setuju masuk closing dengan harga diskon', () => {
  const { lead, last } = chat(['halo', 'Andi', 'sendiri', 'bisa diskon?', 'oke deal']);
  assert.equal(lead.status, STATUS.CLOSING);
  assert.match(last.replies[0], /Rp170.000 \(sudah diskon 5%\)/);
});

test('minta admin kapan saja: bot diam setelahnya', () => {
  const { lead, last } = chat(['halo', 'mau bicara sama admin']);
  assert.equal(lead.stage, STAGE.HANDOFF);
  assert.equal(last.notifyAdmin.length, 1);
  const r = handleMessage(lead, 'halo?');
  assert.equal(r.replies.length, 0);
});

test('dua kali tidak paham: oper ke admin', () => {
  const { lead } = chat(['harga', 'asdf qwer', 'zzzz']);
  assert.equal(lead.stage, STAGE.HANDOFF);
});

test('menolak jadi batal, stop jadi opt out', () => {
  let { lead } = chat(['halo', 'Rina', 'sendiri', 'ga jadi deh']);
  assert.equal(lead.status, STATUS.BATAL);
  assert.equal(lead.stage, STAGE.LOST);
  ({ lead } = chat(['halo', 'stop']));
  assert.equal(lead.stage, STAGE.OPTOUT);
});

test('deteksi maksud: "ga jadi" bukan beli, "harga" bukan "ga"', () => {
  assert.ok(!detectIntents('ga jadi').intents.has('buy'));
  assert.ok(!detectIntents('harga').intents.has('no'));
  assert.equal(detectIntents('paket 3').packageId, '3');
  assert.equal(detectIntents('mau 2 lusin').quantity, 24);
});

test('ambil nama', () => {
  assert.equal(extractName('aku dewi'), 'Dewi');
  assert.equal(extractName('Nama saya ahmad fauzi rahman'), 'Ahmad Fauzi');
});

test('nama bisa diganti di tengah obrolan ("nama saya fira")', async () => {
  const { handleMessage, newLead } = await import('../src/engine/flow.js');
  let lead = newLead('62811', 0);
  handleMessage(lead, 'halo kak', 0);
  handleMessage(lead, 'warna merah', 1);
  assert.equal(lead.name, 'Warna Merah');
  handleMessage(lead, 'buat sendiri 1 pcs', 2);
  assert.equal(lead.stage, 'offer');
  const r = handleMessage(lead, 'Nama saya fira', 3);
  assert.equal(lead.name, 'Fira');
  assert.equal(lead.stage, 'offer');
  assert.match(r.replies[0], /Kak Fira/);
  assert.equal(lead.confused, 0);
});

function toPayment() {
  const lead = newLead('62822', 0);
  for (const t of ['halo', 'Rina', 'sendiri 2 pcs', '2', 'Rina, Jl. Mawar 10 Kec. Sukajadi Bandung 0812333']) handleMessage(lead, t);
  assert.equal(lead.stage, STAGE.WAIT_PAYMENT);
  return lead;
}

test('pembayaran: hanya transfer yang ditawarkan, COD dibujuk 2x lalu diterima', () => {
  const lead = toPayment();
  const summary = lead.history.filter((h) => h.from === 'bot').at(-1).text;
  assert.match(summary, /Transfer BCA/);
  assert.doesNotMatch(summary, /COD/);

  let r = handleMessage(lead, 'bisa cod aja kak?');
  assert.equal(lead.stage, STAGE.WAIT_PAYMENT);
  assert.match(r.replies[0], /ragu transfer/);
  r = handleMessage(lead, 'cod aja deh');
  assert.match(r.replies[0], /bonus/);
  assert.equal(lead.stage, STAGE.WAIT_PAYMENT);
  r = handleMessage(lead, 'tetap cod ya');
  assert.equal(lead.stage, STAGE.DONE);
  assert.equal(lead.payment, 'cod');
  assert.match(r.notifyAdmin[0], /PESANAN COD/);
});

test('pembayaran: setelah dibujuk mau transfer, lalu kirim bukti', () => {
  const lead = toPayment();
  handleMessage(lead, 'cod bisa?');
  let r = handleMessage(lead, 'ok deh transfer');
  assert.match(r.replies[0], /bukti transfer/);
  assert.equal(lead.stage, STAGE.WAIT_PAYMENT);
  r = handleMessage(lead, 'bukti');
  assert.equal(lead.stage, STAGE.DONE);
  assert.equal(lead.payment, 'transfer');
  assert.match(r.notifyAdmin[0], /KONFIRMASI TRANSFER/);
});

test('pesan acak di tahap bayar tidak dianggap lunas', () => {
  const lead = toPayment();
  handleMessage(lead, 'hmm');
  assert.equal(lead.stage, STAGE.WAIT_PAYMENT);
});

test('tanya ongkir dijawab tanpa oper ke admin, alur lanjut', () => {
  const lead = toPayment();
  const r = handleMessage(lead, 'ongkirnya berapa kak?');
  assert.equal(lead.stage, STAGE.WAIT_PAYMENT);
  assert.match(r.replies[0], /Ongkir ke Pulau Jawa: Rp10\.000/);
});

test('ongkir per wilayah: total dihitung dari alamat', async () => {
  const { detectZone } = await import('../src/engine/flow.js');
  assert.equal(detectZone('Jl tajung Rejo ujung pangkah Gresik Jawa Timur').name, 'Pulau Jawa');
  assert.equal(detectZone('Jl. Sudirman 5, Medan').name, 'Luar Jawa');
  assert.equal(detectZone('Jl. Mangga 3 RT 2'), null);
  const lead = toPayment();
  const summary = lead.history.filter((h) => h.from === 'bot').at(-1).text;
  assert.match(summary, /Total transfer: Rp189\.000/);
});

test('alamat tanpa kota: bot tanya provinsi dulu', () => {
  const lead = newLead('62833', 0);
  for (const t of ['halo', 'Dewi', 'sendiri', '1', 'Dewi, Jl. Mangga 3 RT 2 dekat masjid, 0812']) handleMessage(lead, t);
  assert.equal(lead.stage, STAGE.ASK_PROVINCE);
  const r = handleMessage(lead, 'makassar');
  assert.equal(lead.stage, STAGE.WAIT_PAYMENT);
  assert.equal(lead.shippingFee, 25000);
  assert.match(r.replies[0], /Total transfer: Rp124\.000/);
});
