// Halaman pengaturan bot di browser: http://localhost:3000
// Hanya bisa dibuka dari laptop yang menjalankan bot (127.0.0.1).

import http from 'node:http';
import fs from 'node:fs';
import { currentSettings, saveSettings } from '../config/settings.js';
import { runAdminCommand } from '../engine/admin.js';
import { STATUS } from '../engine/flow.js';

const PAGE = new URL('./index.html', import.meta.url);

// deps: { store, settingsFile, wa: { status(), logout() }, blast: { files(), saveFiles(), start(), stop(), status() } }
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

      let body = {};
      if (req.method === 'POST') {
        if (!String(req.headers['content-type'] || '').includes('application/json')) {
          return send(415, { error: 'Harus JSON' });
        }
        body = JSON.parse((await readBody(req)) || '{}');
      }

      if (req.method === 'GET' && p === '/api/state') {
        const leads = deps.store.all();
        const counts = Object.fromEntries(Object.values(STATUS).map((s) => [s, 0]));
        for (const l of leads) counts[l.status] = (counts[l.status] || 0) + 1;
        const handoff = leads.filter((l) => l.stage === 'handoff').length;
        return send(200, { wa: await deps.wa.status(), blast: deps.blast.status(), counts, total: leads.length, handoff });
      }

      if (p === '/api/settings') {
        if (req.method === 'GET') return send(200, currentSettings());
        if (req.method === 'POST') return send(200, { ok: true, settings: saveSettings(deps.settingsFile, body) });
      }

      if (p === '/api/blast') {
        if (req.method === 'GET') return send(200, deps.blast.files());
        if (req.method === 'POST') { deps.blast.saveFiles(body); return send(200, { ok: true, status: deps.blast.status() }); }
      }
      if (req.method === 'POST' && p === '/api/blast/start') return send(200, { message: deps.blast.start(), status: deps.blast.status() });
      if (req.method === 'POST' && p === '/api/blast/stop') return send(200, { message: deps.blast.stop(), status: deps.blast.status() });

      if (req.method === 'GET' && p === '/api/leads') {
        const leads = deps.store.all()
          .map(({ history, ...l }) => ({ ...l, lastMessage: history.at(-1) || null, messages: history.length }))
          .sort((a, b) => (b.lastInboundAt || b.createdAt || 0) - (a.lastInboundAt || a.createdAt || 0));
        return send(200, leads);
      }
      const m = p.match(/^\/api\/leads\/(\d{6,16})(?:\/(ambil|bot))?$/);
      if (m) {
        const lead = deps.store.get(m[1]);
        if (!lead) return send(404, { error: 'Lead tidak ditemukan' });
        if (req.method === 'GET' && !m[2]) return send(200, lead);
        if (req.method === 'POST' && m[2]) return send(200, { message: runAdminCommand(`#${m[2]} ${m[1]}`, deps.store) });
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

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 2e6) req.destroy(); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}
