/* PublishTask 下载段：预检 → 资料包 → 下载决策 → 下载 → source_ready。
   上传/回查/HR 由后续执行器接；这里不复制发布逻辑。 */
const { CreateTaskStore } = require('./task-store');
const { IsTargetReady } = require('../publish/release-gates');

function loadQueue(ctx, id) {
  const row = ctx.one('SELECT id, status, data FROM queue WHERE id = ?', String(id || ''));
  return row ? { id: row.id, status: row.status, data: ctx.jparse(row.data) || {} } : null;
}

async function StartPublishTask(ctx, taskId) {
  const store = CreateTaskStore(ctx.db);
  const task = store.get(taskId);
  if (!task) return { ok: false, code: 'NOT_FOUND', message: '任务不存在' };
  if (task.type !== 'publish') return { ok: false, code: 'BAD_TYPE', message: '不是发布任务' };
  let cur = task;
  const go = function (state, meta) {
    cur = store.updateState(cur.id, state, meta || {});
    return cur;
  };
  if (cur.state === 'created') cur = go('precheck', { code: 'PRECHECK' });
  const q = loadQueue(ctx, cur.queueId);
  if (!q) { cur = go('needs_review', { code: 'QUEUE_NOT_FOUND', message: '队列条目不存在' }); return { ok: false, code: 'QUEUE_NOT_FOUND', task: cur }; }
  const it = q.data;
  const missing = Array.isArray(it.review && it.review.missing) ? it.review.missing.filter(Boolean) : [];
  if (!it.review || it.review.ok !== true || missing.length) {
    cur = go('needs_review', { code: 'NOT_REVIEWED', message: '终审未通过' }); return { ok: false, code: 'NOT_REVIEWED', task: cur };
  }
  if (!it.targetSite) { cur = go('needs_review', { code: 'NO_TARGET', message: '没有目标站' }); return { ok: false, code: 'NO_TARGET', task: cur }; }
  const gate = IsTargetReady(it);
  if (!gate.ok) { cur = go('needs_review', { code: 'TARGET_NOT_READY', message: gate.message }); return { ok: false, code: 'TARGET_NOT_READY', task: cur }; }
  if (cur.state === 'precheck') cur = go('preparing_package', { code: 'PACKAGE_PREPARE' });
  if (!it.title) { cur = go('needs_review', { code: 'NO_TITLE', message: '没有标题' }); return { ok: false, code: 'NO_TITLE', task: cur }; }
  cur = go('package_ready', { code: 'PACKAGE_READY' });
  cur = go('evaluate_download', { code: 'DOWNLOAD_EVALUATE', data: { seeders: Number(it.seeders) || 0, sizeBytes: Number(it.sizeBytes) || 0 } });
  if (!Number(it.seeders)) {
    cur = go('deferred', { code: 'NO_SEEDERS', message: '做种人数为 0，先不下' });
    return { ok: true, deferred: true, task: cur };
  }
  cur = go('downloading', { code: 'DOWNLOAD_START' });
  if (!ctx.publisher) { cur = go('failed', { code: 'NO_PUBLISHER', message: '发布服务未就绪' }); return { ok: false, task: cur }; }
  let src;
  try { src = await ctx.publisher.ensureSource(cur.queueId, {}); }
  catch (e) { src = { ok: false, code: 'SOURCE_EXCEPTION', message: String(e && e.message || e).slice(0, 160) }; }
  if (!src.ok) {
    cur = go('failed', { code: src.code || 'SOURCE_FAILED', message: src.message || '源种检查失败' });
    return { ok: false, task: cur };
  }
  if (src.complete) cur = go('source_ready', { code: 'SOURCE_READY', data: { source: src } });
  else cur = go('downloading', { code: 'DOWNLOADING', data: { source: src } });
  return { ok: true, task: cur, source: src };
}

module.exports = { StartPublishTask: StartPublishTask, loadQueue: loadQueue };
