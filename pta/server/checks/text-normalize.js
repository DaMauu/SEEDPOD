/* 文本归一：大小写、全半角、空格；只影响比较，不改显示原文。 */
const path = require('path');
const { NormalizeText, NormalizeToken, NormalizeDisplayText, SameText } = require(path.join(__dirname, '..', 'src', 'shared', 'text-normalize.js'));
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
check('大小写和空格归一', function () {
  need(NormalizeText('  Movie  ') === 'movie', '首尾空格/大小写没归一');
  need(SameText('MOVIE', 'movie') === true, 'SameText 没忽略大小写');
  need(SameText('WEB-DL', 'web dl') === false, '普通文本不应抹掉连字符');
});
check('全角转半角，显示保留大小写', function () {
  need(NormalizeText('ＭＯＶＩＥ') === 'movie', '全角没转半角');
  need(NormalizeDisplayText('  Movie   Title ') === 'Movie Title', '显示文本被转小写或空格没整理');
});
check('Token 去掉空格/下划线/点/横线', function () {
  need(NormalizeToken('H.264/AVC') === 'h264/avc', 'Token 处理不对');
  need(NormalizeToken('WEB-DL') === 'webdl', 'Token 没去掉横线');
  need(NormalizeToken('Blu Ray') === 'bluray', 'Token 没去掉空格');
});
for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
