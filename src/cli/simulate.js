// Simulator chat di terminal: coba alur bot tanpa WhatsApp.
//   npm run simulasi
// Ketik pesan sebagai pelanggan. Perintah khusus:
//   /admin <teks>   kirim sebagai admin (mis. /admin #leads)
//   /maju <jam>     majukan waktu untuk melihat follow up
//   /lead           lihat data lead
//   /keluar

import readline from 'node:readline';
import { createBot } from '../bot.js';
import { createMemoryStore } from '../store/jsonStore.js';

const CUSTOMER = '6280000000001';
const ADMIN = '6289999999999';
let clock = Date.now();

const store = createMemoryStore();
const sender = {
  sendText: async (to, text) => {
    const who = to === ADMIN ? '📟 ke ADMIN' : '🤖 BOT';
    console.log(`\n${who}:\n${text}\n`);
  },
  sendTemplate: async (to, name) => console.log(`\n🤖 BOT (template "${name}")\n`),
};
const bot = createBot({ store, sender, adminNumbers: [ADMIN] });

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '👤 Anda: ' });
console.log('Simulator bot WA. Ketik pesan pertama (mis. "halo kak"). /keluar untuk berhenti.\n');
rl.prompt();
let queue = Promise.resolve();
rl.on('line', (line) => { queue = queue.then(() => onLine(line)); });

async function onLine(line) {
  const t = line.trim();
  if (t === '/keluar') return rl.close();
  if (t === '/lead') {
    const { history, ...rest } = store.get(CUSTOMER) || {};
    console.log(rest);
  } else if (t.startsWith('/maju')) {
    clock += Number(t.split(/\s+/)[1] || 1) * 3600 * 1000;
    const sent = await bot.runFollowUps(clock);
    if (!sent.length) console.log('(belum ada follow up yang jatuh tempo)');
  } else if (t.startsWith('/admin ')) {
    await bot.onIncoming({ from: ADMIN, text: t.slice(7), now: clock });
  } else if (t) {
    await bot.onIncoming({ from: CUSTOMER, text: t, now: clock });
    const lead = store.get(CUSTOMER);
    console.log(`   [status: ${lead.status} | tahap: ${lead.stage}]`);
  }
  rl.prompt();
}
