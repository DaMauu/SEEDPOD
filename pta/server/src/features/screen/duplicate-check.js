/* 查重：同作品 + 同版本才算重复。ID 只用于冲突提示，最终看归一标题/年份/版本字段。
   返回 same / other / none / unknown；unknown 不能当可发。 */
const ReleaseInfo = require('../media/release-meta');

// VersionInfoOf: 取词条的版本信息；没有解析过就按标题现场解析。
function VersionInfoOf(item) {
  const it = item || {};
  if (it.release && it.release.titleNorm) return it.release;
  return ReleaseInfo.parse(it.title || '', { SearchCategoryName: it.SearchCategoryName || it.category, tags: it.tags, text: [it.title, it.tags, it.descr].filter(Boolean).join(' ') });
}

// IsSameWork: 归一标题 + 类型 + 年份 + 季/集，判断是不是同一部作品。
function IsSameWork(a, b) {
  if (!a || !b || !a.titleNorm || !b.titleNorm) return false;
  if (a.titleNorm !== b.titleNorm) return false;
  if (a.kind && b.kind && a.kind !== b.kind) return false;
  if (a.year && b.year && Number(a.year) !== Number(b.year)) return false;
  if (a.season && b.season && String(a.season) !== String(b.season)) return false;
  if (a.episode && b.episode && String(a.episode) !== String(b.episode)) return false;
  return true;
}

// IsSameVersion: 媒介/分辨率/编码/地区一致；目标缺字段时不能确认同版本。
function IsSameVersion(a, b) {
  if (!a || !b) return false;
  const fields = ['medium', 'resolution', 'codec', 'region'];
  for (const f of fields) {
    if (!a[f]) continue;                 /* 源没这项就不拿它卡 */
    if (!b[f]) return false;             /* 目标缺字段，无法确认同版本 */
    if (String(a[f]) !== String(b[f])) return false;
  }
  return true;
}

// CheckDuplicate: 在候选词条里找同作品同版本；找到 other 只代表有其他版本。
function CheckDuplicate(source, candidates) {
  const s = VersionInfoOf(source);
  if (!s.titleNorm) return { status: 'unknown', source: s, reason: '源词条标题解析不出' };
  let other = null;
  let conflict = false;
  for (const c of candidates || []) {
    const r = c.release || ReleaseInfo.parse(c.title || '', { SearchCategoryName: c.SearchCategoryName || c.category, tags: c.tags, text: [c.title, c.tags, c.text].filter(Boolean).join(' ') });
    if (!IsSameWork(s, r)) continue;
    const idsA = s.ids || {}, idsB = r.ids || {};
    if ((idsA.imdb && idsB.imdb && idsA.imdb !== idsB.imdb) || (idsA.douban && idsB.douban && idsA.douban !== idsB.douban) || (idsA.tmdb && idsB.tmdb && idsA.tmdb !== idsB.tmdb)) conflict = true;
    if (IsSameVersion(s, r)) return { status: 'dupe', source: s, row: r, target: c, conflict: conflict };
    if (!other) other = { source: s, row: r, target: c, conflict: conflict };
  }
  if (other) return { status: 'other', source: s, row: other.row, target: other.target, conflict: other.conflict };
  return { status: 'none', source: s, conflict: conflict };
}

module.exports = { CheckDuplicate: CheckDuplicate, VersionInfoOf: VersionInfoOf, IsSameWork: IsSameWork, IsSameVersion: IsSameVersion };
