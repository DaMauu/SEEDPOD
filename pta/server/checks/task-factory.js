/* TaskFactory：只从已终审的队列条目创建发布任务，重复创建要幂等。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDB } = require('../src/infra/db');
const { CreateTaskStore } = require('../src/features/tasks/task-store');
const { CreatePublishTasksFromQueue } = require('../src/features/tasks/task-factory');
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-factory-'));
const db = openDB(path.join(DATA, 'seedpod.db'));
const ctx = {
  db: db,
  all: function (sql) { return db.prepare(sql).all.apply(db.prepare(sql), Array.prototype.slice.call(arguments, 1)); },
  jparse: function (s) { try { return JSON.parse(s || '{}'); } catch (e) { return {}; } }
};
function row(id, status, data) {
  db.prepare('INSERT INTO queue(id,status,title,data,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .run(id, status, data.title || id, JSON.stringify(data), new Date().toISOString(), new Date().toISOString());
}
check('只创建已终审、有目标站的队列条目', function () {
  row('q_ok', 'pending', { title: 'Movie 2024 1080p', targetSite: 'test.example', review: { ok: true, missing: [] } });
  row('q_no_target', 'pending', { title: 'No Target', review: { ok: true, missing: [] } });
  row('q_hold', 'pending', { title: 'Hold', targetSite: 'test.example', review: { ok: false, missing: ['简介'] } });
  const out = CreatePublishTasksFromQueue(ctx, { limit: 10 });
  need(out.created.length === 1, '创建数量不对：' + JSON.stringify(out));
  need(out.reasons.NO_TARGET === 1 && out.reasons.NOT_REVIEWED === 1, '跳过原因不对：' + JSON.stringify(out));
});
check('同一队列 + 目标站重复创建被拒绝', function () {
  const out = CreatePublishTasksFromQueue(ctx, { limit: 10 });
  need(out.created.length === 0 && out.reasons.DUPLICATE_TASK === 1, '幂等失败：' + JSON.stringify(out));
  const tasks = CreateTaskStore(db).list({ type: 'publish', limit: 10 });
  need(tasks.length === 1 && tasks[0].queueId === 'q_ok', '任务记录不对：' + JSON.stringify(tasks));
});
check('终审通过后可以创建，且事件有记录', function () {
  const store = CreateTaskStore(db);
  const t = store.list({ type: 'publish', limit: 1 })[0];
  need(t.state === 'created', '初始状态不对');
  need(store.events(t.id).length === 1 && store.events(t.id)[0].to === 'created', '创建事件缺失');
});
check('failed/needs_review/done 任务阻塞重复创建', function () {
  const store = CreateTaskStore(db);
  const t = store.list({ type: 'publish', limit: 1 })[0];
  store.updateState(t.id, 'precheck');
  store.updateState(t.id, 'failed');
  const out = CreatePublishTasksFromQueue(ctx, { limit: 10 });
  need(out.created.length === 0 && out.reasons.DUPLICATE_TASK === 1, 'failed 任务没阻塞：' + JSON.stringify(out));
});

check('多目标队列只建一个任务，data 带全部 targetHosts', function () {
  row('q_multi', 'pending', { title: 'Multi Target 2024', targetSite: 'a.example', targets: ['b.example'], review: { ok: true, missing: [] },
    prepared: { targets: [{ host: 'a.example', target: { ready: true, fields: { type: '401' } } }, { host: 'b.example', target: { ready: true, fields: { type: '404' } } }] } });
  const out = CreatePublishTasksFromQueue(ctx, { limit: 10 });
  need(out.created.length === 1, '多目标创建数量不对：' + JSON.stringify(out));
  const t = CreateTaskStore(db).list({ type: 'publish', queueId: 'q_multi', limit: 10 })[0];
  need(t && Array.isArray(t.data.targetHosts) && t.data.targetHosts.indexOf('a.example') >= 0 && t.data.targetHosts.indexOf('b.example') >= 0, 'targetHosts 没写全：' + JSON.stringify(t && t.data));
});

check('skipped/cancelled 任务不阻塞重新创建', function () {
  row('q_skip_create', 'pending', { title: 'Skip Again 2024', targetSite: 'test.example', review: { ok: true, missing: [] } });
  const store = CreateTaskStore(db);
  const old = store.create({ type: 'publish', queueId: 'q_skip_create', targetHost: 'test.example' });
  store.updateState(old.id, 'skipped');
  const out = CreatePublishTasksFromQueue(ctx, { limit: 10 });
  need(out.created.length === 1, 'skipped 任务挡住了新任务：' + JSON.stringify(out));
});

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
db.close(); fs.rmSync(DATA, { recursive: true, force: true });
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
