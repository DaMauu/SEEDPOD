/* frontend-regress 分组：打开站点详情、进入设置页时不再多发无用请求。
   站点详情曾经每次打开都拉 /api/catalog 却没人用；设置页的 /api/session 和 /api/account 重复。 */
module.exports = async function run(ctx) {
  const { browser, BASE, check, need } = ctx;

  await check('打开站点详情不再请求 /api/catalog', async function () {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    let catalogHits = 0;
    await page.route('**/api/catalog?**', async function (route) {
      catalogHits++;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { total: 0, items: [] } }) });
    });
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(async function () {
      await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.evaluate(function () { location.hash = '#sites'; });
    await page.waitForTimeout(1800);
    const item = page.locator('[data-view="sites"] .site-item').first();
    need(await item.count() === 1, '站点列表没渲染');
    await item.click();
    await page.waitForTimeout(1200);
    need(catalogHits === 0, '打开站点详情还在请求 /api/catalog：' + catalogHits);
    await page.close();
  });

  await check('设置页只拉一次会话信息', async function () {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    let sessionHits = 0;
    let accountHits = 0;
    await page.route('**/api/session', async function (route) {
      sessionHits++;
      return route.fallback();
    });
    await page.route('**/api/account', async function (route) {
      accountHits++;
      return route.fallback();
    });
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(async function () {
      await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);
    const before = sessionHits;
    await page.evaluate(function () { location.hash = '#settings'; });
    await page.waitForTimeout(2500);
    need(accountHits >= 1, '设置页没拉账号信息');
    need(sessionHits === before, '设置页自己又请求了 /api/session：' + before + ' → ' + sessionHits);
    await page.close();
  });
};
