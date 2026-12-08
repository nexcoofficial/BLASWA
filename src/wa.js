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
import makeWASocket, { DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion } from 'baileys';
import qrcode from 'qrcode-terminal';
import QRCode from 'qrcode';
import { exec } from 'node:child_process';
import pino from 'pino';
import { createBot } from './bot.js';
import { createJsonStore } from './store/jsonStore.js';
import { toIncoming, createBaileysSender } from './channels/baileys.js';
import { isAdminCommand, runAdminCommand } from './engine/admin.js';
import { business } from './config/business.js';
import { loadSettings } from './config/settings.js';
import { createDashboard } from './dashboard/server.js';
import {
  parseList, renderMessage, nextToSend, markSent, randomDelayMs, summary, dayKey,
} from './engine/blast.js';

try { process.loadEnvFile('.env'); } catch { /* .env opsional */ }
const env = process.env;

const DATA_DIR = path.resolve(env.DATA_DIR || 'data');
const AUTH_DIR = path.join(DATA_DIR, 'wa-auth');
const BLAST_LOG = path.join(DATA_DIR, 'blast-log.json');
const BLAST_LIST = path.resolve('blast/daftar.txt');
const BLAST_MSG = path.resolve('blast/pesan.txt');
// Isi WA_NOMOR_BOT (628...) untuk menautkan pakai kode 8 huruf, tanpa scan QR
const PAIR_NUMBER = (env.WA_NOMOR_BOT || '').replace(/\D/g, '').replace(/^0/, '62');
const FOLLOW_UP_INTERVAL_MS = 5 * 60 * 1000;
const DASHBOARD_PORT = Number(env.DASHBOARD_PORT || 3000);
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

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
const sender = createBaileysSender(() => sock, (n) => replyJid.get(n));
const adminNumbers = (env.ADMIN_NUMBERS || '').split(',').map((n) => n.replace(/\D/g, '')).filter(Boolean);
const bot = createBot({ store, sender, adminNumbers, ignoreServiceWindow: true });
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
  const jid = `${phone}@s.whatsapp.net`;
  try {
    const [check] = await sock.onWhatsApp(phone);
    if (!check?.exists) {
      log.invalid[phone] = Date.now();
      saveLog(log);
      console.log(`Blast: ${phone} tidak punya WhatsApp, dilewati`);
      blastTimer = setTimeout(blastTick, 5000);
      return;
    }
    const text = renderMessage(fs.readFileSync(BLAST_MSG, 'utf8'), { name });
    await sock.sendPresenceUpdate('composing', check.jid || jid);
    await sleep(2000 + Math.random() * 3000);
    await sock.sendMessage(check.jid || jid, { text });
    markSent(log, phone);
    saveLog(log);
    console.log(`Blast terkirim ke ${phone}. ${summary({ list, log, cfg: cfg() })}`);
  } catch (e) {
    console.error('Blast gagal ke', phone, e.message);
  }
  blastTimer = setTimeout(blastTick, randomDelayMs(cfg()));
}

function blastFiles() {
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  return { list: read(BLAST_LIST), message: read(BLAST_MSG), validCount: loadList().length };
}

function saveBlastFiles({ list, message }) {
  if (String(message || '').length > 4000) throw new Error('Pesan blast terlalu panjang');
  fs.mkdirSync(path.dirname(BLAST_LIST), { recursive: true });
  if (list !== undefined) fs.writeFileSync(BLAST_LIST, String(list));
  if (message !== undefined) fs.writeFileSync(BLAST_MSG, String(message));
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
    if (type !== 'notify') return;
    for (const raw of messages) {
      const msg = await toIncoming(raw, { getPNForLID: (l) => current.signalRepository?.lidMapping?.getPNForLID(l) });
      if (!msg || seen.has(msg.id)) continue;
      seen.add(msg.id);
      if (seen.size > 5000) seen.delete(seen.values().next().value);
      await onMessage(msg, current).catch((e) => console.error('Gagal proses pesan', msg.from, e.message));
    }
  });
}

async function onMessage(msg, current) {
  const own = [current.user?.id, current.user?.lid].filter(Boolean).map((j) => j.split('@')[0].split(':')[0]);
  const selfChat = msg.fromMe && own.includes(msg.jid.split('@')[0].split(':')[0]);
  const isAdmin = selfChat || (!msg.fromMe && adminNumbers.includes(msg.from));

  if (msg.fromMe && !selfChat) return; // pesan yang dikirim bot/kita sendiri
  if (isAdmin && isAdminCommand(msg.text)) {
    const reply = /^\s*#blast\b/i.test(msg.text) ? handleBlastCommand(msg.text) : runAdminCommand(msg.text, store);
    await current.sendMessage(msg.jid, { text: reply });
    return;
  }
  if (selfChat) return; // catatan pribadi di chat diri sendiri, abaikan

  replyJid.set(msg.from, msg.jid);
  console.log(`Pesan dari ${msg.from}: ${msg.text.slice(0, 60)}`);
  await bot.onIncoming(msg);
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
  wa: {
    status: async () => ({
      ...waState,
      qr: waState.qr && !waState.connected ? await QRCode.toDataURL(waState.qr, { margin: 2, width: 300 }) : null,
    }),
    logout,
  },
  blast: { files: blastFiles, saveFiles: saveBlastFiles, start: startBlast, stop: stopBlast, status: blastState },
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
