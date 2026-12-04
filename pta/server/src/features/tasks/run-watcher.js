/* RunTask 收尾：子任务全部结束后，父任务自动 done / partial_failed / failed。 */
const { CreateTaskStore } = require('./task-store');
const TaskStates = require('./task-states');

function StartRunWatcher(ctx, opts) {
  const o = opts || {};
  const store = CreateTaskStore(ctx.db);
  const interval = Math.max(2000, Math.min(60000, Number(o.intervalMs) || 5000));
  let running = false;
  let timer = null;
  async function tick() {
    if (running) return { skipped: true };
    running = true;
    const out = { checked: 0, done: [], partial: [], failed: [] };
    try {
      const runs = store.list({ type: 'run', state: 'waiting', limit: 50 });
      out.checked = runs.length;
      for (const run of runs) {
        const kids = store.children(run.id).filter(function (t) { return t.type === 'publish'; });
        if (!kids.length) continue;
        const active = kids.filter(function (t) { return TaskStates.IsActive('publish', t.state); });
        if (active.length) continue;
        const failed = kids.filter(function (t) { return t.state === 'failed'; }).length;
        const needsReview = kids.filter(function (t) { return t.state === 'needs_review'; }).length;
        const skipped = kids.filter(function (t) { return t.state === 'skipped'; }).length;
        const done = kids.filter(function (t) { return t.state === 'done'; }).length;
        const state = (failed || needsReview) ? ((done || skipped) ? 'partial_failed' : 'failed') : 'done';
        store.updateState(run.id, state, { code: 'RUN_FINISHED', data: { total: kids.length, done: done, skipped: skipped, failed: failed, needsReview: needsReview } });
        if (ctx.notify && (state === 'failed' || state === 'partial_failed')) {
          try {
            ctx.notify.send('task.failed', '无人之境 任务' + (state === 'partial_failed' ? '部分失败' : '失败') + '：完成 ' + done + ' / 跳过 ' + skipped + ' / 失败 ' + failed + ' / 待人工 ' + needsReview, { runId: run.id, done: done, skipped: skipped, failed: failed, needsReview: needsReview })
              .catch(function () { /* 通知失败不影响任务 */ });
          } catch (e) { /* 通知失败不影响任务 */ }
        }
        if (state === 'done') out.done.push(run.id);
        else if (state === 'partial_failed') out.partial.push(run.id);
        else out.failed.push(run.id);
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

module.exports = { StartRunWatcher };
