import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
export const demoMenu = {items:[{id:'kopi',name:'Kopi susu',description:'Espresso, susu, gula aren.',category:'Kopi',price:25000,available:true},{id:'teh',name:'Teh melati',description:'Teh hangat.',category:'Non-kopi',price:18000,available:true},{id:'roti',name:'Roti panggang',description:'Mentega dan selai.',category:'Makanan',price:22000,available:false}],tax_rate:0.1,demo:true};
export async function openBrowser(t) {
  const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser = await chromium.launch({headless:true});
  t.after(() => browser.close());
  const root = resolve(import.meta.dirname,'../../public');
  const server = createServer(async (req,res) => {
    const path = resolve(root, '.' + new URL(req.url,'http://localhost').pathname);
    if (!path.startsWith(root + sep)) {res.writeHead(403).end(); return;}
    try {
      const content = await readFile(path);
      res.setHeader('Content-Type', {'.html':'text/html','.css':'text/css','.js':'text/javascript'}[extname(path)] || 'text/plain');
      res.end(content);
    } catch {res.writeHead(404).end('Not found');}
  });
  await new Promise(done => server.listen(0,'127.0.0.1',done));
  t.after(() => new Promise(done => server.close(done)));
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => {if (errors.length) throw new Error(errors.join('\n'));});
  const base = `http://127.0.0.1:${server.address().port}`;
  await page.route('**/api/menu.php', route => route.fulfill({json:demoMenu}));
  await page.route('**/api/session.php', route => route.fulfill({json:{csrf_token:'test-csrf',authenticated:false}}));
  return {page,browser,base};
}
