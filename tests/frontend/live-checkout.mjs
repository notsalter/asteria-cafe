import assert from 'node:assert/strict';
// Run only against an isolated, seeded local test database.
const base=process.env.ASTERIA_BASE_URL;
assert.ok(base,'Set ASTERIA_BASE_URL to the loopback test server (PHP or the Rust runtime) backed by the isolated test database.');
const url=new URL(base);
assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname),'Live checkout evidence must use a loopback test server.');
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser=await chromium.launch({headless:true});
try {
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error') errors.push(message.text());});
  page.on('requestfailed',request=>errors.push(`${request.method()} ${new URL(request.url()).pathname}: ${request.failure()?.errorText}`));
  const response=await page.request.get(new URL('api/menu.php',base+'/').href);
  assert.equal(response.status(),200);
  const menu=await response.json();
  const item=menu.items.find(row=>row.available);
  assert.ok(item,'Seed at least one available demo menu record.');
  await page.goto(new URL('menu.html',base+'/').href);
  await page.getByRole('button',{name:`Tambah ${item.name}`,exact:true}).click();
  await page.goto(new URL('cart.html',base+'/').href);
  await page.getByLabel('Nama pemesan (wajib)').fill('Demo browser test');
  await page.getByLabel('Bawa pulang').check();
  await page.getByRole('button',{name:'Buat pesanan demo',exact:true}).click();
  await page.waitForURL('**/receipt.html');
  await page.getByText('Status terbaru dimuat dari server.').waitFor();
  const access=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('asteria.receipt.v1')));
  assert.ok(access?.id&&access?.token);
  const receiptResponse=await page.request.get(new URL(`api/orders.php?id=${encodeURIComponent(access.id)}`,base+'/').href,{headers:{'X-Receipt-Token':access.token}});
  assert.equal(receiptResponse.status(),200);
  const {order}=await receiptResponse.json();
  assert.equal(order.items[0].price,item.price);
  assert.equal(order.total,item.price+Math.round(item.price/10));
  assert.equal(order.demo,true);
  assert.equal(new URL(page.url()).search,'');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({result:'PASS',order_id:order.id,total:order.total,demo:order.demo,receipt_page_has_query:false},null,2));
  if(process.env.SCREENSHOT_DIR) {
    const {mkdir}=await import('node:fs/promises');
    await mkdir(process.env.SCREENSHOT_DIR,{recursive:true});
    await page.screenshot({path:`${process.env.SCREENSHOT_DIR}/live-receipt.png`,fullPage:true});
  }
} finally {await browser.close();}
