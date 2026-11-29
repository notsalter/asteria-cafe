import test from 'node:test';
import assert from 'node:assert/strict';
import {openBrowser} from './browser-helper.mjs';
test('visible labels offer 44px minimum click height and checkbox/radio groups have room',async t=>{
  const {page,base}=await openBrowser(t);
  for(const file of ['menu','admin']) {
    await page.goto(`${base}/${file}.html`);
    await page.waitForLoadState('networkidle');
    const labels=await page.locator('label[for]').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length).map(n=>({text:n.textContent,h:n.getBoundingClientRect().height,w:n.getBoundingClientRect().width})));
    for(const label of labels) assert.ok(label.h>=44&&label.w>=44,JSON.stringify(label));
  }
});
