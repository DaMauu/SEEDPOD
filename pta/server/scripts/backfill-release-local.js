/* 旧词条本地回填：按现有标题/描述补 release 字段，不发请求。 */
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const DATA = path.resolve(require('../src/infra/env').read('DATA_DIR', 'PTA_DATA') || path.join(__dirname, '..', '..', '..', 'data'));
const rm = require('../src/features/media/release-meta');
const db = new DatabaseSync(path.join(DATA, 'seedpod.db'));
db.exec('PRAGMA busy_timeout=15000');
const rows = db.prepare('SELECT id, data FROM catalog').all();
const upd = db.prepare('UPDATE catalog SET data = ? WHERE id = ?');
let updated = 0, ids = 0;
db.exec('BEGIN');
try {
  rows.forEach(function (row, i) {
    let d; try { d = JSON.parse(row.data); } catch (e) { return; }
    if (!d || !d.title) return;
    const rel = rm.parse(d.title, { catName: d.catName || d.category, tags: d.tags, text: [d.title, d.tags, d.descr, d.descrBb, d.meta && d.meta.imdbId].filter(Boolean).join(' ') });
    rel.ids = rel.ids || {};
    if (d.meta && d.meta.imdbId) rel.ids.imdb = rel.ids.imdb || d.meta.imdbId;
    d.release = Object.assign({}, d.release || {}, rel, { ids: Object.assign({}, (d.release && d.release.ids) || {}, rel.ids), source: 'local' });
    d.imdb = d.release.ids.imdb || d.imdb || '';
    d.tmdb = d.release.ids.tmdb || d.tmdb || '';
    d.douban = d.release.ids.douban || d.douban || '';
    if (d.imdb || d.tmdb || d.douban) ids++;
    upd.run(JSON.stringify(d), row.id);
    updated++;
    if (i % 500 === 499) { db.exec('COMMIT'); db.exec('BEGIN'); }
  });
  db.exec('COMMIT');
} catch (e) { try { db.exec('ROLLBACK'); } catch (e2) {} throw e; }
db.close();
console.log(JSON.stringify({ updated: updated, withIds: ids, total: rows.length }));
