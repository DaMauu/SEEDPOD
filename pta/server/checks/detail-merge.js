/* 详情字段合并：补 ID/字段，但不拿空值覆盖已有 ID。 */
const path = require('path');
const { mergeDetail, hasId } = require(path.join(__dirname, '..', 'src', 'features', 'media', 'detail-merge.js'));
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
check('详情 ID 补进词条并标 detailAt', function () {
  const it = { title: 'Movie 2024 1080p BluRay x264-GRP', SearchCategoryName: '电影' };
  const got = mergeDetail(it, { category: '电影', tags: '中字' }, 'IMDb tt1234567');
  need(got === true && it.imdb === 'tt1234567' && it.detailAt, '没补到 ID：' + JSON.stringify(it));
  need(it.release.source === 'detail', 'release 来源不对');
});
check('已有 ID 不被空详情覆盖', function () {
  const it = { title: 'Movie 2024 1080p WEB-DL H.264-GRP', imdb: 'tt7654321', release: { ids: { imdb: 'tt7654321', tmdb: '', douban: '' } } };
  mergeDetail(it, {}, '<html>no ids</html>');
  need(it.imdb === 'tt7654321', '已有 ID 被清空：' + JSON.stringify(it));
});
check('无 ID 详情也标记已处理，避免反复抓', function () {
  const it = { title: 'Movie 2024 1080p WEB-DL H.264-GRP' };
  need(hasId(it) === false, '空词条误判有 ID');
  mergeDetail(it, {}, '<html>no ids</html>');
  need(!!it.detailAt, '没标 detailAt');
});
for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
