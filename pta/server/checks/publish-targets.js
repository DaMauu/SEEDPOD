/* 自动发布会话：送审生成队列条目时，默认发布目标站列表要写成 targetSite + targets。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDB } = require('../src/infra/db');
const { FilterAndQueueCatalog } = require('../src/features/screen/service');
const { syncPendingTargets } = require('../src/features/settings/target-sync');
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-pubtargets-'));
const db = openDB(path.join(DATA, 'seedpod.db'));
const ctx = {
  db: db, DATA_DIR: DATA,
  one: function (sql) { return db.prepare(sql).get.apply(db.prepare(sql), Array.prototype.slice.call(arguments, 1)); },
  all: function (sql) { return db.prepare(sql).all.apply(db.prepare(sql), Array.prototype.slice.call(arguments, 1)); },
  jparse: function (s) { try { return JSON.parse(s || '{}'); } catch (e) { return {}; } }
};
function putCatalog(id, title) {
  db.prepare('INSERT OR REPLACE INTO catalog(id, site, site_id, infohash, title, status, data, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(id, 'demo-a.example', id, '', title, 'new', JSON.stringify({ title: title, site: 'demo-a.example', res: '1080p', size: '1 GB', sizeBytes: 1073741824, SearchCategoryName: '电影' }), new Date().toISOString(), new Date().toISOString());
}
function putCfg(cfg) {
  db.prepare("INSERT INTO meta(k,v) VALUES('config',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(JSON.stringify(cfg));
}
function queueRows() { return db.prepare('SELECT id, data FROM queue').all().map(function (r) { return { id: r.id, d: JSON.parse(r.data) }; }); }

check('publishTargets 写入 targetSite + targets', function () {
  db.exec('DELETE FROM queue; DELETE FROM catalog');
  putCfg({ publishTargets: ['test-a.example', 'test-b.example'], targetHost: 'old.example' });
  putCatalog('cat_a1', 'Auto Target A 2024 1080p');
  const out = FilterAndQueueCatalog(ctx, { limit: 10 });
  need(out.selected === 1, '没送审：' + JSON.stringify(out));
  const q = queueRows()[0];
  need(q.d.targetSite === 'test-a.example', 'targetSite 不对：' + JSON.stringify(q.d.targetSite));
  need(Array.isArray(q.d.targets) && q.d.targets.length === 2 && q.d.targets.indexOf('test-b.example') >= 0, 'targets 没写全：' + JSON.stringify(q.d.targets));
});

check('publishTargets 空时回退 targetHost', function () {
  db.exec('DELETE FROM queue; DELETE FROM catalog');
  putCfg({ publishTargets: [], targetHost: 'fallback.example' });
  putCatalog('cat_a2', 'Auto Target B 2024 1080p');
  const out = FilterAndQueueCatalog(ctx, { limit: 10 });
  need(out.selected === 1, '没送审：' + JSON.stringify(out));
  const q = queueRows()[0];
  need(q.d.targetSite === 'fallback.example', '回退 targetSite 不对：' + JSON.stringify(q.d.targetSite));
  need(Array.isArray(q.d.targets) && q.d.targets.length === 1 && q.d.targets[0] === 'fallback.example', '回退 targets 不对：' + JSON.stringify(q.d.targets));
});

check('全局目标变更同步待审队列，已发布/已提交不动', function () {
  db.exec('DELETE FROM queue');
  const ins = db.prepare('INSERT INTO queue(id,status,title,data,created_at,updated_at) VALUES(?,?,?,?,?,?)');
  const now = new Date().toISOString();
  ins.run('q_sync', 'approved', 'Sync Pending', JSON.stringify({ id: 'q_sync', status: 'approved', targetSite: 'old.example', targets: ['old.example'], review: { ok: true, missing: [] }, prepared: { targets: [] } }), now, now);
  ins.run('q_pub', 'published', 'Sync Published', JSON.stringify({ id: 'q_pub', status: 'published', targetSite: 'old.example', targets: ['old.example'] }), now, now);
  ins.run('q_res', 'pending', 'Sync Has Result', JSON.stringify({ id: 'q_res', status: 'pending', targetSite: 'old.example', targets: ['old.example'], targetResults: { 'old.example': { stage: 'submitted' } } }), now, now);
  const r = syncPendingTargets(ctx, ['test-a.example', 'test-b.example']);
  need(r.updated === 1, '同步数量不对：' + JSON.stringify(r));
  const q = JSON.parse(db.prepare("SELECT data FROM queue WHERE id='q_sync'").get().data);
  need(q.targetSite === 'test-a.example' && q.targets.length === 2 && q.targets.indexOf('test-b.example') >= 0, '同步目标不对：' + JSON.stringify({ targetSite: q.targetSite, targets: q.targets }));
  need(!q.review && !q.prepared, '旧 review/prepared 没清：' + JSON.stringify({ review: q.review, prepared: q.prepared }));
  const pub = JSON.parse(db.prepare("SELECT data FROM queue WHERE id='q_pub'").get().data);
  const res = JSON.parse(db.prepare("SELECT data FROM queue WHERE id='q_res'").get().data);
  need(pub.targetSite === 'old.example', '已发布被改了');
  need(res.targetSite === 'old.example', '已有结果被改了');
});

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
try { db.close(); } catch (e) { /* 忽略 */ }
try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
process.exit(failed ? 1 : 0);
