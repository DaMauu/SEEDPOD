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
const ctx = { db: db, publisher: { ensureSource: async function () { return { ok: true, seedingTime: 7200, ratio: 2, uploaded: 100, downloaded: 50, state: 'uploading' }; } } };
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
  });
  check('统计写入任务', function () {
    const hr = store.get(withRule.id).data.hr;
    need(hr.stats && hr.stats.ratio === 2 && hr.stats.seedingTime === 7200, '统计没写：' + JSON.stringify(hr));
  });
  for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
  const failed = results.filter(function (r) { return !r[0]; }).length;
  db.close(); fs.rmSync(DATA, { recursive: true, force: true });
  console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
  process.exit(failed ? 1 : 0);
})();
