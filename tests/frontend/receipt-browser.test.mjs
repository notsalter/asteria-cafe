import test from 'node:test';
import assert from 'node:assert/strict';
import {openBrowser} from './browser-helper.mjs';
test('receipt shows explicit failed-load content then retries server status without exposing token in page URL',async t=>{
  const {page,base}=await openBrowser(t);
  await page.goto(base+'/receipt.html');
  await page.evaluate(()=>sessionStorage.setItem('asteria.receipt.v1',JSON.stringify({id:'retry-order',token:'private-test'})));
  await page.route('**/api/orders.php?id=*',route=>{
    assert.equal(new URL(route.request().url()).searchParams.has('token'),false);
    assert.equal(route.request().headers()['x-receipt-token'],'private-test');
    return route.fulfill({status:503,json:{error:'Base indisponible'}});
  });
  await page.reload();
  await page.getByText('Struk belum dapat ditampilkan.').waitFor();
  await page.route('**/api/orders.php?id=*',route=>{
    assert.equal(new URL(route.request().url()).searchParams.has('token'),false);
    assert.equal(route.request().headers()['x-receipt-token'],'private-test');
    return route.fulfill({json:{order:{id:'retry-order',customer_name:'Demo',order_type:'takeaway',table_number:null,items:[],subtotal:0,tax:0,total:0,status:'ready',created_at:'2026-11-29T12:00:00Z',demo:true}}});
  });
  await page.getByRole('button',{name:'Perbarui status',exact:true}).click();
  await page.getByText('Siap',{exact:true}).waitFor();
  assert.match(await page.locator('#receipt-content').innerText(),/Waktu pesanan/);
  assert.equal(new URL(page.url()).search,'');
});
