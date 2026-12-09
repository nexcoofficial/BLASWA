// Jalankan bot di WA biasa (scan QR), gratis, di laptop/PC sendiri:
//   npm run wa
// Lalu buka http://localhost:3000 di browser laptop: status WA + QR, pengaturan
// toko, blast, dan daftar lead. Laptop harus tetap nyala dan online.
//
// Perintah admin (kirim dari nomor di ADMIN_NUMBERS, atau ketik di chat
// "Pesan ke diri sendiri" di HP nomor bot):
//   #blast          mulai / lanjutkan blast dari blast/daftar.txt + blast/pesan.txt
//   #blast stop     hentikan blast
//   #blast status   lihat progres
//   #leads, #ambil, #bot, #status   sama seperti biasa

import fs from 'node:fs';
import path from 'node:path';
import makeWASocket, { DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion, generateMessageID, downloadMediaMessage } from 'baileys';
import qrcode from 'qrcode-terminal';
import QRCode from 'qrcode';
import { exec } from 'node:child_process';
import pino from 'pino';
import { createBot } from './bot.js';
import { createJsonStore } from './store/jsonStore.js';
import { toIncoming, createBaileysSender } from './channels/baileys.js';
import { isAdminCommand, runAdminCommand } from './engine/admin.js';
import { business, formatRupiah } from './config/business.js';
import { catalogReplies } from './engine/flow.js';
import { loadSettings, decrementStock } from './config/settings.js';
import { createLearnStore } from './store/learnStore.js';
import { createDashboard } from './dashboard/server.js';
import {
  parseList, normalizePhone, renderMessage, nextToSend, markSent, randomDelayMs, summary, dayKey, productVars, blastLead,
} from './engine/blast.js';

try { process.loadEnvFile('.env'); } catch { /* .env opsional */ }
const env = process.env;

const DATA_DIR = path.resolve(env.DATA_DIR || 'data');
const AUTH_DIR = path.join(DATA_DIR, 'wa-auth');
const BLAST_LOG = path.join(DATA_DIR, 'blast-log.json');
const BLAST_LIST = path.resolve('blast/daftar.txt');
const BLAST_MSG = path.resolve('blast/pesan.txt');
const BLAST_PRODUCT = path.resolve('blast/produk.txt'); // id produk yang ikut dikirim (boleh kosong)
const BLAST_MEDIA = path.resolve('blast/media.txt'); // foto | video | keduanya
const MEDIA_CHOICES = ['foto', 'video', 'keduanya'];
// Isi WA_NOMOR_BOT (628...) untuk menautkan pakai kode 8 huruf, tanpa scan QR
const PAIR_NUMBER = (env.WA_NOMOR_BOT || '').replace(/\D/g, '').replace(/^0/, '62');
const FOLLOW_UP_INTERVAL_MS = 5 * 60 * 1000;
const DASHBOARD_PORT = Number(env.DASHBOARD_PORT || 3000);
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const PHOTOS_DIR = path.join(DATA_DIR, 'produk');
const MEDIA_DIR = path.join(DATA_DIR, 'media'); // foto yang dikirim pembeli (mis. bukti transfer)

// Nilai lama dari .env dipakai sebagai bawaan; pengaturan dari halaman menimpanya
if (env.BLAST_PER_HARI) business.blast.perDay = Number(env.BLAST_PER_HARI);
if (env.BLAST_JEDA_MIN) business.blast.minDelaySec = Number(env.BLAST_JEDA_MIN);
if (env.BLAST_JEDA_MAX) business.blast.maxDelaySec = Number(env.BLAST_JEDA_MAX);
try {
  if (loadSettings(SETTINGS_FILE)) console.log('Pengaturan toko dibaca dari', SETTINGS_FILE);
} catch (e) {
  console.error('Pengaturan di', SETTINGS_FILE, 'tidak valid, pakai bawaan:', e.message);
}
const cfg = () => business.blast;

const store = createJsonStore(path.join(DATA_DIR, 'leads.json'));
const replyJid = new Map(); // nomor -> jid untuk membalas (penting untuk LID)
let sock = null;
const learn = createLearnStore(DATA_DIR);

// Pesan yang dikirim bot diberi ID sendiri, supaya bisa dibedakan dari balasan
// yang admin ketik langsung di HP (yang dicatat sebagai bahan belajar).
const botSent = new Set();
function botMessageId() {
  const id = generateMessageID();
  botSent.add(id);
  if (botSent.size > 5000) botSent.delete(botSent.values().next().value);
  return id;
}
const sendMsg = (s, jid, content) => s.sendMessage(jid, content, { messageId: botMessageId() });

