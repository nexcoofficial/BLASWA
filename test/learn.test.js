import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractKeywords, matchFaq, recordUnanswered } from '../src/engine/learn.js';
import { createLearnStore } from '../src/store/learnStore.js';
import { business } from '../src/config/business.js';

test('kata kunci otomatis membuang kata umum dan akhiran -nya', () => {
  assert.deepEqual(extractKeywords('Kak, bahannya apa ya? anti air ga?'), ['bahan', 'anti', 'air']);
  assert.deepEqual(extractKeywords('harganya berapa kak'), []);
});

test('cocokkan Buku Jawaban: frasa lebih kuat dari satu kata', () => {
  const faq = [
    { id: 'a', keywords: ['kirim'], answer: 'umum' },
    { id: 'b', keywords: ['kirim hari', 'jam'], answer: 'jam kirim' },
  ];
  assert.equal(matchFaq('kirim hari ini bisa?', faq).id, 'b');
  assert.equal(matchFaq('kapan dikirim', faq), null);
  assert.equal(matchFaq('bisa kirim?', faq).id, 'a');
});

test('pesan tak terjawab yang sama digabung dan dihitung', () => {
  const list = [];
  recordUnanswered(list, { text: 'Bisa custom nama?', phone: '1', now: 1 });
  recordUnanswered(list, { text: 'bisa custom nama', phone: '2', now: 2 });
  assert.equal(list.length, 1);
  assert.equal(list[0].count, 2);
  assert.deepEqual(list[0].phones, ['1', '2']);
});

test('penyimpanan Belajar: jawaban, usulan admin, dan tersimpan di file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blaswa-learn-'));
  const learn = createLearnStore(dir);
  learn.addUnanswered({ text: 'bisa custom nama?', phone: '62811' });
  const u = learn.state().unanswered[0];
  const f = learn.upsertFaq({ question: u.text, keywords: '', answer: 'Bisa Kak, +Rp10.000', fromUnanswered: u.id });
  assert.deepEqual(f.keywords, ['custom', 'nama']);
  assert.equal(learn.state().unanswered.length, 0);
  assert.equal(business.faq[0].answer, 'Bisa Kak, +Rp10.000');
  assert.throws(() => learn.upsertFaq({ keywords: 'a', answer: '' }), /Jawaban wajib/);

  const s = learn.addSuggestion({ question: 'garansi berapa lama?', answer: '1 bulan Kak', phone: '62822' });
  assert.deepEqual(s.keywords, ['garansi', 'lama']);
  learn.upsertFaq({ question: s.question, keywords: s.keywords, answer: s.answer, fromSuggestion: s.id });
  assert.equal(learn.state().suggestions.length, 0);

  const again = createLearnStore(dir);
  assert.equal(again.state().faq.length, 2);
  again.deleteFaq(f.id);
  assert.equal(business.faq.length, 1);
  business.faq = [];
});
