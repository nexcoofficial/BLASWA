// Penyimpanan menu "Belajar" di folder data/:
//   faq.json          Buku Jawaban: [{ id, question, keywords, answer }]
//   unanswered.json   pesan pembeli yang belum bisa dijawab bot
//   suggestions.json  balasan manual admin (dari HP) yang bisa disimpan jadi jawaban
// Buku Jawaban langsung dipakai bot lewat business.faq.

import fs from 'node:fs';
import path from 'node:path';
import { business } from '../config/business.js';
import { extractKeywords, recordUnanswered } from '../engine/learn.js';

const MAX_UNANSWERED = 300;
const MAX_SUGGESTIONS = 100;

const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function cleanFaq(input) {
  const answer = String(input?.answer ?? '').trim();
  const question = String(input?.question ?? '').trim().slice(0, 300);
  if (!answer) throw new Error('Jawaban wajib diisi');
  if (answer.length > 1500) throw new Error('Jawaban terlalu panjang (maks 1500 huruf)');
  let keywords = (Array.isArray(input?.keywords) ? input.keywords : String(input?.keywords || '').split(/[,\n]/))
    .map((k) => String(k).trim().toLowerCase()).filter(Boolean).slice(0, 12);
  if (!keywords.length && question) keywords = extractKeywords(question);
  if (!keywords.length) throw new Error('Isi kata kunci (kata yang biasa dipakai pembeli), pisahkan dengan koma');
  return { id: String(input?.id || newId('f')), question, keywords, answer };
}

// dir = null: hanya di memori (untuk tes)
export function createLearnStore(dir) {
  const file = (name) => (dir ? path.join(dir, name) : null);
  const read = (name, fallback) => {
    const f = file(name);
    try { return f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fallback; } catch { return fallback; }
  };
  const write = (name, data) => {
    const f = file(name);
    if (!f) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(data, null, 2));
    fs.renameSync(`${f}.tmp`, f);
  };

  let faq = read('faq.json', []);
  let unanswered = read('unanswered.json', []);
  let suggestions = read('suggestions.json', []);
  business.faq = faq;

  const saveFaq = () => { business.faq = faq; write('faq.json', faq); };

  return {
    state: () => ({
      faq,
      unanswered: [...unanswered].sort((a, b) => b.count - a.count || b.lastAt - a.lastAt),
      suggestions: [...suggestions].sort((a, b) => b.at - a.at),
    }),

    // Simpan jawaban baru / ubah yang lama. fromUnanswered / fromSuggestion: hapus dari daftar asal.
    upsertFaq(input) {
      const clean = cleanFaq(input);
      const i = faq.findIndex((f) => f.id === clean.id);
      if (i >= 0) faq[i] = clean; else faq.push(clean);
      saveFaq();
      if (input.fromUnanswered) this.dismissUnanswered(input.fromUnanswered);
      if (input.fromSuggestion) this.dismissSuggestion(input.fromSuggestion);
      return clean;
    },
    deleteFaq(id) {
      faq = faq.filter((f) => f.id !== id);
      saveFaq();
    },

    addUnanswered({ text, phone, now = Date.now() }) {
      recordUnanswered(unanswered, { text, phone, now });
      if (unanswered.length > MAX_UNANSWERED) {
        unanswered = unanswered.sort((a, b) => b.lastAt - a.lastAt).slice(0, MAX_UNANSWERED);
      }
      write('unanswered.json', unanswered);
    },
    dismissUnanswered(id) {
      unanswered = unanswered.filter((u) => u.id !== id);
      write('unanswered.json', unanswered);
    },

    addSuggestion({ question, answer, phone, now = Date.now() }) {
      const q = String(question || '').trim();
      const a = String(answer || '').trim();
      if (!q || !a) return null;
      const s = { id: newId('s'), question: q.slice(0, 500), answer: a.slice(0, 1500), keywords: extractKeywords(q), phone, at: now };
      suggestions.unshift(s);
      suggestions = suggestions.slice(0, MAX_SUGGESTIONS);
      write('suggestions.json', suggestions);
      return s;
    },
    dismissSuggestion(id) {
      suggestions = suggestions.filter((s) => s.id !== id);
      write('suggestions.json', suggestions);
    },
  };
}