const sender = createBaileysSender(
  () => (sock ? { sendMessage: (jid, content) => sendMsg(sock, jid, content) } : null),
  (n) => replyJid.get(n),
  (name) => (/^[a-z0-9_-]{1,80}\.(jpg|jpeg|png|webp)$/i.test(name) ? path.join(PHOTOS_DIR, name) : null),
);
const adminNumbers = (env.ADMIN_NUMBERS || '').split(',').map((n) => n.replace(/\D/g, '')).filter(Boolean);
const bot = createBot({
  store,
  sender,
  adminNumbers,
  ignoreServiceWindow: true,
  hooks: {
    onUnanswered: ({ text, phone, now }) => learn.addUnanswered({ text, phone, now }),
    onOrderDone: (order) => {
      if (decrementStock(SETTINGS_FILE, order)) console.log(`Stok dikurangi: produk ${order.productId} ${order.variant || ''} x${order.qty}`);
    },
  },
});
const seen = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Blast ----------
let blastTimer = null;
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
const loadLog = () => ({ sent: {}, invalid: {}, perDay: {}, ...readJson(BLAST_LOG, {}) });
const saveLog = (log) => { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(BLAST_LOG, JSON.stringify(log, null, 2)); };
const loadList = () => (fs.existsSync(BLAST_LIST) ? parseList(fs.readFileSync(BLAST_LIST, 'utf8')) : []);

function blastStatus() {
  return summary({ list: loadList(), log: loadLog(), cfg: cfg() }) + (blastTimer ? ' (sedang jalan)' : ' (berhenti)');
}

function startBlast() {
  if (!fs.existsSync(BLAST_LIST) || !fs.existsSync(BLAST_MSG)) {
    return 'Daftar nomor atau pesan blast belum diisi. Isi dulu di halaman pengaturan (menu Blast).';
  }
  if (blastTimer) return 'Blast sudah jalan. ' + blastStatus();
  blastTimer = setTimeout(blastTick, 1000);
  return 'Blast dimulai. ' + blastStatus();
}

function stopBlast() {
  clearTimeout(blastTimer);
  blastTimer = null;
  return 'Blast dihentikan. ' + blastStatus();
}

async function blastTick() {
  const list = loadList();
  const log = loadLog();
  const next = nextToSend({ list, log, store, cfg: cfg() });
  if (next.wait === 'selesai') {
    blastTimer = null;
    await bot.notifyAdmins('✅ Blast selesai. ' + summary({ list, log, cfg: cfg() }));
    return;
  }
  if (next.wait || !sock) { // di luar jam / kuota habis / belum tersambung: cek lagi 10 menit
    blastTimer = setTimeout(blastTick, 10 * 60 * 1000);
    return;
  }
  const { phone, name } = next.contact;
  try {
    const r = await sendBlastTo(phone, name, log);
    if (r === 'invalid') {
      console.log(`Blast: ${phone} tidak punya WhatsApp, dilewati`);
      blastTimer = setTimeout(blastTick, 5000);
      return;
    }
    console.log(`Blast terkirim ke ${phone}. ${summary({ list, log, cfg: cfg() })}`);
  } catch (e) {
    console.error('Blast gagal ke', phone, e.message);
  }
  blastTimer = setTimeout(blastTick, randomDelayMs(cfg()));
}

// Kirim pesan blast ke satu nomor. Mengembalikan 'invalid' kalau nomor tidak punya WhatsApp.
async function sendBlastTo(phone, name, log) {
  const jid = `${phone}@s.whatsapp.net`;
  {
    const [check] = await sock.onWhatsApp(phone);
    if (!check?.exists) {
      log.invalid[phone] = Date.now();
      saveLog(log);
      return 'invalid';
    }
    const product = blastProduct();
    const text = renderMessage(fs.readFileSync(BLAST_MSG, 'utf8'), { name, ...productVars(product) });
    const file = (name) => (name && fs.existsSync(path.join(PHOTOS_DIR, name)) ? path.join(PHOTOS_DIR, name) : null);
    const media = blastMedia();
    const photo = media !== 'video' ? file(product?.image) : null;
    const video = media !== 'foto' ? file(product?.video) : null;
    const to = check.jid || jid;
    await sock.sendPresenceUpdate('composing', to);
    await sleep(2000 + Math.random() * 3000);
    // Foto membawa pesan; video menyusul. Kalau hanya video, pesan ikut di video.
    if (photo) await sendMsg(sock, to, { image: fs.readFileSync(photo), caption: text });
    if (video) {
      if (photo) await sleep(1500 + Math.random() * 2000);
      await sendMsg(sock, to, { video: fs.readFileSync(video), mimetype: 'video/mp4', ...(photo ? {} : { caption: text }) });
    }
    if (!photo && !video) await sendMsg(sock, to, { text });
    const withPhoto = Boolean(photo || video);
    markSent(log, phone);
    saveLog(log);
    if (check.jid) replyJid.set(phone, check.jid);
    blastLead({ store, phone, name, text, product, withPhoto });
    return 'ok';
  }
}

