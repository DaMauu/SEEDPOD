/* 终审分支：缺项转人工；齐全时 realPublish 开=自动批准，关=保持待审。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDB } = require('../src/infra/db');
const { makeReviewPhase } = require('../src/features/scheduler/review');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-review-'));
const db = openDB(path.join(DATA, 'seedpod.db'));
const one = (s, ...a) => db.prepare(s).get(...a);
const all = (s, ...a) => db.prepare(s).all(...a);
const jparse = (s) => { try { return JSON.parse(s); } catch (e) { return null; } };
const results = [];
function check(name, fn) {
  return Promise.resolve().then(fn).then(function () { results.push([true, name, '']); })
    .catch(function (e) { results.push([false, name, e && e.message ? e.message : String(e)]); });
}
function need(c, m) { if (!c) throw new Error(m); }
function put(it) {
  db.prepare('INSERT OR REPLACE INTO queue(id,status,title,data,created_at,updated_at) VALUES(?,?,?,?,?,?)')
    .run(it.id, it.status, it.title, JSON.stringify(it), '2026-11-01', '2026-11-01');
}
function read(id) { return JSON.parse(db.prepare('SELECT data FROM queue WHERE id = ?').get(id).data); }
function phase() {
  return makeReviewPhase({
    one: one, all: all, jparse: jparse,
    target: { fetchDetailsInfo: async function () { return { ok: false }; } },
    targetService: { fillSourceTitle: async function () { return { ok: false }; } },
    metaFill: { fillMeta: async function () { return { ok: false, code: 'RULE_OFF' }; } },
    release: { prepare: function () { return { ok: true }; } }
  });
}
function ready(extra) {
  return Object.assign({
    id: 'q_review', status: 'pending', stage: 'previewed', title: 'Review Ready 2024 1080p',
    cn: '中文名', intro: '简介正文', dupePassedAt: '2026-11-01T00:00:00.000Z',
    prepared: { targets: [{ host: 'a.example', target: { fields: { type: '1' }, ready: true } }], media: { kind: 'bdinfo' }, shots: 1 }
  }, extra || {});
}
function ctxWith(allow) {
  return { db: db, one: one, all: all, jparse: jparse, allowReal: function () { return allow; } };
}

(async function () {
  try {
    await check('缺项转人工：保持 pending，review.ok=false', async function () {
      put(ready({ id: 'q_hold', intro: '' }));
      const r = await phase()({ want: function () { return true; }, batch: 5, ctx: ctxWith(true) });
      need(r.checked === 1 && r.hold === 1 && r.ready === 0, '分支计数不对：' + JSON.stringify(r));
      const d = read('q_hold');
      need(d.status === 'pending', '缺项被自动批准：' + d.status);
      need(d.review && d.review.ok === false && d.review.missing.indexOf('简介') >= 0, '缺项没记录：' + JSON.stringify(d.review));
      db.prepare("DELETE FROM queue WHERE id = 'q_hold'").run();
    });

    await check('音乐不要求 BDInfo/截图，齐全即 ready', async function () {
      put(ready({ id: 'q_music', SearchCategoryName: '音乐', sourceImages: [],
        prepared: { targets: [{ host: 'a.example', target: { fields: { type: '406' }, ready: true } }], media: null, shots: 0 } }));
      const r = await phase()({ want: function () { return true; }, batch: 5, ctx: ctxWith(true) });
      need(r.checked === 1 && r.ready === 1 && r.hold === 0, '音乐终审被门槛拦住：' + JSON.stringify(r));
      const d = read('q_music');
      need(d.review.ok === true, '音乐 review 没通过：' + JSON.stringify(d.review));
      db.prepare("DELETE FROM queue WHERE id = 'q_music'").run();
    });

    await check('软件不要求副标题，齐全即 ready', async function () {
      put(ready({ id: 'q_soft', SearchCategoryName: '软件', cn: '', subtitle: '', sourceImages: [],
        prepared: { targets: [{ host: 'a.example', target: { fields: { type: '410' }, ready: true } }], media: null, shots: 0 } }));
      const r = await phase()({ want: function () { return true; }, batch: 5, ctx: ctxWith(true) });
      need(r.checked === 1 && r.ready === 1 && r.hold === 0, '软件终审被副标题拦住：' + JSON.stringify(r));
      const d = read('q_soft');
      need(d.review.ok === true, '软件 review 没通过：' + JSON.stringify(d.review));
      db.prepare("DELETE FROM queue WHERE id = 'q_soft'").run();
    });

    await check('多目标任务：任一目标未就绪就 hold', async function () {
      put(ready({ id: 'q_multi_hold', prepared: { targets: [
        { host: 'a.example', target: { fields: { type: '401' }, ready: true } },
        { host: 'b.example', target: null }
      ], media: { kind: 'bdinfo' }, shots: 1 } }));
      const r = await phase()({ want: function () { return true; }, batch: 5, ctx: ctxWith(true) });
      need(r.checked === 1 && r.hold === 1 && r.ready === 0, '多目标缺项没拦住：' + JSON.stringify(r));
      const d = read('q_multi_hold');
      need(d.review && d.review.ok === false && d.review.missing.indexOf('目标站未就绪') >= 0, '多目标缺项没记录：' + JSON.stringify(d.review));
      db.prepare("DELETE FROM queue WHERE id = 'q_multi_hold'").run();
    });

    await check('Unit3D 多目标：category_id 也算分类映射', async function () {
      put(ready({ id: 'q_unit3d_ok', prepared: { targets: [
        { host: 'a.example', target: { fields: { type: '401' }, ready: true } },
        { host: 'b.example', target: { fields: { category_id: '28' }, ready: true } }
      ], media: { kind: 'bdinfo' }, shots: 1 } }));
      const r = await phase()({ want: function () { return true; }, batch: 5, ctx: ctxWith(true) });
      need(r.checked === 1 && r.ready === 1 && r.hold === 0, 'Unit3D 分类没被认：' + JSON.stringify(r));
      const d = read('q_unit3d_ok');
      need(d.review.ok === true, 'Unit3D review 没通过：' + JSON.stringify(d.review));
      db.prepare("DELETE FROM queue WHERE id = 'q_unit3d_ok'").run();
    });

    await check('Unit3D 多目标：完全没有分类字段仍 hold', async function () {
      put(ready({ id: 'q_unit3d_no_cat', prepared: { targets: [
        { host: 'a.example', target: { fields: { type: '401' }, ready: true } },
        { host: 'b.example', target: { fields: { name: 'No Cat' }, ready: true } }
      ], media: { kind: 'bdinfo' }, shots: 1 } }));
      const r = await phase()({ want: function () { return true; }, batch: 5, ctx: ctxWith(true) });
      need(r.checked === 1 && r.hold === 1 && r.ready === 0, '缺分类没拦住：' + JSON.stringify(r));
      const d = read('q_unit3d_no_cat');
      need(d.review.missing.indexOf('分类映射') >= 0, '缺分类没记录：' + JSON.stringify(d.review));
      db.prepare("DELETE FROM queue WHERE id = 'q_unit3d_no_cat'").run();
    });

    await check('多目标任务：全部就绪可批准', async function () {
      put(ready({ id: 'q_multi_ok', prepared: { targets: [
        { host: 'a.example', target: { fields: { type: '401' }, ready: true } },
        { host: 'b.example', target: { fields: { type: '404' }, ready: true } }
      ], media: { kind: 'bdinfo' }, shots: 1 } }));
      const r = await phase()({ want: function () { return true; }, batch: 5, ctx: ctxWith(true) });
      need(r.checked === 1 && r.ready === 1 && r.hold === 0, '多目标齐全没批准：' + JSON.stringify(r));
      const d = read('q_multi_ok');
      need(d.review.ok === true, '多目标 review 没通过：' + JSON.stringify(d.review));
      db.prepare("DELETE FROM queue WHERE id = 'q_multi_ok'").run();
    });

    await check('齐全 + realPublish 开：自动批准', async function () {
      put(ready({ id: 'q_ok' }));
      const r = await phase()({ want: function () { return true; }, batch: 5, ctx: ctxWith(true) });
      need(r.checked === 1 && r.ready === 1 && r.hold === 0, '分支计数不对：' + JSON.stringify(r));
      const d = read('q_ok');
      need(d.status === 'approved', '没自动批准：' + d.status);
      need(d.review.ok === true && d.review.missing.length === 0, 'review 没通过：' + JSON.stringify(d.review));
    });

    await check('齐全 + realPublish 关：保持 pending', async function () {
      put(ready({ id: 'q_wait' }));
      const r = await phase()({ want: function () { return true; }, batch: 5, ctx: ctxWith(false) });
      need(r.ready === 1 && r.hold === 0, '分支不对：' + JSON.stringify(r));
      const d = read('q_wait');
      need(d.status === 'pending', '关真发布仍自动批准：' + d.status);
      need(d.review.ok === true, 'review 应为通过：' + JSON.stringify(d.review));
    });
    await check('补全后重新终审清掉旧 missing 并放行', async function () {
      put(ready({ id: 'q_fix', intro: '' }));
      db.prepare("DELETE FROM queue WHERE id <> 'q_fix'").run();
      const r1 = await phase()({ want: function () { return true; }, batch: 5, ctx: ctxWith(true) });
      need(r1.hold === 1 && r1.ready === 0, '首次终审没拦：' + JSON.stringify(r1));
      let d = read('q_fix');
      need(d.review.ok === false && d.review.missing.indexOf('简介') >= 0, '首次 missing 不对：' + JSON.stringify(d.review));
      d.intro = '补好的简介';
      db.prepare('UPDATE queue SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(d), new Date().toISOString(), 'q_fix');
      const r2 = await phase()({ want: function () { return true; }, batch: 5, ctx: ctxWith(true) });
      need(r2.ready === 1 && r2.hold === 0, '补全后没放行：' + JSON.stringify(r2));
      d = read('q_fix');
      need(d.status === 'approved', '补全后状态不对：' + d.status);
      need(d.review.ok === true && d.review.missing.length === 0, '旧 missing 没清：' + JSON.stringify(d.review));
    });

  } finally {
    db.close();
    fs.rmSync(DATA, { recursive: true, force: true });
  }
  const pass = results.filter(function (r) { return r[0]; }).length;
  results.forEach(function (r) { console.log((r[0] ? 'PASS  ' : 'FAIL  ') + r[1] + (r[2] ? '  → ' + r[2] : '')); });
  console.log('\n' + pass + '/' + results.length + ' 通过');
  process.exit(pass === results.length ? 0 : 1);
})();
