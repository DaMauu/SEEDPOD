/* TaskFactory: 把可发队列条目变成 PublishTask。
   只做检查和创建，不下载、不上传；一个 queue + target 只允许一个 active 任务。 */
const { CreateTaskStore } = require('./task-store');

function CreatePublishTasksFromQueue(ctx, opts) {
  const o = opts || {};
  const store = CreateTaskStore(ctx.db);
  const limit = Math.max(1, Math.min(500, Number(o.limit) || 50));
  const rows = ctx.all("SELECT id, status, title, data FROM queue WHERE status IN ('pending','approved') ORDER BY updated_at ASC LIMIT ?", limit);
  const out = { checked: rows.length, created: [], skipped: [], reasons: {} };
  rows.forEach(function (row) {
    const it = ctx.jparse(row.data) || {};
    const hosts = [];
    [it.targetSite].concat(Array.isArray(it.targets) ? it.targets : []).forEach(function (h) {
      const v = String(h || '').toLowerCase();
      if (v && hosts.indexOf(v) < 0) hosts.push(v);
    });
    (Array.isArray(it.prepared && it.prepared.targets) ? it.prepared.targets : []).forEach(function (t) {
      const v = String(t && t.host || '').toLowerCase();
      if (v && hosts.indexOf(v) < 0) hosts.push(v);
    });
    const missing = Array.isArray(it.review && it.review.missing) ? it.review.missing.filter(Boolean) : [];
    const reason = !hosts.length ? 'NO_TARGET'
      : (!it.review || it.review.ok !== true || missing.length) ? 'NOT_REVIEWED'
      : '';
    if (reason) {
      out.skipped.push(row.id);
      out.reasons[reason] = (Number(out.reasons[reason]) || 0) + 1;
      return;
    }
    const host = hosts[0];
    if (store.findBlocking(row.id, host)) {
      out.skipped.push(row.id);
      out.reasons.DUPLICATE_TASK = (Number(out.reasons.DUPLICATE_TASK) || 0) + 1;
      return;
    }
    const task = store.create({
      type: 'publish',
      parentId: o.parentId || '',
      queueId: row.id,
      catalogId: it.catalogId || '',
      site: it.site || '',
      targetHost: host,
      data: {
        title: String(it.title || ''),
        targetHost: host,
        targetHosts: hosts,
        sourceSite: it.site || '',
        review: it.review || null,
        createdAt: new Date().toISOString()
      }
    });
    out.created.push(task.id);
  });
  return out;
}

module.exports = { CreatePublishTasksFromQueue };
