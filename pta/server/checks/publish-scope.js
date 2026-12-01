/* 发布版本范围：统一读全局目标版本；缺媒介算无法确认。 */
const path = require('path');
const scope = require(path.join(__dirname, '..', 'src', 'features', 'publish', 'scope.js'));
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
check('认不出媒介不自动发', function () {
  const noMedium = { title: 'Movie 2024', SearchCategoryName: '电影' };
  const out = scope.evaluate({ sel: ['Remux'] }, noMedium);
  need(out.ok === false, '认不出媒介仍放行：' + JSON.stringify(out));
});
check('旧版单值仍按媒介过滤', function () {
  need(scope.evaluate({ v: 'Remux' }, remux).ok === true, '旧值 Remux 没放行');
  need(scope.evaluate({ v: 'Remux' }, web).ok === false, '旧值 Remux 放行了 WEB-DL');
});

check('音乐/游戏/书籍目标按内容筛', function () {
  need(scope.evaluate({ sel: ['无损音乐'] }, { title: 'Album 2024 FLAC' }).ok === true, 'FLAC 没放行');
  need(scope.evaluate({ sel: ['无损音乐'] }, { title: 'Album 2024 MP3' }).ok === false, 'MP3 放行了');
  need(scope.evaluate({ sel: ['Win游戏'] }, { title: 'Game-PC-CODEX' }).ok === true, 'PC 游戏没放行');
  need(scope.evaluate({ sel: ['Win游戏'] }, { title: 'Game-PS5' }).ok === false, 'PS5 放行了');
  need(scope.evaluate({ sel: ['TXT书籍'] }, { title: 'Novel.txt' }).ok === true, 'TXT 没放行');
  need(scope.evaluate({ sel: ['TXT书籍'] }, { title: 'Novel.epub' }).ok === false, 'EPUB 放行了');
});

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
