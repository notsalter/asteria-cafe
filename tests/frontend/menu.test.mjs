import test from 'node:test';
import assert from 'node:assert/strict';

test('public menu validates server data and filters names, descriptions and categories', async () => {
  const { validateMenu, filterMenu } = await import('../../public/assets/menu-core.js');
  const items = [{id:'kopi',name:'Kopi susu',description:'Gula aren',category:'Kopi',price:25000,available:true},{id:'teh',name:'Teh',description:'Hangat',category:'Non-kopi',price:18000,available:false}];
  assert.deepEqual(validateMenu({items,tax_rate:0.1,demo:true}), {items,tax_rate:0.1,demo:true});
  assert.deepEqual(filterMenu(items,'Kopi','AREN'), [items[0]]);
  assert.deepEqual(filterMenu(items,'Semua','  teh '), [items[1]]);
  assert.deepEqual(filterMenu(items,'Manis',''), []);
  assert.throws(() => validateMenu({items:[{...items[0],price:1.5}],tax_rate:0.1,demo:true}), /menu/);
  assert.throws(() => validateMenu({items:[items[0],items[0]],tax_rate:0.1,demo:true}), /menu/);
});
