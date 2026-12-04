/* 全局目标站变更后，把还没提交的队列条目同步到新列表。
   已提交/有目标站结果/已发布的条目不碰；需要重新终审的清掉旧 review/prepared。 */
const { tx } = require('../../infra/db');
const { normalizeTargets } = require('./config-schema');

function syncPendingTargets(ctx, targets) {
  const list = normalizeTargets(targets);
  if (!list.length) return { updated: 0, skipped: 0 };
  const rows = ctx.db.prepare('SELECT id, status, data FROM queue').all();
  let updated = 0, skipped = 0;
  const now = new Date().toISOString();
  tx(ctx.db, function () {
    rows.forEach(function (row) {
      let d;
      try { d = ctx.jparse ? ctx.jparse(row.data) : JSON.parse(row.data); } catch (e) { d = null; }
      if (!d) { skipped++; return; }
      if (row.status === 'published' || (d.targetResults && Object.keys(d.targetResults).length)) { skipped++; return; }
      const same = String(d.targetSite || '') === list[0] && JSON.stringify(Array.isArray(d.targets) ? d.targets : []) === JSON.stringify(list);
      if (same) { skipped++; return; }
      d.targetSiteBeforeAuto = d.targetSiteBeforeAuto || d.targetSite || '';
      d.targetSite = list[0];
      d.targets = list.slice();
      d.autoTargetsAt = now;
      let status = row.status;
      if (d.review || d.prepared) {
        delete d.review;
        delete d.prepared;
        if (status === 'approved') status = 'pending';
      }
      d.status = status;
      ctx.db.prepare('UPDATE queue SET status = ?, data = ?, updated_at = ? WHERE id = ?')
        .run(status, JSON.stringify(d), now, row.id);
      updated++;
    });
  });
  return { updated: updated, skipped: skipped, targets: list };
}

module.exports = { syncPendingTargets };
