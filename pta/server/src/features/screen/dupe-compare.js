/* 同作品 + 同版本查重：ID 只用于候选提示，最终按归一标题/年份/版本字段判断。
   返回 same / other / none / unknown；unknown 不能当可发。 */
const rm = require('../media/release-meta');

function releaseOf(item) {
  const it = item || {};
  if (it.release && it.release.titleNorm) return it.release;
  return rm.parse(it.title || '', { catName: it.catName || it.category, tags: it.tags, text: [it.title, it.tags, it.descr].filter(Boolean).join(' ') });
}
function sameIdentity(a, b) {
  if (!a || !b || !a.titleNorm || !b.titleNorm) return false;
  if (a.titleNorm !== b.titleNorm) return false;
  if (a.kind && b.kind && a.kind !== b.kind) return false;
  if (a.year && b.year && Number(a.year) !== Number(b.year)) return false;
  if (a.season && b.season && String(a.season) !== String(b.season)) return false;
  if (a.episode && b.episode && String(a.episode) !== String(b.episode)) return false;
  return true;
}
function sameVariant(a, b) {
  if (!a || !b) return false;
  const fields = ['medium', 'resolution', 'codec', 'region'];
  for (const f of fields) {
    if (!a[f]) continue;                 /* 源没这项就不拿它卡 */
    if (!b[f]) return false;             /* 目标缺字段，无法确认同版本 */
    if (String(a[f]) !== String(b[f])) return false;
  }
  return true;
}
function compare(source, candidates) {
  const s = releaseOf(source);
  if (!s.titleNorm) return { status: 'unknown', source: s, reason: '源词条标题解析不出' };
  let other = null;
  let conflict = false;
  for (const c of candidates || []) {
    const r = c.release || rm.parse(c.title || '', { catName: c.catName || c.category, tags: c.tags, text: [c.title, c.tags, c.text].filter(Boolean).join(' ') });
    if (!sameIdentity(s, r)) continue;
    const idsA = s.ids || {}, idsB = r.ids || {};
    if ((idsA.imdb && idsB.imdb && idsA.imdb !== idsB.imdb) || (idsA.douban && idsB.douban && idsA.douban !== idsB.douban) || (idsA.tmdb && idsB.tmdb && idsA.tmdb !== idsB.tmdb)) conflict = true;
    if (sameVariant(s, r)) return { status: 'dupe', source: s, row: r, target: c, conflict: conflict };
    if (!other) other = { source: s, row: r, target: c, conflict: conflict };
  }
  if (other) return { status: 'other', source: s, row: other.row, target: other.target, conflict: other.conflict };
  return { status: 'none', source: s, conflict: conflict };
}
module.exports = { compare: compare, releaseOf: releaseOf, sameIdentity: sameIdentity, sameVariant: sameVariant };
