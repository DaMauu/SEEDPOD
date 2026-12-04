/* 种子保留清理集成检查：到期 done 真删，活动/HR/未到期不动。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDB } = require('../src/infra/db');
const { runCleanup, pruneHistory } = require('../src/features/tasks/torrent-retention');
const results = [];
function check(name, fn) { return Promise.resolve().then(fn).then(() => results.push([true, name, ''])).catch(e => results.push([false, name, e && e.message ? e.message : String(e)])); }
function need(c, m) { if (!c) throw new Error(m); }
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-retention-'));
const db = openDB(path.join(DATA, 'seedpod.db'));
const one = (sql, ...a) => db.prepare(sql).get(...a);
const all = (sql, ...a) => db.prepare(sql).all(...a);
const jparse = (s) => { try { return JSON.parse(s); } catch (e) { return {}; } };
const now = Date.now();
const day = 86400000;
function task(id, state, ageDays, hash) {
  const d = { source: { hash: hash } };
  db.prepare('INSERT INTO tasks(id,type,parent_id,queue_id,catalog_id,site,target_host,state,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, 'publish', '', '', '', 'source.example', 'target.example', state, JSON.stringify(d), new Date(now - ageDays * day).toISOString(), new Date(now - ageDays * day).toISOString());
}
const hDone = 'a'.repeat(40), hHr = 'b'.repeat(40), hFresh = 'c'.repeat(40);
const dir = path.join(DATA, 'torrents');
fs.mkdirSync(dir, { recursive: true });
for (const h of [hDone, hHr, hFresh]) fs.writeFileSync(path.join(dir, 'source-' + h + '.torrent'), 'x');
const calls = [];
const qb = { removeTorrent: async function (d, hash, opts) { calls.push({ hash: hash, opts: opts }); return { ok: true }; } };
const ctx = { db: db, DATA_DIR: DATA, one: one, all: all, jparse: jparse, logEvent: function () {} };

(async function () {
  try {
    task('t_done', 'done', 8, hDone);
    task('t_hr', 'hr', 8, hHr);
    task('t_fresh', 'done', 2, hFresh);
    await check('到期 done 删除 qB 和本地种子', async function () {
      const r = await runCleanup(ctx, { nowMs: now, ttlDays: 7, qb: qb, downloaders: [{}] });
      need(r.hashes === 1 && r.removed === 1 && calls.length === 1 && calls[0].hash === hDone, '只该删完成 8 天的：' + JSON.stringify({ r: r, calls: calls }));
      need(calls[0].opts && calls[0].opts.deleteFiles === true, '没带 deleteFiles');
      need(!fs.existsSync(path.join(dir, 'source-' + hDone + '.torrent')), '到期本地文件没删');
    });
    await check('HR 和未到期任务保留', function () {
      need(fs.existsSync(path.join(dir, 'source-' + hHr + '.torrent')), 'HR 文件被删');
      need(fs.existsSync(path.join(dir, 'source-' + hFresh + '.torrent')), '未到期文件被删');
      need(calls.every(function (x) { return x.hash !== hHr && x.hash !== hFresh; }), 'HR/未到期被 qB 删除');
    });

    await check('历史表只删过期数据', async function () {
      db.exec('DELETE FROM tasks; DELETE FROM task_events; DELETE FROM published; DELETE FROM sessions; DELETE FROM logs;');
      const old = new Date(now - 40 * day).toISOString();
      const oldPub = new Date(now - 100 * day).toISOString();
      const fresh = new Date(now - 2 * day).toISOString();
      db.prepare('INSERT INTO logs(ts, level, src, msg) VALUES(?,?,?,?)').run(old, 'info', 'old', 'old');
      db.prepare('INSERT INTO logs(ts, level, src, msg) VALUES(?,?,?,?)').run(fresh, 'info', 'fresh', 'fresh');
      db.prepare('INSERT INTO task_events(task_id, at, from_state, to_state, code, message, data) VALUES(?,?,?,?,?,?,?)').run('t_old', old, '', 'done', 'OLD', '', '{}');
      db.prepare('INSERT INTO task_events(task_id, at, from_state, to_state, code, message, data) VALUES(?,?,?,?,?,?,?)').run('t_fresh', fresh, '', 'done', 'FRESH', '', '{}');
      db.prepare('INSERT INTO tasks(id,type,parent_id,queue_id,catalog_id,site,target_host,state,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('task_old','publish','','','','','','done','{}',old,old);
      db.prepare('INSERT INTO tasks(id,type,parent_id,queue_id,catalog_id,site,target_host,state,data,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('task_fresh','publish','','','','','','done','{}',fresh,fresh);
      db.prepare('INSERT INTO published(id,data,created_at) VALUES(?,?,?)').run('pub_old','{}',oldPub);
      db.prepare('INSERT INTO published(id,data,created_at) VALUES(?,?,?)').run('pub_fresh','{}',fresh);
      db.prepare('INSERT INTO sessions(token,user,expires_at) VALUES(?,?,?)').run('s_old','u',now - 1000);
      db.prepare('INSERT INTO sessions(token,user,expires_at) VALUES(?,?,?)').run('s_fresh','u',now + 1000);
      const r = pruneHistory(ctx);
      need(r.logs === 1 && r.events === 1 && r.tasks === 1 && r.published === 1 && r.sessions === 1, '清理计数不对：' + JSON.stringify(r));
      need(db.prepare("SELECT COUNT(*) c FROM logs").get().c === 1, '日志没删对');
      need(db.prepare("SELECT COUNT(*) c FROM tasks").get().c === 1, '任务没删对');
      need(db.prepare("SELECT COUNT(*) c FROM published").get().c === 1, 'published 没删对');
      need(db.prepare("SELECT COUNT(*) c FROM sessions").get().c === 1, '会话没删对');
    });

    await check('同一个 hash 在多个 qB 只计一次清理', async function () {
      db.prepare("DELETE FROM tasks WHERE id = 't_done'").run();
      const h2 = 'd'.repeat(40);
      task('t_done2', 'done', 8, h2);
      fs.writeFileSync(path.join(dir, 'source-' + h2 + '.torrent'), 'x');
      const calls2 = [];
      const qb2 = { removeTorrent: async function (d, hash) { calls2.push(hash); return { ok: true }; } };
      const r = await runCleanup(ctx, { nowMs: now, ttlDays: 7, qb: qb2, downloaders: [{}, {}] });
      need(r.hashes === 1 && r.removed === 1 && calls2.length === 2, '计数不对：' + JSON.stringify({ r: r, calls: calls2 }));
      need(!fs.existsSync(path.join(dir, 'source-' + h2 + '.torrent')), '本地文件没删');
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
