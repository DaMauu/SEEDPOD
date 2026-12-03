/* 失败发布任务自动重试：只重试可恢复错误，15/30/60 分钟退避，最多 3 次。
   已提交成功的目标站由 uploadMany 的幂等跳过，不会重复上传。 */
const { CreateTaskStore } = require('./task-store');
const { RetryTask } = require('./task-actions');
const { StartPublishTask, ContinuePublishTask } = require('./publish-task');

const MAX_ATTEMPTS = 3;
const BASE_MINUTES = 15;
const NON_RETRY = [
  'RESTRICTED_SOURCE', 'NOT_REVIEWED', 'NO_TARGET', 'TARGET_NOT_READY',
  'REAL_PUBLISH_DISABLED', 'LOGIN_REQUIRED', 'NO_COOKIE', 'BAD_TYPE', 'NOT_FOUND',
  'NO_TITLE', 'NO_TITLE_SOURCE'
];

function retryDelayMs(attempts) {
  const mins = Math.min(240, BASE_MINUTES * Math.pow(2, Math.max(0, Number(attempts) || 0)));
  return mins * 60000;
}
function shouldRetry(task, code, nowMs) {
  if (!task || task.state !== 'failed') return false;
  if (NON_RETRY.indexOf(String(code || '')) >= 0) return false;
  const data = task.data || {};
  if ((Number(data.retryAttempts) || 0) >= MAX_ATTEMPTS) return false;
  const at = Date.parse(data.retryAt || '') || 0;
  return !at || nowMs >= at;
}

function StartRetryWatcher(ctx, opts) {
  const o = opts || {};
  const store = CreateTaskStore(ctx.db);
  const interval = Math.max(10000, Math.min(3600000, Number(o.intervalMs) || 60000));
  let running = false;
  let timer = null;
  async function tick() {
    if (running) return { skipped: true };
    running = true;
    const out = { checked: 0, retried: [], scheduled: [], failed: [], skipped: [] };
    try {
      const tasks = store.list({ type: 'publish', state: 'failed', limit: 20 });
      out.checked = tasks.length;
      for (const task of tasks) {
        const ev = ctx.one('SELECT code, message FROM task_events WHERE task_id = ? ORDER BY id DESC LIMIT 1', task.id) || {};
        const code = String(ev.code || '');
        const data = task.data || {};
        const attempts = Number(data.retryAttempts) || 0;
        if (NON_RETRY.indexOf(code) >= 0 || attempts >= MAX_ATTEMPTS) { out.skipped.push(task.id); continue; }
        if (!data.retryAt) {
          const base = Date.parse(task.updatedAt || task.createdAt || '') || Date.now();
          const retryAt = new Date(base + retryDelayMs(attempts)).toISOString();
          store.updateData(task.id, { retryAttempts: attempts, retryAt: retryAt, retryCode: code });
          out.scheduled.push(task.id);
          continue;
        }
        if (!shouldRetry(task, code, Date.now())) { out.skipped.push(task.id); continue; }
        const rt = RetryTask(ctx, task.id);
        if (!rt.ok) { out.skipped.push(task.id); continue; }
        out.retried.push(task.id);
        let r;
        try { r = await StartPublishTask(ctx, task.id); }
        catch (e) { r = { ok: false, task: store.get(task.id) }; }
        let cur = r && r.task ? r.task : store.get(task.id);
        if (cur && cur.state === 'source_ready') {
          try { await ContinuePublishTask(ctx, task.id); } catch (e) { /* 失败由任务记录 */ }
          cur = store.get(task.id);
        }
        if (cur && cur.state === 'failed') {
          const next = attempts + 1;
          store.updateData(task.id, {
            retryAttempts: next,
            retryAt: new Date(Date.now() + retryDelayMs(next)).toISOString(),
            retryCode: code
          });
          out.failed.push(task.id);
        }
      }
    } finally { running = false; }
    return out;
  }
  function start() {
    if (timer) return timer;
    timer = setInterval(function () { tick().catch(function () { /* 单次失败不拖死 */ }); }, interval);
    if (timer.unref) timer.unref();
    return timer;
  }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  return { tick: tick, start: start, stop: stop, intervalMs: interval };
}

module.exports = { StartRetryWatcher, shouldRetry, retryDelayMs, MAX_ATTEMPTS };
