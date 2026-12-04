/* HR 监视器：只查 publish / hr，更新 qB 做种统计；有明确规则且达标才 done。
   没有 minHours/minRatio 时保持 hr，不猜站点要求。 */
const { CreateTaskStore } = require('./task-store');
const { Evaluate } = require('./hr-policy');

function StartHrWatcher(ctx, opts) {
  const o = opts || {};
  const store = CreateTaskStore(ctx.db);
  const interval = Math.max(5000, Math.min(3600000, Number(o.intervalMs) || 60000));
  let running = false;
  let timer = null;
  async function tick() {
    if (running) return { skipped: true };
    running = true;
    const out = { checked: 0, done: [], waiting: [], errors: [] };
    try {
      const tasks = store.list({ type: 'publish', state: 'hr', limit: 50 });
      out.checked = tasks.length;
      for (const task of tasks) {
        if (!task.queueId || !ctx.publisher) continue;
        let src;
        try { src = await ctx.publisher.ensureSource(task.queueId, {}); }
        catch (e) { src = { ok: false, code: 'SOURCE_EXCEPTION', message: String(e && e.message || e).slice(0, 160) }; }
        if (!src.ok) {
          store.updateData(task.id, { hr: Object.assign({}, task.data.hr || {}, { lastAt: new Date().toISOString(), lastError: src.message || src.code || '统计失败' }) });
          out.errors.push(task.id);
          continue;
        }
        const rule = (task.data && task.data.hr) || {};
        const check = Evaluate(src, rule);
        const hr = Object.assign({}, rule, {
          lastAt: new Date().toISOString(),
          stats: { seedingTime: src.seedingTime || 0, ratio: src.ratio || 0, uploaded: src.uploaded || 0, downloaded: src.downloaded || 0, state: src.state || '' },
          check: check
        });
        if (check.unknown && !rule.unknownAlertedAt) {
          hr.unknownAlertedAt = new Date().toISOString();
          if (ctx.notify) {
            try {
              ctx.notify.send('task.failed', '无人之境 HR 规则未解析：任务 ' + task.id + ' 保持 hr，需人工补规则', { taskId: task.id, queueId: task.queueId })
                .catch(function () { /* 通知失败不影响 HR 监控 */ });
            } catch (e) { /* 通知失败不影响 HR 监控 */ }
          }
        }
        store.updateData(task.id, { hr: hr }, { code: 'HR_STATS', data: { hr: hr } });
        if (check.ok) {
          store.updateState(task.id, 'done', { code: 'HR_DONE', message: 'HR 达标', data: { hr: hr } });
          out.done.push(task.id);
        } else out.waiting.push(task.id);
      }
    } finally { running = false; }
    return out;
  }
  function start() {
    if (timer) return timer;
    timer = setInterval(function () { tick().catch(function () { /* 单次失败不拖死监视器 */ }); }, interval);
    if (timer.unref) timer.unref();
    return timer;
  }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  return { tick: tick, start: start, stop: stop, intervalMs: interval };
}

module.exports = { StartHrWatcher };
