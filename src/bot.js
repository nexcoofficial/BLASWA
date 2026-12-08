// Menyatukan mesin alur, penyimpanan, dan pengirim pesan.
// sender adalah objek { sendText(to, text), sendTemplate(to, name, lang) }
// sehingga bot yang sama bisa dipakai untuk WhatsApp Cloud API, simulator,
// atau jalur lain nanti (mis. Baileys) tanpa mengubah alur.

import { handleMessage, newLead } from './engine/flow.js';
import { dueFollowUp, markFollowUpSent } from './engine/followup.js';
import { isAdminCommand, runAdminCommand } from './engine/admin.js';

export function createBot({ store, sender, adminNumbers = [], ignoreServiceWindow = false, log = console }) {
  const admins = new Set(adminNumbers.map((n) => String(n).replace(/\D/g, '')).filter(Boolean));

  async function notifyAdmins(text) {
    for (const a of admins) {
      try { await sender.sendText(a, text); } catch (e) { log.error('Gagal kirim ke admin', a, e.message); }
    }
  }

  async function onIncoming({ from, text, profileName = null, now = Date.now() }) {
    const phone = String(from).replace(/\D/g, '');

    if (admins.has(phone) && isAdminCommand(text)) {
      const reply = runAdminCommand(text, store);
      await sender.sendText(phone, reply);
      return { replies: [reply], notifyAdmin: [] };
    }

    const lead = store.get(phone) || newLead(phone, now, profileName);
    if (profileName && !lead.profileName) lead.profileName = profileName;
    const result = handleMessage(lead, text, now);
    store.save(result.lead);

    for (const r of result.replies) await sender.sendText(phone, r);
    for (const n of result.notifyAdmin) await notifyAdmins(n);
    return result;
  }

  // Dipanggil berkala (mis. tiap 5 menit) untuk mengirim follow up yang jatuh tempo
  async function runFollowUps(now = Date.now()) {
    const sent = [];
    for (const lead of store.all()) {
      const due = dueFollowUp(lead, now, undefined, { ignoreServiceWindow });
      if (!due) continue;
      try {
        if (due.template) await sender.sendTemplate(lead.phone, due.template, 'id');
        else await sender.sendText(lead.phone, due.text);
        markFollowUpSent(lead, now, due.text);
        store.save(lead);
        sent.push({ phone: lead.phone, ...due });
      } catch (e) {
        log.error('Gagal follow up', lead.phone, e.message);
      }
    }
    return sent;
  }

  return { onIncoming, runFollowUps, notifyAdmins };
}
