import test from 'node:test';
import assert from 'node:assert/strict';
import {openBrowser,demoMenu} from './browser-helper.mjs';
test('admin login, server order status/menu updates and logout', async t => {
  const {page,base}=await openBrowser(t);
  let authenticated=false;
  let order={id:'admin-demo',customer_name:'Tamu uji',order_type:'dine-in',table_number:2,items:[{id:'kopi',name:'Kopi susu',price:25000,quantity:1}],subtotal:25000,tax:2500,total:27500,status:'received',demo:true};
  let items=structuredClone(demoMenu.items);
  const mutations=[];
  await page.route('**/api/session.php',route=>route.fulfill({json:{csrf_token:'test-csrf',authenticated}}));
  await page.route('**/api/auth.php',route=>{
    assert.equal(route.request().headers()['x-csrf-token'],'test-csrf');
    authenticated=route.request().method()!=='DELETE';
    return route.fulfill({json:{authenticated}});
  });
  await page.route('**/api/orders.php',route=>{
    if(route.request().method()==='PATCH') {
      assert.equal(route.request().headers()['x-csrf-token'],'test-csrf');
      const body=route.request().postDataJSON();mutations.push(body);order.status=body.status;
      return route.fulfill({json:{order}});
    }
    return route.fulfill({json:{orders:[order]}});
  });
  await page.route('**/api/menu.php',route=>{
    if(route.request().method()==='PATCH') {
      assert.equal(route.request().headers()['x-csrf-token'],'test-csrf');
      const body=route.request().postDataJSON();mutations.push(body);items=items.map(item=>item.id===body.id?{...item,...body}:item);
    }
    return route.fulfill({json:{...demoMenu,items}});
  });
  await page.goto(base+'/admin.html');
  await page.getByLabel('Nama pengguna').fill('admin-ujicoba');
  await page.getByLabel('Kata sandi',{exact:true}).fill('test-only-not-real');
  await page.getByRole('button',{name:'Masuk admin',exact:true}).click();
  await page.getByText('Tamu uji',{exact:false}).waitFor();
  await page.getByLabel('Status berikutnya untuk admin-demo').selectOption('preparing');
  await page.getByRole('button',{name:'Simpan status admin-demo'}).click();
  await page.getByText('Status pesanan admin-demo diperbarui.').waitFor();
  await page.getByLabel('Harga demo Kopi susu').fill('28000');
  await page.getByLabel('Tersedia Kopi susu').uncheck();
  await page.getByRole('button',{name:'Simpan menu Kopi susu'}).click();
  await page.getByText('Menu Kopi susu diperbarui.').waitFor();
  assert.deepEqual(mutations,[{id:'admin-demo',status:'preparing'},{id:'kopi',price:28000,available:false}]);
  await page.getByRole('button',{name:'Keluar admin'}).click();
  await page.getByRole('button',{name:'Masuk admin',exact:true}).waitFor();
  assert.equal(await page.locator('#admin-workspace').isVisible(),false);
});
