import assert from 'node:assert/strict';
// Live admin journey against a real Rust + MySQL instance. No API mocking.
const base = process.env.ASTERIA_BASE_URL;
assert.ok(base, 'Set ASTERIA_BASE_URL to the running Rust test server.');
const user = process.env.ASTERIA_ADMIN_USER;
const secret = process.env.ASTERIA_ADMIN_PASSWORD;
assert.ok(user && secret, 'Set ASTERIA_ADMIN_USER and ASTERIA_ADMIN_PASSWORD.');
const url = new URL(base);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Admin evidence must use a loopback test server.');

const shots = process.env.SCREENSHOT_DIR;
const { mkdir } = await import('node:fs/promises');
if (shots) await mkdir(shots, { recursive: true });

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ headless: true });

function collectErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('requestfailed', request => errors.push(`${request.method()} ${new URL(request.url()).pathname}: ${request.failure()?.errorText}`));
  return errors;
}

async function api(page, path, options = {}) {
  return page.request.fetch(new URL(path.replace(/^\//, ''), base + '/').href, options);
}

async function session(page) {
  const response = await api(page, 'api/session.php');
  assert.equal(response.status(), 200, 'session endpoint must answer');
  return response.json();
}

const evidence = {};

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = collectErrors(page);
  const state = await session(page);
  assert.equal(state.authenticated, false);

  // A guest is refused the admin surfaces, both through the API and the page.
  const guestOrders = await api(page, 'api/orders.php');
  assert.equal(guestOrders.status(), 401, 'a guest must not list orders');
  await page.goto(new URL('admin.html', base + '/').href);
  await page.getByRole('button', { name: 'Masuk admin', exact: true }).waitFor();

  // Create one order so the queue has a real row to advance.
  const menu = await (await api(page, 'api/menu.php')).json();
  const item = menu.items.find(row => row.available);
  assert.ok(item, 'seed at least one available item');
  const created = await api(page, 'api/orders.php', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': state.csrf_token },
    data: {
      idempotency_key: 'browser-' + Date.now(),
      customer_name: 'Tamu admin browser',
      order_type: 'takeaway',
      items: [{ id: item.id, quantity: 1 }],
    },
  });
  assert.equal(created.status(), 201, 'the guest order must be created');
  const order = (await created.json()).order;

  // Log in through the real form.
  await page.getByLabel('Nama pengguna').fill(user);
  await page.getByLabel('Kata sandi', { exact: true }).fill(secret);
  await page.getByRole('button', { name: 'Masuk admin', exact: true }).click();
  await page.getByText('Tamu admin browser', { exact: false }).waitFor({ timeout: 15000 });
  if (shots) await page.screenshot({ path: `${shots}/live-admin-queue.png`, fullPage: true });
  evidence.queue_visible = true;

  // Advance the order once through the allowlisted transition.
  await page.getByLabel(`Status berikutnya untuk ${order.id}`).selectOption('preparing');
  await page.getByRole('button', { name: `Simpan status ${order.id}` }).click();
  await page.getByText(`Status pesanan ${order.id} diperbarui.`).waitFor();
  const afterTransition = await (await api(page, `api/orders.php?id=${encodeURIComponent(order.id)}`)).json();
  assert.equal(afterTransition.order.status, 'preparing', 'the transition must persist');

  // A forbidden jump is refused by the server even if the form is bypassed.
  const denied = await api(page, 'api/orders.php', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'x-csrf-token': state.csrf_token },
    data: { id: order.id, status: 'completed' },
  });
  assert.equal(denied.status(), 409, 'an invalid transition must be refused');

  // Edit price and availability, then reload and confirm persistence.
  const nextPrice = item.price + 1000;
  await page.getByLabel(`Harga demo ${item.name}`).fill(String(nextPrice));
  const availability = page.getByLabel(`Tersedia ${item.name}`);
  await availability.uncheck();
  assert.equal(await availability.isChecked(), false, 'the availability toggle must take effect');
  await page.getByRole('button', { name: `Simpan menu ${item.name}` }).click();
  await page.getByText(`Menu ${item.name} diperbarui.`).waitFor();
  await page.reload();
  await page.getByLabel(`Harga demo ${item.name}`).waitFor();
  assert.equal(await page.getByLabel(`Harga demo ${item.name}`).inputValue(), String(nextPrice));
  assert.equal(await page.getByLabel(`Tersedia ${item.name}`).isChecked(), false);
  const menuAfter = await (await api(page, 'api/menu.php')).json();
  const edited = menuAfter.items.find(row => row.id === item.id);
  assert.equal(edited.price, nextPrice);
  assert.equal(edited.available, false);
  if (shots) await page.screenshot({ path: `${shots}/live-admin-menu.png`, fullPage: true });
  evidence.menu_persisted = true;

  // Logout ends the session for the UI and the API.
  await page.getByRole('button', { name: 'Keluar admin' }).click();
  await page.getByRole('button', { name: 'Masuk admin', exact: true }).waitFor();
  const loggedOut = await api(page, 'api/orders.php');
  assert.equal(loggedOut.status(), 401, 'logout must revoke admin access');
  evidence.logout_revokes = true;
  assert.deepEqual(errors, [], 'the admin journey must produce no page or console errors');
  await page.close();

  // The same journey, narrowed to a phone viewport, must fit without sideways scroll.
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const phoneErrors = collectErrors(phone);
  await phone.goto(new URL('admin.html', base + '/').href);
  await phone.getByLabel('Nama pengguna').fill(user);
  await phone.getByLabel('Kata sandi', { exact: true }).fill(secret);
  await phone.getByRole('button', { name: 'Masuk admin', exact: true }).click();
  await phone.getByText('Tamu admin browser', { exact: false }).waitFor({ timeout: 15000 });
  const phoneSession = await session(phone);
  assert.equal(phoneSession.authenticated, true, 'the phone session must be authenticated');
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `the mobile admin page must not scroll sideways, saw ${overflow}px`);
  if (shots) await phone.screenshot({ path: `${shots}/live-admin-mobile.png`, fullPage: true });
  evidence.mobile_admin_overflow = overflow;
  assert.deepEqual(phoneErrors, []);
  await phone.close();

  // Keyboard-only checkout: reach the fields with Tab, submit with Enter.
  const keyboard = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const keyboardErrors = collectErrors(keyboard);
  const guestPhone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const guestPhoneErrors = collectErrors(guestPhone);
  await guestPhone.goto(new URL('menu.html', base + '/').href);
  await guestPhone.getByRole('button', { name: /^Tambah / }).first().waitFor({ timeout: 15000 });
  assert.ok(
    (await guestPhone.locator('#menu-list').innerText()).trim().length > 0,
    'the mobile guest menu must render before it is measured',
  );
  const guestOverflow = await guestPhone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(guestOverflow <= 1, `the mobile guest menu must not scroll sideways, saw ${guestOverflow}px`);
  if (shots) await guestPhone.screenshot({ path: `${shots}/live-menu-mobile.png`, fullPage: true });
  evidence.mobile_guest_overflow = guestOverflow;
  assert.deepEqual(guestPhoneErrors, []);
  await guestPhone.close();

  const keyboardMenu = await (await api(keyboard, 'api/menu.php')).json();
  const keyboardItem = keyboardMenu.items.find(row => row.available);
  assert.ok(keyboardItem, 'a keyboard checkout needs one available item');
  await keyboard.goto(new URL('menu.html', base + '/').href);
  await keyboard.getByRole('button', { name: `Tambah ${keyboardItem.name}`, exact: true }).click();
  await keyboard.goto(new URL('cart.html', base + '/').href);
  await keyboard.getByLabel('Nama pemesan (wajib)').waitFor({ state: 'visible', timeout: 15000 });

  const activeId = () => keyboard.evaluate(() => document.activeElement?.id || '');
  async function tabUntil(id, limit = 40) {
    for (let step = 0; step < limit; step += 1) {
      if (await activeId() === id) return true;
      await keyboard.keyboard.press('Tab');
    }
    return await activeId() === id;
  }

  assert.ok(await tabUntil('customer-name'), 'the customer name field must be reachable by keyboard');
  await keyboard.keyboard.type('Pesanan keyboard');
  assert.ok(await tabUntil('dine-in'), 'the order type must be reachable by keyboard');
  await keyboard.keyboard.press('ArrowDown');
  assert.equal(await keyboard.locator('#takeaway').isChecked(), true, 'arrow keys must move the radio selection');
  assert.ok(await tabUntil('checkout-submit'), 'the submit button must be reachable by keyboard');
  await keyboard.keyboard.press('Enter');
  await keyboard.waitForURL('**/receipt.html', { timeout: 15000 });
  await keyboard.getByText('Status terbaru dimuat dari server.').waitFor();
  await keyboard.getByText('Pesanan keyboard', { exact: false }).waitFor();
  const receiptTotal = await keyboard.locator('body').innerText();
  const expected = keyboardMenu.items.find(row => row.id === keyboardItem.id).price;
  const withTax = expected + Math.round(expected / 10);
  const formattedTotal = new Intl.NumberFormat('id-ID').format(withTax);
  assert.ok(
    receiptTotal.includes(formattedTotal),
    `the receipt must show the server total ${formattedTotal}`,
  );
  if (shots) await keyboard.screenshot({ path: `${shots}/live-keyboard-receipt.png`, fullPage: true });
  evidence.keyboard_checkout = true;
  assert.deepEqual(keyboardErrors, []);
  await keyboard.close();

  console.log(JSON.stringify({ result: 'PASS', order_id: order.id, ...evidence }, null, 2));
} finally {
  await browser.close();
}
