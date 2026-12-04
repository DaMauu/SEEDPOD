/* 任务表读写：RunTask / CrawlTask / PublishTask 共用。
   任务实例存 tasks，状态变化存 task_events；结构顺序由 task-states.js 约束。 */
const crypto = require('crypto');
const { tx } = require('../../infra/db');
const TaskStates = require('./task-states');

function nowISO() { return new Date().toISOString(); }
function newId(type) {
  return String(type) + '_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex');
}
function parse(row) {
  if (!row) return null;
  let data = {};
  try { data = JSON.parse(row.data || '{}'); } catch (e) { data = {}; }
  return { id: row.id, type: row.type, parentId: row.parent_id || '', queueId: row.queue_id || '',
    catalogId: row.catalog_id || '', site: row.site || '', targetHost: row.target_host || '',
    state: row.state, data: data, createdAt: row.created_at, updatedAt: row.updated_at };
}

function CreateTaskStore(db) {
  function event(taskId, from, to, meta) {
    const e = meta || {};
    db.prepare('INSERT INTO task_events(task_id, at, from_state, to_state, code, message, data) VALUES(?,?,?,?,?,?,?)')
      .run(taskId, nowISO(), from || '', to || '', String(e.code || ''), String(e.message || '').slice(0, 1000), JSON.stringify(e.data || {}));
  }
  function get(id) {
    return parse(db.prepare('SELECT * FROM tasks WHERE id = ?').get(String(id || '')));
  }
  function create(input) {
    const b = input || {};
    const type = String(b.type || '');
    if (!TaskStates.IsType(type)) throw new Error('任务类型不对：' + type);
    if (b.state && b.state !== 'created') throw new Error('新任务只能从 created 开始');
    const id = String(b.id || newId(type));
    const at = nowISO();
    const data = b.data && typeof b.data === 'object' ? b.data : {};
    return tx(db, function () {
      db.prepare('INSERT INTO tasks(id, type, parent_id, queue_id, catalog_id, site, target_host, state, data, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, type, String(b.parentId || ''), String(b.queueId || ''), String(b.catalogId || ''),
          String(b.site || ''), String(b.targetHost || ''), 'created', JSON.stringify(data), at, at);
      event(id, '', 'created', { code: 'CREATED', data: data });
      return get(id);
    });
  }
  function updateState(id, to, meta) {
    const task = get(id);
    if (!task) throw new Error('任务不存在：' + id);
    const next = String(to || '');
    if (task.state === next) return task;
    if (!TaskStates.CanTransition(task.type, task.state, next)) {
      throw new Error('不允许的状态流转：' + task.type + ' ' + task.state + ' -> ' + next);
    }
    const m = meta || {};
    const data = Object.assign({}, task.data, m.data && typeof m.data === 'object' ? m.data : {});
    const at = nowISO();
    return tx(db, function () {
      db.prepare('UPDATE tasks SET state = ?, data = ?, updated_at = ? WHERE id = ?')
        .run(next, JSON.stringify(data), at, task.id);
      event(task.id, task.state, next, { code: m.code, message: m.message, data: m.data });
      return get(task.id);
    });
  }
  function updateData(id, patch, meta) {
    const task = get(id);
    if (!task) throw new Error('任务不存在：' + id);
    const data = Object.assign({}, task.data, patch && typeof patch === 'object' ? patch : {});
    const at = nowISO();
    return tx(db, function () {
      db.prepare('UPDATE tasks SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(data), at, task.id);
      if (meta && (meta.code || meta.message)) event(task.id, task.state, task.state, meta);
      return get(task.id);
    });
  }
  function list(opts) {
    const o = opts || {};
    const where = [];
    const args = [];
    if (o.type) { where.push('type = ?'); args.push(String(o.type)); }
    if (o.state) { where.push('state = ?'); args.push(String(o.state)); }
    if (o.parentId) { where.push('parent_id = ?'); args.push(String(o.parentId)); }
    if (o.queueId) { where.push('queue_id = ?'); args.push(String(o.queueId)); }
    if (o.targetHost) { where.push('target_host = ?'); args.push(String(o.targetHost)); }
    const sql = 'SELECT * FROM tasks' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY created_at DESC LIMIT ' + Math.max(1, Math.min(500, Number(o.limit) || 100));
    const stmt = db.prepare(sql);
    return stmt.all.apply(stmt, args).map(parse);
  }
  function children(parentId) { return list({ parentId: parentId, limit: 500 }); }
  function events(taskId, limit) {
    return db.prepare('SELECT * FROM task_events WHERE task_id = ? ORDER BY id ASC LIMIT ?')
      .all(String(taskId || ''), Math.max(1, Math.min(1000, Number(limit) || 200)))
      .map(function (r) { let d = {}; try { d = JSON.parse(r.data || '{}'); } catch (e) { d = {}; } return { id: r.id, at: r.at, from: r.from_state, to: r.to_state, code: r.code, message: r.message, data: d }; });
  }
  function findActive(queueId, targetHost) {
    return list({ type: 'publish', queueId: queueId, targetHost: targetHost, limit: 100 })
      .filter(function (t) { return TaskStates.IsActive('publish', t.state); })[0] || null;
  }
  /* 同队列 + 目标站只要不是 skipped/cancelled，就不允许再建任务。
     failed/needs_review/done 也阻塞：failed 交给重试器，done 已发布，needs_review 等人工。 */
  function findBlocking(queueId, targetHost) {
    const row = db.prepare("SELECT id FROM tasks WHERE type = 'publish' AND queue_id = ? AND target_host = ? AND state NOT IN ('skipped','cancelled') ORDER BY created_at DESC LIMIT 1")
      .get(String(queueId || ''), String(targetHost || ''));
    return row ? get(row.id) : null;
  }
  return { get: get, create: create, updateState: updateState, updateData: updateData, list: list, children: children, events: events, findActive: findActive, findBlocking: findBlocking };
}

module.exports = { CreateTaskStore, newId: newId };
