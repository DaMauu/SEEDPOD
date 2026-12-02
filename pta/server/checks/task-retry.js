/* 失败任务自动重试：可恢复错误才重试，15/30/60 分钟退避，最多 3 次。 */
const { shouldRetry, retryDelayMs, MAX_ATTEMPTS } = require('../src/features/tasks/retry-watcher');
const results = [];
function check(name, fn) {
  try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); }
}
function need(c, m) { if (!c) throw new Error(m); }
const now = Date.parse('2026-12-03T00:00:00.000Z');
const task = function (state, data) { return { state: state, createdAt: new Date(now - 3600000).toISOString(), updatedAt: new Date(now - 3600000).toISOString(), data: data || {} }; };

check('失败任务到期才重试', function () {
  need(shouldRetry(task('failed', { retryAt: new Date(now - 1000).toISOString() }), 'UPLOAD_REJECTED', now) === true, '到期没重试');
  need(shouldRetry(task('failed', { retryAt: new Date(now + 60000).toISOString() }), 'UPLOAD_REJECTED', now) === false, '未到期重试了');
});

check('不可恢复错误不重试', function () {
  need(shouldRetry(task('failed', {}), 'RESTRICTED_SOURCE', now) === false, '禁转任务重试了');
  need(shouldRetry(task('failed', {}), 'NO_COOKIE', now) === false, '缺 cookie 重试了');
});

check('最多 3 次', function () {
  need(shouldRetry(task('failed', { retryAttempts: MAX_ATTEMPTS }), 'UPLOAD_REJECTED', now) === false, '超过次数还重试');
});

check('退避 15/30/60 分钟', function () {
  need(retryDelayMs(0) === 15 * 60000, '第一次退避不对');
  need(retryDelayMs(1) === 30 * 60000, '第二次退避不对');
  need(retryDelayMs(2) === 60 * 60000, '第三次退避不对');
});

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
