/* CrawlTask: 一个来源站的一页抓取任务；只包现有抓取服务，不复制解析逻辑。 */
const { CreateTaskStore } = require('./task-store');

async function RunCrawlTask(ctx, opts) {
  const o = opts || {};
  const host = String(o.siteHost || o.host || '').trim().toLowerCase();
  if (!host) return { ok: false, code: 'BAD_HOST', message: 'siteHost 必填' };
  if (!ctx.allowReal || !ctx.allowReal('realCrawl')) return { ok: false, code: 'REAL_CRAWL_DISABLED', message: '真抓取还没打开' };
  const store = CreateTaskStore(ctx.db);
  const task = store.create({
    type: 'crawl',
    parentId: o.parentId || '',
    site: host,
    data: { siteHost: host, page: Number(o.page) || 1, limit: Number(o.limit) || 500, detail: !!o.detail }
  });
  store.updateState(task.id, 'running', { code: 'CRAWL_START', message: host });
  let r;
  try {
    r = await ctx.crawl.crawlOnce(host, {
      page: o.page,
      limit: o.limit,
      detail: o.detail,
      detailLimit: o.detailLimit,
      SearchCategoryIndex: o.SearchCategoryIndex
    });
  } catch (e) {
    const failed = store.updateState(task.id, 'failed', { code: 'CRAWL_EXCEPTION', message: String(e && e.message || e).slice(0, 500) });
    return { ok: false, code: 'CRAWL_EXCEPTION', message: String(e && e.message || e), task: failed };
  }
  if (r && r.err) {
    const failed = store.updateState(task.id, 'failed', { code: r.err.code || 'CRAWL_FAILED', message: r.err.message || '抓取失败', data: { result: r } });
    return { ok: false, code: r.err.code || 'CRAWL_FAILED', message: r.err.message || '抓取失败', task: failed };
  }
  store.updateState(task.id, 'ingested', { code: 'CRAWL_INGESTED', data: { result: r } });
  store.updateState(task.id, 'filtered', { code: 'CRAWL_FILTERED', data: { result: r } });
  const done = store.updateState(task.id, 'done', { code: 'CRAWL_DONE', data: { result: r } });
  return { ok: true, task: done, result: r };
}

module.exports = { RunCrawlTask };
