/* 发布版本范围：统一读全局目标版本；缺媒介算无法确认。 */
const path = require('path');
const scope = require(path.join(__dirname, '..', 'src', 'features', 'publish', 'scope.js'));
const TargetVersion = require(path.join(__dirname, '..', 'src', 'features', 'media', 'TargetVersion'));
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
const remux = { title: 'Movie 2024 2160p UHD BluRay Remux HEVC TrueHD-GRP', SearchCategoryName: '电影' };
const web = { title: 'Movie 2024 1080p WEB-DL H.264 AAC-GRP', SearchCategoryName: '电影' };
const full = { title: 'Movie 2024 2160p UHD BluRay Full Disc HEVC-GRP', SearchCategoryName: '电影' };
check('全部默认放行', function () {
  need(scope.evaluate({}, remux).ok === true, '默认没放行');
  need(scope.evaluate({ sel: ['全部'] }, web).ok === true, '全部没放行');
});
check('目标版本只放行同媒介', function () {
  need(scope.evaluate({ sel: ['Remux'] }, remux).ok === true, 'Remux 被拦');
  need(scope.evaluate({ sel: ['Remux'] }, web).ok === false, 'WEB-DL 被放行');
  need(scope.evaluate({ sel: ['原盘'] }, full).ok === true, '原盘被拦');
  need(scope.evaluate({ sel: ['原盘'] }, remux).ok === false, '原盘放行了 Remux');
});
check('原盘先放 Blu-ray 候选，终审再用 fullDisc 确认', function () {
  const bluray = { title: 'Movie 2024 1080p Blu-ray AVC DTS-HD', SearchCategoryName: '电影' };
  const cand = TargetVersion.Match(bluray, { key: 'full_disc', label: '原盘' }, { allowFullDiscCandidate: true });
  need(cand.ok === true && cand.candidate === true, 'Blu-ray 候选没放行：' + JSON.stringify(cand));
  need(TargetVersion.Match(bluray, { key: 'full_disc', label: '原盘' }).ok === false, '没确认原盘就严格放行');
  const confirmed = Object.assign({}, bluray, { fullDisc: true });
  need(TargetVersion.Match(confirmed, { key: 'full_disc', label: '原盘' }).ok === true, '确认原盘后仍被拦');
});

check('认不出媒介不自动发', function () {
  const noMedium = { title: 'Movie 2024', SearchCategoryName: '电影' };
  const out = scope.evaluate({ sel: ['Remux'] }, noMedium);
  need(out.ok === false, '认不出媒介仍放行：' + JSON.stringify(out));
});
check('旧版单值仍按媒介过滤', function () {
  need(scope.evaluate({ v: 'Remux' }, remux).ok === true, '旧值 Remux 没放行');
  need(scope.evaluate({ v: 'Remux' }, web).ok === false, '旧值 Remux 放行了 WEB-DL');
});
for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
