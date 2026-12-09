// Tombol bookmark "Ambil ke BLASWA". Dijalankan di halaman produk Shopee yang
// sedang dibuka di Chrome pemilik toko. Membaca nama, harga, foto, varian, dan
// deskripsi dari halaman, lalu mengirimnya ke halaman pengaturan bot
// (localhost:3000) sebagai DRAF. Tidak ada yang tersimpan sebelum pemilik toko
// mengecek dan menekan Simpan di sana.
//
// Shopee sering mengubah tampilan halamannya, jadi pembacaan di sini memakai
// beberapa cara cadangan. Yang tidak terbaca bisa diisi manual di draf.
(async () => {
  const DASH = 'http://localhost:3000';
  if (!/(^|\.)shopee\./.test(location.hostname)) {
    alert('Buka halaman produk Shopee dulu, lalu klik tombol ini.');
    return;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const meta = (n) => document.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.content || '';
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const rp = (t) => Number(String(t).replace(/[^\d]/g, '')) || 0;
  const visible = (e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  // Gambar Shopee: buang akhiran ukuran kecil (_tn, @resize) supaya dapat ukuran penuh
  const fullImg = (src) => {
    if (!src || !/susercontent\.com|shopee/.test(src)) return null;
    const u = src.split('?')[0].replace(/@resize_[^/]*$/, '').replace(/_tn$/, '');
    return /^https?:\/\//.test(u) ? u : null;
  };

  // Nama
  const name = clean(document.querySelector('h1')?.innerText || meta('og:title').replace(/\s*\|\s*Shopee.*$/i, ''));

  // Harga yang sedang tampil: teks "Rp..." terbesar di bagian atas halaman,
  // bukan yang dicoret (harga sebelum diskon).
  const readPrice = () => {
    const cands = $$('div,span,p').filter((e) => {
      if (e.children.length > 1) return false;
      const t = clean(e.innerText);
      if (!/^Rp\s?[\d.]+(\s*-\s*Rp\s?[\d.]+)?$/.test(t) || !visible(e)) return false;
      const top = e.getBoundingClientRect().top + scrollY;
      if (top > 1400) return false;
      return !getComputedStyle(e).textDecorationLine.includes('line-through');
    });
    cands.sort((a, b) => parseFloat(getComputedStyle(b).fontSize) - parseFloat(getComputedStyle(a).fontSize));
    const t = clean(cands[0]?.innerText || '');
    const [lo, hi] = t.split('-').map(rp);
    return { min: lo || 0, max: hi || lo || 0 };
  };

  // Deskripsi: teks setelah judul "Deskripsi Produk"
  const readDesc = () => {
    const head = $$('h2,h3,div,span').find((e) => e.children.length === 0 && /^deskripsi produk$/i.test(clean(e.innerText)));
    let box = head?.parentElement;
    for (let i = 0; box && i < 3 && clean(box.innerText).length < 40; i++) box = box.parentElement;
    const text = String(box?.innerText || meta('og:description') || '').replace(/^\s*deskripsi produk\s*/i, '').trim();
    return text.slice(0, 4000);
  };

  // Tombol yang bukan varian: bagikan, beli, chat, favorit, dll.
  const SKIP = /beli|keranjang|chat|ikuti|kunjungi|share|bagikan|messenger|facebook|pinterest|twitter|whatsapp|telegram|salin|copy|favorit|suka|laporkan|kupon|voucher|decrease|increase|kurangi|tambah|kuantitas|quantity|^[-+]$/i;

  // Grup varian: tombol-tombol pilihan (Warna, Ukuran...) di bagian atas halaman
  const readVariantGroups = () => {
    const buttons = $$('button[aria-label], button.product-variation, [class*="variation"] button').filter((b) => {
      const top = b.getBoundingClientRect().top + scrollY;
      const label = clean(b.getAttribute('aria-label') || b.innerText);
      return visible(b) && top < 1600 && label && label.length <= 60 && !SKIP.test(label);
    });
    const groups = new Map();
    for (const b of buttons) {
      const parent = b.parentElement;
      if (!groups.has(parent)) groups.set(parent, []);
      groups.get(parent).push(b);
    }
    // Grup varian biasanya berisi 2+ tombol yang berdampingan
    return [...groups.values()].filter((g) => g.length >= 2).slice(0, 2);
  };

  const label = (b) => clean(b.getAttribute('aria-label') || b.innerText);
  const isSelected = (b) => /selected|active/.test(b.className) || b.getAttribute('aria-pressed') === 'true';

  const base = readPrice();
  const groups = readVariantGroups();
  const variants = [];

  if (groups.length === 1) {
    // Satu grup: klik tiap pilihan untuk membaca harganya, lalu kembalikan
    for (const b of groups[0]) {
      const v = { name: label(b), cost: null, image: fullImg(b.querySelector('img')?.src) };
      const disabled = b.disabled || b.getAttribute('aria-disabled') === 'true';
      if (!disabled) {
        const was = isSelected(b);
        b.click();
        await sleep(350);
        const p = readPrice();
        if (p.min && p.min === p.max) v.cost = p.min;
        if (!was) { b.click(); await sleep(150); }
      }
      v.soldOut = disabled;
      variants.push(v);
    }
  } else if (groups.length === 2) {
    // Dua grup (mis. Warna x Ukuran): klik tiap pasangan untuk membaca harganya
    const off = (b) => b.disabled || b.getAttribute('aria-disabled') === 'true';
    for (const a of groups[0]) {
      for (const b of groups[1]) {
        if (variants.length >= 40) break;
        const v = { name: `${label(a)} / ${label(b)}`, cost: null, image: fullImg(a.querySelector('img')?.src), soldOut: off(a) };
        if (!off(a)) {
          if (!isSelected(a)) { a.click(); await sleep(250); }
          if (off(b)) v.soldOut = true;
          else {
            if (!isSelected(b)) { b.click(); await sleep(350); }
            const p = readPrice();
            if (p.min && p.min === p.max) v.cost = p.min;
          }
        }
        variants.push(v);
      }
    }
  }

  // Foto: foto utama (og:image) lalu foto galeri produk
  const images = [];
  const add = (u) => { const f = fullImg(u); if (f && !images.includes(f)) images.push(f); };
  add(meta('og:image'));
  // Hanya galeri produk: sisi kiri atas, berbentuk kotak, bukan logo toko atau ikon
  for (const img of $$('img')) {
    const r = img.getBoundingClientRect();
    if (r.top + scrollY > 950 || r.width < 40 || r.left > innerWidth * 0.5) continue;
    if (Math.abs(r.width - r.height) > r.width * 0.2) continue;
    if (img.naturalWidth && img.naturalWidth < 120) continue;
    if (img.closest('[class*="shop"], [class*="avatar"], [class*="logo"]')) continue;
    add(img.currentSrc || img.src);
    if (images.length >= 9) break;
  }
  for (const v of variants) if (v.image) add(v.image);

  const data = {
    name,
    cost: base.min || null,
    costMax: base.max || null,
    desc: readDesc(),
    images: images.slice(0, 12),
    variants: variants.filter((v) => v.name),
    url: location.origin + location.pathname,
  };
  if (!data.name) {
    alert('Nama produk tidak terbaca. Pastikan ini halaman produk Shopee dan sudah selesai dimuat.');
    return;
  }

  const w = window.open(`${DASH}/#impor`, 'blaswa');
  if (!w) {
    alert('Pop-up diblokir. Izinkan pop-up untuk shopee lalu klik tombol ini lagi.');
    return;
  }
  // Kirim data setelah halaman bot siap (halaman bot membalas "diterima")
  let done = false;
  const onMsg = (e) => {
    if (e.origin !== DASH) return;
    if (e.data?.type === 'blaswa-ready') w.postMessage({ type: 'blaswa-import', data }, DASH);
    if (e.data?.type === 'blaswa-received') { done = true; removeEventListener('message', onMsg); }
  };
  addEventListener('message', onMsg);
  for (let i = 0; i < 40 && !done; i++) {
    await sleep(500);
    try { w.postMessage({ type: 'blaswa-import', data }, DASH); } catch { /* belum siap */ }
  }
  if (!done) alert('Halaman bot (localhost:3000) tidak merespons. Pastikan bot sedang jalan.');
})();
