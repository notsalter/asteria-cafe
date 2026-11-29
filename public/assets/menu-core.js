export const CATEGORIES = ['Semua', 'Kopi', 'Non-kopi', 'Makanan', 'Manis'];
export function validateMenu(data) {
  const invalid = () => { throw new Error('Data menu tidak valid. Coba muat ulang.'); };
  if (!data || !Array.isArray(data.items) || data.demo !== true || data.tax_rate !== 0.1) invalid();
  const ids = new Set();
  for (const item of data.items) {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 100 || ids.has(item.id) || typeof item.name !== 'string' || typeof item.description !== 'string' || !CATEGORIES.slice(1).includes(item.category) || !Number.isSafeInteger(item.price) || item.price < 1 || item.price > 1000000 || typeof item.available !== 'boolean') invalid();
    ids.add(item.id);
  }
  return data;
}
export function filterMenu(items, category = 'Semua', query = '') {
  const term = query.trim().toLocaleLowerCase('id-ID');
  return items.filter(item => (category === 'Semua' || item.category === category) && `${item.name} ${item.description} ${item.category}`.toLocaleLowerCase('id-ID').includes(term));
}
