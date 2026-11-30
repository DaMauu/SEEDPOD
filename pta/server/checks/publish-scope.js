/* 发布版本范围：全部/跟当前抓取版本/指定范围；不在范围不进入自动发布。 */
const path = require('path');
const scope = require(path.join(__dirname, '..', 'src', 'features', 'publish', 'scope.js'));
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const remux = { title: 'Movie 2024 2160p UHD BluRay Remux HEVC-GRP', catName: '电影' };
const web = { title: 'Movie 2024 1080p WEB-DL H.264-GRP', catName: '电影' };
check('默认全部，任何版本都进', function () {
  need(scope.matches({}, remux, null) === true, '默认没放行');
  need(scope.matches({ v: '全部' }, web, null) === true, '全部没放行');
});
check('指定范围只放选中的媒介', function () {
  const row = { v: '指定范围', scope: ['remux'] };
  need(scope.matches(row, remux, null) === true, '选中的 Remux 被拦');
  need(scope.matches(row, web, null) === false, '未选的 WEB-DL 被放行');
});
check('指定范围空选不放行，避免静默全发', function () {
  need(scope.matches({ v: '指定范围', scope: [] }, remux, null) === false, '空选仍放行');
});
check('旧版单值仍按媒介过滤，不放行全部', function () {
  need(scope.matches({ v: 'Remux' }, remux, null) === true, '旧值 Remux 没放行');
  need(scope.matches({ v: 'Remux' }, web, null) === false, '旧值 Remux 放行了 WEB-DL');
});
check('跟当前抓取版本读来源站媒介筛选', function () {
  const row = { v: '跟当前抓取版本' };
  need(scope.matches(row, remux, { search: { filters: { selected: { medium: ['remux'] } } } }) === true, '筛选命中被拦');
  need(scope.matches(row, web, { search: { filters: { selected: { medium: ['remux'] } } } }) === false, '筛选未命中被放行');
  need(scope.matches(row, web, null) === true, '站点没筛选时不应拦');
});
for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
