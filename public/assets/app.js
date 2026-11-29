import {CART_KEY, parseCart, reconcileCart, setQuantity, totals, rupiah} from './cart-core.js';
import {CATEGORIES, validateMenu, filterMenu} from './menu-core.js';
import {requestJSON, renderText} from './api-core.js';
const $ = selector => document.querySelector(selector);
let cart = [];
let menu = [];
let taxRate = 0.1;
try { cart = parseCart(localStorage.getItem(CART_KEY)); } catch {}
function countCart() {
  document.querySelectorAll('[data-cart-count]').forEach(node => {node.textContent = `(${cart.reduce((sum,row) => sum + row.quantity,0)})`;});
}
function saveCart() {
  try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); }
  catch { feedback('Penyimpanan browser tidak tersedia. Keranjang hanya bertahan di halaman ini.'); }
  countCart();
}
function feedback(text) { const region = $('#feedback'); if (region) region.textContent = text; }
function button(text, action, className = '') {
  const node = document.createElement('button');
  node.type = 'button'; node.textContent = text; node.className = className;
  node.addEventListener('click', action);
  return node;
}
function stateError(state, message, retry) {
  state.hidden = false; state.replaceChildren();
  renderText(state, message);
  state.append(button('Coba lagi', retry));
}
async function loadMenu() {
  const data = validateMenu(await requestJSON('api/menu.php'));
  menu = data.items; taxRate = data.tax_rate;
  const previous = JSON.stringify(cart);
  cart = reconcileCart(cart, menu);
  saveCart();
  if (previous !== JSON.stringify(cart)) feedback('Menu yang tidak tersedia telah dikeluarkan dari keranjang. Periksa kembali pilihanmu.');
}
async function initMenu() {
  const state = $('#menu-state');
  const list = $('#menu-list');
  let category = 'Semua';
  let query = new URL(location.href).searchParams.get('q') || '';
  $('#search').value = query;
  function render() {
    list.replaceChildren();
    const items = filterMenu(menu, category, query);
    state.hidden = items.length > 0;
    state.textContent = menu.length ? 'Tidak ada menu yang cocok.' : 'Menu demo belum tersedia. Coba lagi nanti.';
    for (const item of items) {
      const row = document.createElement('article'); row.className = 'menu-item';
      const copy = document.createElement('div');
      renderText(copy, item.category, 'p', 'menu-category');
      renderText(copy, item.name, 'h2');
      renderText(copy, item.description, 'p', 'muted');
      const action = document.createElement('div'); action.className = 'menu-action';
      renderText(action, rupiah(item.price), 'p', 'price');
      const add = button(item.available ? 'Tambah' : 'Tidak tersedia', () => {
        try {
          const quantity = (cart.find(row => row.id === item.id)?.quantity || 0) + 1;
          cart = setQuantity(cart, item.id, quantity); saveCart();
          feedback(`${item.name} ditambahkan. Total ${totals(cart,menu,taxRate).count} item di keranjang.`);
        } catch(error) {feedback(error.message);}
      });
      add.setAttribute('aria-label', item.available ? `Tambah ${item.name}` : `${item.name} tidak tersedia`);
      add.disabled = !item.available; action.append(add); row.append(copy,action); list.append(row);
    }
  }
  for (const name of CATEGORIES) {
    const control = button(name, () => {
      category = name;
      $('#categories').querySelectorAll('button').forEach(node => node.setAttribute('aria-pressed', String(node === control)));
      render();
    });
    control.setAttribute('aria-pressed', String(name === category)); $('#categories').append(control);
  }
  $('#search-form').addEventListener('submit', event => {event.preventDefault(); query = $('#search').value; render();});
  async function refresh() {
    state.hidden = false; state.textContent = 'Memuat menu demo…'; list.replaceChildren();
    try {await loadMenu(); render();} catch(error) {stateError(state, `Menu belum dapat dimuat. ${error.message}`,refresh);}
  }
  await refresh();
}
function renderTotals(target, amounts) {
  target.replaceChildren();
  for (const [label,key] of [['Subtotal','subtotal'],['Pajak demo (10%)','tax'],['Total demo','total']]) {
    const row = document.createElement('div'); row.className = key === 'total' ? 'total-row grand-total' : 'total-row';
    renderText(row,label,'span'); renderText(row,rupiah(amounts[key]),'strong'); target.append(row);
  }
}
async function initCart() {
  const state = $('#cart-state');
  const content = $('#cart-content');
  function render(focusId = '', focusAction = '') {
    const list = $('#cart-list'); list.replaceChildren();
    state.hidden = cart.length > 0; content.hidden = cart.length === 0;
    if (!cart.length) {
      state.replaceChildren(); renderText(state,'Keranjang masih kosong.','h2');
      renderText(state,'Pilih menu demo sebelum membuat pesanan.');
      const link = document.createElement('a'); link.href='menu.html'; link.className='button primary'; link.textContent='Pilih menu'; state.append(link); if(focusId) link.focus(); return;
    }
    for (const row of cart) {
      const item = menu.find(item => item.id === row.id);
      const article = document.createElement('article'); article.className='cart-item';
      renderText(article,item.name,'h3'); renderText(article,`${rupiah(item.price)} per item`,'p','small muted');
      const controls = document.createElement('div'); controls.className='quantity-controls';
      for (const [label,delta,text] of [['Kurangi jumlah',-1,'−'],['Tambah jumlah',1,'+']]) {
        const control = button(text,() => {
          cart=setQuantity(cart,row.id,row.quantity+delta); saveCart(); render(row.id,label);
          feedback(`${item.name}: ${row.quantity+delta} item.`);
        });
        control.setAttribute('aria-label',`${label} ${item.name}`); control.dataset.row=row.id; control.dataset.action=label;
        control.disabled = delta === 1 && row.quantity === 20;
        if (delta === 1) renderText(controls,String(row.quantity),'span','quantity-value');
        controls.append(control);
      }
      const remove = button('Hapus',() => {cart=setQuantity(cart,row.id,0);saveCart();render();feedback(`${item.name} dihapus.`); (cart.length ? $('#cart-heading') : $('#cart-state a'))?.focus();},'text-button');
      remove.setAttribute('aria-label',`Hapus ${item.name}`); controls.append(remove); article.append(controls);
      renderText(article,rupiah(item.price*row.quantity),'p','line-total'); list.append(article);
    }
    renderTotals($('#cart-totals'),totals(cart,menu,taxRate));
    if (focusId) {
      const target = [...list.querySelectorAll('button')].find(node => node.dataset.row===focusId && node.dataset.action===focusAction && !node.disabled);
      (target || list.querySelector('button'))?.focus();
    }
  }
  async function refresh() {
    state.hidden=false; state.textContent='Memeriksa menu dan harga terbaru…'; content.hidden=true;
    try {await loadMenu();render();} catch(error) {stateError(state,`Keranjang belum dapat diperiksa. ${error.message}`,refresh);}
  }
  await refresh();
  const {initCheckout} = await import('./checkout.js');
  initCheckout({getCart:() => cart,onSuccess:() => {cart=[];saveCart();}});
}
countCart();
window.addEventListener('pageshow',event => {
  if(event.persisted) location.reload();
});
window.addEventListener('storage',event => {
  if(event.key===CART_KEY) { try {cart=parseCart(localStorage.getItem(CART_KEY));} catch {cart=[];} countCart(); if(document.body.dataset.page==='cart') location.reload(); }
});
const page = document.body.dataset.page;
window.addEventListener('pageshow',event => {
  // Back/forward cache restores the old DOM even though checkout cleared storage.
  if(event.persisted && page==='cart') location.reload();
});
if (page === 'menu') initMenu();
if (page === 'cart') initCart();
if (page === 'receipt') import('./receipt.js').then(module => module.initReceipt());
if (page === 'admin') import('./admin.js').then(module => module.initAdmin());
