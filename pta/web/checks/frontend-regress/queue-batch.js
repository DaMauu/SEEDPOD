/* frontend-regress 分组：队列批量发布/批准、详情同步、重放与多目标回查。 */
module.exports = async function run(ctx) {
  const { browser, BASE, check, need } = ctx;
    await check('批量发布被跳过时详情同步显示目标站错误', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let failed = false;
      const item = function () {
        return { id: 'q_bulk_skip', title: 'Bulk Skip Row', status: 'approved', stage: 'previewed', targetSite: 'test-a.example', targets: ['test-a.example'],
          targetResults: failed ? { 'test-a.example': { stage: 'failed', error: '目标站拒绝' } } : {} };
      };
      await page.route('**/api/queue/bulk', async function (route) {
        failed = true;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { changed: 0, skipped: 1, errors: [{ id: 'q_bulk_skip', code: 'UPLOAD_REJECTED', message: '目标站拒绝' }] } }) });
      });
      await page.route('**/api/queue?**', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { items: [item()], matched: 1, counts: {} } }) });
      });
      await page.route('**/api/queue/q_bulk_skip', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: item() }) });
      });
      await page.route('**/api/targets', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [{ host: 'test-a.example', hasCookie: true }] }) });
      });
      await page.route('**/api/sites', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { sites: [] } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#queue'; });
      await page.waitForTimeout(900);
      await page.locator('.q-item').first().click();
      await page.waitForTimeout(450);
      need((await page.locator('.qd-target-result').count()) === 0, '初始不该有目标站结果');
      await page.click('#q-bulkpublish');
      await page.waitForTimeout(250);
      await page.click('#confirm-yes');
      await page.waitForTimeout(800);
      need((await page.locator('.qd-target-result .qd-stage-err').first().innerText()).indexOf('目标站拒绝') >= 0, '跳过后详情没刷新目标站错误');
      await page.close();
    });

    await check('批量发布后当前详情同步为已发布', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let published = false;
      const item = function () { return { id: 'q_bulk_pub', title: 'Bulk Publish Row', status: published ? 'published' : 'approved', stage: published ? 'injected' : 'previewed', targetSite: 'test-a.example', targets: ['test-a.example'] }; };
      await page.route('**/api/queue/bulk', async function (route) {
        published = true;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { changed: 1, skipped: 0, errors: [] } }) });
      });
      await page.route('**/api/queue?**', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { items: [item()], matched: 1, counts: {} } }) });
      });
      await page.route('**/api/queue/q_bulk_pub', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: item() }) });
      });
      await page.route('**/api/targets', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [{ host: 'test-a.example', hasCookie: true }] }) });
      });
      await page.route('**/api/sites', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { sites: [] } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#queue'; });
      await page.waitForTimeout(900);
      await page.locator('.q-item').first().click();
      await page.waitForTimeout(450);
      need((await page.locator('.qd-title-row .badge').innerText()).indexOf('已通过') >= 0, '初始状态不对');
      await page.click('#q-bulkpublish');
      await page.waitForTimeout(250);
      await page.click('#confirm-yes');
      await page.waitForTimeout(800);
      need((await page.locator('.qd-title-row .badge').innerText()).indexOf('已发布') >= 0, '批量发布后详情没刷新：' + (await page.locator('.qd-title-row .badge').innerText()));
      await page.close();
    });

    await check('批量批准后当前详情同步为已通过', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let approved = false;
      const item = function () { return { id: 'q_bulk_ok', title: 'Bulk Approve Row', status: approved ? 'approved' : 'pending', stage: 'draft', targetSite: 'test-a.example', targets: ['test-a.example'] }; };
      await page.route('**/api/queue/bulk', async function (route) {
        approved = true;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { changed: 1, status: 'approved' } }) });
      });
      await page.route('**/api/queue?**', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { items: [item()], matched: 1, counts: {} } }) });
      });
      await page.route('**/api/queue/q_bulk_ok', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: item() }) });
      });
      await page.route('**/api/targets', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [{ host: 'test-a.example', hasCookie: true }] }) });
      });
      await page.route('**/api/sites', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { sites: [] } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#queue'; });
      await page.waitForTimeout(900);
      await page.locator('.q-item').first().click();
      await page.waitForTimeout(450);
      need((await page.locator('.qd-title-row .badge').innerText()).indexOf('待确认') >= 0, '初始状态不对');
      await page.click('#q-bulkapprove');
      await page.waitForTimeout(800);
      need((await page.locator('.qd-title-row .badge').innerText()).indexOf('已通过') >= 0, '批量批准后详情没刷新：' + (await page.locator('.qd-title-row .badge').innerText()));
      await page.close();
    });

    await check('批量发布混合结果提示成功/跳过和首条错误', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.route('**/api/queue/bulk', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
          ok: true, data: { changed: 2, skipped: 3, errors: [{ id: 'q_x', code: 'REVIEW_HOLD', message: '终审未通过：简介' }] }
        }) });
      });
      await page.route('**/api/queue?**', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { items: [], matched: 0, counts: {} } }) });
      });
      await page.route('**/api/targets', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [] }) });
      });
      await page.route('**/api/sites', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { sites: [] } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#queue'; });
      await page.waitForTimeout(900);
      await page.click('#q-bulkpublish');
      await page.waitForTimeout(250);
      await page.click('#confirm-yes');
      await page.waitForTimeout(700);
      const t = await page.locator('#toast').innerText();
      need(t.indexOf('已发布 2 条') >= 0 && t.indexOf('跳过 3 条') >= 0, '成功/跳过提示不对：' + t);
      need(t.indexOf('终审未通过：简介') >= 0, '没带首条错误：' + t);
      need(!(await page.locator('#q-bulkpublish').isDisabled()), '批量发布按钮没恢复');
      await page.close();
    });

    await check('失败队列重放后详情自动回待确认', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let replayed = false;
      const item = function () { return { id: 'q_fail_replay', title: 'Replay Failure Row', status: replayed ? 'pending' : 'failed', stage: replayed ? 'prepared' : 'failed', stageLastError: replayed ? '' : '回查未找到', targetSite: 'test-a.example', targets: ['test-a.example'] }; };
      await page.route('**/api/failures?**', async function (route) {
        const items = replayed ? [] : [{ id: 'q_fail_replay', title: 'Replay Failure Row', stage: 'failed', failures: [{ stage: 'previewed', code: 'VERIFY_FAILED', attempts: 1 }], dead: false }];
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { total: items.length, items: items, counts: {}, byStage: {}, retryMax: 2 } }) });
      });
      await page.route('**/api/failures/q_fail_replay/replay', async function (route) {
        replayed = true;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, id: 'q_fail_replay', status: 'pending', stage: 'prepared' }) });
      });
      await page.route('**/api/queue/q_fail_replay', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: item() }) });
      });
      await page.route('**/api/targets', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [{ host: 'test-a.example', hasCookie: true }] }) });
      });
      await page.route('**/api/sites', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { sites: [] } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#queue'; });
      await page.waitForTimeout(800);
      await page.locator('#queue-tabs button').filter({ hasText: '失败' }).click();
      await page.waitForTimeout(600);
      await page.locator('.qf-row').first().click();
      await page.waitForTimeout(500);
      need((await page.locator('.qd-title-row').innerText()).indexOf('Replay Failure Row') >= 0, '失败详情没打开');
      await page.locator('.qf-replay').first().click();
      await page.waitForTimeout(900);
      need(replayed === true, '没发 replay');
      need((await page.locator('.qd-title-row').innerText()).indexOf('Replay Failure Row') >= 0, '重放后详情丢了');
      const badge = await page.locator('.qd-title-row .badge').innerText();
      need(badge.indexOf('待确认') >= 0, '重放后详情状态没刷新：' + badge);
      await page.close();
    });

    await check('多目标回查展示不串站，缺 host 不借用旧结果', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const items = {
        q_verify_a: { id: 'q_verify_a', title: 'Verify A', status: 'pending', stage: 'draft', targetSite: 'a.example', targets: ['a.example', 'b.example'],
          targetUpload: { host: 'a.example', message: '已提交' },
          targetVerifyByHost: { 'a.example': { found: false }, 'b.example': { found: true } },
          targetVerify: { found: true } },
        q_verify_b: { id: 'q_verify_b', title: 'Verify B', status: 'pending', stage: 'draft', targetSite: 'a.example', targets: ['a.example', 'b.example'],
          targetUpload: { message: '已提交' },
          targetVerify: { found: true } }
      };
      await page.route('**/api/queue?**', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { items: [items.q_verify_a, items.q_verify_b], matched: 2, counts: {} } }) });
      });
      await page.route(/\/api\/queue\/(q_verify_[ab])$/, async function (route) {
        const id = route.request().url().split('/').pop();
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: items[id] }) });
      });
      await page.route('**/api/targets', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [{ host: 'a.example', hasCookie: true }, { host: 'b.example', hasCookie: true }] }) });
      });
      await page.route('**/api/sites', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { sites: [] } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#queue'; });
      await page.waitForTimeout(900);
      await page.locator('.q-item').filter({ hasText: 'Verify A' }).click();
      await page.waitForTimeout(450);
      const aText = await page.locator('.qd-status').first().innerText();
      need(aText.indexOf('回查：未找到') >= 0, 'A 站回查没按 byHost 显示：' + aText);
      need(aText.indexOf('回查：已找到') < 0, 'A 站借用了 B 站结果：' + aText);
      await page.locator('.q-item').filter({ hasText: 'Verify B' }).click();
      await page.waitForTimeout(450);
      const bText = await page.locator('.qd-status').first().innerText();
      need(bText.indexOf('回查：') < 0, '缺 host 的多目标借用了旧回查：' + bText);
      await page.close();
    });

    await check('驳回条目可点重新送审回待确认', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let status = 'rejected';
      let retried = 0;
      const item = function () { return { id: 'q_rej', title: 'Rejected Row 2020', status: status, stage: 'draft', targetSite: 'test-a.example', targets: ['test-a.example'] }; };
      await page.route('**/api/queue?**', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { items: [item()], matched: 1, counts: {} } }) });
      });
      await page.route('**/api/queue/q_rej', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: item() }) });
      });
      await page.route('**/api/queue/q_rej/action', async function (route) {
        const body = JSON.parse(route.request().postData() || '{}');
        if (body.action === 'retry') { retried++; status = 'pending'; }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: item() }) });
      });
      await page.route('**/api/targets', async function (route) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [{ host: 'test-a.example', hasCookie: true }] }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#queue'; });
      await page.waitForTimeout(900);
      await page.locator('.q-item').first().click();
      await page.waitForTimeout(500);
      const retryBtn = page.locator('.qd-actions button').filter({ hasText: '重新送审' });
      need((await retryBtn.count()) === 1, '驳回条目没有重新送审按钮');
      need((await page.locator('.qd-actions button').filter({ hasText: '驳回' }).count()) === 0, '驳回状态仍显示驳回按钮');
      await retryBtn.click();
      await page.waitForTimeout(700);
      need(retried === 1, '没发 retry：' + retried);
      need((await page.locator('.qd-actions button').filter({ hasText: '重新送审' }).count()) === 0, '送回待审后按钮没消失');
      await page.close();
    });

    await check('队列按全局预设多目标提交', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      const uploads = [];
      const detail = {
        id: 'q_0001', title: 'Target Switch 2024', status: 'pending', stage: 'draft',
        targetSite: 'test-a.example', targets: ['test-a.example', 'test-b.example'],
        sourceState: { ok: true, complete: true }
      };
      await page.route('**/api/**', async function (route) {
        const u = new URL(route.request().url());
        const p = u.pathname;
        if (p === '/api/targets') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: [{ host: 'test-a.example', hasCookie: true }, { host: 'test-b.example', hasCookie: true }] }) });
        if (p === '/api/config') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { user: { testTargets: [], publishTargets: ['test-a.example', 'test-b.example'] } } }) });
        if (p === '/api/queue/q_0001') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: detail }) });
        if (p === '/api/queue/q_0001/publish-preview') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { ready: true } }) });
        if (p === '/api/queue/q_0001/action' || p === '/api/queue/q_0001/prepare') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { prepared: {} } }) });
        if (p === '/api/queue/q_0001/targets/upload') {
          uploads.push({ url: route.request().url(), body: route.request().postData() || '' });
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { allOk: true, targets: [] } }) });
        }
        return route.continue();
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#queue'; });
      await page.waitForTimeout(600);
      await page.locator('.q-item').filter({ hasText: 'Target Switch 2024' }).click();
      await page.waitForTimeout(400);
      need((await page.locator('.qd-target-static').innerText()).indexOf('test-a.example') >= 0, '预设目标站没显示');
      need(await page.locator('.qd-field select').filter({ hasText: 'test-a.example' }).count() === 0, '队列页不该再有逐条目标站下拉');
      await page.locator('button').filter({ hasText: '发布到目标站' }).click();
      await page.waitForTimeout(300);
      need(await page.locator('#confirm-yes').count() === 1, '提交确认框没出现');
      await page.click('#confirm-yes');
      await page.waitForTimeout(700);
      need(uploads.length === 1, '没有发出一次多目标上传：' + uploads.length);
      need(uploads[0].url.indexOf('/api/queue/q_0001/targets/upload') >= 0, '没走多目标接口：' + uploads[0].url);
      need(/test-a\.example/.test(uploads[0].body) && /test-b\.example/.test(uploads[0].body), '请求没带两个目标：' + uploads[0].body);
      await page.close();
    });

    await check('下载轮询切条目后不覆盖新条目', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let pollStarted = null;
      const started = new Promise(function (resolve) { pollStarted = resolve; });
      let downloadCount = 0;
      await page.route('**/api/queue/q_0002/action', async function (route) {
        const body = JSON.parse(route.request().postData() || '{}');
        if (body.action !== 'download') return route.continue();
        downloadCount++;
        if (downloadCount === 1) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { message: '已加入 qB', progress: 0.2, hash: 'p' } }) });
        pollStarted();
        await new Promise(function (r) { setTimeout(r, 1200); });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { complete: true, progress: 1, hash: 'p' } }) });
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#queue'; });
      await page.waitForTimeout(600);
      await page.locator('.q-item').filter({ hasText: 'Progress Poll 2024' }).click();
      await page.waitForTimeout(400);
      await page.locator('button').filter({ hasText: '下载种子' }).click();
      await Promise.race([started, new Promise(function (_, reject) { setTimeout(function () { reject(new Error('轮询没启动')); }, 10000); })]);
      await page.locator('.q-item').filter({ hasText: 'Switch Target B 2024' }).click();
      await page.waitForTimeout(1600);
      need(await page.locator('.qd-download').count() === 0, '旧轮询把进度写到新条目：' + (await page.locator('.qd-download').innerText().catch(function () { return ''; })));
      await page.close();
    });

    await check('队列列表慢响应不覆盖新页签', async function () {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      let firstStarted = null;
      const started = new Promise(function (resolve) { firstStarted = resolve; });
      await page.route('**/api/**', async function (route) {
        const u = new URL(route.request().url());
        if (u.pathname !== '/api/queue' || route.request().method() !== 'GET') return route.continue();
        const status = u.searchParams.get('status') || '';
        if (!status) {
          firstStarted();
          await new Promise(function (r) { setTimeout(r, 900); });
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { items: [{ id: 'race-pending', title: 'Race Pending', status: 'pending' }], matched: 1, counts: {} } }) });
        }
        if (status.indexOf('approved') >= 0) {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { items: [{ id: 'race-approved', title: 'Race Approved', status: 'approved' }], matched: 1, counts: {} } }) });
        }
        return route.continue();
      });
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate(async function () {
        await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', pass: 'demo-pass' }) });
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.evaluate(function () { location.hash = '#queue'; });
      await Promise.race([started, new Promise(function (_, reject) { setTimeout(function () { reject(new Error('列表请求没启动')); }, 5000); })]);
      await page.locator('#queue-tabs button').filter({ hasText: '已通过' }).click();
      await page.waitForTimeout(1300);
      const text = await page.locator('.queue-items').innerText();
      need(text.indexOf('Race Approved') >= 0, '新页签没显示：' + text);
      need(text.indexOf('Race Pending') < 0, '旧响应覆盖了新页签：' + text);
      await page.close();
    });
};
