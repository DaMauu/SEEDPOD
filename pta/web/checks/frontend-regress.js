/* 低频前端交互回归：站点详情 Escape 不误关、直达设置页登录后数据能加载。 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { loadPlaywright, launchChromium } = require('./browser');

const ROOT = path.resolve(__dirname, '..', '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-fe-'));
const DATA = path.join(TMP, 'data');
fs.mkdirSync(DATA);
const PORT = Number(process.env.PTA_CHECK_PORT || 8104);
const BASE = 'http://127.0.0.1:' + PORT;
const USER = 'admin';
const PASS = 'demo-pass';
const results = [];
function check(name, fn) {
  return Promise.resolve().then(fn).then(function () { results.push([true, name, '']); })
    .catch(function (e) { results.push([false, name, e && e.message ? e.message : String(e)]); });
}
function need(cond, msg) { if (!cond) throw new Error(msg); }

function seedDb() {
  const db = new DatabaseSync(path.join(DATA, 'seedpod.db'));
  db.exec("CREATE TABLE IF NOT EXISTS sites (host TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT); CREATE TABLE IF NOT EXISTS queue (id TEXT PRIMARY KEY, status TEXT, title TEXT, data TEXT NOT NULL, created_at TEXT, updated_at TEXT); CREATE TABLE IF NOT EXISTS logs (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, level TEXT, src TEXT, msg TEXT);");
  const now = new Date().toISOString();
  const ins = db.prepare('INSERT OR REPLACE INTO sites(host, data, updated_at) VALUES(?, ?, ?)');
  ins.run('test-1.example', JSON.stringify({ url: 'https://test-1.example/index.php', arch: 'NP', title: '测试站点一' }), now);
  ins.run('test-2.example', JSON.stringify({ url: 'https://test-2.example/index.php', arch: 'NP', title: '测试站点二' }), now);
  const q = db.prepare('INSERT OR REPLACE INTO queue(id, status, title, data, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?)');
  q.run('q_0001', 'pending', 'Target Switch 2024', JSON.stringify({ id: 'q_0001', title: 'Target Switch 2024', status: 'pending', stage: 'draft', targetSite: 'test-a.example', targets: ['test-a.example'], sourceState: { ok: true, complete: true } }), now, now);
  q.run('q_0002', 'pending', 'Progress Poll 2024', JSON.stringify({ id: 'q_0002', title: 'Progress Poll 2024', status: 'pending', stage: 'draft', targetSite: 'test-p.example', targets: ['test-p.example'] }), now, now);
  q.run('q_0003', 'pending', 'Switch Target B 2024', JSON.stringify({ id: 'q_0003', title: 'Switch Target B 2024', status: 'pending', stage: 'draft', targetSite: 'test-c.example', targets: ['test-c.example'] }), now, now);
  db.close();
}

(async function () {
  seedDb();
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'src', 'main.js')], {
    cwd: path.join(ROOT, '..'),
    env: Object.assign({}, process.env, {
      PTA_PORT: String(PORT), PTA_DATA: DATA, PTA_WEB: path.join(ROOT, 'web', 'dist'),
      PTA_USER: USER, PTA_PASS: PASS
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  let browser = null;
  try {
    const end = Date.now() + 10000;
    while (Date.now() < end) {
      try { const r = await fetch(BASE + '/api/health'); if (r.ok) break; } catch (e) { /* 等启动 */ }
      await new Promise(r => setTimeout(r, 120));
    }
    const { chromium } = loadPlaywright();
    browser = await launchChromium(chromium);

    await check('站点详情输入框按 Escape 不关闭面板', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      const lr = await page.evaluate(async function () {
        const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
        return r.status;
      });
      need(lr === 200, '登录失败：' + lr);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(300);
      await page.evaluate(function () { location.hash = '#sites'; });
      await page.waitForTimeout(700);
      const item = page.locator('[data-view="sites"] .site-item').first();
      need(await item.count() === 1, '站点列表没渲染');
      await item.click();
      await page.waitForTimeout(500);
      need(await page.locator('.sites-detail-pane').count() === 1, '站点详情没打开');
      const input = page.locator('[data-view="sites"] input.input').first();
      if (await input.count()) await input.focus();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
      need(await page.locator('.sites-detail-pane').count() === 1, '输入框 Escape 误关了详情');
      /* CSS 断点：手机显示 dock 文字，桌面图标轨隐藏；验证删掉的冗余规则没有改变计算样式 */
      await page.setViewportSize({ width: 800, height: 900 });
      await page.waitForTimeout(200);
      const small = await page.evaluate(function () { return getComputedStyle(document.querySelector('.dock-item .dock-label')).display; });
      await page.setViewportSize({ width: 1200, height: 900 });
      await page.waitForTimeout(200);
      const mid = await page.evaluate(function () { return getComputedStyle(document.querySelector('.dock-item .dock-label')).display; });
      const pad = await page.evaluate(function () { return getComputedStyle(document.querySelector('.main')).paddingBottom; });
      need(small === 'block', '800px dock 文字应显示：' + small);
      need(mid === 'none', '1200px dock 文字应隐藏：' + mid);
      need(pad === '36px', '1200px main 底部间距不对：' + pad);
      await page.close();
    });

    await check('站点详情可单独删除 Cookie，保留站点配置', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const puts = [];
      await page.route('**/api/credentials/test-1.example', async function (route) {
        if (route.request().method() !== 'PUT') return route.continue();
        puts.push(JSON.parse(route.request().postData() || '{}'));
        return route.continue();
      });
      await page.route('**/api/sites/test-1.example/session-test', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { pass: true } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#sites'; });
      await page.waitForTimeout(700);
      await page.locator('[data-view="sites"] .site-item').first().click();
      await page.waitForTimeout(500);
      await page.locator('#site-detail .watch-tile').filter({ hasText: 'Cookie' }).locator('.watch-face').click();
      await page.waitForTimeout(200);
      const ta = page.locator('#site-detail textarea').first();
      await ta.fill('sid=ui-cookie-test');
      await page.locator('#site-detail .sd-form-actions button').filter({ hasText: '保存设置' }).click();
      await page.waitForTimeout(1000);
      need(puts.some(function (x) { return x.cookie === 'sid=ui-cookie-test'; }), '保存没发 cookie：' + JSON.stringify(puts));
      const clear = page.locator('#sd-cookie-clear');
      need(await clear.count() === 1, '删除 Cookie 按钮缺失');
      need(!(await clear.isDisabled()), '有 cookie 时删除按钮应可用');
      await clear.click();
      await page.waitForTimeout(200);
      need(await page.locator('#confirm-yes').count() === 1, '确认框没出现');
      await page.click('#confirm-yes');
      await page.waitForTimeout(900);
      need(puts.some(function (x) { return x.cookie === ''; }), '删除没发空 cookie：' + JSON.stringify(puts));
      need(await clear.isDisabled(), '删除后按钮应禁用');
      await page.close();
    });

    await require('./frontend-regress/delete-held')({ browser: browser, BASE: BASE, check: check, need: need });

    await require('./frontend-regress/queue-batch')({ browser: browser, BASE: BASE, check: check, need: need });

    await check('SiteDetail 保存成功后表单保留新值', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#sites'; });
      await page.waitForTimeout(700);
      await page.locator('[data-view="sites"] .site-item').first().click();
      await page.waitForTimeout(500);
      await page.locator('#site-detail .watch-tile').filter({ hasText: '站点' }).locator('.watch-face').click();
      await page.waitForTimeout(200);
      const input = page.locator('.sites-detail-pane .watch-detail .set-field').filter({ hasText: '站点地址' }).locator('input');
      await input.fill('https://changed.example/index.php');
      await page.locator('button').filter({ hasText: '保存设置' }).click();
      await page.waitForTimeout(900);
      const val = await input.inputValue();
      need(val === 'https://changed.example/index.php', '保存后表单回退了：' + val);
      await page.close();
    });

    await check('SiteDetail 搜索分类显示子分类原文标签', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.route('**/api/sites/test-1.example/search', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { host: 'test-1.example', preset: { engine: 'nexusphp', cats: { movie: ['401', '404'] }, SearchCategoryLabels: { '401': '电影 - 中国大陆', '404': '电影 - 中国香港' }, types: ['电影'], source: 'site-json', confirmed: true } } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#sites'; });
      await page.waitForTimeout(700);
      await page.locator('[data-view="sites"] .site-item').first().click();
      await page.waitForTimeout(500);
      await page.locator('#site-detail .watch-tile').filter({ hasText: '识别' }).locator('.watch-face').click();
      await page.waitForTimeout(200);
      const col = await page.locator('#site-detail .detect-col').first().innerText();
      need(col.indexOf('401 电影 - 中国大陆') >= 0 && col.indexOf('404 电影 - 中国香港') >= 0, '分类原文标签没显示：' + col);
      const count = await page.locator('#site-detail .detect-col').first().locator('.sd-count').first().innerText();
      need(count === '2', '子分类数量没显示：' + count);
      await page.close();
    });

    await check('SiteDetail 统一识别预览与保存', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let applyBody = null, mapBody = null, defBody = null, overrideBody = null;
      await page.route('**/api/crawl/preset/**/detect?preview=1', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { search: { cats: { movie: ['401'] } }, detected: { cats: { movie: ['401'] }, SearchCategoryLabels: { 401: 'Movies', 9: 'Mystery', 411: 'Puzzle' } }, ambiguous: ['411'], unmatched: [{ dim: 'type', label: 'Mystery', value: '9' }], diff: {} } }) });
      });
      await page.route('**/api/crawl/preset/**/override', async function (route) {
        overrideBody = JSON.parse(route.request().postData() || '{}');
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { detect: overrideBody.detect || {} } }) });
      });
      await page.route('**/api/crawl/preset/**/apply', async function (route) {
        applyBody = JSON.parse(route.request().postData() || '{}');
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { search: { cats: { movie: ['401'] } }, ambiguous: [], unmatched: [] } }) });
      });
      await page.route('**/api/maps/**', async function (route) {
        if (route.request().url().indexOf('/detect') >= 0) {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { fieldKind: 'category', cat: { movie: '1' }, catOptions: [{ value: '1', label: 'Movies' }, { value: '9', label: 'Mystery' }], unmatched: ['Mystery'], form: { selects: { category_id: [{ value: '1', label: 'Movies' }] }, defaults: {} }, upload: { path: '/upload.php', formPath: '/upload.php', fileField: 'file', fields: { category_id: '{SearchCategoryId}', team_sel: '{team}' } } } }) });
        }
        if (route.request().method() !== 'PUT') return route.continue();
        mapBody = JSON.parse(route.request().postData() || '{}');
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { host: 'test-1.example' } }) });
      });
      await page.route('**/api/site-def/**', async function (route) {
        if (route.request().method() !== 'PUT') return route.continue();
        defBody = JSON.parse(route.request().postData() || '{}');
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { def: defBody } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#sites'; });
      await page.waitForTimeout(700);
      await page.locator('[data-view="sites"] .site-item').first().click();
      await page.waitForTimeout(500);
      await page.locator('#site-detail .watch-tile').filter({ hasText: '识别' }).locator('.watch-face').click();
      await page.waitForTimeout(200);
      await page.locator('#site-detail .watch-detail button').filter({ hasText: '识别全部' }).click();
      await page.waitForTimeout(800);
      const preview = await page.locator('#site-detail .watch-detail').innerText();
      need(/搜索分类/.test(preview) && /发布分类/.test(preview) && /上传表单/.test(preview), '统一识别预览缺段：' + preview.slice(0, 200));
      const searchAlias = page.locator('#site-detail .search-alias-row select').first();
      need(await searchAlias.count() === 1, '未识别搜索分类没有手动映射入口');
      await searchAlias.selectOption('movie');
      await page.waitForTimeout(150);
      const mapped = await page.locator('#site-detail .detect-col').first().innerText();
      need(mapped.indexOf('9 Mystery') >= 0, '手动映射后预览没更新：' + mapped);
      await page.locator('#site-detail .publish-alias-row select').first().selectOption('电影');
      await page.locator('#site-detail .upload-edit-bar button').filter({ hasText: '编辑字段' }).click();
      const firstField = page.locator('#site-detail .upload-edit-row').first();
      await firstField.locator('input').nth(0).fill('category_id2');
      await firstField.locator('input').nth(1).fill('{SearchCategoryId}');
      await page.locator('#site-detail .watch-detail button').filter({ hasText: '保存识别结果' }).click();
      await page.waitForTimeout(900);
      need(overrideBody && overrideBody.detect && overrideBody.detect.map && overrideBody.detect.map.Mystery === 'movie', '搜索手动映射没写覆盖：' + JSON.stringify(overrideBody));
      need(applyBody && applyBody.detected && applyBody.detected.cats && applyBody.detected.cats.movie[0] === '401', '搜索识别没保存：' + JSON.stringify(applyBody));
      need(mapBody && mapBody.cat && mapBody.cat.movie === '1' && mapBody.cat['电影'] === '9', '发布识别/别名没保存：' + JSON.stringify(mapBody));
      need(mapBody.labels && mapBody.labels.Mystery === '电影', '每站别名没保存：' + JSON.stringify(mapBody.labels));
      need(defBody && defBody.uploadMap && defBody.uploadMap.path === '/upload.php', '上传识别没保存：' + JSON.stringify(defBody));
      need(defBody.uploadMap.fields && defBody.uploadMap.fields.category_id2 === '{SearchCategoryId}' && defBody.uploadMap.fields.team_sel === '{team}', '上传字段编辑没保存：' + JSON.stringify(defBody.uploadMap));
      await page.close();
    });

    await check('Sources 外链只渲染安全协议', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.route('**/api/catalog?**', async function (route) {
        const items = [
          { id: 'cat_1', site: 'test-1.example', siteId: '1', title: 'Javascript Link', status: 'new', detailsUrl: 'javascript:alert(1)' },
          { id: 'cat_2', site: 'test-1.example', siteId: '2', title: 'Data Link', status: 'new', detailsUrl: 'data:text/html,<script>alert(1)</script>' }
        ];
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { total: 2, matched: 2, items: items, byStatus: { new: 2 } } }) });
      });
      await page.route('**/api/credentials', async function (route) { return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [] }) }); });
      await page.route('**/api/site-defs', async function (route) { return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: {} }) }); });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#sources'; });
      await page.waitForTimeout(2000);
      const hrefs = await page.locator('.dl-title a').evaluateAll(function (as) { return as.map(function (a) { return a.getAttribute('href') || ''; }); });
      need(hrefs.length >= 2, '外链没渲染：' + hrefs.length);
      hrefs.forEach(function (h) { need(/^https?:\/\//i.test(h), '出现了非 http 外链：' + h); });
      await page.close();
    });

    await check('Queue 返回页面刷新当前详情', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let version = 1;
      const item = function (title) { return { id: 'q_0001', title: title, cn: title, status: 'pending', stage: 'draft', targetSite: 'test-a.example', targets: ['test-a.example'] }; };
      await page.route('**/api/queue?**', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { items: [item('Detail Version 1')], matched: 1, counts: {} } }) });
      });
      await page.route('**/api/queue/q_0001', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: item(version === 1 ? 'Detail Version 1' : 'Detail Version 2') }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#queue'; });
      await page.waitForTimeout(700);
      need((await page.locator('.qd-title-row h2').innerText()) === 'Detail Version 1', '详情初始值不对');
      version = 2;
      await page.evaluate(function () { location.hash = '#dashboard'; });
      await page.waitForTimeout(250);
      await page.evaluate(function () { location.hash = '#queue'; });
      await page.waitForTimeout(700);
      const title = await page.locator('.qd-title-row h2').innerText();
      need(title === 'Detail Version 2', '返回队列没刷新详情：' + title);
      await page.close();
    });

    await check('Sources 登录后重载站点/目标列表', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let authed = false;
      await page.route('**/api/credentials', async function (route) {
        if (!authed) return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: '需要登录' } }) });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [{ host: 'target-fixture.example', hasCookie: true }] }) });
      });
      await page.route('**/api/site-defs', async function (route) {
        if (!authed) return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: '需要登录' } }) });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { 'target-fixture.example': { engine: 'nexusphp' } } }) });
      });
      await page.goto(BASE + '/#sources', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(400);
      authed = true;
      await page.fill('#login-user', USER);
      await page.fill('#login-pass', PASS);
      await page.click('#login-submit');
      await page.waitForTimeout(1000);
      const txt = await page.locator('#dl-targets-text').innerText();
      need(txt.indexOf('target-fixture.example') >= 0, '登录后目标列表没重载：' + txt);
      await page.close();
    });

    await check('SiteDetail 定义加载失败不覆盖映射', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let puts = 0;
      await page.route('**/api/site-def/**', async function (route) {
        if (route.request().method() === 'PUT') { puts++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }); }
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: 'fixture fail' } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#sites'; });
      await page.waitForTimeout(700);
      await page.locator('[data-view="sites"] .site-item').first().click();
      await page.waitForTimeout(500);
      await page.locator('#site-detail .watch-tile').filter({ hasText: '识别' }).locator('.watch-face').click();
      await page.waitForTimeout(200);
      const saveBtn = page.locator('#site-detail .watch-detail button').filter({ hasText: '保存映射' });
      need(await saveBtn.count() === 0, '分类映射保存按钮还在');
      const detectBtn = page.locator('#site-detail .watch-detail button').filter({ hasText: '识别全部' });
      need(await detectBtn.isDisabled(), '定义没加载时识别按钮应禁用');
      need(puts === 0, '加载失败后仍然 PUT 覆盖：' + puts);
      need(await page.getByText('站点定义 JSON').count() === 0, '站点定义 JSON 框还在前端');
      await page.close();
    });

    await check('Nodes 改地址后测试用表单配置', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let probeBody = null, testHits = 0;
      await page.route('**/api/downloaders', async function (route) {
        if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [{ id: 'dl_001', name: 'old', kind: 'qb', url: 'http://old.example:8080', user: 'u', hasPass: true, passReadable: true }] }) });
        return route.continue();
      });
      await page.route('**/api/downloaders/dl_001/cats', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { cats: [] } }) });
      });
      await page.route('**/api/downloaders/dl_001/test', async function (route) { testHits++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { pass: true } }) }); });
      await page.route('**/api/downloaders/probe', async function (route) {
        probeBody = JSON.parse(route.request().postData() || '{}');
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { pass: false, steps: [] } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#crawl'; });
      await page.waitForTimeout(900);
      await page.locator('.nr-set').first().click();
      await page.waitForTimeout(300);
      const urlInput = page.locator('.modal .field').filter({ hasText: 'Web 地址' }).locator('input');
      await urlInput.fill('http://new.example:8080');
      await page.locator('button').filter({ hasText: '测试连接' }).click();
      await page.waitForTimeout(500);
      need(testHits === 0, '改地址后仍测旧配置：' + testHits);
      need(probeBody && probeBody.url === 'http://new.example:8080', '探测没用新地址：' + JSON.stringify(probeBody));
      await page.close();
    });

    await require('./frontend-regress/targets')({ browser: browser, BASE: BASE, check: check, need: need });

    await require('./frontend-regress/sources')({ browser: browser, BASE: BASE, check: check, need: need, fs: fs });

    await check('已存下载器测试超时后按钮恢复可重试', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let calls = 0;
      await page.route('**/api/downloaders', async function (route) {
        if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [{ id: 'dl_001', name: 'saved', kind: 'qb', url: 'http://old.example:8080', user: 'u', hasPass: true, passReadable: true }] }) });
        return route.continue();
      });
      await page.route('**/api/downloaders/dl_001/test', async function (route) {
        calls++;
        await new Promise(function (r) { setTimeout(r, 350); });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { pass: false, steps: [{ step: 'connect', error: '连接超时', ms: 300 }] } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#crawl'; });
      await page.waitForTimeout(700);
      await page.locator('.nr-set').first().click();
      await page.waitForTimeout(300);
      const btn = page.locator('#node-test');
      await btn.click();
      await page.waitForTimeout(250);
      need(await btn.isDisabled(), '已存配置测试中按钮没禁用');
      await page.waitForTimeout(500);
      need(!(await btn.isDisabled()), '超时后按钮没恢复');
      need((await page.locator('.modal').innerText()).indexOf('连接超时') >= 0, '超时结果没显示');
      await btn.click();
      await page.waitForTimeout(500);
      need(calls === 2, '已存配置按钮恢复后不能重试：' + calls);
      await page.close();
    });

    await check('下载器探测超时后按钮恢复可重试', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let calls = 0;
      await page.route('**/api/downloaders', async function (route) {
        if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [] }) });
        return route.continue();
      });
      await page.route('**/api/downloaders/probe', async function (route) {
        calls++;
        await new Promise(function (r) { setTimeout(r, 350); });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { pass: false, steps: [{ step: 'connect', error: '连接超时', ms: 300 }] } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#crawl'; });
      await page.waitForTimeout(700);
      await page.click('#node-add');
      await page.waitForTimeout(300);
      await page.locator('.modal .field').filter({ hasText: 'Web 地址' }).locator('input').fill('http://slow.example:8080');
      const btn = page.locator('#node-test');
      await btn.click();
      await page.waitForTimeout(250);
      need(await btn.isDisabled(), '探测中按钮没禁用');
      await page.waitForTimeout(500);
      need(!(await btn.isDisabled()), '超时后按钮没恢复');
      need((await page.locator('.modal').innerText()).indexOf('连接超时') >= 0, '超时结果没显示');
      await btn.click();
      await page.waitForTimeout(500);
      need(calls === 2, '按钮恢复后不能重试：' + calls);
      await page.close();
    });

    await check('Logs SSE 连续失败会探会话，离开页面停止重连', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let sseHits = 0, sessionHits = 0;
      await page.route('**/api/session', async function (route) {
        sessionHits++;
        return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: '需要登录' } }) });
      });
      await page.route('**/api/logs/stream**', async function (route) {
        sseHits++;
        return route.fulfill({ status: 401, contentType: 'text/plain', body: 'unauthorized' });
      });
      await page.route('**/api/logs?**', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [] }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#logs'; });
      await page.waitForTimeout(8000);
      need(sessionHits >= 1, 'SSE 连续失败没探会话：' + sessionHits);
      const before = sseHits;
      await page.evaluate(function () { location.hash = '#dashboard'; });
      await page.waitForTimeout(4000);
      need(sseHits === before, '离开日志页后仍在重连：' + before + ' -> ' + sseHits);
      await page.close();
    });

    await require('./frontend-regress/polling')({ browser: browser, BASE: BASE, check: check, need: need });
    await require('./frontend-regress/site-detail-requests')({ browser: browser, BASE: BASE, check: check, need: need });

    await check('直达设置页登录后数据能加载', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.goto(BASE + '/#settings', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(400);
      need(await page.locator('#login-mask').count() === 1, '未登录没弹登录框');
      await page.fill('#login-user', USER);
      await page.fill('#login-pass', PASS);
      await page.click('#login-submit');
      await page.waitForTimeout(900);
      const text = await page.locator('#set-panel').innerText();
      need(text.indexOf('读取中…') < 0, '设置页仍停在读取中：' + text.slice(0, 80));
      const accountUser = await page.locator('#set-account-user').inputValue();
      need(accountUser === USER || accountUser === 'admin', '登录用户名没加载：' + accountUser);
      await page.close();
    });
  } catch (e) {
    console.error('前端回归启动失败：' + (e && e.message ? e.message : e) + '\n' + out.slice(-500));
    results.push([false, '启动', String(e && e.message || e)]);
  } finally {
    if (browser) await browser.close().catch(function () {});
    child.kill('SIGTERM');
    fs.rmSync(TMP, { recursive: true, force: true });
  }
  const pass = results.filter(function (r) { return r[0]; }).length;
  results.forEach(function (r) { console.log((r[0] ? 'PASS  ' : 'FAIL  ') + r[1] + (r[2] ? '  → ' + r[2] : '')); });
  console.log('\n' + pass + '/' + results.length + ' 通过');
  process.exit(pass === results.length ? 0 : 1);
})();
