import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoTiers, priceFor } from '../src/engine/pricing.js';
import { handleMessage, newLead, STAGE } from '../src/engine/flow.js';
import { business } from '../src/config/business.js';

const rules = [{ qty: 1, margin: 100000 }, { qty: 2, margin: 150000 }, { qty: 3, margin: 190000 }];

test('harga otomatis dari modal + margin per jumlah', () => {
  assert.deepEqual(autoTiers(20000, rules), [{ qty: 1, price: 120000 }, { qty: 2, price: 190000 }, { qty: 3, price: 250000 }]);
  assert.deepEqual(autoTiers(19500, [{ qty: 1, margin: 100000 }]), [{ qty: 1, price: 120000 }]);
  assert.deepEqual(autoTiers(0, rules), []);
});

test('harga bertingkat: pas, di atas tingkat tertinggi, dan varian lebih mahal', () => {
  const p = { price: 120000, tiers: autoTiers(20000, rules), variants: [{ name: 'XL', price: 130000 }] };
  assert.equal(priceFor(p, null, 2), 190000);
  assert.equal(priceFor(p, null, 4), 333000); // 250.000/3 x 4
  assert.equal(priceFor(p, 'XL', 2), 210000);
  assert.equal(priceFor({ price: 50000 }, null, 3), 150000);
});

test('bot menyebut harga bertingkat dan menghitung total sesuai jumlah', () => {
  const saved = JSON.parse(JSON.stringify(business.products));
  business.products[1].tiers = [{ qty: 1, price: 89000 }, { qty: 2, price: 159000 }];
  try {
    const lead = newLead('62877', 0);
    handleMessage(lead, 'halo'); handleMessage(lead, 'Rani');
    let r = handleMessage(lead, '2');
    assert.match(r.replies[0], /1 pcs Rp89\.000 · 2 pcs Rp159\.000/);
    r = handleMessage(lead, '2');
    assert.equal(lead.stage, STAGE.ASK_ADDRESS);
    assert.match(r.replies[0], /Jumlah: 2 pcs\nHarga: Rp159\.000/);
  } finally {
    business.products = saved;
  }
});
