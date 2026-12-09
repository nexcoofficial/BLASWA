import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanVariants, shortDesc, answerFromDetail, variantGroups } from '../src/engine/describe.js';
import { handleMessage, newLead, STAGE } from '../src/engine/flow.js';
import { business } from '../src/config/business.js';

const DETAIL = 'BAJU KOKO KEMEJA KOKO PRIA LENGAN PENDEK MOTIF POLOS BAHAN PREMIUM ADEM\nKeunggulan Produk\nRingan di kulit, adem dan nyaman dipakai.\n- Bahan: Toyobo premium\n- Model: kerah shanghai, lengan pendek\nSize chart:\nM : LD 100 cm, Panjang 70 cm\nXL : LD 108 cm, Panjang 74 cm\n#bajukoko #kokopria';

test('varian "Share on ..." dibersihkan dan digabung', () => {
  const v = cleanVariants([{ name: 'Share on Messenger / Abu Tua' }, { name: 'Share on Facebook / Abu Tua' }, { name: 'Share on Twitter / Hitam' }, { name: 'Share on Pinterest' }]);
  assert.deepEqual(v.map((x) => x.name), ['Abu Tua', 'Hitam']);
  assert.deepEqual(variantGroups([{ name: 'Hitam / L' }, { name: 'Hitam / XL' }, { name: 'Navy / L' }]), [['Hitam', 'Navy'], ['L', 'XL']]);
});

test('keterangan singkat: tanpa judul huruf besar, hashtag, atau baris kosong isi', () => {
  const s = shortDesc(DETAIL, 'BAJU KOKO');
  assert.doesNotMatch(s, /BAJU KOKO KEMEJA|#|Size chart/);
  assert.match(s, /Bahan: Toyobo premium/);
  assert.ok(s.split('\n').length <= 4);
});

test('jawab pertanyaan dari detail produk', () => {
  const p = { name: 'Koko', detail: DETAIL, variants: [{ name: 'Hitam' }, { name: 'Navy' }] };
  assert.match(answerFromDetail('bahannya apa kak?', p), /Toyobo/);
  assert.match(answerFromDetail('lingkar dada XL berapa?', p), /LD 108/);
  assert.match(answerFromDetail('ada warna apa aja?', p), /Hitam, Navy/);
  assert.equal(answerFromDetail('hitam kak', p), null);
  assert.equal(answerFromDetail('2', p), null);
});

test('bot: pertanyaan bahan dijawab dari detail, lalu lanjut tanya pilihan', () => {
  const saved = JSON.parse(JSON.stringify(business.products));
  try {
    business.products[0].detail = DETAIL;
    const lead = newLead('6281', 1);
    handleMessage(lead, 'halo', 1);
    handleMessage(lead, 'Andi', 2);
    handleMessage(lead, '1', 3);
    assert.equal(lead.stage, STAGE.ASK_VARIANT);
    const out = handleMessage(lead, 'bahannya apa kak?', 4);
    const text = out.replies.join('\n');
    assert.match(text, /Toyobo/);
    assert.equal(lead.stage, STAGE.ASK_VARIANT);
    handleMessage(lead, 'hitam', 5);
    assert.equal(lead.variant, 'Hitam');
  } finally { business.products = saved; }
});

test('nama Shopee panjang dipendekkan, tombol jumlah bukan varian, basa-basi toko dibuang', async () => {
  const { cleanName } = await import('../src/engine/describe.js');
  assert.equal(cleanName('Kirim dalam 24 jam / Cincin terapi magnet kesehatan / Cincin pasangan berlapis emas'), 'Cincin terapi magnet kesehatan');
  const v = cleanVariants([{ name: 'hitam / Decrease', soldOut: true }, { name: 'hitam / Increase', soldOut: true }, { name: 'emas / Increase' }]);
  assert.deepEqual(v.map((x) => [x.name, x.soldOut]), [['hitam', false], ['emas', false]]);
  const s = shortDesc('~~~☀Selamat datang di toko resmi kami☀~~~\nBahan: Pelapis Perak\nTentang kualitas produk: semua asli\nsilakan tinggalkan bintang lima, terima kasih~', 'Cincin');
  assert.equal(s, 'Bahan: Pelapis Perak');
});
