/* 任务操作与 RunTask 收尾：暂停/继续/取消/重试，子任务结束后父任务自动收尾。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDB } = require('../src/infra/db');
const { CreateTaskStore } = require('../src/features/tasks/task-store');
const { StartRunWatcher } = require('../src/features/tasks/run-watcher');
const actions = require('../src/features/tasks/task-actions');
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-actions-'));
const db = openDB(path.join(DATA, 'seedpod.db'));
const store = CreateTaskStore(db);
const ctx = { db: db };
const run = store.create({ type: 'run' });
store.updateState(run.id, 'running'); store.updateState(run.id, 'waiting');
const p1 = store.create({ type: 'publish', parentId: run.id, queueId: 'q1' });
const p2 = store.create({ type: 'publish', parentId: run.id, queueId: 'q2' });
['precheck', 'preparing_package', 'package_ready', 'evaluate_download', 'downloading', 'source_ready', 'publish_recheck', 'uploading', 'verifying', 'done'].forEach(function (s) { store.updateState(p1.id, s); });
['precheck', 'preparing_package', 'package_ready', 'evaluate_download', 'downloading', 'source_ready', 'publish_recheck', 'uploading', 'verifying', 'done'].forEach(function (s) { store.updateState(p2.id, s); });
(async function () {
  const w = StartRunWatcher(ctx, { intervalMs: 1000 });
  const tick = await w.tick();
  check('子任务全完成后 RunTask 自动 done', function () {
    need(tick.done.indexOf(run.id) >= 0, '没收尾：' + JSON.stringify(tick));
    need(store.get(run.id).state === 'done', '父任务不是 done');
  });
  const p3 = store.create({ type: 'publish', queueId: 'q3' });
  store.updateState(p3.id, 'precheck'); store.updateState(p3.id, 'preparing_package'); store.updateState(p3.id, 'package_ready'); store.updateState(p3.id, 'evaluate_download'); store.updateState(p3.id, 'downloading');
  check('暂停/继续', function () {
    const a = actions.PauseTask(ctx, p3.id); need(a.ok && a.task.state === 'paused', '暂停失败');
    const b = actions.ResumeTask(ctx, p3.id); need(b.ok && b.task.state === 'downloading', '继续失败');
  });
  check('取消', function () {
    const a = actions.CancelTask(ctx, p3.id); need(a.ok && a.task.state === 'cancelled', '取消失败');
  });
  check('失败重试', function () {
    const p4 = store.create({ type: 'publish', queueId: 'q4' });
    store.updateState(p4.id, 'precheck'); store.updateState(p4.id, 'failed');
    const a = actions.RetryTask(ctx, p4.id); need(a.ok && a.task.state === 'precheck', '重试失败');
  });
  for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
  const failed = results.filter(function (r) { return !r[0]; }).length;
  db.close(); fs.rmSync(DATA, { recursive: true, force: true });
  console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
  process.exit(failed ? 1 : 0);
})();
