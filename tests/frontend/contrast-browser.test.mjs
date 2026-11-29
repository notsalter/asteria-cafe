import test from 'node:test';
import assert from 'node:assert/strict';
import {openBrowser} from './browser-helper.mjs';
test('placeholder text uses the contrast-verified muted ink instead of browser grey',async t=>{
  const {page,base}=await openBrowser(t);
  await page.goto(base+'/menu.html');
  assert.equal(await page.locator('#search').evaluate(el=>getComputedStyle(el,'::placeholder').color),'rgb(98, 88, 75)');
});
