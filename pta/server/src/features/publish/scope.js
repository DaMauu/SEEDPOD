/* 发布版本范围：只决定哪些词条进入自动发布，不改变查重规则。
   全部 / 按当前抓取设定；后者只认抓取时冻结的 crawlScope 快照。
   旧版的跟当前抓取版本、指定范围、单值都兼容。 */
const rm = require('../media/release-meta');
const crawlScope = require('../media/crawl-scope');
const LEGACY = { '原盘': 'full_disc', 'Remux': 'remux', 'Encode': 'encode', 'WEB-DL': 'webdl', 'WEBRip': 'webrip', 'HDTV': 'hdtv', 'DVD': 'dvd' };

function mediumOf(item) {
  const it = item || {};
  if (it.release && it.release.medium) return String(it.release.medium);
  const rel = rm.parse(it.title || '', { SearchCategoryName: it.SearchCategoryName || it.category, tags: it.tags });
  return String(rel.medium || '');
}
function kindOf(item) {
  const it = item || {};
  if (it.release && it.release.kind) return String(it.release.kind);
  return String(rm.parse(it.title || '', { SearchCategoryName: it.SearchCategoryName || it.category, tags: it.tags }).kind || '');
}
/* 返回 ok / out / unknown；unknown 不能当成可发。 */
function evaluate(scopeRow, item, snap) {
  const row = scopeRow || {};
  const mode = String(row.v || '全部');
  if (mode === '全部') return { ok: true, reason: 'ALL', message: '' };
  if (mode === '按当前抓取设定' || mode === '跟当前抓取版本' || mode === '指定范围') {
    return crawlScope.evaluate(snap, item);
  }
  if (LEGACY[mode]) {
    const ok = mediumOf(item) === LEGACY[mode];
    return { ok: ok, reason: ok ? 'IN_SCOPE' : 'OUT_OF_SCOPE', message: ok ? '' : '媒介不在旧范围' };
  }
  return { ok: false, unknown: true, reason: 'BAD_SCOPE_MODE', message: '发布范围配置无法识别' };
}
function matches(scopeRow, item, snap) { return evaluate(scopeRow, item, snap).ok; }
module.exports = { evaluate: evaluate, matches: matches, mediumOf: mediumOf, kindOf: kindOf };
