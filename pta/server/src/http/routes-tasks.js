/* 任务接口：任务列表/详情/事件，和从队列生成发布任务。 */
const { CreateTaskStore } = require('../features/tasks/task-store');
const { CreatePublishTasksFromQueue } = require('../features/tasks/task-factory');
const { RunCrawlTask } = require('../features/tasks/crawl-task');
const { RunAutoTask } = require('../features/tasks/run-task');
const { StartPublishTask, ContinuePublishTask } = require('../features/tasks/publish-task');
const actions = require('../features/tasks/task-actions');

module.exports = function (app, ctx) {
  const { ok, bad } = ctx;
  const store = CreateTaskStore(ctx.db);
  app.get('/api/tasks', async (req) => ok(store.list({
    type: req.query.type,
    state: req.query.state,
    limit: req.query.limit
  })));
  app.get('/api/tasks/:id', async (req, reply) => {
    const t = store.get(req.params.id);
    if (!t) return bad(reply, 'NOT_FOUND', '任务不存在', 404);
    return ok({ task: t, events: store.events(t.id) });
  });
  app.post('/api/tasks/from-queue', async (req) => {
    const b = req.body || {};
    return ok(CreatePublishTasksFromQueue(ctx, { limit: b.limit }));
  });
  app.post('/api/tasks/crawl', async (req, reply) => {
    const r = await RunCrawlTask(ctx, req.body || {});
    if (!r.ok) return bad(reply, r.code || 'CRAWL_FAILED', r.message || '抓取失败', 409);
    return ok(r);
  });
  app.post('/api/tasks/run', async (req, reply) => {
    const r = await RunAutoTask(ctx, req.body || {});
    if (!r.ok) return bad(reply, r.code || 'RUN_FAILED', r.message || '运行失败', 409);
    return ok(r);
  });
  app.post('/api/tasks/:id/start', async (req, reply) => {
    const r = await StartPublishTask(ctx, req.params.id);
    if (!r.ok) return bad(reply, r.code || 'TASK_FAILED', (r.task && r.task.data && r.task.data.message) || '任务启动失败', 409);
    return ok(r);
  });
  ['pause', 'cancel'].forEach(function (name) {
    app.post('/api/tasks/:id/' + name, async (req, reply) => {
      const fn = { pause: actions.PauseTask, cancel: actions.CancelTask }[name];
      const r = fn(ctx, req.params.id);
      if (!r.ok) return bad(reply, r.code || 'TASK_FAILED', r.message || '操作失败', 409);
      return ok(r);
    });
  });
  app.post('/api/tasks/:id/retry', async (req, reply) => {
    const r = actions.RetryTask(ctx, req.params.id);
    if (!r.ok) return bad(reply, r.code || 'TASK_FAILED', r.message || '操作失败', 409);
    /* 手动重试不能只停在 precheck：立刻走 StartPublishTask，和自动重试保持一致 */
    let started;
    try { started = await StartPublishTask(ctx, req.params.id); }
    catch (e) { started = { ok: false, code: 'TASK_START_FAILED', message: String(e && e.message || e).slice(0, 160), task: store.get(req.params.id) }; }
    return ok({ task: started.task || store.get(req.params.id), started: !!started.ok, start: started });
  });
  app.post('/api/tasks/:id/resume', async (req, reply) => {
    const r = actions.ResumeTask(ctx, req.params.id);
    if (!r.ok) return bad(reply, r.code || 'TASK_FAILED', r.message || '操作失败', 409);
    /* 老数据可能停在 paused(uploading)；恢复后要真正继续上传/回查 */
    if (r.task && r.task.state === 'uploading') {
      const c = await ContinuePublishTask(ctx, req.params.id);
      return ok(c);
    }
    return ok(r);
  });
  app.post('/api/tasks/:id/hr-rule', async (req, reply) => {
    const t = store.get(req.params.id);
    if (!t) return bad(reply, 'NOT_FOUND', '任务不存在', 404);
    const b = req.body || {};
    const hr = Object.assign({}, (t.data && t.data.hr) || {}, { minHours: Math.max(0, Number(b.minHours) || 0), minRatio: Math.max(0, Number(b.minRatio) || 0) });
    return ok(store.updateData(t.id, { hr: hr }, { code: 'HR_RULE', message: '设置 HR 规则' }));
  });
  app.post('/api/tasks/:id/continue', async (req, reply) => {
    const r = await ContinuePublishTask(ctx, req.params.id);
    if (!r.ok) return bad(reply, r.code || 'TASK_FAILED', (r.task && r.task.data && r.task.data.message) || '任务继续失败', 409);
    return ok(r);
  });
};
