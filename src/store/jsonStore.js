// Penyimpanan lead sederhana di file JSON. Cukup untuk versi pertama dan
// ratusan sampai ribuan lead. Ganti dengan database (mis. PostgreSQL) kalau
// sudah ramai: cukup sediakan objek dengan fungsi get/save/all yang sama.

import fs from 'node:fs';
import path from 'node:path';

export function createJsonStore(file = path.resolve('data/leads.json')) {
  let leads = {};
  if (file && fs.existsSync(file)) {
    leads = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  const persist = () => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(leads, null, 2));
    fs.renameSync(tmp, file);
  };
  return {
    get: (phone) => leads[phone] || null,
    save: (lead) => { leads[lead.phone] = lead; persist(); return lead; },
    all: () => Object.values(leads),
    remove: (phone) => { const had = phone in leads; delete leads[phone]; if (had) persist(); return had; },
  };
}

// Versi di memori saja, untuk tes dan simulasi
export function createMemoryStore() {
  return createJsonStore(null);
}
