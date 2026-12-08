// Server webhook WhatsApp + endpoint admin sederhana.
// Jalankan: node --env-file=.env src/server.js

import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { createBot } from './bot.js';
import { createCloudSender, parseWebhook } from './channels/whatsappCloud.js';
import { createJsonStore } from './store/jsonStore.js';

const env = process.env;
const FOLLOW_UP_INTERVAL_MS = 5 * 60 * 1000;

export function createServer({ bot, store, verifyToken, appSecret, adminKey }) {
  const seen = new Set(); // cegah pesan yang sama diproses dua kali (WhatsApp bisa kirim ulang)

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (code, body, type = 'application/json') => {
      res.writeHead(code, { 'Content-Type': type });
      res.end(typeof body === 'string' ? body : JSON.stringify(body, null, 2));
    };

    try {
      if (url.pathname === '/webhook' && req.method === 'GET') {
        const ok = url.searchParams.get('hub.mode') === 'subscribe'
          && url.searchParams.get('hub.verify_token') === verifyToken;
        return ok ? send(200, url.searchParams.get('hub.challenge') || '', 'text/plain') : send(403, 'forbidden', 'text/plain');
      }

      if (url.pathname === '/webhook' && req.method === 'POST') {
        const raw = await readBody(req);
        if (appSecret && !validSignature(raw, req.headers['x-hub-signature-256'], appSecret)) {
          return send(401, 'bad signature', 'text/plain');
        }
        send(200, 'ok', 'text/plain'); // balas cepat, proses setelahnya
        for (const msg of parseWebhook(JSON.parse(raw || '{}'))) {
          if (seen.has(msg.id)) continue;
          seen.add(msg.id);
          if (seen.size > 5000) seen.delete(seen.values().next().value);
          await bot.onIncoming(msg).catch((e) => console.error('Gagal proses pesan', msg.from, e.message));
        }
        return;
      }

      if (url.pathname === '/admin/leads' && req.method === 'GET') {
        if (!adminKey || req.headers['x-admin-key'] !== adminKey) return send(401, { error: 'unauthorized' });
        const status = url.searchParams.get('status');
        const leads = store.all()
          .filter((l) => !status || l.status === status)
          .map(({ history, ...rest }) => ({ ...rest, messages: history.length }));
        return send(200, leads);
      }

      if (url.pathname === '/health') return send(200, { ok: true });
      return send(404, { error: 'not found' });
    } catch (e) {
      console.error(e);
      if (!res.headersSent) send(500, { error: 'internal error' });
    }
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function validSignature(raw, header, secret) {
  if (!header) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Jalankan langsung
if (import.meta.url === `file://${process.argv[1]}`) {
  for (const k of ['WA_TOKEN', 'WA_PHONE_NUMBER_ID', 'WA_VERIFY_TOKEN']) {
    if (!env[k]) { console.error(`Isi ${k} di file .env dulu (lihat .env.example)`); process.exit(1); }
  }
  // Di Railway, folder volume otomatis dipakai (RAILWAY_VOLUME_MOUNT_PATH) supaya lead tidak hilang saat deploy ulang.
  const dataDir = env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH;
  const store = createJsonStore(dataDir ? path.join(dataDir, 'leads.json') : undefined);
  console.log('Lead disimpan di', dataDir ? path.join(dataDir, 'leads.json') : 'data/leads.json');
  const sender = createCloudSender({
    token: env.WA_TOKEN, phoneNumberId: env.WA_PHONE_NUMBER_ID, version: env.WA_GRAPH_VERSION || 'v26.0',
  });
  const bot = createBot({ store, sender, adminNumbers: (env.ADMIN_NUMBERS || '').split(',') });
  const server = createServer({
    bot, store, verifyToken: env.WA_VERIFY_TOKEN, appSecret: env.WA_APP_SECRET, adminKey: env.ADMIN_KEY,
  });
  const port = Number(env.PORT || 3000);
  server.listen(port, () => console.log(`Bot jalan di port ${port}. Webhook: /webhook`));
  setInterval(() => bot.runFollowUps().catch((e) => console.error('Follow up error', e.message)), FOLLOW_UP_INTERVAL_MS);
}
