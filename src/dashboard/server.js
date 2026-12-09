// Halaman pengaturan bot di browser: http://localhost:3000
// Hanya bisa dibuka dari laptop yang menjalankan bot (127.0.0.1).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { currentSettings, saveSettings } from '../config/settings.js';
import { runAdminCommand } from '../engine/admin.js';
import { STATUS } from '../engine/flow.js';
import { sourceKey, sourceLabel, waLink } from '../engine/source.js';
import { business } from '../config/business.js';
import { readShopee } from '../engine/shopee.js';

const PAGE = new URL('./index.html', import.meta.url);
const BOOKMARKLET = new URL('./shopee-bookmarklet.js', import.meta.url);
const DESCRIBE = new URL('../engine/describe.js', import.meta.url);
// Foto produk hanya boleh diunduh dari server gambar Shopee (bukan alamat sembarang)
const IMAGE_HOSTS = /(^|\.)(susercontent\.com|shopee\.(co\.id|com|sg|com\.my|ph|vn|co\.th|tw|com\.br))$/i;
const MEDIA_RE = /^[A-Za-z0-9_-]{1,80}\.jpg$/;

const PHOTO_RE = /^[a-z0-9_-]{1,80}\.(jpg|jpeg|png|webp|mp4)$/i;
const PHOTO_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4' };
const MAX_VIDEO_BYTES = 16 * 1024 * 1024; // batas aman video WhatsApp
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

