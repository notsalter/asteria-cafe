import test from 'node:test';
import assert from 'node:assert/strict';
import {openBrowser,demoMenu} from './browser-helper.mjs';
test('checkout uses CSRF, retries same idempotency key and opens private server receipt', async t => {
  const {page,base} = await openBrowser(t);
  const submitted=[];
  const order={id:'demo-1',customer_name:'Tamu demo',order_type:'takeaway',table_number:null,items:[{id:'kopi',name:'Kopi susu',price:25000,quantity:1}],subtotal:25000,tax:2500,total:27500,status:'received',created_at:'2026-11-29T12:00:00Z',receipt_token:'private-test-token',demo:true};
  await page.route('**/api/orders.php',async route => {
    const request=route.request();
    assert.equal(request.headers()['x-csrf-token'],'test-csrf');
    submitted.push(request.postDataJSON());
    if(submitted.length===1) return route.fulfill({status:503,json:{error:'Gangguan demo sementara'}});
    return route.fulfill({status:201,json:{order}});
  });
  await page.route('**/api/orders.php?id=*',route => {
    assert.equal(new URL(route.request().url()).searchParams.has('token'),false);
    assert.equal(route.request().headers()['x-receipt-token'],'private-test-token');
    return route.fulfill({json:{order}});
  });
  await page.goto(base+'/menu.html');
  await page.getByRole('button',{name:'Tambah Kopi susu',exact:true}).click();
  await page.goto(base+'/cart.html');
  await page.getByLabel('Nama pemesan (wajib)').fill('Tamu demo');
  await page.getByLabel('Bawa pulang').check();
  await page.getByRole('button',{name:'Buat pesanan demo',exact:true}).click();
  await page.getByText(/Gangguan demo sementara/).waitFor();
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('asteria.cart.v1')).length),1);
  await page.getByRole('button',{name:'Buat pesanan demo',exact:true}).click();
  await page.waitForURL('**/receipt.html');
  await page.getByText('demo-1',{exact:true}).waitFor();
  assert.equal(page.url(),base+'/receipt.html');
  assert.equal(submitted.length,2);
  assert.deepEqual(submitted[0],submitted[1]);
  assert.deepEqual(submitted[1].items,[{id:'kopi',quantity:1}]);
  assert.equal(submitted[1].table_number,null);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('asteria.cart.v1')).length),0);
  await page.reload();
  await page.getByText('demo-1',{exact:true}).waitFor();
});
