import test from 'node:test';
import assert from 'node:assert/strict';
import {openBrowser} from './browser-helper.mjs';
test('removing the final cart row moves keyboard focus to the empty-state menu action',async t=>{
  const {page,base}=await openBrowser(t);
  await page.goto(base+'/menu.html');
  await page.getByRole('button',{name:'Tambah Kopi susu',exact:true}).click();
  await page.goto(base+'/cart.html');
  await page.getByRole('button',{name:'Hapus Kopi susu'}).focus();
  await page.keyboard.press('Enter');
  await page.getByText('Keranjang masih kosong.').waitFor();
  assert.equal(await page.locator('#cart-state a').evaluate(el=>el===document.activeElement),true);
});