// deps: { store, settingsFile, photosDir, mediaDir, learn (learnStore), inbox: { send(phone, payload) },
//         wa: { status(), logout() }, blast: { files(), saveFiles(), start(), stop(), status() } }
export function createDashboard(deps) {
  return http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
      res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    try {
      // Tolak permintaan yang tidak ditujukan ke localhost (cegah situs lain memakai browser Anda)
      const host = String(req.headers.host || '').split(':')[0];
      if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return send(403, { error: 'Hanya bisa dibuka dari laptop ini' });

      const url = new URL(req.url, 'http://localhost');
      const p = url.pathname;

      if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
        return send(200, fs.readFileSync(PAGE), 'text/html; charset=utf-8');
      }

      // Foto produk
      const foto = p.match(/^\/foto\/([^/]+)$/);
      if (req.method === 'GET' && foto) {
        const name = decodeURIComponent(foto[1]);
        const f = deps.photosDir && PHOTO_RE.test(name) ? path.join(deps.photosDir, name) : null;
        if (!f || !fs.existsSync(f)) return send(404, { error: 'Foto tidak ada' });
        return send(200, fs.readFileSync(f), PHOTO_TYPES[name.split('.').pop().toLowerCase()]);
      }

      const media = p.match(/^\/media\/([^/]+)$/);
      if (req.method === 'GET' && media) {
        const name = decodeURIComponent(media[1]);
        const f = deps.mediaDir && MEDIA_RE.test(name) ? path.join(deps.mediaDir, name) : null;
        if (!f || !fs.existsSync(f)) return send(404, { error: 'Foto tidak ada' });
        return send(200, fs.readFileSync(f), 'image/jpeg');
      }

      // Fungsi perapi deskripsi, dipakai juga oleh halaman pengaturan
      if (req.method === 'GET' && p === '/describe.js') {
        return send(200, fs.readFileSync(DESCRIBE), 'text/javascript; charset=utf-8');
      }

      // Kode tombol bookmark "Ambil ke BLASWA" untuk halaman Shopee
      if (req.method === 'GET' && p === '/api/bookmarklet') {
        const code = fs.readFileSync(BOOKMARKLET, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
        return send(200, { href: `javascript:${encodeURIComponent(code)}` });
      }

      // Video produk dikirim mentah (bukan JSON) karena ukurannya besar.
      // Tipe video/mp4 tidak bisa dikirim situs lain tanpa izin browser (CORS).
      if (req.method === 'POST' && p === '/api/produk/video') {
        if (String(req.headers['content-type'] || '') !== 'video/mp4') return send(415, { error: 'Video harus MP4' });
        const buf = await readRaw(req, MAX_VIDEO_BYTES);
        if (!buf) return send(413, { error: 'Video terlalu besar (maks 16 MB). Potong atau kecilkan dulu.' });
        if (buf.length < 12 || buf.toString('latin1', 4, 8) !== 'ftyp') return send(400, { error: 'File bukan video MP4' });
        const name = `v${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}.mp4`;
        fs.mkdirSync(deps.photosDir, { recursive: true });
        fs.writeFileSync(path.join(deps.photosDir, name), buf);
        return send(200, { ok: true, video: name });
      }

      let body = {};
      if (req.method === 'POST') {
        if (!String(req.headers['content-type'] || '').includes('application/json')) {
          return send(415, { error: 'Harus JSON' });
        }
        // Foto produk dikirim sebagai data URL: batasnya lebih besar
        const limit = p === '/api/produk/foto' ? 8e6 : 2e6;
        body = JSON.parse((await readBody(req, limit)) || '{}');
      }

      if (req.method === 'GET' && p === '/api/state') {
        const leads = deps.store.all();
        const counts = Object.fromEntries(Object.values(STATUS).map((s) => [s, 0]));
        for (const l of leads) counts[l.status] = (counts[l.status] || 0) + 1;
        const handoff = leads.filter((l) => l.stage === 'handoff').length;
        const learn = deps.learn ? deps.learn.state() : null;
        return send(200, {
          wa: await deps.wa.status(), blast: deps.blast.status(), counts, total: leads.length, handoff,
          unanswered: learn ? learn.unanswered.length : 0, suggestions: learn ? learn.suggestions.length : 0,
        });
      }

      // _rev mencegah tab lama menimpa perubahan yang lebih baru
      if (p === '/api/settings') {
        if (req.method === 'GET') return send(200, { ...currentSettings(), _rev: settingsRev() });
        if (req.method === 'POST') {
          if (body._rev && body._rev !== settingsRev()) {
            return send(409, { error: 'Pengaturan sudah berubah (di tab lain atau karena stok berkurang). Muat ulang halaman (F5) lalu ulangi.' });
          }
          const { _rev, ...input } = body;
          const settings = saveSettings(deps.settingsFile, input);
          return send(200, { ok: true, settings: { ...settings, _rev: settingsRev() } });
        }
      }

      if (p === '/api/blast') {
        if (req.method === 'GET') return send(200, deps.blast.files());
        if (req.method === 'POST') { deps.blast.saveFiles(body); return send(200, { ok: true, status: deps.blast.status() }); }
      }
      if (req.method === 'POST' && p === '/api/blast/start') return send(200, { message: deps.blast.start(), status: deps.blast.status() });
      if (req.method === 'POST' && p === '/api/blast/tes') {
        if (!deps.blast.test) throw new Error('Kirim tes hanya bisa saat bot jalan');
        return send(200, { message: await deps.blast.test(body.phone), status: deps.blast.status() });
      }
      if (req.method === 'POST' && p === '/api/blast/stop') return send(200, { message: deps.blast.stop(), status: deps.blast.status() });

      if (req.method === 'GET' && p === '/api/leads') {
        const leads = deps.store.all()
          .map(({ history, ...l }) => ({ ...l, lastMessage: history.at(-1) || null, messages: history.length }))
          .sort((a, b) => (b.lastInboundAt || b.createdAt || 0) - (a.lastInboundAt || a.createdAt || 0));
        return send(200, leads);
      }
      const m = p.match(/^\/api\/leads\/(\d{6,20})(?:\/(ambil|bot|kirim|baca|status|hapus))?$/);
      if (m) {
        const lead = deps.store.get(m[1]);
        if (!lead) return send(404, { error: 'Lead tidak ditemukan' });
        if (req.method === 'GET' && !m[2]) return send(200, lead);
        if (req.method === 'POST' && m[2] === 'status') {
          return send(200, { message: runAdminCommand(`#status ${m[1]} ${String(body.status || '')}`, deps.store) });
        }
        if (req.method === 'POST' && m[2] === 'hapus') {
          deps.store.remove(lead.phone);
          return send(200, { ok: true });
        }
        if (req.method === 'POST' && m[2] === 'baca') {
          lead.unread = 0;
          deps.store.save(lead);
          return send(200, { ok: true });
        }
        if (req.method === 'POST' && m[2] === 'kirim') {
          if (!deps.inbox) throw new Error('Kirim pesan hanya bisa saat bot jalan');
          return send(200, { ok: true, entry: await deps.inbox.send(lead.phone, body) });
        }
        if (req.method === 'POST' && m[2]) return send(200, { message: runAdminCommand(`#${m[2]} ${m[1]}`, deps.store) });
      }

      if (req.method === 'POST' && p === '/api/produk/foto') {
        const m2 = String(body.dataUrl || '').match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
        if (!m2) throw new Error('Foto harus JPG, PNG, atau WEBP');
        const buf = Buffer.from(m2[2], 'base64');
        if (buf.length > MAX_PHOTO_BYTES) throw new Error('Foto terlalu besar (maks 5 MB)');
        const ext = m2[1] === 'jpeg' ? 'jpg' : m2[1];
        const name = `p${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}.${ext}`;
        fs.mkdirSync(deps.photosDir, { recursive: true });
        fs.writeFileSync(path.join(deps.photosDir, name), buf);
        return send(200, { ok: true, image: name });
      }

      // Unduh foto produk dari Shopee (dipakai saat impor)
      if (req.method === 'POST' && p === '/api/produk/foto-url') {
        let u;
        try { u = new URL(String(body.url || '')); } catch { throw new Error('Link foto tidak valid'); }
        if (u.protocol !== 'https:' || !IMAGE_HOSTS.test(u.hostname)) throw new Error('Foto hanya bisa diambil dari Shopee');
        const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(20000) });
        if (!r.ok || !IMAGE_HOSTS.test(new URL(r.url).hostname)) throw new Error('Foto gagal diunduh');
        const type = String(r.headers.get('content-type') || '');
        const ext = /png/.test(type) ? 'png' : /webp/.test(type) ? 'webp' : /jpe?g/.test(type) ? 'jpg' : null;
        if (!ext) throw new Error('File dari link itu bukan foto');
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > MAX_PHOTO_BYTES) throw new Error('Foto terlalu besar (maks 5 MB)');
        const name = `p${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}.${ext}`;
        fs.mkdirSync(deps.photosDir, { recursive: true });
        fs.writeFileSync(path.join(deps.photosDir, name), buf);
        return send(200, { ok: true, image: name });
      }

      // Baca produk dari link Shopee yang ditempel
      if (req.method === 'POST' && p === '/api/shopee/baca') {
        try {
          return send(200, await (deps.readShopee || readShopee)(body.url));
        } catch (e) {
          if (e.detail) console.log('Impor Shopee gagal:', e.detail);
          throw e;
        }
      }

      // Inbox: daftar percakapan, terbaru di atas
      if (req.method === 'GET' && p === '/api/inbox') {
        const list = deps.store.all().map((l) => {
          const last = l.history.at(-1) || null;
          return {
            phone: l.phone, name: l.name, profileName: l.profileName, status: l.status, stage: l.stage,
            unread: l.unread || 0, source: l.source || null, sourceLabel: sourceLabel(l.source),
            last: last && { from: last.from, text: last.text, at: last.at, media: last.media || null },
            at: last?.at || l.createdAt || 0,
          };
        }).sort((a, b) => b.at - a.at);
        return send(200, list);
      }

      // Iklan & link: jumlah pembeli dan closing per sumber
      if (req.method === 'GET' && p === '/api/iklan') {
        const stats = new Map();
        for (const l of deps.store.all()) {
          const k = sourceKey(l.source);
          if (!stats.has(k)) stats.set(k, { key: k, label: sourceLabel(l.source), type: l.source?.type || 'langsung', leads: 0, closing: 0 });
          const st = stats.get(k);
          st.leads += 1;
          if (l.status === 'closing') st.closing += 1;
        }
        const number = (await deps.wa.status()).number;
        const links = (business.campaigns || []).map((c) => ({ ...c, link: number ? waLink(number, c) : null }));
        return send(200, { number, links, stats: [...stats.values()].sort((a, b) => b.leads - a.leads) });
      }

      // Menu Belajar
      if (deps.learn && p.startsWith('/api/learn')) {
        if (req.method === 'GET' && p === '/api/learn') return send(200, deps.learn.state());
        if (req.method === 'POST' && p === '/api/learn/faq') return send(200, { ok: true, faq: deps.learn.upsertFaq(body) });
        const del = p.match(/^\/api\/learn\/(faq|unanswered|suggestions)\/([a-z0-9]+)\/hapus$/);
        if (req.method === 'POST' && del) {
          if (del[1] === 'faq') deps.learn.deleteFaq(del[2]);
          if (del[1] === 'unanswered') deps.learn.dismissUnanswered(del[2]);
          if (del[1] === 'suggestions') deps.learn.dismissSuggestion(del[2]);
          return send(200, { ok: true });
        }
      }

      if (req.method === 'POST' && p === '/api/wa/logout') {
        await deps.wa.logout();
        return send(200, { ok: true });
      }

      return send(404, { error: 'Tidak ditemukan' });
    } catch (e) {
      return send(400, { error: e.message });
    }
  });
}

function settingsRev() {
  return crypto.createHash('sha1').update(JSON.stringify(currentSettings())).digest('hex').slice(0, 12);
}

// Isi mentah (biner). null kalau melebihi batas.
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { req.removeAllListeners('data'); req.resume(); resolve(null); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(size > limit ? null : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readBody(req, limit = 2e6) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > limit) req.destroy(); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}
