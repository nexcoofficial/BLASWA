// Follow up otomatis untuk lead yang berhenti membalas.
// dueFollowUp hanya menghitung; pengiriman dilakukan oleh server.

import { business } from '../config/business.js';
import { ACTIVE_STAGES, STAGE } from './flow.js';

const HOUR = 60 * 60 * 1000;
// Batas jendela layanan pelanggan WhatsApp: teks bebas hanya boleh dalam 24 jam
export const SERVICE_WINDOW_MS = 24 * HOUR;

function fill(text, lead) {
  const p = business.packages.find((x) => x.id === (lead.selectedPackage || lead.recommendedPackage));
  return text
    .replace(/\{name\}/g, lead.name || '')
    .replace(/\{package\}/g, p ? p.name : 'produk kami')
    .replace(/\s+,/g, ',')
    .replace(/Kak ,/g, 'Kak,')
    .replace(/\s{2,}/g, ' ');
}

// Mengembalikan { index, text, template, insideWindow } atau null kalau belum waktunya.
// opts.ignoreServiceWindow: jalur WA biasa (scan QR) tidak punya aturan 24 jam,
// jadi follow up selalu dikirim sebagai teks biasa.
export function dueFollowUp(lead, now = Date.now(), steps = business.followUps, opts = {}) {
  if (!ACTIVE_STAGES.has(lead.stage)) return null;
  if (lead.lastInboundAt == null) return null;
  const index = lead.followUpCount || 0;
  const step = steps[index];
  if (!step) return null;
  const since = now - lead.lastInboundAt;
  if (since < step.delayHours * HOUR) return null;
  const insideWindow = opts.ignoreServiceWindow || since < SERVICE_WINDOW_MS;
  // Di luar 24 jam tanpa template, WhatsApp akan menolak pesan: lewati
  if (!insideWindow && !step.template) return null;
  return {
    index,
    text: fill(lead.stage === STAGE.WAIT_PAYMENT && business.paymentReminder ? business.paymentReminder : step.text, lead),
    template: insideWindow ? null : step.template,
    insideWindow,
  };
}

export function markFollowUpSent(lead, now = Date.now(), text = '') {
  lead.followUpCount = (lead.followUpCount || 0) + 1;
  lead.lastOutboundAt = now;
  lead.history.push({ from: 'bot', text: `[follow up ${lead.followUpCount}] ${text}`, at: now });
  return lead;
}
