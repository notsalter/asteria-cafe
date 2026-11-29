import {requestJSON,renderText} from './api-core.js';
import {rupiah} from './cart-core.js';
import {RECEIPT_KEY} from './checkout.js';
export const STATUS = {received:'Diterima',preparing:'Sedang disiapkan',ready:'Siap',completed:'Selesai',cancelled:'Dibatalkan'};
export function renderOrder(target,order) {
  target.replaceChildren();
  const meta=document.createElement('div');meta.className='receipt-meta';
  for(const [label,value] of [['Nomor pesanan',order.id],['Nama pemesan',order.customer_name],['Jenis pesanan',order.order_type==='dine-in'?`Makan di tempat, meja ${order.table_number}`:'Bawa pulang'],['Status demo',STATUS[order.status]||order.status]]) {
    const row=renderText(meta,label+': ','p');renderText(row,String(value),'strong');
  }
  if(order.created_at) {
    const created = new Date(order.created_at);
    const value = Number.isNaN(created.getTime()) ? String(order.created_at) : new Intl.DateTimeFormat('id-ID',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Jakarta'}).format(created) + ' WIB';
    renderText(meta,`Waktu pesanan: ${value}`);
  }
  target.append(meta);
  const list=document.createElement('ul');list.className='receipt-items';list.setAttribute('role','list');
  for(const item of order.items || []) {
    const row=document.createElement('li');renderText(row,`${item.quantity} × ${item.name}`,'span');renderText(row,rupiah(item.price*item.quantity),'strong');list.append(row);
  }
  target.append(list);
  for(const [label,value] of [['Subtotal',order.subtotal],['Pajak demo',order.tax],['Total demo',order.total]]) {
    const row=document.createElement('div');row.className='total-row';renderText(row,label,'span');renderText(row,rupiah(value),'strong');target.append(row);
  }
}
export async function initReceipt() {
  const content=document.querySelector('#receipt-content');
  const status=document.querySelector('#receipt-status');
  const refresh=document.querySelector('#refresh-receipt');
  const print=document.querySelector('#print-receipt');
  print.disabled=true;print.addEventListener('click',()=>window.print());
  // Keep the bearer token out of URLs, browser history, and routine access logs.
  let access=null;
  try {access=JSON.parse(sessionStorage.getItem(RECEIPT_KEY));} catch {}
  if(!access || typeof access.id!=='string' || typeof access.token!=='string' || !access.token) {
    content.replaceChildren();renderText(content,'Belum ada struk di tab ini.','h2');renderText(content,'Buat pesanan demo dari keranjang. Struk hanya dapat dibuka dengan akses pribadi yang diterima dari server.');refresh.disabled=true;return;
  }
  async function load() {
    refresh.disabled=true;status.textContent='Memeriksa status pesanan…';
    try {
      const {order}=await requestJSON(`api/orders.php?id=${encodeURIComponent(access.id)}`,{cache:'no-store',headers:{'X-Receipt-Token':access.token}});
      if(!order || order.demo!==true || !Array.isArray(order.items)) throw new Error('Data struk tidak valid.');
      renderOrder(content,order);status.textContent='Status terbaru dimuat dari server.';print.disabled=false;
    } catch(error) {
      if(print.disabled) {content.replaceChildren();renderText(content,'Struk belum dapat ditampilkan.','h2');renderText(content,'Perbarui status untuk mencoba memuat struk lagi.');}
      status.textContent=`Struk belum dapat dimuat. ${error.message} Gunakan Perbarui status untuk mencoba lagi.`;
    }
    finally {refresh.disabled=false;}
  }
  refresh.addEventListener('click',load);await load();
}
