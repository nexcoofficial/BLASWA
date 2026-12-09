// Harga bertingkat: harga TOTAL untuk jumlah tertentu (1 pcs, 2 pcs, 3 pcs...).
// Bisa dihitung otomatis dari harga modal + aturan margin, lalu diedit manual.

export const roundUp1000 = (n) => Math.ceil(n / 1000) * 1000;

// rules: [{ qty, margin }] -> tiers: [{ qty, price }]
// Harga = modal x jumlah + margin untuk jumlah itu, dibulatkan ke atas per seribu.
export function autoTiers(cost, rules = []) {
  if (!(cost > 0)) return [];
  return [...rules]
    .filter((r) => r.qty >= 1)
    .sort((a, b) => a.qty - b.qty)
    .map((r) => ({ qty: r.qty, price: roundUp1000(cost * r.qty + r.margin) }));
}

export function sortedTiers(product) {
  return (product?.tiers || []).filter((t) => t.qty >= 1 && t.price > 0).sort((a, b) => a.qty - b.qty);
}

// Total harga produk (+ varian) untuk qty pcs, sebelum diskon nego.
// - Ada tingkat yang pas: pakai harga tingkat itu.
// - Lebih banyak dari tingkat tertinggi: harga per pcs tingkat terdekat di bawahnya x qty.
// - Varian dengan harga sendiri: selisih harganya ditambahkan per pcs.
export function priceFor(product, variantName, qty = 1) {
  if (!product) return null;
  const tiers = sortedTiers(product);
  let total;
  const exact = tiers.find((t) => t.qty === qty);
  if (exact) total = exact.price;
  else {
    const below = tiers.filter((t) => t.qty < qty).at(-1);
    total = below ? Math.round(((below.price / below.qty) * qty) / 1000) * 1000 : product.price * qty;
  }
  const v = (product.variants || []).find((x) => x.name === variantName);
  const delta = v && v.price != null ? v.price - product.price : 0;
  return total + delta * qty;
}
