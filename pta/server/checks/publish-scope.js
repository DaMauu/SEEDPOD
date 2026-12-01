/* 发布版本范围：只认抓取快照；没快照/没筛选/字段缺失都算无法确认。 */
const path = require('path');
const scope = require(path.join(__dirname, '..', 'src', 'features', 'publish', 'scope.js'));
const cs = require(path.join(__dirname, '..', 'src', 'features', 'media', 'crawl-scope.js'));
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const remux = { title: 'Movie 2024 2160p UHD BluRay Remux HEVC TrueHD-GRP', SearchCategoryName: '电影' };
const web = { title: 'Movie 2024 1080p WEB-DL H.264 AAC-GRP', SearchCategoryName: '电影' };
const snap = cs.snapshot({ medium: ['remux'], resolution: ['2160p'], codec: ['h265'], audio: ['truehd'] }, '2026-11-30T00:00:00Z');
check('全部默认放行', function () {
  need(scope.evaluate({}, remux, null).ok === true, '默认没放行');
  need(scope.evaluate({ v: '全部' }, web, null).ok === true, '全部没放行');
});
check('按抓取快照比较媒介/分辨率/编码/音频', function () {
  const row = { v: '按当前抓取设定' };
  need(scope.evaluate(row, remux, snap).ok === true, '命中快照被拦：' + JSON.stringify(scope.evaluate(row, remux, snap)));
  const out = scope.evaluate(row, web, snap);
  need(out.ok === false && out.unknown !== true, '未命中快照没拦住：' + JSON.stringify(out));
});
check('没有快照/没有筛选/字段缺失都算无法确认', function () {
  const row = { v: '按当前抓取设定' };
  need(scope.evaluate(row, remux, null).unknown === true, '没快照没标无法确认');
  need(scope.evaluate(row, remux, cs.snapshot({}, 'x')).unknown === true, '空筛选没标无法确认');
  const noAudio = { title: 'Movie 2024 2160p UHD BluRay Remux HEVC-GRP', SearchCategoryName: '电影' };
  need(scope.evaluate(row, noAudio, snap).unknown === true, '缺音频没标无法确认');
});
check('快照冻结后不受站点当前设置影响', function () {
  const row = { v: '按当前抓取设定' };
  const oldSnap = cs.snapshot({ medium: ['webdl'] }, '2026-11-30T00:00:00Z');
  need(scope.evaluate(row, web, oldSnap).ok === true, '旧快照没放行');
  need(scope.evaluate(row, remux, oldSnap).ok === false, '旧快照放行了其他版本');
});
check('旧版指定范围跟随快照，不按旧列表', function () {
  const row = { v: '指定范围', scope: ['webdl'] };
  need(scope.evaluate(row, remux, snap).ok === true, '旧指定范围没跟随快照');
  need(scope.evaluate(row, web, snap).ok === false, '旧指定范围仍按旧列表放行');
});
check('旧版单值仍按媒介过滤', function () {
  need(scope.evaluate({ v: 'Remux' }, remux, null).ok === true, '旧值 Remux 没放行');
  need(scope.evaluate({ v: 'Remux' }, web, null).ok === false, '旧值 Remux 放行了 WEB-DL');
});
for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
