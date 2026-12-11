import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleMessage, newLead, extractName, STATUS, STAGE } from '../src/engine/flow.js';
import { detectIntents } from '../src/engine/intents.js';
import { business } from '../src/config/business.js';

function chat(lines, lead = newLead('628111')) {
  let last;
  for (const l of lines) last = handleMessage(lead, l);
  return { lead, last };
}

test('alur lengkap: salam, nama, katalog, varian, jumlah, alamat, bayar', () => {
  const lead = newLead('628111');
  let r = handleMessage(lead, 'halo kak');
  assert.equal(lead.stage, STAGE.ASK_NAME);
  assert.equal(lead.status, STATUS.BARU);
  assert.match(r.replies[0], /nama/i);

  r = handleMessage(lead, 'nama saya budi santoso');
  assert.equal(lead.name, 'Budi Santoso');
  assert.equal(lead.stage, STAGE.OFFER);
  assert.equal(lead.status, STATUS.TERTARIK);
  assert.match(r.replies.join('\n'), /Tas Ransel Kanvas.*Rp149\.000/);

  r = handleMessage(lead, '1');
  assert.equal(lead.stage, STAGE.ASK_VARIANT);
  assert.match(r.replies[0], /Hitam[\s\S]*Coklat/);

  r = handleMessage(lead, 'yang coklat');
  assert.equal(lead.variant, 'Coklat');
  assert.equal(lead.stage, STAGE.ASK_QTY);

  r = handleMessage(lead, '2');
  assert.equal(lead.quantity, 2);
  assert.equal(lead.status, STATUS.CLOSING);
  assert.equal(lead.stage, STAGE.ASK_ADDRESS);
  assert.match(r.replies[0], /Tas Ransel Kanvas\*\nPilihan: Coklat\nJumlah: 2 pcs\nHarga: Rp298\.000/);

  r = handleMessage(lead, 'Budi, Jl. Melati 5 Kec. Coblong Bandung, 08123456789');
  assert.equal(lead.stage, STAGE.WAIT_PAYMENT);
  assert.match(r.replies[0], /Total transfer: Rp308\.000/);
  assert.match(r.notifyAdmin[0], /PESANAN BARU/);

  r = handleMessage(lead, 'sudah transfer kak');
  assert.equal(lead.stage, STAGE.DONE);
  assert.match(r.notifyAdmin[0], /KONFIRMASI/);
  assert.deepEqual(r.decrementStock, { productId: '1', variant: 'Coklat', qty: 2 });
});

test('tanya harga di pesan pertama langsung dapat katalog', () => {
  const { lead, last } = chat(['permisi kak, harganya berapa?']);
  assert.equal(lead.stage, STAGE.OFFER);
  assert.equal(lead.status, STATUS.TERTARIK);
  assert.match(last.replies.join('\n'), /Tas Selempang Mini/);
});

test('produk, varian, dan jumlah dalam satu pesan langsung ke alamat', () => {
  const { lead, last } = chat(['halo', 'Sari', 'mau ransel hitam 2 pcs']);
  assert.equal(lead.productId, '1');
  assert.equal(lead.variant, 'Hitam');
  assert.equal(lead.stage, STAGE.ASK_ADDRESS);
  assert.match(last.replies[0], /Jumlah: 2 pcs\nHarga: Rp298\.000/);
});

test('nego: diskon bertahap lalu handoff ke admin', () => {
  const { lead } = chat(['halo', 'Andi', '2', 'kok mahal ya']);
  assert.equal(lead.status, STATUS.NEGO);
  assert.equal(lead.discountPercent, 5);

  handleMessage(lead, 'masih kurang kak');
  assert.equal(lead.discountPercent, 10);

  const r = handleMessage(lead, 'kurang lagi dong');
  assert.equal(lead.stage, STAGE.HANDOFF);
  assert.match(r.notifyAdmin[0], /HANDOFF/);
});

test('nego lalu setuju: tanya jumlah, closing dengan harga diskon', () => {
  const { lead, last } = chat(['halo', 'Andi', '2', 'bisa diskon?', 'oke deal', '1']);
  assert.equal(lead.status, STATUS.CLOSING);
  assert.match(last.replies[0], /Rp85\.000 \(sudah diskon 5%\)/);
});

test('nego sebelum pilih produk: diminta pilih produk dulu', () => {
  const { lead, last } = chat(['halo', 'Andi', 'bisa diskon?']);
  assert.equal(lead.stage, STAGE.OFFER);
  assert.equal(lead.discountPercent, 0);
  assert.match(last.replies[0], /pilih dulu produknya/);
});

