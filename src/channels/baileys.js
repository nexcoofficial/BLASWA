// Jalur WA biasa lewat WhatsApp Web (scan QR) memakai library Baileys.
// GRATIS, tapi TIDAK RESMI: WhatsApp bisa membatasi atau memblokir nomor,
// terutama kalau dipakai kirim ke banyak nomor. Pakai nomor cadangan.

// Ambil isi teks dari pesan Baileys. Foto/dokumen jadi "bukti" (sama seperti
// jalur resmi) supaya alur bukti transfer tetap jalan.
export function messageText(message) {
  if (!message) return null;
  const m = message.ephemeralMessage?.message || message.viewOnceMessage?.message || message;
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.buttonsResponseMessage?.selectedDisplayText) return m.buttonsResponseMessage.selectedDisplayText;
  if (m.listResponseMessage?.title) return m.listResponseMessage.title;
  if (m.imageMessage) return m.imageMessage.caption || 'bukti';
  if (m.documentMessage) return m.documentMessage.caption || 'bukti';
  if (m.documentWithCaptionMessage) return m.documentWithCaptionMessage.message?.documentMessage?.caption || 'bukti';
  return null; // stiker, status, reaksi, dll. diabaikan
}

const isPn = (jid) => typeof jid === 'string' && jid.endsWith('@s.whatsapp.net');

// Ubah satu pesan masuk Baileys jadi { id, from, jid, text, profileName, now, fromMe }.
// from = nomor (628...) kalau bisa diketahui; WhatsApp kadang hanya memberi
// "LID" (ID samaran), maka jid asli disimpan untuk membalas.
export async function toIncoming(msg, { getPNForLID } = {}) {
  const key = msg?.key || {};
  const jid = key.remoteJid || '';
  if (!jid || jid.endsWith('@g.us') || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return null;
  const text = messageText(msg.message);
  if (text == null) return null;

  let pnJid = isPn(jid) ? jid : (isPn(key.remoteJidAlt) ? key.remoteJidAlt : null);
  if (!pnJid && jid.endsWith('@lid') && getPNForLID) {
    pnJid = await getPNForLID(jid).catch(() => null);
  }
  const from = (pnJid || jid).split('@')[0].split(':')[0];
  return {
    id: key.id,
    from,
    jid,
    text,
    fromMe: Boolean(key.fromMe),
    profileName: msg.pushName || null,
    now: msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now(),
  };
}

// sender untuk bot. jidOf(nomor) mengembalikan jid untuk membalas (LID kalau itu
// yang diberikan WhatsApp), kalau tidak ada dipakai nomor@s.whatsapp.net.
export function createBaileysSender(getSock, jidOf = () => null) {
  async function sendText(to, text) {
    const sock = getSock();
    if (!sock) throw new Error('WhatsApp belum tersambung');
    const digits = String(to).replace(/\D/g, '');
    await sock.sendMessage(jidOf(digits) || `${digits}@s.whatsapp.net`, { text });
  }
  return {
    sendText,
    // Jalur ini tidak punya template Meta: kirim teks biasa saja.
    sendTemplate: async () => { throw new Error('Template hanya ada di jalur resmi'); },
  };
}