// Tombol "Kirim tes sekarang": langsung kirim ke satu nomor, tanpa menunggu jam kirim
async function testBlast(rawPhone) {
  if (!sock) throw new Error('WhatsApp belum tersambung');
  if (!fs.existsSync(BLAST_MSG) || !fs.readFileSync(BLAST_MSG, 'utf8').trim()) throw new Error('Isi pesan blast masih kosong. Simpan dulu.');
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new Error('Nomor tidak valid');
  const contact = loadList().find((c) => c.phone === phone);
  const log = loadLog();
  const r = await sendBlastTo(phone, contact?.name || '', log);
  if (r === 'invalid') throw new Error(`Nomor ${phone} tidak terdaftar di WhatsApp`);
  return `Pesan tes terkirim ke ${phone}. Cek di HP nomor itu.`;
}

// Produk yang ikut dikirim saat blast (null kalau blast teks biasa)
function blastProduct() {
  const id = fs.existsSync(BLAST_PRODUCT) ? fs.readFileSync(BLAST_PRODUCT, 'utf8').trim() : '';
  return (id && (business.products || []).find((p) => p.id === id)) || null;
}

function blastMedia() {
  const m = fs.existsSync(BLAST_MEDIA) ? fs.readFileSync(BLAST_MEDIA, 'utf8').trim() : '';
  return MEDIA_CHOICES.includes(m) ? m : 'foto';
}

function blastFiles() {
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  return { list: read(BLAST_LIST), message: read(BLAST_MSG), productId: blastProduct()?.id || '', media: blastMedia(), validCount: loadList().length };
}

function saveBlastFiles({ list, message, productId, media }) {
  if (String(message || '').length > 4000) throw new Error('Pesan blast terlalu panjang');
  fs.mkdirSync(path.dirname(BLAST_LIST), { recursive: true });
  if (list !== undefined) fs.writeFileSync(BLAST_LIST, String(list));
  if (message !== undefined) fs.writeFileSync(BLAST_MSG, String(message));
  if (productId !== undefined) {
    const id = String(productId || '');
    if (id && !(business.products || []).some((p) => p.id === id)) throw new Error('Produk blast tidak ditemukan');
    fs.writeFileSync(BLAST_PRODUCT, id);
  }
  if (media !== undefined) fs.writeFileSync(BLAST_MEDIA, MEDIA_CHOICES.includes(media) ? media : 'foto');
}

function blastState() {
  const list = loadList();
  const log = loadLog();
  return {
    running: Boolean(blastTimer),
    total: list.length,
    sent: list.filter((c) => log.sent[c.phone]).length,
    invalid: list.filter((c) => log.invalid?.[c.phone]).length,
    today: log.perDay[dayKey(Date.now())] || 0,
    cfg: cfg(),
    wait: nextToSend({ list, log, store, cfg: cfg() }).wait || null,
    text: blastStatus(),
  };
}

function handleBlastCommand(text) {
  const arg = text.trim().split(/\s+/)[1]?.toLowerCase();
  if (arg === 'stop') return stopBlast();
  if (arg === 'status') return blastStatus();
  return startBlast();
}

// ---------- Koneksi WhatsApp ----------
// Status koneksi untuk halaman pengaturan
const waState = { connected: false, number: null, qr: null, pairingCode: null, lastError: null };

