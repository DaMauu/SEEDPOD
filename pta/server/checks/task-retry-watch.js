/* 自动重试集成检查：failed 任务到期后真的重新 precheck → source_ready → done。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDB } = require('../src/infra/db');
const { CreateTaskStore } = require('../src/features/tasks/task-store');
const { StartRetryWatcher } = require('../src/features/tasks/retry-watcher');
const results = [];
function check(name, fn) { return Promise.resolve().then(fn).then(() => results.push([true, name, ''])).catch(e => results.push([false, name, e && e.message ? e.message : String(e)])); }
function need(c, m) { if (!c) throw new Error(m); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-retry-'));
const db = openDB(path.join(DATA, 'seedpod.db'));
const store = CreateTaskStore(db);
const one = (sql, ...a) => db.prepare(sql).get(...a);
const all = (sql, ...a) => db.prepare(sql).all(...a);
const jparse = (s) => { try { return JSON.parse(s); } catch (e) { return {}; } };
let uploads = 0;
const ctx = {
  db: db, DATA_DIR: DATA, one: one, all: all, jparse: jparse,
  publisher: { ensureSource: async function () { return { ok: true, complete: true, progress: 1, seedingTime: 7200, ratio: 2 }; } },
  targetService: { uploadMany: async function () { uploads++; return { ok: true, data: { allOk: true, targets: [{ host: 'test.example', ok: true, data: { hr: null } }] } }; } }
};
function queue(id) {
  const it = { id: id, title: 'Retry Movie 2024', targetSite: 'test.example', seeders: 2,
    review: { ok: true, missing: [] },
    prepared: { targets: [{ host: 'test.example', target: { ready: true, fields: { type: '401' } } }] } };
  db.prepare('INSERT INTO queue(id,status,title,data,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .run(id, 'approved', it.title, JSON.stringify(it), new Date().toISOString(), new Date().toISOString());
}
function failedTask(id, code) {
  const t = store.create({ type: 'publish', queueId: id, targetHost: 'test.example', data: { title: 'Retry Movie 2024' } });
  ['precheck', 'preparing_package', 'package_ready', 'evaluate_download', 'downloading', 'source_ready', 'publish_recheck', 'uploading'].forEach(function (s) { store.updateState(t.id, s); });
  store.updateState(t.id, 'failed', { code: code, message: 'fixture failed' });
  store.updateData(t.id, { retryAt: new Date(Date.now() - 60000).toISOString(), retryAttempts: 0, retryCode: code });
  return t;
}

(async function () {
  try {
    queue('q_retry');
    const t1 = failedTask('q_retry', 'UPLOAD_REJECTED');
    const w = StartRetryWatcher(ctx, { intervalMs: 60000 });
    await check('到期 failed 任务自动重试并完成', async function () {
      const r = await w.tick();
      need(r.retried.indexOf(t1.id) >= 0, '没有重试：' + JSON.stringify(r));
      need(store.get(t1.id).state === 'done', '重试后没到 done：' + store.get(t1.id).state);
      need(uploads === 1, '上传次数不对：' + uploads);
    });

    queue('q_no_retry');
    const t2 = failedTask('q_no_retry', 'RESTRICTED_SOURCE');
    await check('禁转错误不自动重试', async function () {
      const r = await w.tick();
      need(r.skipped.indexOf(t2.id) >= 0, '禁转任务没跳过：' + JSON.stringify(r));
      need(store.get(t2.id).state === 'failed', '禁转任务被重试了');
    });
  } finally {
    try { db.close(); } catch (e) { /* 已关 */ }
    try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
  }
  const pass = results.filter(function (r) { return r[0]; }).length;
  results.forEach(function (r) { console.log((r[0] ? 'PASS  ' : 'FAIL  ') + r[1] + (r[2] ? '  → ' + r[2] : '')); });
  console.log('\n' + pass + '/' + results.length + ' 通过');
  process.exit(pass === results.length ? 0 : 1);
})();
