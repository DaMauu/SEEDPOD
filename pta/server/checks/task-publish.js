/* PublishTask 下载段：预检、下载决策、监视器唤醒。用假 publisher，不发请求。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDB } = require('../src/infra/db');
const { CreateTaskStore } = require('../src/features/tasks/task-store');
const { StartPublishTask, ContinuePublishTask } = require('../src/features/tasks/publish-task');
const actions = require('../src/features/tasks/task-actions');
const { StartDownloadWatcher } = require('../src/features/tasks/download-watcher');
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-pubtask-'));
const db = openDB(path.join(DATA, 'seedpod.db'));
const store = CreateTaskStore(db);
const crossseedCalls = [];
const uploadTargets = [];
let source = { ok: true, complete: false, progress: 0.2 };
const ctx = {
  db: db,
  DATA_DIR: DATA,
  one: function (sql, arg) { return db.prepare(sql).get(arg); },
  all: function (sql) { return db.prepare(sql).all.apply(db.prepare(sql), Array.prototype.slice.call(arguments, 1)); },
  jparse: function (s) { try { return JSON.parse(s || '{}'); } catch (e) { return {}; } },
  publisher: { ensureSource: async function () { return source; } },
  targetService: { uploadMany: async function (b) { uploadTargets.push((b.targets || []).slice()); return { ok: true, data: { allOk: true, targets: (b.targets || []).map(function (h) { return { host: h, ok: true }; }) } }; } },
  crossseed: { run: async function (item, host) { crossseedCalls.push(host); return { ok: true }; } }
};
function q(id, seeders, review) {
  db.prepare('INSERT INTO queue(id,status,title,data,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .run(id, 'pending', 'Movie ' + id, JSON.stringify({ title: 'Movie ' + id, targetSite: 'test.example', seeders: seeders, review: review || { ok: true, missing: [] } }), new Date().toISOString(), new Date().toISOString());
}
function mk(qid) { return store.create({ type: 'publish', queueId: qid, targetHost: 'test.example', data: { title: 'Movie' } }); }
(async function () {
  q('q_defer', 0); q('q_down', 2);
  const t1 = mk('q_defer');
  const r1 = await StartPublishTask(ctx, t1.id);
  check('0 做种进入 deferred，不调用下载', function () {
    need(r1.ok && r1.task.state === 'deferred' && r1.deferred, '状态不对：' + JSON.stringify(r1));
  });
  const t2 = mk('q_down');
  const r2 = await StartPublishTask(ctx, t2.id);
  check('有做种进入 downloading', function () {
    need(r2.ok && r2.task.state === 'downloading', '状态不对：' + JSON.stringify(r2));
  });
  source = { ok: true, complete: true, progress: 1 };
  const w = StartDownloadWatcher(ctx, { intervalMs: 1000 });
  const tick = await w.tick();
  check('监视器把下载完成的任务推到 source_ready', function () {
    need(tick.ready.indexOf(t2.id) >= 0, '没唤醒：' + JSON.stringify(tick));
    need(store.get(t2.id).state === 'source_ready', '任务状态不是 source_ready');
  });
  /* 源种在任务创建时已经下完：任务直接 source_ready，监视器也要续跑 */
  q('q_ready', 2, { ok: true, missing: [] });
  const tReady = mk('q_ready');
  source = { ok: true, complete: true, progress: 1 };
  const rReady = await StartPublishTask(ctx, tReady.id);
  const continued = [];
  ctx.taskContinue = async function (id) { continued.push(id); return { ok: true, task: { state: 'done' } }; };
  const tickReady = await w.tick();
  delete ctx.taskContinue;
  check('源种已下完的任务停在 source_ready 时监视器会续跑', function () {
    need(rReady.ok && rReady.task.state === 'source_ready', '起步状态不对：' + JSON.stringify(rReady.task && rReady.task.state));
    need(continued.indexOf(tReady.id) >= 0, 'source_ready 没续跑：' + JSON.stringify({ continued: continued, tick: tickReady }));
    need((tickReady.resumed || []).some(function (x) { return x.id === tReady.id; }), 'tick 没记续跑：' + JSON.stringify(tickReady.resumed));
  });
  db.prepare("DELETE FROM tasks WHERE id = ?").run(tReady.id);

  const tmpTorrent = path.join(DATA, 'torrents', 'test.published.torrent');
  fs.mkdirSync(path.dirname(tmpTorrent), { recursive: true });
  fs.writeFileSync(tmpTorrent, 'torrent-body');
  const downRow = db.prepare('SELECT data FROM queue WHERE id = ?').get('q_down');
  const downData = JSON.parse(downRow.data);
  downData.descrBb = '临时简介'; downData.intro = '临时简介';
  downData.prepared = { description: '临时简介', targets: [{ host: 'test.example', target: { ready: true, fields: { type: '401' } } }] };
  downData.sourceImages = ['https://example.org/shot.jpg']; downData.bdinfo = 'BDINFO';
  downData.targetResults = { 'test.example': { publishedTorrent: { path: tmpTorrent, infohash: 'abc' } } };
  downData.catalogId = 'cat_test_1';
  db.prepare('INSERT OR REPLACE INTO catalog(id,site,site_id,infohash,title,status,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run('cat_test_1', 'source.example', '1', '', 'Movie q_down', 'selected', '{}', new Date().toISOString(), new Date().toISOString());
  db.prepare('UPDATE queue SET data = ? WHERE id = ?').run(JSON.stringify(downData), 'q_down');
  const c2 = await ContinuePublishTask(ctx, t2.id);
  check('source_ready 后继续上传并完成', function () {
    need(c2.ok && c2.task.state === 'done', '没有到 done：' + JSON.stringify(c2));
  });
  check('发布成功后队列/历史/catalog 落账', function () {
    const qrow = db.prepare('SELECT status FROM queue WHERE id = ?').get('q_down');
    need(qrow && qrow.status === 'published', '队列没标 published：' + JSON.stringify(qrow));
    const pub = db.prepare('SELECT data FROM published WHERE id = ?').get('q_down');
    need(pub && JSON.parse(pub.data).status === 'published', 'published 历史没写：' + JSON.stringify(pub));
    const cat = db.prepare('SELECT status FROM catalog WHERE id = ?').get('cat_test_1');
    need(cat && cat.status === 'published', 'catalog 没标 published：' + JSON.stringify(cat));
  });
  check('发布成功后先辅种再清理', function () {
    need(crossseedCalls.length === 1 && crossseedCalls[0] === 'test.example', '辅种没调用：' + JSON.stringify(crossseedCalls));
  });
  check('发布成功后清掉简介/截图/目标种子副本', function () {
    const after = JSON.parse(db.prepare('SELECT data FROM queue WHERE id = ?').get('q_down').data);
    need(!after.descrBb && !after.intro && !after.prepared && !after.sourceImages && !after.bdinfo, '任务期资料没清：' + JSON.stringify(after));
    need(after.targetResults && after.targetResults['test.example'] && after.targetResults['test.example'].publishedTorrent.infohash === 'abc', '审计 hash 丢了');
    need(!fs.existsSync(tmpTorrent), '目标种子副本没删');
  });
  /* paused(uploading) 恢复后要真正继续，而不是永远停在 uploading */
  q('q_resume', 2, { ok: true, missing: [] });
  const tResume = mk('q_resume');
  source = { ok: true, complete: true, progress: 1 };
  const rResume = await StartPublishTask(ctx, tResume.id);
  store.updateState(tResume.id, 'publish_recheck');
  store.updateState(tResume.id, 'uploading');
  store.updateState(tResume.id, 'paused');
  store.updateData(tResume.id, { resumeState: 'uploading' });
  const resumed = actions.ResumeTask(ctx, tResume.id);
  const cResume = await ContinuePublishTask(ctx, tResume.id);
  check('paused(uploading) 恢复后继续到 done', function () {
    need(rResume.ok && rResume.task.state === 'source_ready', '起步不是 source_ready');
    need(resumed.ok && resumed.task.state === 'uploading', '恢复状态不对：' + JSON.stringify(resumed));
    need(cResume.ok && cResume.task.state === 'done', '恢复后没完成：' + JSON.stringify(cResume));
  });

  /* 多目标任务：一个 PublishTask 必须把所有 targetHosts 都上传 */
  q('q_multi', 2, { ok: true, missing: [] });
  const qm = JSON.parse(db.prepare('SELECT data FROM queue WHERE id = ?').get('q_multi').data);
  qm.targetSite = 'test.example'; qm.targets = ['b.example'];
  qm.prepared = { targets: [{ host: 'test.example', target: { ready: true, fields: { type: '401' } } }, { host: 'b.example', target: { ready: true, fields: { type: '404' } } }] };
  db.prepare('UPDATE queue SET data = ? WHERE id = ?').run(JSON.stringify(qm), 'q_multi');
  const tMulti = store.create({ type: 'publish', queueId: 'q_multi', targetHost: 'test.example', data: { title: 'Multi', targetHost: 'test.example', targetHosts: ['test.example', 'b.example'] } });
  uploadTargets.length = 0;
  source = { ok: true, complete: true, progress: 1 };
  const rMulti = await StartPublishTask(ctx, tMulti.id);
  const cMulti = await ContinuePublishTask(ctx, tMulti.id);
  check('多目标任务为每个 targetHost 上传并落账', function () {
    need(rMulti.ok && rMulti.task.state === 'source_ready', '多目标任务起步不对');
    need(cMulti.ok && cMulti.task.state === 'done', '多目标任务没完成：' + JSON.stringify(cMulti));
    need(uploadTargets.length === 1 && uploadTargets[0].length === 2 && uploadTargets[0].indexOf('test.example') >= 0 && uploadTargets[0].indexOf('b.example') >= 0, '上传目标不对：' + JSON.stringify(uploadTargets));
    need(db.prepare('SELECT status FROM queue WHERE id = ?').get('q_multi').status === 'published', '多目标没落账');
  });

  /* 非视频任务链：电子书/软件不应被视频门槛拦住，落账照常 */
  q('q_ebook', 2, { ok: true, missing: [] });
  const qe = JSON.parse(db.prepare('SELECT data FROM queue WHERE id = ?').get('q_ebook').data);
  qe.SearchCategoryName = '电子书'; qe.cn = ''; qe.subtitle = '';
  qe.prepared = { targets: [{ host: 'test.example', target: { ready: true, fields: { type: '408', source_sel: '15' } } }] };
  db.prepare('UPDATE queue SET data = ? WHERE id = ?').run(JSON.stringify(qe), 'q_ebook');
  const tEbook = mk('q_ebook');
  source = { ok: true, complete: true, progress: 1 };
  const rEbook = await StartPublishTask(ctx, tEbook.id);
  const cEbook = await ContinuePublishTask(ctx, tEbook.id);
  check('非视频（电子书）任务链到 published', function () {
    need(rEbook.ok && rEbook.task.state === 'source_ready', '电子书起步不对');
    need(cEbook.ok && cEbook.task.state === 'done', '电子书任务没完成：' + JSON.stringify(cEbook));
    need(db.prepare('SELECT status FROM queue WHERE id = ?').get('q_ebook').status === 'published', '电子书没落账');
    const pub = db.prepare('SELECT data FROM published WHERE id = ?').get('q_ebook');
    need(pub && JSON.parse(pub.data).status === 'published', '电子书 published 历史没写');
  });

  /* 发布完成但还没抓权威种：任务不能跳过辅种，辅种会自己先抓再辅 */
  q('q_cs_fetch', 2, { ok: true, missing: [] });
  const t6 = mk('q_cs_fetch');
  await StartPublishTask(ctx, t6.id);
  const csRow = db.prepare('SELECT data FROM queue WHERE id = ?').get('q_cs_fetch');
  const csData = JSON.parse(csRow.data);
  csData.targetResults = { 'test.example': { verified: true, detailsUrl: 'https://test.example/details.php?id=1' } };
  db.prepare('UPDATE queue SET data = ? WHERE id = ?').run(JSON.stringify(csData), 'q_cs_fetch');
  const beforeCalls = crossseedCalls.length;
  const c6 = await ContinuePublishTask(ctx, t6.id);
  check('没有权威种也调用辅种，由辅种自己补抓', function () {
    need(c6.ok && c6.task.state === 'done', '任务没完成：' + JSON.stringify(c6));
    need(crossseedCalls.length === beforeCalls + 1 && crossseedCalls[crossseedCalls.length - 1] === 'test.example', '缺权威种时没调用辅种：' + JSON.stringify(crossseedCalls));
  });
  q('q_skip', 2, { ok: true, missing: [] });
  const t7 = mk('q_skip');
  await StartPublishTask(ctx, t7.id);
  ctx.targetService.uploadMany = async function () {
    return { ok: true, data: { allOk: true, targets: [{ host: 'test.example', ok: false, skipped: true, code: 'TARGET_EXISTS', message: '目标站已有这个种子' }] } };
  };
  const c7 = await ContinuePublishTask(ctx, t7.id);
  check('所有目标都提示已存在：任务 skipped，队列 skipped', function () {
    need(c7.ok && c7.skipped && c7.task.state === 'skipped', '任务状态不对：' + JSON.stringify(c7));
    const q7 = db.prepare('SELECT status FROM queue WHERE id = ?').get('q_skip').status;
    need(q7 === 'skipped', '队列状态不对：' + JSON.stringify(q7));
  });
  ctx.targetService.uploadMany = async function () { return { ok: true, data: { allOk: true, targets: [{ ok: true }] } }; };

  q('q_hr', 2, { ok: true, missing: [] });
  const hrRow = db.prepare('SELECT data FROM queue WHERE id = ?').get('q_hr'); const hd = JSON.parse(hrRow.data); hd.tags = 'HR'; hd.sourceHrRule = { required: true, minHours: 2, minRatio: 1.2 }; db.prepare('UPDATE queue SET data = ? WHERE id = ?').run(JSON.stringify(hd), 'q_hr');
  source = { ok: true, complete: true, progress: 1 };
  const t4 = mk('q_hr');
  const r4 = await StartPublishTask(ctx, t4.id);
  const c4 = await ContinuePublishTask(ctx, t4.id);
  check('源站 HR 照常发布，规则写入任务并进入 hr', function () {
    need(r4.ok && r4.task.state === 'source_ready', '源站 HR 没进入 source_ready：' + JSON.stringify(r4));
    need(c4.ok && c4.hr && c4.task.state === 'hr', 'HR 状态不对：' + JSON.stringify(c4));
    need(Number(c4.task.data.hr.minHours) === 2 && Number(c4.task.data.hr.minRatio) === 1.2, '源站 HR 规则没写：' + JSON.stringify(c4.task.data.hr));
  });
  ctx.targetService.uploadMany = async function () { return { ok: true, data: { allOk: true, targets: [{ ok: true, data: { hr: { required: true, minHours: 2, minRatio: 1.5 } } }] } }; };
  q('q_hr_target', 2, { ok: true, missing: [] });
  const t5 = mk('q_hr_target'); await StartPublishTask(ctx, t5.id);
  const c5 = await ContinuePublishTask(ctx, t5.id);
  check('目标站 HR 不限制发布者，任务直接 done', function () {
    need(c5.ok && c5.task.state === 'done', '目标 HR 把任务卡住了：' + JSON.stringify(c5));
    need(!c5.task.data.hr, '目标 HR 不该写进任务 hr 规则：' + JSON.stringify(c5.task.data.hr));
  });
  ctx.targetService.uploadMany = async function () { return { ok: true, data: { allOk: true, targets: [{ ok: true }] } }; };
  source = { ok: true, complete: false, progress: 0.1 };
  const t3 = mk('q_down');
  await StartPublishTask(ctx, t3.id);
  source = { ok: false, code: 'SOURCE_FETCH_FAILED', message: '源种失败' };
  const tick2 = await w.tick();
  /* 多目标部分失败：任务不能 done，队列不能 published */
  q('q_partial', 2, { ok: true, missing: [] });
  const tPartial = mk('q_partial');
  source = { ok: true, complete: true, progress: 1 };
  const rPartial = await StartPublishTask(ctx, tPartial.id);
  const origUpload = ctx.targetService.uploadMany;
  ctx.targetService.uploadMany = async function () {
    return { ok: true, data: { allOk: false, targets: [{ host: 'test.example', ok: true }, { host: 'bad.example', ok: false }] } };
  };
  const cPartial = await ContinuePublishTask(ctx, tPartial.id);
  ctx.targetService.uploadMany = origUpload;
  check('多目标任务部分失败不落账', function () {
    need(rPartial.ok && rPartial.task.state === 'source_ready', '部分失败用例起步不对');
    need(!cPartial.ok && cPartial.code === 'VERIFY_FAILED' && cPartial.task.state === 'failed', '部分失败没标 failed：' + JSON.stringify(cPartial));
    need(db.prepare('SELECT status FROM queue WHERE id = ?').get('q_partial').status !== 'published', '部分失败仍落账 published');
  });

  check('监视器把失败任务标 failed', function () {
    need(tick2.failed.indexOf(t3.id) >= 0, '没标失败：' + JSON.stringify(tick2));
    need(store.get(t3.id).state === 'failed', '状态不是 failed');
  });
  for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
  const failed = results.filter(function (r) { return !r[0]; }).length;
  db.close(); fs.rmSync(DATA, { recursive: true, force: true });
  console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
  process.exit(failed ? 1 : 0);
})();
