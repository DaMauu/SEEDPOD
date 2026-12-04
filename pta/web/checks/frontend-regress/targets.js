/* frontend-regress 分组：全局目标站多选保存。 */
module.exports = async function run(ctx) {
  const { browser, BASE, check, need } = ctx;

  await check('全局目标站可多选并保存', async function () {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    let saved = null;
    await page.route('**/api/**', async function (route) {
      const u = new URL(route.request().url());
      const p = u.pathname;
      if (p === '/api/sites') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { sites: [{ host: 'test-a.example', title: '测试站 A' }, { host: 'test-b.example', title: '测试站 B' }], status: {} } }) });
      if (p === '/api/site-config') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { sites: {} } }) });
      if (p === '/api/config') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { user: { publishTargets: ['test-a.example'], targetHost: 'test-a.example', testTargets: ['test-b.example'] } } }) });
      if (p === '/api/config/user') {
        saved = JSON.parse(route.request().postData() || '{}');
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: Object.assign({}, saved) }) });
      }
      return route.continue();
    });
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(async function () {
      await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.evaluate(function () { location.hash = '#crawl'; });
    await page.waitForTimeout(800);
    /* 登录态可能比 hashchange 晚就绪，再触发一次启动 */
    await page.evaluate(function () { window.dispatchEvent(new Event('hashchange')); });
    await page.waitForTimeout(500);
    await page.locator('#tp-change').click();
    await page.waitForTimeout(300);
    need(await page.locator('#crawl-target-modal .target-item').count() === 2, '目标站弹窗数量不对');
    await page.locator('#crawl-target-modal .target-item').filter({ hasText: 'test-b.example' }).click();
    await page.locator('#crawl-target-modal .modal-foot button').filter({ hasText: '保存目标站' }).click();
    await page.waitForTimeout(500);
    need(saved && Array.isArray(saved.publishTargets), '没保存 publishTargets：' + JSON.stringify(saved));
    need(saved.publishTargets.indexOf('test-a.example') >= 0 && saved.publishTargets.indexOf('test-b.example') >= 0, '多选结果没保存：' + JSON.stringify(saved.publishTargets));
    need(saved.targetHost === 'test-a.example', 'targetHost 没同步第一个：' + saved.targetHost);
    await page.close();
  });
};
