export const API = 'api/';
export function makeIdempotencyKey() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
export async function requestJSON(url, options = {}, fetchImpl = fetch) {
  const response = await fetchImpl(url, {credentials:'same-origin', ...options, headers:{Accept:'application/json', ...(options.headers || {})}});
  let data = null;
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    const error = new Error(data?.error || `Permintaan gagal (${response.status}).`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}
export function renderText(parent, text, tag = 'p', className = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}
