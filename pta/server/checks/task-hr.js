/* HR 监视器：有明确规则且达标才 done；没规则保持 hr，不猜。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDB } = require('../src/infra/db');
const { CreateTaskStore } = require('../src/features/tasks/task-store');
const { StartHrWatcher } = require('../src/features/tasks/hr-watcher');
const { parseHrRule } = require('../src/infra/adapters/details');
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-hr-'));
const db = openDB(path.join(DATA, 'seedpod.db'));
const store = CreateTaskStore(db);
/* 模拟 qB 统计：1 小时只是测试假设，生产规则仍由源站详情解析。 */
let stats = { seedingTime: 7200, ratio: 2, uploaded: 100, downloaded: 50, state: 'uploading' };
const notices = [];
const ctx = { db: db, publisher: { ensureSource: async function () { return Object.assign({ ok: true }, stats); } },
  notify: { send: async function (event, text) { notices.push({ event: event, text: text }); return { ok: true }; } } };
function mk() {
  const t = store.create({ type: 'publish', queueId: 'q_hr', data: { title: 'HR Movie' } });
  ['precheck', 'preparing_package', 'package_ready', 'evaluate_download', 'downloading', 'source_ready', 'publish_recheck', 'uploading', 'verifying', 'hr'].forEach(function (s) { store.updateState(t.id, s); });
  return t;
}
(async function () {
  check('HR 详情解析做种时长/分享率，避开 HR-HDTV', function () {
    const r = parseHrRule('<a class="details-tag">HR</a><div>HR 考核：做种 24 小时，分享率 1.0</div>', 'HR');
    need(r.required === true && r.minHours === 24 && r.minRatio === 1, 'HR 规则不对：' + JSON.stringify(r));
    const no = parseHrRule('<span>HR-HDTV</span><div>做种 24 小时，分享率 1.0</div>', '');
    need(no.required === false, 'HR-HDTV 被当成 HR：' + JSON.stringify(no));
    const titleOnly = parseHrRule('<h1>HR 2024 1080p Blu-ray</h1>', '');
    need(titleOnly.required === false, '标题里的 HR 被当成 HR 规则：' + JSON.stringify(titleOnly));
  });
  check('HR 1 小时边界：3599 秒不达标，3600 秒达标', function () {
    const { Evaluate } = require('../src/features/tasks/hr-policy');
    const rule = { minHours: 1, minRatio: 1 };
    const before = Evaluate({ seedingTime: 3599, ratio: 1 }, rule);
    const at = Evaluate({ seedingTime: 3600, ratio: 1 }, rule);
    need(before.ok === false && before.reason === 'HOURS_NOT_MET', '3599 秒不该达标：' + JSON.stringify(before));
    need(at.ok === true && at.reason === 'HR_MET', '3600 秒该达标：' + JSON.stringify(at));
  });

  const withRule = mk();
  store.updateData(withRule.id, { hr: { minHours: 1, minRatio: 1.5 } });
  const noRule = mk();
  const w = StartHrWatcher(ctx, { intervalMs: 1000 });
  const tick = await w.tick();
  check('有规则且达标 → done', function () {
    need(tick.done.indexOf(withRule.id) >= 0, '没完成：' + JSON.stringify(tick));
    need(store.get(withRule.id).state === 'done', '状态不是 done');
  });
  check('没规则保持 hr，不自动完成', function () {
    need(tick.waiting.indexOf(noRule.id) >= 0, '没保持等待：' + JSON.stringify(tick));
    need(store.get(noRule.id).state === 'hr', '状态不是 hr');
    need(store.get(noRule.id).data.hr.check.unknown === true, '没标未知');
    need(notices.some(function (n) { return n.event === 'task.failed' && /HR 规则未解析/.test(n.text); }), 'HR 未解析没通知：' + JSON.stringify(notices));
  });
  check('统计写入任务', function () {
    const hr = store.get(withRule.id).data.hr;
    need(hr.stats && hr.stats.ratio === 2 && hr.stats.seedingTime === 7200, '统计没写：' + JSON.stringify(hr));
  });

  /* 模拟 1 小时 HR：只看任务规则和 qB 统计，不下载真实 HR 种 */
  const sim = mk();
  store.updateData(sim.id, { hr: { minHours: 1, minRatio: 1 } });
  stats = { seedingTime: 1800, ratio: 0.5, uploaded: 10, downloaded: 20, state: 'uploading' };
  const t30 = await w.tick();
  check('HR 1 小时：30 分钟不完成', function () {
    need(t30.waiting.indexOf(sim.id) >= 0 && t30.done.indexOf(sim.id) < 0, '30 分钟不该完成：' + JSON.stringify(t30));
    need(store.get(sim.id).state === 'hr', '30 分钟状态不是 hr');
    const hr = store.get(sim.id).data.hr;
    need(hr.check && hr.check.reason === 'HOURS_NOT_MET', '30 分钟原因不对：' + JSON.stringify(hr.check));
    need(hr.stats && hr.stats.seedingTime === 1800, '30 分钟统计不对：' + JSON.stringify(hr.stats));
  });
  stats = { seedingTime: 3600, ratio: 1, uploaded: 20, downloaded: 20, state: 'uploading' };
  const t60 = await w.tick();
  check('HR 1 小时：60 分钟完成', function () {
    need(t60.done.indexOf(sim.id) >= 0, '60 分钟该完成：' + JSON.stringify(t60));
    need(store.get(sim.id).state === 'done', '60 分钟状态不是 done');
    const hr = store.get(sim.id).data.hr;
    need(hr.check && hr.check.reason === 'HR_MET', '60 分钟原因不对：' + JSON.stringify(hr.check));
    need(hr.stats && hr.stats.seedingTime === 3600, '60 分钟统计不对：' + JSON.stringify(hr.stats));
  });
  for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
  const failed = results.filter(function (r) { return !r[0]; }).length;
  db.close(); fs.rmSync(DATA, { recursive: true, force: true });
  console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
  process.exit(failed ? 1 : 0);
})();
