/* 抓取分页：总数/总页数解析，避免只按空页停。 */
const path = require('path');
const { parseTotal, parseTotalPages } = require(path.join(__dirname, '..', 'src', 'features', 'crawl', 'service.js'));
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
check('解析共 N 条', function () {
  need(parseTotal('共 1,234 条') === 1234, '中文条数没解析');
  need(parseTotal('Total: 5678') === 5678, 'Total 没解析');
  need(parseTotal('Showing 1-50 of 999 results') === 999, 'of results 没解析');
});
check('解析共 N 页，不把页数当条数', function () {
  need(parseTotalPages('共 25 页') === 25, '页数没解析');
  need(parseTotal('共 25 页') === 0, '页数被当成条数');
});
for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
