/* 任务表：三类任务、父子关系、状态流转、事件记录、重启后仍可读。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDB } = require('../src/infra/db');
const { CreateTaskStore } = require('../src/features/tasks/task-store');
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-tasks-'));
let db = openDB(path.join(DATA, 'seedpod.db'));
let store = CreateTaskStore(db);
let run, crawl, pub;
check('创建 Run / Crawl / Publish 任务和父子关系', function () {
  run = store.create({ type: 'run', data: { label: '原盘演练' } });
  crawl = store.create({ type: 'crawl', parentId: run.id, data: { site: 'source.example' } });
  pub = store.create({ type: 'publish', parentId: run.id, queueId: 'q_0001', data: { targetHost: 'test.example' } });
  need(run.state === 'created' && crawl.parentId === run.id && pub.queueId === 'q_0001', '创建结果不对');
  need(store.children(run.id).length === 2, '子任务数量不对');
});
check('合法状态流转并记录事件', function () {
  store.updateState(run.id, 'running');
  store.updateState(run.id, 'waiting');
  store.updateState(run.id, 'running');
  store.updateState(crawl.id, 'running');
  store.updateState(crawl.id, 'ingested');
  store.updateState(crawl.id, 'filtered');
  store.updateState(crawl.id, 'done');
  const seq = ['precheck', 'preparing_package', 'package_ready', 'evaluate_download', 'deferred', 'evaluate_download', 'downloading', 'source_ready', 'publish_recheck', 'uploading', 'verifying', 'hr', 'done'];
  for (const s of seq) store.updateState(pub.id, s);
  store.updateState(run.id, 'done');
  need(store.get(pub.id).state === 'done', '发布任务没到 done');
  const ev = store.events(pub.id);
  need(ev.length >= seq.length + 1, '事件数不对：' + ev.length);
  need(ev[ev.length - 1].to === 'done', '最后事件不是 done');
});
check('非法流转被拒绝', function () {
  let err = '';
  try { store.updateState(run.id, 'running'); } catch (e) { err = e.message; }
  need(/不允许/.test(err), 'done 任务仍可流转：' + err);
  let err2 = '';
  try { store.updateState(crawl.id, 'running'); } catch (e) { err2 = e.message; }
  need(/不允许/.test(err2), 'done 爬取任务仍可流转：' + err2);
});
check('重启后任务和事件仍在', function () {
  db.close();
  db = openDB(path.join(DATA, 'seedpod.db'));
  const again = CreateTaskStore(db).get(pub.id);
  need(again && again.state === 'done', '重启后读不到任务');
  need(CreateTaskStore(db).events(pub.id).length > 0, '重启后事件丢了');
});
for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
try { db.close(); } catch (e) {}
fs.rmSync(DATA, { recursive: true, force: true });
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
