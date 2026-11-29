import test from 'node:test';
import assert from 'node:assert/strict';
import {openBrowser} from './browser-helper.mjs';
test('restored browser history cannot resurrect a cart cleared by checkout',async t=>{
  const {page,base}=await openBrowser(t);
  await page.goto(base+'/menu.html');
  await page.getByRole('button',{name:'Tambah Kopi susu',exact:true}).click();
  await page.goto(base+'/cart.html');
  await page.getByRole('heading',{name:'Kopi susu',exact:true}).waitFor();
  await page.evaluate(()=>{localStorage.setItem('asteria.cart.v1','[]');window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
  await page.getByText('Keranjang masih kosong.').waitFor();
});
