import test from 'node:test';
import assert from 'node:assert/strict';
import {openBrowser} from './browser-helper.mjs';
test('populated checkout reflows at every target width and 200 percent text resizing',async t=>{
  const {page,base}=await openBrowser(t);
  await page.goto(base+'/menu.html');
  await page.getByRole('button',{name:'Tambah Kopi susu',exact:true}).click();
  await page.goto(base+'/cart.html');
  await page.getByLabel('Nama pemesan (wajib)').waitFor();
  for(const width of [320,390,768,1024,1440]) {
    await page.setViewportSize({width,height:900});
    const dimensions=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
    assert.ok(dimensions.scroll<=dimensions.width,`${width}: ${JSON.stringify(dimensions)}`);
    assert.equal(await page.getByRole('button',{name:'Buat pesanan demo',exact:true}).isVisible(),true);
  }
  await page.setViewportSize({width:390,height:900});
  await page.evaluate(()=>document.documentElement.style.fontSize='200%');
  const zoomMetrics=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('*')].filter(el=>el.getClientRects().length&&el.getBoundingClientRect().right>innerWidth).map(el=>({tag:el.tagName,id:el.id,className:el.className,width:el.getBoundingClientRect().width,right:el.getBoundingClientRect().right}))}));
  assert.ok(zoomMetrics.scroll<=zoomMetrics.width,JSON.stringify(zoomMetrics));
  await page.getByLabel('Nama pemesan (wajib)').focus();
  assert.equal(await page.getByLabel('Nama pemesan (wajib)').evaluate(el=>getComputedStyle(el).fontSize),'32px');
});
