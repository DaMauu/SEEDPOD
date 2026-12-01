/* 查重：同作品 + 同版本；ID 只标冲突，不单独判重。 */
const path = require('path');
const { CheckDuplicate } = require(path.join(__dirname, '..', 'src', 'features', 'screen', 'duplicate-check.js'));
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
check('同标题同版本判重复', function () {
  const s = { title: 'Movie.2024.2160p.UHD.BluRay.Remux.HEVC.TrueHD-GRP', SearchCategoryName: '电影' };
  const r = CheckDuplicate(s, [{ title: 'Movie 2024 2160p UHD BluRay Remux HEVC TrueHD-OTHER', SearchCategoryName: '电影' }]);
  need(r.status === 'dupe', '没判同版本：' + JSON.stringify(r));
});
check('同作品不同版本不算重复', function () {
  const s = { title: 'Movie.2024.2160p.UHD.BluRay.Remux.HEVC-GRP', SearchCategoryName: '电影' };
  const r = CheckDuplicate(s, [{ title: 'Movie 2024 2160p UHD BluRay AVC-GRP', SearchCategoryName: '电影' }]);
  need(r.status === 'other', '应判其他版本：' + JSON.stringify(r));
});
check('不同年份/标题不算同作品', function () {
  const s = { title: 'Movie.2024.1080p.WEB-DL.H.264-GRP', SearchCategoryName: '电影' };
  need(CheckDuplicate(s, [{ title: 'Movie 2023 1080p WEB-DL H.264-GRP', SearchCategoryName: '电影' }]).status === 'none', '不同年份误判');
  need(CheckDuplicate(s, [{ title: 'Other Movie 2024 1080p WEB-DL H.264-GRP', SearchCategoryName: '电影' }]).status === 'none', '不同标题误判');
});
check('目标字段缺失时不能确认同版本', function () {
  const s = { title: 'Movie.2024.1080p.WEB-DL.H.264-GRP', SearchCategoryName: '电影' };
  const r = CheckDuplicate(s, [{ title: 'Movie 2024 1080p-GRP', SearchCategoryName: '电影' }]);
  need(r.status === 'other', '缺字段应判其他/无法确认，不能同版本：' + JSON.stringify(r));
});
for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
