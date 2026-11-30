/* 发布版本范围：只决定哪些词条进入自动发布，不改变查重规则。 */
const rm = require('../media/release-meta');
const LEGACY = { '原盘': 'full_disc', 'Remux': 'remux', 'Encode': 'encode', 'WEB-DL': 'webdl', 'WEBRip': 'webrip', 'HDTV': 'hdtv', 'DVD': 'dvd' };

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
/* siteRec 为来源站记录；只有“跟当前抓取版本”会读它的媒介筛选。 */
function matches(scopeRow, item, siteRec) {
  const row = scopeRow || {};
  const mode = String(row.v || '全部');
  if (mode === '全部') return true;
  const medium = mediumOf(item);
  const kind = kindOf(item);
  if (mode === '跟当前抓取版本') {
    const sel = (siteRec && siteRec.search && siteRec.search.filters && siteRec.search.filters.selected && siteRec.search.filters.selected.medium) || [];
    if (!Array.isArray(sel) || !sel.length) return true;
    return sel.map(String).indexOf(medium) >= 0;
  }
  if (LEGACY[mode]) return medium === LEGACY[mode];
  if (mode === '指定范围') {
    const list = Array.isArray(row.scope) ? row.scope.map(String) : [];
    if (!list.length) return false;
    return list.indexOf(medium) >= 0 || list.indexOf(kind) >= 0;
  }
  return true;
}
module.exports = { matches: matches, mediumOf: mediumOf, kindOf: kindOf };
