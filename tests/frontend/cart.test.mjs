import test from 'node:test';
import assert from 'node:assert/strict';
const moduleURL = new URL('../../public/assets/cart-core.js', import.meta.url);

test('cart validates persistence and uses only canonical menu prices', async () => {
  const { parseCart, reconcileCart, totals, setQuantity } = await import(moduleURL);
  const menu = [{id:'kopi',name:'Kopi',price:25000,available:true},{id:'habis',name:'Habis',price:10000,available:false}];
  assert.deepEqual(parseCart('{bad'), []);
  assert.deepEqual(parseCart(JSON.stringify([{id:'kopi',quantity:2,price:1},{id:'kopi',quantity:1},{id:'x',quantity:0},{id:'z',quantity:1.1}])), [{id:'kopi',quantity:3}]);
  const cart = reconcileCart([{id:'kopi',quantity:2},{id:'habis',quantity:1},{id:'unknown',quantity:1}], menu);
  assert.deepEqual(cart, [{id:'kopi',quantity:2}]);
  assert.deepEqual(totals(cart, menu, 0.1), {subtotal:50000,tax:5000,total:55000,count:2});
  assert.deepEqual(setQuantity(cart, 'kopi', 0), []);
  assert.throws(() => setQuantity(cart, 'kopi', 21), /20/);
  assert.throws(() => setQuantity(cart, 'kopi', 1.2), /bulat/);
});
