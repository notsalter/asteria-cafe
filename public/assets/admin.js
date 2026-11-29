import {requestJSON,renderText} from './api-core.js';
import {validateMenu} from './menu-core.js';
import {rupiah} from './cart-core.js';
import {STATUS} from './receipt.js';
const NEXT={received:['preparing','cancelled'],preparing:['ready','cancelled'],ready:['completed','cancelled'],completed:[],cancelled:[]};
export async function initAdmin() {
  const $=selector=>document.querySelector(selector);
  const status=$('#admin-status');
  let session=null;
  let refreshing=false;
  function say(text) {status.textContent=text;}
  function hidePrivate() {
    $('#admin-workspace').hidden=true;$('#admin-orders').replaceChildren();$('#admin-menu').replaceChildren();
    $('#admin-login').hidden=false;
  }
  async function mutation(endpoint,method,payload) {
    session=await requestJSON('api/session.php',{cache:'no-store'});
    if(!session.authenticated && endpoint!=='auth.php') {hidePrivate();throw new Error('Sesi admin berakhir. Masuk kembali.');}
    return requestJSON('api/'+endpoint,{method,headers:{'Content-Type':'application/json','X-CSRF-Token':session.csrf_token},...(payload?{body:JSON.stringify(payload)}:{})});
  }
  function handleError(error) {
    if(error.status===401) hidePrivate();
    say(error.message);status.focus();
  }
  function submitButton(text,label) {
    const button=document.createElement('button');button.type='submit';button.textContent=text;button.setAttribute('aria-label',label);return button;
  }
  function renderOrders(orders) {
    const target=$('#admin-orders');target.replaceChildren();
    $('#orders-state').textContent=orders.length?'':'Belum ada pesanan demo. Pesanan baru akan muncul setelah checkout.';
    for(const order of orders) {
      const row=document.createElement('article');row.className='admin-order';
      renderText(row,`Pesanan ${order.id}`,'h3');
      renderText(row,`${order.customer_name} · ${order.order_type==='dine-in'?`Meja ${order.table_number}`:'Bawa pulang'}`);
      renderText(row,`Status: ${STATUS[order.status]||order.status}`);
      const list=document.createElement('ul');
      for(const item of order.items||[]) renderText(list,`${item.quantity} × ${item.name} (${rupiah(item.price)})`,'li');
      row.append(list);renderText(row,`Total demo: ${rupiah(order.total)}`);
      const choices=NEXT[order.status] || [];
      if(choices.length) {
        const form=document.createElement('form');form.className='admin-action-form';form.action='api/orders.php';form.method='post';
        form.setAttribute('aria-label',`Ubah status ${order.id}`);
        const field=document.createElement('div');field.className='field';
        const input=document.createElement('select');input.name='status';input.id=`status-${order.id}`;
        const label=renderText(field,'Status berikutnya','label');label.htmlFor=input.id;
        input.setAttribute('aria-label',`Status berikutnya untuk ${order.id}`);
        for(const choice of choices) {const option=document.createElement('option');option.value=choice;option.textContent=STATUS[choice];input.append(option);}
        field.append(input);const save=submitButton('Simpan status',`Simpan status ${order.id}`);form.append(field,save);row.append(form);
        form.addEventListener('submit',async event=>{
          event.preventDefault();save.disabled=true;
          try {
            await mutation('orders.php','PATCH',{id:order.id,status:input.value});
            const {orders}=await requestJSON('api/orders.php',{cache:'no-store'});renderOrders(orders);
            say(`Status pesanan ${order.id} diperbarui.`);status.focus();
          } catch(error) {handleError(error);} finally {save.disabled=false;}
        });
      }
      target.append(row);
    }
  }
  function renderMenu(items) {
    const target=$('#admin-menu');target.replaceChildren();
    $('#admin-menu-state').textContent=items.length?'':'Belum ada menu demo untuk dikelola.';
    for(const item of items) {
      const form=document.createElement('form');form.className='admin-menu-form';form.action='api/menu.php';form.method='post';form.setAttribute('aria-label',`Kelola menu ${item.name}`);
      renderText(form,item.name,'h3');
      const field=document.createElement('div');field.className='field';
      const price=document.createElement('input');price.type='number';price.name='price';price.min='1000';price.max='1000000';price.step='1';price.required=true;price.inputMode='numeric';price.value=item.price;price.id=`price-${item.id}`;
      const label=renderText(field,`Harga demo ${item.name}`,'label');label.htmlFor=price.id;field.append(price);
      const available=document.createElement('input');available.type='checkbox';available.name='available';available.checked=item.available;available.id=`available-${item.id}`;
      const check=document.createElement('div');check.className='radio-line';check.append(available);
      const checkLabel=renderText(check,`Tersedia ${item.name}`,'label');checkLabel.htmlFor=available.id;
      const save=submitButton('Simpan menu',`Simpan menu ${item.name}`);form.append(field,check,save);
      form.addEventListener('submit',async event=>{
        event.preventDefault();const value=Number(price.value);
        if(!Number.isInteger(value)||value<1000||value>1000000) {price.setCustomValidity('Harga harus bilangan bulat Rp1.000 sampai Rp1.000.000.');price.reportValidity();return;}
        save.disabled=true;
        try {
          await mutation('menu.php','PATCH',{id:item.id,price:value,available:available.checked});
          const data=validateMenu(await requestJSON('api/menu.php',{cache:'no-store'}));renderMenu(data.items);
          say(`Menu ${item.name} diperbarui.`);status.focus();
        } catch(error) {handleError(error);} finally {save.disabled=false;}
      });
      price.addEventListener('input',()=>price.setCustomValidity(''));target.append(form);
    }
  }
  async function refresh() {
    if(refreshing) return;
    refreshing=true;$('#refresh-admin').disabled=true;
    $('#orders-state').textContent='Memuat antrian…';$('#admin-menu-state').textContent='Memuat menu…';
    try {
      const [orderResult,menuResult]=await Promise.allSettled([requestJSON('api/orders.php',{cache:'no-store'}),requestJSON('api/menu.php',{cache:'no-store'})]);
      if(orderResult.status==='fulfilled') {
        if(!Array.isArray(orderResult.value?.orders)) throw new Error('Data antrian tidak valid.');
        renderOrders(orderResult.value.orders);
      } else {$('#admin-orders').replaceChildren();$('#orders-state').textContent='Antrian belum dapat dimuat. Gunakan Perbarui antrian & menu.';throw orderResult.reason;}
      if(menuResult.status==='fulfilled') renderMenu(validateMenu(menuResult.value).items);
      else {$('#admin-menu').replaceChildren();$('#admin-menu-state').textContent='Menu belum dapat dimuat. Gunakan Perbarui antrian & menu.';throw menuResult.reason;}
    } catch(error) {handleError(error);} finally {refreshing=false;$('#refresh-admin').disabled=false;}
  }
  async function checkSession() {
    $('#retry-admin').hidden=true;
    try {
      session=await requestJSON('api/session.php',{cache:'no-store'});
      if(typeof session?.csrf_token!=='string') throw new Error('Sesi tidak valid.');
      if(session.authenticated) {$('#admin-login').hidden=true;$('#admin-workspace').hidden=false;say('Sesi admin aktif.');await refresh();}
      else {hidePrivate();say('Masuk untuk mengelola pesanan demo.');}
    } catch(error) {say(`Sesi belum dapat diperiksa. ${error.message}`);$('#retry-admin').hidden=false;}
  }
  $('#retry-admin').addEventListener('click',checkSession);
  $('#refresh-admin').addEventListener('click',refresh);
  $('#show-password').addEventListener('click',()=>{const visible=$('#password').type==='password';$('#password').type=visible?'text':'password';$('#show-password').setAttribute('aria-pressed',String(visible));});
  $('#login-form').addEventListener('submit',async event=>{
    event.preventDefault();const form=event.currentTarget;const submit=form.querySelector('[type=submit]');submit.disabled=true;say('Memeriksa akun admin…');
    try {await mutation('auth.php','POST',Object.fromEntries(new FormData(form)));$('#password').value='';await checkSession();}
    catch(error) {$('#password').value='';handleError(error);} finally {submit.disabled=false;}
  });
  $('#logout').addEventListener('click',async()=>{
    $('#logout').disabled=true;
    try {await mutation('auth.php','DELETE');await checkSession();$('#username').focus();}
    catch(error) {handleError(error);} finally {$('#logout').disabled=false;}
  });
  await checkSession();
}
