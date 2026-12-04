/* 种子保留清理：只挑完成/取消超过 TTL、且没有活动任务引用的 hash。 */
const { pickExpiredHashes, sourceHashOf } = require('../src/features/tasks/torrent-retention');
const DAY = 24 * 3600 * 1000;
const results = [];
function check(name, fn) {
  try { fn(); results.push([true, name, '']); }
  catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); }
}
function need(c, m) { if (!c) throw new Error(m); }
const now = Date.parse('2026-12-03T00:00:00.000Z');
const task = function (state, daysAgo, data) {
  return { state: state, updatedAt: new Date(now - daysAgo * DAY).toISOString(), data: data || {} };
};

check('完成超过 7 天进入清理', function () {
  const list = [task('done', 8, { source: { hash: 'a'.repeat(40) } })];
  need(pickExpiredHashes(list, now, 7).length === 1, '完成的旧任务没进入清理');
});

check('完成未满 7 天不清理', function () {
  const list = [task('done', 6, { source: { hash: 'b'.repeat(40) } })];
  need(pickExpiredHashes(list, now, 7).length === 0, '未到期的任务被清了');
});

check('活动任务和 HR 保护同 hash', function () {
  const list = [
    task('done', 8, { source: { hash: 'c'.repeat(40) } }),
    task('hr', 1, { source: { hash: 'c'.repeat(40) } }),
    task('downloading', 30, { source: { hash: 'd'.repeat(40) } })
  ];
  need(pickExpiredHashes(list, now, 7).length === 0, '活动任务引用的 hash 被清了');
});

check('取消超过 7 天也清理', function () {
  const list = [task('cancelled', 9, { sourceState: { hash: 'e'.repeat(40) } })];
  need(pickExpiredHashes(list, now, 7).length === 1, '取消的旧任务没进入清理');
});

check('从 sourceState/upload 取 hash', function () {
  need(sourceHashOf({ data: { sourceState: { hash: 'f'.repeat(40) } } }) === 'f'.repeat(40), 'sourceState hash 没取到');
  need(sourceHashOf({ data: { upload: { sourceTorrent: { infohash: '1'.repeat(40) } } } }) === '1'.repeat(40), 'upload hash 没取到');
  need(sourceHashOf({ data: {} }) === '', '空任务不该编 hash');
});

check('辅种 target hash 也进入清理', function () {
  const src = '2'.repeat(40), tgt = '3'.repeat(40), cs = '4'.repeat(40);
  const data = { source: { hash: src }, targetResults: { 'a.example': { publishedTorrent: { infohash: tgt }, crossseed: { targetHash: cs } } } };
  const out = pickExpiredHashes([task('done', 8, data)], now, 7);
  need(out.indexOf(src) >= 0 && out.indexOf(tgt) >= 0 && out.indexOf(cs) >= 0, 'target/crossseed hash 没进清理：' + JSON.stringify(out));
});

check('failed/needs_review 超过 7 天也清理', function () {
  const f = '5'.repeat(40), n = '6'.repeat(40);
  const out = pickExpiredHashes([
    task('failed', 8, { source: { hash: f } }),
    task('needs_review', 8, { source: { hash: n } })
  ], now, 7);
  need(out.indexOf(f) >= 0 && out.indexOf(n) >= 0, 'failed/needs_review 没进清理：' + JSON.stringify(out));
});

check('failed/needs_review 未满 7 天保留', function () {
  const f = '7'.repeat(40), n = '8'.repeat(40);
  const out = pickExpiredHashes([
    task('failed', 2, { source: { hash: f } }),
    task('needs_review', 2, { source: { hash: n } })
  ], now, 7);
  need(out.length === 0, '未到期 failed/needs_review 被清了：' + JSON.stringify(out));
});

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