test('minta admin kapan saja: bot diam setelahnya', () => {
  const { lead, last } = chat(['halo', 'mau bicara sama admin']);
  assert.equal(lead.stage, STAGE.HANDOFF);
  assert.equal(last.notifyAdmin.length, 1);
  const r = handleMessage(lead, 'halo?');
  assert.equal(r.replies.length, 0);
});

test('dua kali tidak paham: oper ke admin, pesannya dicatat untuk Belajar', () => {
  const lead = newLead('628111');
  handleMessage(lead, 'harga');
  const r1 = handleMessage(lead, 'asdf qwer');
  assert.equal(r1.unanswered, 'asdf qwer');
  handleMessage(lead, 'zzzz');
  assert.equal(lead.stage, STAGE.HANDOFF);
});

test('menolak jadi batal, stop jadi opt out', () => {
  let { lead } = chat(['halo', 'Rina', 'ga jadi deh']);
  assert.equal(lead.status, STATUS.BATAL);
  assert.equal(lead.stage, STAGE.LOST);
  ({ lead } = chat(['halo', 'stop']));
  assert.equal(lead.stage, STAGE.OPTOUT);
});

test('deteksi maksud: "ga jadi" bukan beli, "harga" bukan "ga", pilih produk', () => {
  assert.ok(!detectIntents('ga jadi').intents.has('buy'));
  assert.ok(!detectIntents('harga').intents.has('no'));
  assert.equal(detectIntents('produk 2').productId, '2');
  assert.equal(detectIntents('yang ransel aja').productId, '1');
  assert.equal(detectIntents('9').productId, null);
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
  assert.equal(lead.stage, 'offer');
  const r = handleMessage(lead, 'Nama saya fira', 3);
  assert.equal(lead.name, 'Fira');
  assert.equal(lead.stage, 'offer');
  assert.match(r.replies[0], /Kak Fira/);
  assert.equal(lead.confused, 0);
});

function toPayment() {
  const lead = newLead('62822', 0);
  for (const t of ['halo', 'Rina', '2', '2', 'Rina, Jl. Mawar 10 Kec. Sukajadi Bandung 0812333']) handleMessage(lead, t);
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
  assert.match(summary, /Total transfer: Rp188\.000/);
});

test('alamat tanpa kota: bot tanya provinsi dulu', () => {
  const lead = newLead('62833', 0);
  for (const t of ['halo', 'Dewi', '2', '1', 'Dewi, Jl. Mangga 3 RT 2 dekat masjid, 0812']) handleMessage(lead, t);
  assert.equal(lead.stage, STAGE.ASK_PROVINCE);
  const r = handleMessage(lead, 'makassar');
  assert.equal(lead.stage, STAGE.WAIT_PAYMENT);
  assert.equal(lead.shippingFee, 25000);
  assert.match(r.replies[0], /Total transfer: Rp114\.000/);
});

// Ubah katalog sementara untuk satu tes
function withProducts(mutate, fn) {
  const saved = JSON.parse(JSON.stringify(business.products));
  mutate(business.products);
  try { fn(); } finally { business.products = saved; }
}

test('stok: jumlah melebihi stok ditawarkan sisanya, varian habis dilewati', () => {
  withProducts((ps) => { ps[1].stock = 1; ps[0].variants[0].stock = 0; }, () => {
    let { lead, last } = chat(['halo', 'Tono', '2', '3']);
    assert.equal(lead.stage, STAGE.ASK_QTY);
    assert.match(last.replies[0], /tinggal 1 pcs/);
    handleMessage(lead, '1');
    assert.equal(lead.stage, STAGE.ASK_ADDRESS);

    ({ lead, last } = chat(['halo', 'Tono', '1']));
    assert.equal(lead.variant, 'Coklat'); // Hitam habis, tinggal satu pilihan
    assert.equal(lead.stage, STAGE.ASK_QTY);
  });
  withProducts((ps) => { ps[1].stock = 0; }, () => {
    const { lead, last } = chat(['halo', 'Tono', '2']);
    assert.equal(lead.stage, STAGE.OFFER);
    assert.match(last.replies[0], /sedang habis/);
  });
});

test('katalog dikirim dengan foto kalau produk punya foto', () => {
  withProducts((ps) => { ps[0].image = 'tas.jpg'; }, () => {
    const { lead, last } = chat(['halo', 'Ani']);
    const photo = last.replies.find((x) => typeof x === 'object');
    assert.equal(photo.image, 'tas.jpg');
    assert.match(photo.caption, /Tas Ransel Kanvas[\s\S]*Rp149\.000[\s\S]*Balas \*1\*/);
    assert.match(lead.history.at(-2).text, /^\[foto\]/);
  });
});

