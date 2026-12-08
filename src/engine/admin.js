// Perintah yang bisa dikirim admin lewat WhatsApp dari nomor di ADMIN_NUMBERS.
//   #leads              ringkasan lead per status
//   #bot 628xxx         kembalikan lead ke bot setelah ditangani admin
//   #ambil 628xxx       admin ambil alih lead (bot diam)
//   #status 628xxx nego ubah status lead (baru/tertarik/nego/closing/batal)

import { STATUS, STAGE } from './flow.js';

export function isAdminCommand(text) {
  return /^\s*#\w+/.test(String(text || ''));
}

export function runAdminCommand(text, store) {
  const [cmd, phoneRaw, arg] = String(text).trim().split(/\s+/);
  const phone = (phoneRaw || '').replace(/\D/g, '');
  const lead = phone ? store.get(phone) : null;

  switch (cmd.toLowerCase()) {
    case '#leads': {
      const counts = {};
      for (const l of store.all()) counts[l.status] = (counts[l.status] || 0) + 1;
      const handoff = store.all().filter((l) => l.stage === STAGE.HANDOFF).map((l) => l.phone);
      return [
        'Ringkasan lead:',
        ...Object.values(STATUS).map((s) => `${s}: ${counts[s] || 0}`),
        `Sedang ditangani admin: ${handoff.length ? handoff.join(', ') : '-'}`,
      ].join('\n');
    }
    case '#bot': {
      if (!lead) return `Lead ${phone || '?'} tidak ditemukan.`;
      lead.stage = lead.stageBeforeHandoff && lead.stageBeforeHandoff !== STAGE.HANDOFF
        ? lead.stageBeforeHandoff : STAGE.OFFER;
      lead.stageBeforeHandoff = null;
      lead.confused = 0;
      store.save(lead);
      return `Lead ${phone} dikembalikan ke bot (tahap: ${lead.stage}).`;
    }
    case '#ambil': {
      if (!lead) return `Lead ${phone || '?'} tidak ditemukan.`;
      if (lead.stage !== STAGE.HANDOFF) lead.stageBeforeHandoff = lead.stage;
      lead.stage = STAGE.HANDOFF;
      store.save(lead);
      return `Lead ${phone} sekarang ditangani admin. Bot diam untuk nomor ini.`;
    }
    case '#status': {
      if (!lead) return `Lead ${phone || '?'} tidak ditemukan.`;
      const valid = Object.values(STATUS);
      if (!valid.includes(arg)) return `Status harus salah satu dari: ${valid.join(', ')}`;
      lead.status = arg;
      store.save(lead);
      return `Status ${phone} diubah jadi ${arg}.`;
    }
    default:
      return 'Perintah: #blast, #blast stop, #blast status, #leads, #bot <no>, #ambil <no>, #status <no> <baru|tertarik|nego|closing|batal>';
  }
}
