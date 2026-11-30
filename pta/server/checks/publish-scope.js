/* 发布版本范围：全部 / 按当前抓取设定；旧版单值和指定范围兼容。 */
const path = require('path');
const scope = require(path.join(__dirname, '..', 'src', 'features', 'publish', 'scope.js'));
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const remux = { title: 'Movie 2024 2160p UHD BluRay Remux HEVC-GRP', catName: '电影' };
const web = { title: 'Movie 2024 1080p WEB-DL H.264-GRP', catName: '电影' };
const siteRemux = { search: { filters: { selected: { medium: ['remux'], resolution: ['2160p'], codec: ['h265'] } } } };
check('默认全部，任何版本都进', function () {
  need(scope.matches({}, remux, null) === true, '默认没放行');
  need(scope.matches({ v: '全部' }, web, null) === true, '全部没放行');
});
check('按当前抓取设定比较媒介/分辨率/编码', function () {
  const row = { v: '按当前抓取设定' };
  need(scope.matches(row, remux, siteRemux) === true, '命中筛选被拦');
  need(scope.matches(row, web, siteRemux) === false, '未命中筛选被放行');
  need(scope.matches(row, web, { search: { filters: { selected: { medium: ['remux'] } } } }) === false, '只按媒介也没拦住');
  need(scope.matches(row, { title: 'Movie 2024 2160p BluRay Remux AVC-GRP' }, siteRemux) === false, '编码不一致没拦住');
});
check('来源站没设筛选时视为全部', function () {
  need(scope.matches({ v: '按当前抓取设定' }, web, null) === true, '无筛选被拦');
  need(scope.matches({ v: '按当前抓取设定' }, web, { search: { filters: { selected: {} } } }) === true, '空筛选被拦');
});
check('旧版指定范围改为跟随当前抓取设定', function () {
  const row = { v: '指定范围', scope: ['webdl'] };
  need(scope.matches(row, remux, siteRemux) === true, '旧指定范围没跟随当前设定');
  need(scope.matches(row, web, siteRemux) === false, '旧指定范围仍按旧列表放行');
});
check('旧版单值仍按媒介过滤，不放行全部', function () {
  need(scope.matches({ v: 'Remux' }, remux, null) === true, '旧值 Remux 没放行');
  need(scope.matches({ v: 'Remux' }, web, null) === false, '旧值 Remux 放行了 WEB-DL');
});
for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
