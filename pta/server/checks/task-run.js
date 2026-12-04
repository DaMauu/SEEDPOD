/* RunTask：父任务创建 CrawlTask，再生成 PublishTask；失败要落父任务。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDB } = require('../src/infra/db');
const { CreateTaskStore } = require('../src/features/tasks/task-store');
const { RunAutoTask } = require('../src/features/tasks/run-task');
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-runtask-'));
const db = openDB(path.join(DATA, 'seedpod.db'));
const ctx = { db: db, allowReal: function () { return true; }, crawl: { crawlOnce: async function () { return { rows: 3, added: 1 }; } },
  all: function (sql) { return db.prepare(sql).all.apply(db.prepare(sql), Array.prototype.slice.call(arguments, 1)); },
  jparse: function (s) { try { return JSON.parse(s || '{}'); } catch (e) { return {}; } } };
db.prepare('INSERT INTO queue(id,status,title,data,created_at,updated_at) VALUES(?,?,?,?,?,?)').run('q_ok', 'pending', 'Movie', JSON.stringify({ title: 'Movie', targetSite: 'test.example', review: { ok: true, missing: [] } }), new Date().toISOString(), new Date().toISOString());
(async function () {
  const r = await RunAutoTask(ctx, { siteHost: 'source.example', limit: 5 });
  check('RunTask 创建 CrawlTask 和 PublishTask', function () {
    need(r.ok && r.run.state === 'waiting', '运行状态不对：' + JSON.stringify(r.run));
    const store = CreateTaskStore(db);
    const kids = store.children(r.run.id);
    need(kids.some(function (t) { return t.type === 'crawl'; }), '没有 CrawlTask 子任务');
    need(kids.some(function (t) { return t.type === 'publish' && t.queueId === 'q_ok'; }), '没有 PublishTask 子任务');
    need(kids.some(function (t) { return t.type === 'publish' && t.queueId === 'q_ok' && t.state !== 'created'; }), 'PublishTask 没启动');
    need(store.events(r.run.id).length >= 2, 'RunTask 事件不足');
  });
  for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
  const failed = results.filter(function (r) { return !r[0]; }).length;
  db.close(); fs.rmSync(DATA, { recursive: true, force: true });
  console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
  process.exit(failed ? 1 : 0);
})();