async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  let version;
  try { ({ version } = await fetchLatestBaileysVersion()); } catch { /* pakai bawaan */ }
  sock = makeWASocket({
    auth: state,
    ...(version ? { version } : {}),
    logger: pino({ level: 'silent' }),
    markOnlineOnConnect: false,
  });
  const current = sock;
  sock.ev.on('creds.update', saveCreds);

  let pairingRequested = false;
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr && PAIR_NUMBER && !state.creds.registered) {
      if (pairingRequested) return;
      pairingRequested = true;
      try {
        const code = await current.requestPairingCode(PAIR_NUMBER);
        waState.pairingCode = `${code.slice(0, 4)}-${code.slice(4)}`;
        console.log(`\nKODE TAUTKAN: ${waState.pairingCode}`);
        console.log('Di HP nomor bot: WhatsApp > Perangkat tertaut > Tautkan perangkat >');
        console.log('"Tautkan dengan nomor telepon saja", lalu masukkan kode di atas.\n');
      } catch (e) {
        console.error('Gagal minta kode tautkan:', e.message);
      }
      return;
    }
    if (qr) {
      waState.qr = qr;
      console.log(`\nScan QR di http://localhost:${DASHBOARD_PORT} (lebih mudah), atau QR ini dari HP:`);
      console.log('WhatsApp > Perangkat tertaut > Tautkan perangkat');
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') {
      Object.assign(waState, { connected: true, number: current.user?.id?.split(':')[0] || null, qr: null, pairingCode: null, lastError: null });
      console.log(`\n✅ Tersambung sebagai ${current.user?.id?.split(':')[0]}. Bot siap membalas.`);
    }
    if (connection === 'close') {
      if (sock === current) sock = null;
      const code = lastDisconnect?.error?.output?.statusCode;
      Object.assign(waState, { connected: false, lastError: lastDisconnect?.error?.message || null });
      if (code === DisconnectReason.loggedOut) {
        console.log('WhatsApp keluar (logout). Sesi dihapus, scan QR lagi.');
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
      } else {
        console.log(`Koneksi terputus (${lastDisconnect?.error?.message || code || '-'}), menyambung ulang...`);
      }
      setTimeout(() => connect().catch((e) => console.error("Gagal menyambung", e.message)), 5000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const raw of messages) {
      // Pesan pembeli hanya yang baru masuk (notify). Pesan dari nomor bot
      // sendiri (append/notify) dipakai untuk perintah admin dan bahan belajar.
      if (type !== 'notify' && !(type === 'append' && raw.key?.fromMe)) continue;
      if (raw.key?.fromMe && botSent.has(raw.key.id)) continue;
      const msg = await toIncoming(raw, { getPNForLID: (l) => current.signalRepository?.lidMapping?.getPNForLID(l) });
      if (!msg || seen.has(msg.id)) continue;
      seen.add(msg.id);
      if (msg.hasImage && !msg.fromMe) msg.media = await saveMedia(raw, msg.id);
      if (seen.size > 5000) seen.delete(seen.values().next().value);
      await onMessage(msg, current).catch((e) => console.error('Gagal proses pesan', msg.from, e.message));
    }
  });
}

async function onMessage(msg, current) {
  const own = [current.user?.id, current.user?.lid].filter(Boolean).map((j) => j.split('@')[0].split(':')[0]);
  const selfChat = msg.fromMe && own.includes(msg.jid.split('@')[0].split(':')[0]);
  const isAdmin = selfChat || (!msg.fromMe && adminNumbers.includes(msg.from));

  if (msg.fromMe && !selfChat) return learnFromAdmin(msg);
  if (isAdmin && isAdminCommand(msg.text)) {
    const reply = /^\s*#blast\b/i.test(msg.text) ? handleBlastCommand(msg.text) : runAdminCommand(msg.text, store);
    await sendMsg(current, msg.jid, { text: reply });
    return;
  }
  if (selfChat) return; // catatan pribadi di chat diri sendiri, abaikan

  replyJid.set(msg.from, msg.jid);
  console.log(`Pesan dari ${msg.from}: ${msg.text.slice(0, 60)}${msg.ad ? ' [dari iklan: ' + (msg.ad.title || msg.ad.sourceId || 'tanpa judul') + ']' : ''}`);
  await bot.onIncoming(msg);
}

// Simpan foto dari pembeli supaya bisa dilihat di Inbox
async function saveMedia(raw, id) {
  try {
    const buf = await downloadMediaMessage(raw, 'buffer', {});
    const name = `${String(id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60) || Date.now()}.jpg`;
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    fs.writeFileSync(path.join(MEDIA_DIR, name), buf);
    return name;
  } catch (e) {
    console.error('Gagal simpan foto pembeli:', e.message);
    return null;
  }
}

