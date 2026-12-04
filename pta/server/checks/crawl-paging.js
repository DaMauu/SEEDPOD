/* 抓取分页：总数/总页数解析，避免只按空页停。 */
const path = require('path');
const { parseTotal, parseTotalPages, dailyLimitHit } = require(path.join(__dirname, '..', 'src', 'features', 'crawl', 'service.js'));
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
check('每日上限：站点和全局都生效', function () {
  const lim = { dailySite: 20, dailyAll: 100 };
  const state = { a: { day: '2026-12-04', dayCount: 20 }, b: { day: '2026-12-04', dayCount: 5 } };
  need(dailyLimitHit(state, 'a', '2026-12-04', lim).hit === true, '站点到 20 没停');
  need(dailyLimitHit(state, 'b', '2026-12-04', lim).hit === false, '站点 5/全局 25 不该停');
  state.b.dayCount = 80;
  need(dailyLimitHit(state, 'b', '2026-12-04', lim).hit === true, '全局到 100 没停');
  state.a.dayCount = 19; state.b.dayCount = 0;
  need(dailyLimitHit(state, 'b', '2026-12-04', lim).hit === false, '站点 0/全局 19 不该停');
});
for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
