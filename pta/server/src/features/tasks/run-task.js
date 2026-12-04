/* RunTask: 一次自动运行的父任务。
   当前只负责：创建 CrawlTask → 从队列生成 PublishTask；发布任务执行器下一步接。 */
const { CreateTaskStore } = require('./task-store');
const { RunCrawlTask } = require('./crawl-task');
const { CreatePublishTasksFromQueue } = require('./task-factory');
const { StartPublishTask } = require('./publish-task');

async function RunAutoTask(ctx, opts) {
  const o = opts || {};
  const store = CreateTaskStore(ctx.db);
  const run = store.create({ type: 'run', data: { siteHost: o.siteHost || '', limit: Number(o.limit) || 50 } });
  store.updateState(run.id, 'running', { code: 'RUN_START' });
  const crawl = await RunCrawlTask(ctx, {
    parentId: run.id,
    siteHost: o.siteHost,
    page: o.page,
    limit: o.limit,
    detail: o.detail,
    detailLimit: o.detailLimit
  });
  if (!crawl.ok) {
    const failed = store.updateState(run.id, 'failed', { code: crawl.code || 'CRAWL_FAILED', message: crawl.message || '抓取失败', data: { crawlTask: crawl.task && crawl.task.id } });
    return { ok: false, code: crawl.code || 'CRAWL_FAILED', message: crawl.message || '抓取失败', run: failed, crawl: crawl };
  }
  const factory = CreatePublishTasksFromQueue(ctx, { limit: o.limit, parentId: run.id });
  if (factory.created.length) {
    /* 创建后立即启动，不能只停在 created 等人工点“开始” */
    let started = 0;
    for (const id of factory.created) {
      try { const r = await StartPublishTask(ctx, id); if (r.ok) started++; } catch (e) { /* 失败由任务自身记录 */ }
    }
    const waiting = store.updateState(run.id, 'waiting', { code: 'RUN_WAITING_PUBLISH', data: { crawlTask: crawl.task.id, publishTasks: factory.created, started: started, factory: factory } });
    return { ok: true, run: waiting, crawl: crawl, factory: factory, started: started };
  }
  const done = store.updateState(run.id, 'done', { code: 'RUN_DONE', data: { crawlTask: crawl.task.id, factory: factory } });
  return { ok: true, run: done, crawl: crawl, factory: factory };
}

module.exports = { RunAutoTask };