test('Buku Jawaban: pertanyaan umum dijawab lalu alur lanjut', () => {
  business.faq = [{ id: 'f1', keywords: ['bahan'], answer: 'Bahannya kanvas tebal Kak.' }];
  try {
    const lead = newLead('62844', 0);
    handleMessage(lead, 'halo');
    let r = handleMessage(lead, 'bahannya apa?');
    assert.match(r.replies[0], /kanvas tebal[\s\S]*nama Kakak/);
    assert.equal(lead.stage, STAGE.ASK_NAME);
    handleMessage(lead, 'Bahar'); // bukan pertanyaan: dianggap nama
    assert.equal(lead.name, 'Bahar');
    r = handleMessage(lead, 'bahan nya awet ga kak');
    assert.match(r.replies[0], /kanvas tebal[\s\S]*produk yang mana/);
    assert.equal(lead.stage, STAGE.OFFER);
    r = handleMessage(lead, '2'); // angka tetap untuk pilih produk
    assert.equal(lead.productId, '2');
  } finally {
    business.faq = [];
  }
});

test('lead lama (versi paket) dipindah ke katalog', () => {
  const lead = { ...newLead('62855', 0), stage: 'ask_need', selectedPackage: null };
  delete lead.productId;
  const r = handleMessage(lead, 'sendiri');
  assert.equal(lead.productId, null);
  assert.equal(lead.stage, STAGE.OFFER);
  assert.ok(r.replies.length);
});

test('foto per warna: tanya warna, minta foto, dan pilih warna mengirim fotonya', () => {
  const setup = (ps) => {
    ps[0].variants = [
      { name: 'Hitam / M', price: null, stock: null, image: 'hitam.jpg' },
      { name: 'Hitam / L', price: null, stock: null, image: '' },
      { name: 'Navy / M', price: null, stock: null, image: 'navy.jpg' },
    ];
  };
  withProducts(setup, () => {
    const imgs = (r) => r.replies.filter((x) => typeof x === 'object').map((x) => x.image);
    const { lead, last } = chat(['halo', 'Ani', '1']);
    assert.equal(lead.stage, STAGE.ASK_VARIANT);
    // tanya daftar warna: disebut + ditawari foto
    let r = handleMessage(lead, 'ada warna apa aja kak?');
    assert.match(r.replies.join('\n'), /Hitam, Navy[\s\S]*lihat fotonya/);
    // minta foto warna tertentu: foto dikirim, tahap tidak berubah
    r = handleMessage(lead, 'boleh lihat yang navy?');
    assert.deepEqual(imgs(r), ['navy.jpg']);
    assert.equal(lead.stage, STAGE.ASK_VARIANT);
    // minta semua warna
    r = handleMessage(lead, 'minta foto semua warnanya');
    assert.deepEqual(imgs(r).sort(), ['hitam.jpg', 'navy.jpg']);
    // pilih angka varian: fotonya ikut terkirim lalu lanjut ke jumlah
    r = handleMessage(lead, '3');
    assert.equal(lead.variant, 'Navy / M');
    assert.deepEqual(imgs(r), ['navy.jpg']);
    assert.equal(lead.stage, STAGE.ASK_QTY);
  });
});

test('foto per warna: varian tanpa foto sendiri memakai foto warna yang sama', () => {
  withProducts((ps) => {
    ps[0].variants = [{ name: 'Hitam / M', image: 'hitam.jpg' }, { name: 'Hitam / L', image: '' }];
  }, () => {
    const { lead, last } = chat(['halo', 'Ani', '1', '2']);
    assert.equal(lead.variant, 'Hitam / L');
    assert.equal(last.replies.find((x) => typeof x === 'object')?.image, 'hitam.jpg');
  });
});

test('pesan dari iklan "tanya produk ini" tidak membanjiri katalog', () => {
  assert.equal(detectIntents('Halo kak, mau tanya produk ini (kode: TES 1)').intents.has('catalog'), false);
  assert.equal(detectIntents('minta katalog dong').intents.has('catalog'), true);
});

test('produk banyak: katalog ringkas tanpa foto, foto dikirim setelah dipilih', () => {
  const saved = business.products;
  business.products = Array.from({ length: 5 }, (_, i) => ({
    id: String(i + 1), name: `Produk ${i + 1}`, price: 100000 + i, cost: null, tiers: [], image: `p${i + 1}.jpg`,
    stock: null, source: null, desc: 'Bahan adem\nRI AKL 123\nbaris 3', variants: [], keywords: [],
  }));
  try {
    const lead = newLead('628222');
    const r = handleMessage(lead, 'daftar produk dong');
    assert.ok(r.replies.every((x) => typeof x === 'string'));
    assert.match(r.replies.join('\n'), /1\. \*Produk 1\* - Rp100\.000/);
    const r2 = handleMessage(lead, '2');
    assert.ok(r2.replies.some((x) => typeof x === 'object' && x.image === 'p2.jpg'));
  } finally {
    business.products = saved;
  }
});
