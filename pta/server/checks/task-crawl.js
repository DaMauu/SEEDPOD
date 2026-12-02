/* CrawlTask：包住现有抓取服务，成功/失败都落任务状态和事件。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDB } = require('../src/infra/db');
const { CreateTaskStore } = require('../src/features/tasks/task-store');
const { RunCrawlTask } = require('../src/features/tasks/crawl-task');
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-crawltask-'));
const db = openDB(path.join(DATA, 'seedpod.db'));
function ctxWith(fn) { return { db: db, allowReal: function () { return true; }, crawl: { crawlOnce: fn } }; }
(async function () {
  let okRun;
  try {
    const r = await RunCrawlTask(ctxWith(async function () { return { rows: 10, added: 2, updated: 1 }; }), { siteHost: 'source.example', page: 2, limit: 10 });
    okRun = r;
    check('抓取成功写 ingested/filtered/done', function () {
      need(r.ok && r.task.state === 'done', '状态不对：' + JSON.stringify(r));
      const ev = CreateTaskStore(db).events(r.task.id);
      need(ev.some(function (x) { return x.to === 'running'; }) && ev[ev.length - 1].to === 'done', '事件不对');
    });
  } catch (e) { check('抓取成功写 ingested/filtered/done', function () { throw e; }); }
  await (async function () {
    const r = await RunCrawlTask(ctxWith(async function () { return { err: { code: 'LOGIN_REQUIRED', message: 'cookie 失效' } }; }), { siteHost: 'bad.example' });
    check('抓取失败写 failed 和原因', function () {
      need(!r.ok && r.task.state === 'failed', '失败状态不对：' + JSON.stringify(r));
      need(r.task.data && r.task.data.result && r.task.data.result.err.code === 'LOGIN_REQUIRED', '失败原因没落库');
    });
  })();
  for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
  const failed = results.filter(function (r) { return !r[0]; }).length;
  db.close(); fs.rmSync(DATA, { recursive: true, force: true });
  console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
  process.exit(failed ? 1 : 0);
})();
