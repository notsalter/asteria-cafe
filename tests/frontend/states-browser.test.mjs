import test from 'node:test';
import assert from 'node:assert/strict';
import {openBrowser,demoMenu} from './browser-helper.mjs';
test('menu has loading, retryable failure and empty states, and renders hostile strings as text',async t=>{
  const {page,base}=await openBrowser(t);
  let release;
  const gate=new Promise(done=>{release=done;});
  await page.route('**/api/menu.php',async route=>{await gate;return route.fulfill({status:503,json:{error:'Layanan sementara tidak tersedia'}});});
  await page.goto(base+'/menu.html');
  await page.getByText('Memuat menu demo…').waitFor();
  release();
  await page.getByText(/Menu belum dapat dimuat/).waitFor();
  await page.route('**/api/menu.php',route=>route.fulfill({json:{...demoMenu,items:[]}}));
  await page.getByRole('button',{name:'Coba lagi',exact:true}).click();
  await page.getByText('Menu demo belum tersedia. Coba lagi nanti.').waitFor();
  await page.route('**/api/menu.php',route=>route.fulfill({json:{...demoMenu,items:[{...demoMenu.items[0],name:'<img src=x onerror=alert(1)>',description:'<script>alert(1)</script>'}]}}));
  await page.reload();
  await page.getByRole('heading',{name:'<img src=x onerror=alert(1)>',exact:true}).waitFor();
  assert.equal(await page.locator('.menu-list img,.menu-list script').count(),0);
});
test('checkout validates Unicode name/table and cart boundaries independently of native HTML constraints',async()=>{
  const {checkoutPayload}=await import('../../public/assets/checkout.js');
  const items=[{id:'kopi',quantity:1,price:1}];
  const accepted=checkoutPayload({customer_name:'  試'.repeat(1)+'  ',order_type:'takeaway',table_number:'999'},items);
  assert.equal(accepted.customer_name,'試');assert.equal(accepted.table_number,null);
  assert.deepEqual(accepted.items,[{id:'kopi',quantity:1}]);
  for(const customer_name of [' ', 'a'.repeat(81)]) assert.throws(()=>checkoutPayload({customer_name,order_type:'takeaway'},items),/Nama/);
  for(const table_number of ['0','51','1.5','']) assert.throws(()=>checkoutPayload({customer_name:'Tamu',order_type:'dine-in',table_number},items),/meja/);
  assert.throws(()=>checkoutPayload({customer_name:'Tamu',order_type:'takeaway'},[]),/keranjang/);
});
test('receipt without private session access never fetches guessed order data',async t=>{
  const {page,base}=await openBrowser(t);
  let calls=0;
  await page.route('**/api/orders.php*',route=>{calls++;return route.fulfill({status:403,json:{error:'Forbidden'}});});
  await page.goto(base+'/receipt.html?id=guess&token=guess');
  await page.getByRole('heading',{name:'Belum ada struk di tab ini.'}).waitFor();
  assert.equal(calls,0);
});
