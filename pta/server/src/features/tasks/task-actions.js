/* 任务操作：暂停/继续/取消/重试。只改状态和记录，不直接发请求。 */
const { CreateTaskStore } = require('./task-store');

function storeOf(ctx) { return CreateTaskStore(ctx.db); }
function PauseTask(ctx, id) {
  const store = storeOf(ctx);
  const t = store.get(id);
  if (!t) return { ok: false, code: 'NOT_FOUND', message: '任务不存在' };
  if (t.type !== 'publish') return { ok: false, code: 'BAD_TYPE', message: '只有发布任务能暂停' };
  if (['downloading', 'uploading'].indexOf(t.state) < 0) return { ok: false, code: 'BAD_STATE', message: '当前状态不能暂停：' + t.state };
  store.updateData(t.id, { resumeState: t.state });
  return { ok: true, task: store.updateState(t.id, 'paused', { code: 'PAUSED', message: '手动暂停' }) };
}
function ResumeTask(ctx, id) {
  const store = storeOf(ctx);
  const t = store.get(id);
  if (!t) return { ok: false, code: 'NOT_FOUND', message: '任务不存在' };
  if (t.state !== 'paused') return { ok: false, code: 'BAD_STATE', message: '任务不在暂停状态' };
  const to = t.data && t.data.resumeState === 'uploading' ? 'uploading' : 'downloading';
  return { ok: true, task: store.updateState(t.id, to, { code: 'RESUMED', message: '手动继续' }) };
}
function CancelTask(ctx, id) {
  const store = storeOf(ctx);
  const t = store.get(id);
  if (!t) return { ok: false, code: 'NOT_FOUND', message: '任务不存在' };
  if (t.state === 'done' || t.state === 'cancelled') return { ok: false, code: 'BAD_STATE', message: '任务已结束' };
  return { ok: true, task: store.updateState(t.id, 'cancelled', { code: 'CANCELLED', message: '手动取消' }) };
}
function RetryTask(ctx, id) {
  const store = storeOf(ctx);
  const t = store.get(id);
  if (!t) return { ok: false, code: 'NOT_FOUND', message: '任务不存在' };
  if (t.state !== 'failed') return { ok: false, code: 'BAD_STATE', message: '只有失败任务能重试' };
  store.updateData(t.id, { message: '', error: '', retryAt: new Date().toISOString() });
  return { ok: true, task: store.updateState(t.id, 'precheck', { code: 'RETRY', message: '手动重试' }) };
}

module.exports = { PauseTask, ResumeTask, CancelTask, RetryTask };
