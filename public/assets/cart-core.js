export const CART_KEY = 'asteria.cart.v1';
export function parseCart(raw) {
  try {
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) return [];
    const valid = new Map();
    for (const row of rows.slice(0, 100)) {
      if (!row || typeof row.id !== 'string' || !row.id || row.id.length > 100 || !Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 20) continue;
      if (!valid.has(row.id) && valid.size >= 30) continue;
      valid.set(row.id, Math.min(20, (valid.get(row.id) || 0) + row.quantity));
    }
    return [...valid].map(([id, quantity]) => ({id, quantity}));
  } catch { return []; }
}
export function reconcileCart(cart, menu) {
  const available = new Set(menu.filter(item => item.available && Number.isSafeInteger(item.price) && item.price > 0).map(item => item.id));
  return parseCart(JSON.stringify(cart)).filter(row => available.has(row.id));
}
export function setQuantity(cart, id, quantity) {
  if (!Number.isInteger(quantity)) throw new Error('Jumlah harus bilangan bulat.');
  if (quantity < 0 || quantity > 20) throw new Error('Jumlah per menu paling banyak 20.');
  const next = cart.filter(row => row.id !== id);
  if (quantity) {
    if (next.length >= 30) throw new Error('Keranjang paling banyak 30 jenis menu.');
    next.push({id, quantity});
  }
  return next;
}
export function totals(cart, menu, taxRate = 0.1) {
  const prices = new Map(menu.map(item => [item.id, item.price]));
  const rows = reconcileCart(cart, menu);
  const subtotal = rows.reduce((sum, row) => sum + prices.get(row.id) * row.quantity, 0);
  const tax = Math.round(subtotal * taxRate);
  return {subtotal, tax, total:subtotal + tax, count:rows.reduce((sum, row) => sum + row.quantity, 0)};
}
export function rupiah(value) {
  return new Intl.NumberFormat('id-ID', {style:'currency', currency:'IDR', maximumFractionDigits:0}).format(value);
}
