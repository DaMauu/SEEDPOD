/* 调度器检查：开关、间隔校验、送审复用、发布失败记录。 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const PORT = Number(process.env.PTA_CHECK_PORT || 8094);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-sch-'));
const BASE = 'http://127.0.0.1:' + PORT;
const USER = 'check';
const PASS = 'check-pass';
const results = [];
let cookie = '';

function check(name, fn) {
  return Promise.resolve().then(fn)
    .then(() => results.push([true, name, '']))
    .catch(e => results.push([false, name, e && e.message ? e.message.split('\n')[0] : String(e)]));
}
function need(cond, msg) { if (!cond) throw new Error(msg); }
function fetchA(url, opts) {
  const o = Object.assign({}, opts || {});
  o.headers = Object.assign({}, (opts && opts.headers) || {});
  if (cookie) o.headers.cookie = cookie;
  return fetch(url, o);
}
async function waitUp() {
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return; } catch (e) { /* 忽略：失败不影响主流程 */ }
    await new Promise(r => setTimeout(r, 120));
  }
  throw new Error('临时后端没起来');
}

async function main() {
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'src', 'main.js')], {
    cwd: path.join(ROOT, '..'),
    env: Object.assign({}, process.env, {
      PTA_PORT: String(PORT), PTA_DATA: DATA, PTA_WEB: path.join(ROOT, 'web', 'dist'),
      PTA_USER: USER, PTA_PASS: PASS, PTA_ALLOW_REAL: '1'
    }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  try { await waitUp(); } catch (e) {
    console.error(e.message + '\n' + out);
    child.kill(); process.exit(2);
  }

  const login = await fetch(BASE + '/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ user: USER, pass: PASS })
  });
  cookie = (login.headers.get('set-cookie') || '').split(';')[0];

  await check('默认关闭，间隔 60', async () => {
    const j = await (await fetchA(BASE + '/api/scheduler')).json();
    need(j.ok && j.data.on === false, '默认不是关闭：' + JSON.stringify(j.data));
    need(j.data.everyMinutes === 60, '默认间隔不是 60');
  });

  await check('间隔越界被拦', async () => {
    const r = await fetchA(BASE + '/api/scheduler', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ everyMinutes: 10 })
    });
    need(r.status === 400, '状态码是 ' + r.status);
  });

  await check('可以打开并设 30 分钟', async () => {
    const j = await (await fetchA(BASE + '/api/scheduler', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ on: true, everyMinutes: 30 })
    })).json();
    need(j.ok && j.data.on === true && j.data.everyMinutes === 30, '设置失败：' + JSON.stringify(j));
  });

  await check('手动跑一轮：送审复用、发布失败留记录', async () => {
    await fetchA(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { fetch: [[], [
        { t: '分辨率要求', v: '2160p 及以上' },
        { t: '体积范围', v: '10 GB 起' },
        { t: '必须带中字', on: true }
      ]] }, rx: {} })
    });
    await fetchA(BASE + '/api/catalog', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [
        { site: 'demo-a.example', title: 'Sch A 2020 2160p 中字', res: '2160p', size: '20.00 GB', sizeBytes: 20 * 1024 ** 3 },
        { site: 'demo-a.example', title: 'Sch B 2020 1080p 中字', res: '1080p', size: '20.00 GB', sizeBytes: 20 * 1024 ** 3 },
        { site: 'demo-a.example', title: 'Sch C 2020 2160p 中字 禁转', res: '2160p', size: '20.00 GB', sizeBytes: 20 * 1024 ** 3 }
      ] })
    });
    await fetchA(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Approved No Dl', site: 'demo-a.example', targetSite: 'target.example', downloadUrl: 'http://127.0.0.1:1/t.torrent', status: 'approved' })
    });
    const j = await (await fetchA(BASE + '/api/scheduler/run', { method: 'POST' })).json();
    need(j.ok, '跑失败：' + JSON.stringify(j));
    need(j.data.screen.checked === 3, '送审 checked 不对：' + j.data.screen.checked);
    need(j.data.screen.selected === 1, '送审 selected 不对：' + j.data.screen.selected);
    need(j.data.screen.skipped === 2, '送审 skipped 不对：' + j.data.screen.skipped);
    need(j.data.publish && j.data.publish.failed === 1, '发布失败没记录：' + JSON.stringify(j.data.publish));
    need(j.data.crawl && j.data.crawl.sites === 0, '空库不该有抓取站：' + JSON.stringify(j.data.crawl));
    need(j.data.review && typeof j.data.review.checked === 'number', '终审步骤缺失：' + JSON.stringify(j.data.review));
    const st = await (await fetchA(BASE + '/api/scheduler')).json();
    need(st.data.lastRunAt > 0, 'lastRunAt 没写');
    need(st.data.lastResult && st.data.lastResult.publish.failed === 1, 'lastResult 没保存');
  });

  await check('终审：缺简介不自动放行', async () => {
    await fetchA(BASE + '/api/flow', {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sets: { pub: [[{ t: '必须有简介', on: true }]] }, rx: {} })
    });
    const add = await (await fetchA(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Review No Intro 2024 1080p', site: 'demo-a.example', targetSite: 'target.example', status: 'pending' })
    })).json();
    need(add.ok, '建待审条目失败');
    const run = await (await fetchA(BASE + '/api/scheduler/run', { method: 'POST' })).json();
    need(run.ok && run.data.review, '终审没跑');
    need(run.data.review.hold >= 1, '缺简介应转人工：' + JSON.stringify(run.data.review));
    const cur = await (await fetchA(BASE + '/api/queue/' + add.data.id)).json();
    need(cur.data.review && cur.data.review.ok === false, '条目没记终审结果');
    need((cur.data.review.missing || []).indexOf('简介') >= 0, '没标缺简介：' + JSON.stringify(cur.data.review));
    need(cur.data.status === 'pending', '缺简介不该自动通过：' + cur.data.status);
  });

  await check('任务引擎：发布阶段能创建 RunTask，不报 now 未定义', async () => {
    /* 直接改临时库配置，避免给任务引擎单开 HTTP 写入口 */
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(DATA, 'seedpod.db'));
    const row = db.prepare("SELECT v FROM meta WHERE k = 'config'").get();
    const cfg = JSON.parse(row ? row.v : 'null') || {};
    cfg.taskEngine = true; cfg.realPublish = true; cfg.testOnly = true; cfg.targetHost = 'test.example';
    db.prepare("INSERT INTO meta(k,v) VALUES('config',?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(JSON.stringify(cfg));
    /* 清掉前面用例留下的 pending/approved，避免 limit 1 先选到无 review 的旧条目 */
    db.exec("DELETE FROM queue WHERE status IN ('pending','approved')");
    db.close();
    await fetchA(BASE + '/api/queue', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Task Engine 2024 1080p', site: 'demo-a.example', targetSite: 'test.example',
        status: 'approved', review: { ok: true, missing: [] }, prepared: { targets: [] } })
    });
    const j = await (await fetchA(BASE + '/api/scheduler/run', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ steps: ['publish'] })
    })).json();
    need(j.ok, '跑失败：' + JSON.stringify(j));
    need(j.data.publish && j.data.publish.skipped === 'task-engine', '没走任务引擎：' + JSON.stringify(j.data.publish));
    need(Number(j.data.publish.created) >= 1, '没创建 RunTask/PublishTask：' + JSON.stringify(j.data.publish));
    need(!(j.data.errors || []).some(function (e) { return /now is not defined/.test(String(e.message || '')); }), '仍报 now 未定义：' + JSON.stringify(j.data.errors));
  });

  await check('任务引擎每轮创建不超过 concurrency/publishLimit', async () => {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(DATA, 'seedpod.db'));
    const row = db.prepare("SELECT v FROM meta WHERE k = 'config'").get();
    const cfg = JSON.parse(row ? row.v : 'null') || {};
    cfg.taskEngine = true; cfg.realPublish = true; cfg.testOnly = true; cfg.targetHost = 'test.example'; cfg.concurrency = 1;
    db.prepare("INSERT INTO meta(k,v) VALUES('config',?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(JSON.stringify(cfg));
    db.close();
    for (const title of ['Conc A 2024 1080p', 'Conc B 2024 1080p']) {
      await fetchA(BASE + '/api/queue', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: title, site: 'demo-a.example', targetSite: 'test.example',
          status: 'approved', review: { ok: true, missing: [] }, prepared: { targets: [] } })
      });
    }
    const j = await (await fetchA(BASE + '/api/scheduler/run', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ steps: ['publish'] })
    })).json();
    need(j.ok, '跑失败：' + JSON.stringify(j));
    const p = j.data.publish || {};
    need(p.skipped === 'task-engine' && p.concurrency === 1, '并发配置没读到：' + JSON.stringify(p));
    need(Number(p.created) <= 1 && Number(p.limit) <= 1, '一轮创建超过并发：' + JSON.stringify(p));
  });

  await check('可以暂停', async () => {
    const j = await (await fetchA(BASE + '/api/scheduler', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ on: false })
    })).json();
    need(j.ok && j.data.on === false, '暂停失败：' + JSON.stringify(j));
  });

  child.kill();
  const pass = results.filter(r => r[0]).length;
  results.forEach(r => console.log((r[0] ? 'PASS  ' : 'FAIL  ') + r[1] + (r[2] ? '  → ' + r[2] : '')));
  console.log('\n' + pass + '/' + results.length + ' 通过');
  fs.rmSync(DATA, { recursive: true, force: true });
  process.exit(pass === results.length ? 0 : 1);
}

main().catch(e => { console.error('检查脚本自身出错：' + e.message); process.exit(1); });
