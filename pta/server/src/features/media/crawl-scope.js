/* 抓取范围快照：抓取时把来源站已保存的版本筛选冻结到词条上。
   发布阶段只认这份快照，不再读站点当前设置，避免改设置追溯旧队列。 */
const rm = require('./release-meta');
const DIMS = ['medium', 'resolution', 'codec', 'audio'];
const DIM_LABEL = { medium: '媒介', resolution: '分辨率', codec: '编码', audio: '音频' };

function snapshot(selected, at) {
  const src = selected && typeof selected === 'object' ? selected : {};
  const out = {};
  DIMS.forEach(function (dim) {
    const list = Array.isArray(src[dim]) ? src[dim].map(String).filter(Boolean) : [];
    if (list.length) out[dim] = list;
  });
  return { version: 1, at: at || new Date().toISOString(), selected: out };
}
function valueOf(item, dim) {
  const it = item || {};
  if (it.release && it.release[dim]) return String(it.release[dim]);
  return String(rm.parse(it.title || '', { SearchCategoryName: it.SearchCategoryName || it.category, tags: it.tags })[dim] || '');
}
/* 返回 ok / out / unknown；unknown 不能当成可发。 */
function evaluate(snap, item) {
  if (!snap || !snap.selected || typeof snap.selected !== 'object') {
    return { ok: false, unknown: true, reason: 'NO_SCOPE_SNAPSHOT', message: '词条没有抓取范围快照' };
  }
  const dims = DIMS.filter(function (dim) { return Array.isArray(snap.selected[dim]) && snap.selected[dim].length; });
  if (!dims.length) {
    return { ok: false, unknown: true, reason: 'NO_SCOPE_FILTER', message: '抓取时没有保存版本筛选' };
  }
  for (const dim of dims) {
    const want = snap.selected[dim].map(String);
    const got = valueOf(item, dim);
    if (!got) return { ok: false, unknown: true, reason: 'NO_RELEASE_' + dim.toUpperCase(), message: '词条缺' + DIM_LABEL[dim] };
    if (want.indexOf(got) < 0) return { ok: false, unknown: false, reason: 'OUT_OF_SCOPE', message: DIM_LABEL[dim] + '不在抓取范围' };
  }
  return { ok: true, reason: 'IN_SCOPE', message: '' };
}
module.exports = { snapshot: snapshot, evaluate: evaluate, valueOf: valueOf, DIMS: DIMS };
