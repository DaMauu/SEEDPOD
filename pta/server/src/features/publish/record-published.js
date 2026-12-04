/* 发布落账：队列 published + published 历史 + catalog published。
   旧 publishItem 和任务引擎共用，避免两套发布状态。 */
const { tx } = require('../../infra/db');

function markPublished(ctx, item) {
  const now = new Date().toISOString();
  const id = String((item && item.id) || '');
  if (!id) throw new Error('markPublished: 缺少队列 id');
  const data = Object.assign({}, item, {
    status: 'published',
    publishedAt: item.publishedAt || now
  });
  tx(ctx.db, function () {
    ctx.db.prepare('UPDATE queue SET status = ?, data = ?, updated_at = ? WHERE id = ?')
      .run('published', JSON.stringify(data), now, id);
    ctx.db.prepare('INSERT INTO published(id, data, created_at) VALUES(?, ?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
      .run(id, JSON.stringify(data), data.publishedAt);
    if (data.catalogId) {
      const row = ctx.one('SELECT data FROM catalog WHERE id = ?', String(data.catalogId));
      if (row) {
        let cd = {};
        try { cd = ctx.jparse ? ctx.jparse(row.data) : JSON.parse(row.data); } catch (e) { cd = {}; }
        cd.status = 'published';
        cd.updatedAt = now;
        ctx.db.prepare('UPDATE catalog SET data = ?, status = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(cd), 'published', now, String(data.catalogId));
      }
    }
  });
  return data;
}

module.exports = { markPublished };
