import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {openBrowser} from './browser-helper.mjs';
test('all seven pages have landmarks, real links, comfortable targets and reflow at five widths',async t=>{
  const {page,base}=await openBrowser(t);
  const pages=['index','menu','cart','receipt','admin','privacy','terms'];
  const evidence=process.env.SCREENSHOT_DIR;
  if(evidence) await mkdir(evidence,{recursive:true});
  for(const name of pages) {
    for(const width of [320,390,768,1024,1440]) {
      await page.setViewportSize({width,height:950});
      const response=await page.goto(`${base}/${name}.html`);
      assert.equal(response.status(),200,`${name} exists`);
      await page.waitForLoadState('networkidle');
      assert.equal(await page.locator('html').getAttribute('lang'),'id');
      assert.equal(await page.locator('main').count(),1);
      assert.equal(await page.locator('h1').count(),1);
      const metrics=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,small:[...document.querySelectorAll('a[href],button,input:not([type=radio]):not([type=checkbox]),select')].filter(el=>el.getClientRects().length && !el.classList.contains('skip-link')).map(el=>({text:el.textContent||el.getAttribute('aria-label')||el.id,w:el.getBoundingClientRect().width,h:el.getBoundingClientRect().height})).filter(r=>r.w<44||r.h<44)}));
      assert.equal(metrics.scroll<=metrics.width,true,`${name} overflow at ${width}: ${JSON.stringify(metrics)}`);
      assert.deepEqual(metrics.small,[],`${name} targets at ${width}`);
      if(evidence && (width===390||width===1440)) await page.screenshot({path:`${evidence}/${name}-${width}.png`,fullPage:true});
    }
    for(const href of await page.locator('a[href]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href')))) {
      if(href.startsWith('#')) {assert.ok(await page.locator(href).count());continue;}
      assert.equal((await page.request.get(base+'/'+href)).status(),200,`${name} destination ${href}`);
    }
  }
  await page.goto(base+'/index.html');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('.skip-link').evaluate(n=>n===document.activeElement),true);
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#content').evaluate(n=>n===document.activeElement),true);
});