// Balasan admin dari Inbox (halaman pengaturan). Bot otomatis diam untuk
// pembeli ini sampai dikembalikan ke bot. payload: { text } atau { productId }.
async function adminSend(phone, payload) {
  const lead = store.get(phone);
  if (!lead) throw new Error('Pembeli tidak ditemukan');
  if (!sock) throw new Error('WhatsApp belum tersambung');
  const now = Date.now();
  let entry;
  if (payload.productId) {
    const i = business.products.findIndex((p) => p.id === String(payload.productId));
    const p = business.products[i];
    if (!p) throw new Error('Produk tidak ditemukan');
    const reply = catalogReplies(lead).find((r) => typeof r === 'object' && r.caption.startsWith(`${i + 1}.`))
      || { image: p.image, caption: `*${p.name}*\n${formatRupiah(p.price)}${p.desc ? `\n${p.desc}` : ''}` };
    if (p.image) await sender.sendImage(phone, p.image, reply.caption).catch(() => sender.sendText(phone, reply.caption));
    else await sender.sendText(phone, reply.caption);
    entry = { from: 'admin', text: `[foto] ${reply.caption}`, at: now };
  } else {
    const text = String(payload.text || '').trim();
    if (!text) throw new Error('Pesan kosong');
    if (text.length > 4000) throw new Error('Pesan terlalu panjang');
    await sender.sendText(phone, text);
    entry = { from: 'admin', text, at: now };
    const prev = lead.history.at(-1);
    if (prev?.from === 'customer') learn.addSuggestion({ question: prev.text, answer: text, phone, now });
  }
  lead.history.push(entry);
  lead.lastOutboundAt = now;
  lead.unread = 0;
  if (lead.stage !== 'handoff') {
    lead.stageBeforeHandoff = lead.stage;
    lead.stage = 'handoff';
  }
  store.save(lead);
  return entry;
}

// Admin membalas pembeli langsung dari HP (bukan lewat bot). Kalau lead sedang
// ditangani admin, balasan itu disimpan sebagai usulan jawaban di menu Belajar.
function learnFromAdmin(msg) {
  if (msg.text === 'bukti' || /^\s*#/.test(msg.text)) return;
  const lead = store.get(msg.from);
  if (!lead) return;
  lead.history.push({ from: 'admin', text: msg.text, at: msg.now });
  store.save(lead);
  if (lead.stage !== 'handoff') return;
  // Hanya kalau admin sedang menjawab pesan pembeli (bukan pesan lanjutan admin)
  const prev = lead.history.at(-2);
  if (prev?.from !== 'customer') return;
  const question = prev.text;
  learn.addSuggestion({ question, answer: msg.text, phone: msg.from, now: msg.now });
  console.log(`Belajar: balasan admin ke ${msg.from} disimpan sebagai usulan jawaban`);
}

async function logout() {
  try { await sock?.logout(); } catch { /* sudah terputus */ }
  fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  Object.assign(waState, { connected: false, number: null, qr: null });
}

fs.mkdirSync(DATA_DIR, { recursive: true });
console.log('Menyalakan bot WA (jalur gratis, scan QR)...');
console.log(`Lead disimpan di ${path.join(DATA_DIR, 'leads.json')}`);

const dashboard = createDashboard({
  store,
  settingsFile: SETTINGS_FILE,
  photosDir: PHOTOS_DIR,
  mediaDir: MEDIA_DIR,
  learn,
  inbox: { send: adminSend },
  wa: {
    status: async () => ({
      ...waState,
      qr: waState.qr && !waState.connected ? await QRCode.toDataURL(waState.qr, { margin: 2, width: 300 }) : null,
    }),
    logout,
  },
  blast: { files: blastFiles, saveFiles: saveBlastFiles, start: startBlast, stop: stopBlast, status: blastState, test: testBlast },
});
dashboard.on('error', (e) => console.error(`Halaman pengaturan gagal jalan di port ${DASHBOARD_PORT}:`, e.message));
dashboard.listen(DASHBOARD_PORT, '127.0.0.1', () => {
  const url = `http://localhost:${DASHBOARD_PORT}`;
  console.log(`\n👉 Buka halaman pengaturan: ${url}\n`);
  if (!env.NO_BROWSER) {
    const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
    exec(cmd, () => {});
  }
});

await connect();
setInterval(() => bot.runFollowUps().catch((e) => console.error('Follow up error', e.message)), FOLLOW_UP_INTERVAL_MS);
