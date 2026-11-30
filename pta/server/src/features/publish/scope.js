/* 发布版本范围：只决定哪些词条进入自动发布，不改变查重规则。
   全部 / 按当前抓取设定；旧版的跟当前抓取版本、指定范围、单值都兼容。 */
const rm = require('../media/release-meta');
const LEGACY = { '原盘': 'full_disc', 'Remux': 'remux', 'Encode': 'encode', 'WEB-DL': 'webdl', 'WEBRip': 'webrip', 'HDTV': 'hdtv', 'DVD': 'dvd' };
const DIMS = { medium: 'medium', resolution: 'resolution', codec: 'codec' };

function mediumOf(item) {
  const it = item || {};
  if (it.release && it.release.medium) return String(it.release.medium);
  const rel = rm.parse(it.title || '', { catName: it.catName || it.category, tags: it.tags });
  return String(rel.medium || '');
}
function kindOf(item) {
  const it = item || {};
  if (it.release && it.release.kind) return String(it.release.kind);
  return String(rm.parse(it.title || '', { catName: it.catName || it.category, tags: it.tags }).kind || '');
}
function valueOf(item, dim) {
  const it = item || {};
  const rel = it.release || {};
  if (rel[dim]) return String(rel[dim]);
  return String(rm.parse(it.title || '', { catName: it.catName || it.category, tags: it.tags })[dim] || '');
}
/* 按来源站当前抓取筛选比较；没设筛选就视为全部。 */
function currentMatch(item, siteRec) {
  const sel = (siteRec && siteRec.search && siteRec.search.filters && siteRec.search.filters.selected) || {};
  for (const dim of Object.keys(DIMS)) {
    const list = Array.isArray(sel[dim]) ? sel[dim].map(String) : [];
    if (!list.length) continue;
    const v = valueOf(item, DIMS[dim]);
    if (!v || list.indexOf(v) < 0) return false;
  }
  return true;
}
function matches(scopeRow, item, siteRec) {
  const row = scopeRow || {};
  const mode = String(row.v || '全部');
  if (mode === '全部') return true;
  if (mode === '按当前抓取设定' || mode === '跟当前抓取版本' || mode === '指定范围') return currentMatch(item, siteRec);
  if (LEGACY[mode]) return mediumOf(item) === LEGACY[mode];
  return true;
}
module.exports = { matches: matches, mediumOf: mediumOf, kindOf: kindOf, currentMatch: currentMatch };
