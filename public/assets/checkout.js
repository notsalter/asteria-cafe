import {requestJSON, makeIdempotencyKey} from './api-core.js';
export const ATTEMPT_KEY = 'asteria.attempt.v1';
export const RECEIPT_KEY = 'asteria.receipt.v1';
export function checkoutPayload(form, cart) {
  const name = String(form.customer_name || '').trim();
  if (!name || [...name].length > 80) throw new Error('Nama pemesan wajib diisi, paling banyak 80 karakter.');
  if (!['dine-in','takeaway'].includes(form.order_type)) throw new Error('Pilih jenis pesanan.');
  const table = form.order_type === 'dine-in' ? Number(form.table_number) : null;
  if (table !== null && (!Number.isInteger(table) || table < 1 || table > 50)) throw new Error('Nomor meja harus bilangan bulat 1 sampai 50.');
  if (!Array.isArray(cart) || !cart.length || cart.length > 30 || cart.some(row => typeof row.id !== 'string' || !row.id || !Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 20)) throw new Error('Periksa kembali isi keranjang.');
  return {customer_name:name,order_type:form.order_type,table_number:table,items:cart.map(({id,quantity})=>({id,quantity}))};
}
export function initCheckout({getCart,onSuccess}) {
  const form = document.querySelector('#checkout-form');
  const status = document.querySelector('#checkout-status');
  const submit = document.querySelector('#checkout-submit');
  const table = document.querySelector('#table-number');
  let busy=false;
  let memoryAttempt=null;
  function updateType() {
    const dineIn=form.elements.order_type.value==='dine-in';
    document.querySelector('#table-field').hidden=!dineIn;table.disabled=!dineIn;table.required=dineIn;
  }
  form.elements.order_type.forEach(node=>node.addEventListener('change',updateType));
  updateType();
  form.addEventListener('input',event=>{event.target.setCustomValidity?.(''); event.target.removeAttribute('aria-invalid');});
  form.addEventListener('submit',async event=>{
    event.preventDefault(); if(busy) return;
    let payload;
    try {payload=checkoutPayload(Object.fromEntries(new FormData(form)),getCart());}
    catch(error) {status.textContent=error.message;status.focus();return;}
    busy=true;submit.disabled=true;submit.textContent='Mengirim pesanan demo…';status.textContent='Menghubungi server. Jangan tutup halaman ini.';
    try {
      const signature=JSON.stringify(payload);
      let attempt=memoryAttempt;
      try {attempt ||= JSON.parse(sessionStorage.getItem(ATTEMPT_KEY));} catch {}
      if(attempt?.key && attempt.signature!==signature) throw new Error('Percobaan sebelumnya belum terkonfirmasi. Kembalikan detail pesanan seperti semula dan coba lagi, agar pesanan tidak terduplikasi.');
      if(!attempt?.key) attempt={key:makeIdempotencyKey(),signature};
      memoryAttempt=attempt;
      try {sessionStorage.setItem(ATTEMPT_KEY,JSON.stringify(attempt));} catch {}
      const session=await requestJSON('api/session.php');
      if(typeof session?.csrf_token!=='string' || !session.csrf_token) throw new Error('Sesi belum tersedia. Coba lagi.');
      const result=await requestJSON('api/orders.php',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf_token},body:JSON.stringify({...payload,idempotency_key:attempt.key})});
      const order=result?.order;
      if(!order || typeof order.id!=='string' || typeof order.receipt_token!=='string' || order.demo!==true || !Number.isSafeInteger(order.total)) throw new Error('Respons pesanan belum dapat dikonfirmasi. Coba lagi dengan detail yang sama.');
      let receiptSaved=false;
      try {sessionStorage.setItem(RECEIPT_KEY,JSON.stringify({id:order.id,token:order.receipt_token}));sessionStorage.removeItem(ATTEMPT_KEY);receiptSaved=true;} catch {}
      memoryAttempt=null;onSuccess();
      if(receiptSaved) {location.assign('receipt.html');return;}
      const {renderOrder}=await import('./receipt.js');
      form.hidden=true;
      status.textContent='Pesanan demo diterima. Penyimpanan browser tidak tersedia, simpan atau cetak struk ini sebelum menutup halaman.';
      const sheet=document.createElement('section');form.parentElement.append(status,sheet);renderOrder(sheet,order);
      const print=document.createElement('button');print.type='button';print.textContent='Cetak struk';print.addEventListener('click',()=>window.print());sheet.append(print);
    } catch(error) {
      if(error.status>=400 && error.status<500 && error.status!==409 && error.status!==429) {
        memoryAttempt=null;try {sessionStorage.removeItem(ATTEMPT_KEY);} catch {}
      }
      status.textContent=`Pesanan belum terkonfirmasi. ${error.message} Jika koneksi terputus, coba lagi dengan detail yang sama.`;
      status.focus();
    } finally {busy=false;submit.disabled=false;submit.textContent='Buat pesanan demo';}
  });
}
