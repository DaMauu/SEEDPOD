/* 下载监视器：只盯 publish / downloading，不靠调度器轮次。
   完成 → source_ready；失败 → failed；其余状态不动。 */
const { CreateTaskStore } = require('./task-store');

function StartDownloadWatcher(ctx, opts) {
  const o = opts || {};
  const store = CreateTaskStore(ctx.db);
  const interval = Math.max(1000, Math.min(60000, Number(o.intervalMs) || 3000));
  const maxDownloadMs = Math.max(3600000, Number(o.maxDownloadHours || 168) * 3600000);
  let running = false;
  let timer = null;
  /* 源种在任务创建时就已下完的，状态会直接是 source_ready；
     这里主动续跑，避免只盯 downloading 时任务永远停住 */
  const lastResume = new Map();
  async function tick() {
    if (running) return { skipped: true };
    running = true;
    const out = { checked: 0, ready: [], resumed: [], failed: [] };
    try {
      const readyTasks = store.list({ type: 'publish', state: 'source_ready', limit: 50 });
      for (const task of readyTasks) {
        if (typeof ctx.taskContinue !== 'function') break;
        const last = lastResume.get(task.id) || 0;
        if (last && Date.now() - last < 30000) continue;
        lastResume.set(task.id, Date.now());
        try {
          const r = await ctx.taskContinue(task.id);
          out.resumed.push({ id: task.id, ok: !!(r && r.ok), state: r && r.task && r.task.state });
        } catch (e) { /* 下次 tick 再试，避免异常把监视器拖死 */ }
      }
      const tasks = store.list({ type: 'publish', state: 'downloading', limit: 50 });
      out.checked = tasks.length;
      for (const task of tasks) {
        if (!task.queueId) continue;
        const started = Date.parse((task.data && task.data.downloadStartedAt) || '') || 0;
        if (started && Date.now() - started > maxDownloadMs) {
          store.updateState(task.id, 'failed', { code: 'DOWNLOAD_TIMEOUT', message: '下载超过 ' + Math.round(maxDownloadMs / 3600000) + ' 小时未完成' });
          out.failed.push(task.id);
          continue;
        }
        let r;
        try { r = await ctx.publisher.ensureSource(task.queueId, {}); }
        catch (e) { r = { ok: false, code: 'SOURCE_EXCEPTION', message: String(e && e.message || e).slice(0, 160) }; }
        if (!r.ok) {
          store.updateState(task.id, 'failed', { code: r.code || 'SOURCE_FAILED', message: r.message || '源种检查失败' });
          out.failed.push(task.id);
          continue;
        }
        if (r.complete) {
          store.updateState(task.id, 'source_ready', { code: 'SOURCE_READY', data: { source: r } });
          out.ready.push(task.id);
          if (typeof ctx.taskContinue === 'function') {
            try { await ctx.taskContinue(task.id); }
            catch (e) { /* 继续失败由任务自身记录，不拖死监视器 */ }
          }
        }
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

module.exports = { StartDownloadWatcher };
