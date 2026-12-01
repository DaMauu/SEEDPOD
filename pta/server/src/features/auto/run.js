/* 一键任务：把目标版本/类型写进流程，然后调用现有调度阶段。
   不复制抓取/查重/发布逻辑；演练不发布，自动发布仍受 realPublish 闸门控制。 */
const flowConfig = require('../settings/flow-config');
const definitions = require('./definitions');

function applyPreset(ctx, def) {
  const row = ctx.one("SELECT v FROM meta WHERE k = 'flow'");
  const flow = JSON.parse(row ? row.v : 'null') || { sets: {}, rx: {} };
  flow.sets = flow.sets && typeof flow.sets === 'object' ? flow.sets : {};
  const fetchGroups = Array.isArray(flow.sets.fetch) ? flow.sets.fetch : [];
  let group = Array.isArray(fetchGroups[0]) ? fetchGroups[0] : [];
  function ensure(name) {
    let r = group.find(function (x) { return x && x.t === name; });
    if (!r) { r = { t: name, type: 'custom', sel: [] }; group.push(r); }
    if (!Array.isArray(r.sel)) r.sel = [];
    return r;
  }
  ensure('目标版本').sel = [def.targetVersion];
  ensure('类型').sel = def.types.slice();
  fetchGroups[0] = group;
  flow.sets.fetch = fetchGroups;
  ctx.db.prepare("INSERT INTO meta(k, v) VALUES('flow', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(JSON.stringify(flow));
  return flow;
}

async function runAuto(ctx, id, opts) {
  const def = definitions.filter(function (x) { return x.id === id; })[0];
  if (!def) return { ok: false, code: 'NOT_FOUND', message: '没有这个一键方案' };
  if (!def.enabled) return { ok: false, code: 'NOT_READY', message: def.label + ' 还在开发中' };
  if (!ctx.scheduler) return { ok: false, code: 'SCHEDULER_NOT_READY', message: '调度器还没启动' };
  const dryRun = !opts || opts.dryRun !== false;
  const flow = applyPreset(ctx, def);
  const steps = dryRun ? ['crawl', 'screen', 'dedupe', 'review'] : ['crawl', 'screen', 'dedupe', 'review', 'publish'];
  const r = await ctx.scheduler.runNow({
    steps: steps,
    batchLimit: def.max,
    screenLimit: def.max,
    publishLimit: 5
  });
  if (!r.ok) return { ok: false, code: 'SCHEDULER_BUSY', message: r.error };
  return { ok: true, data: { preset: def, dryRun: dryRun, steps: r.steps, flow: flowConfig.fromSets(flow.sets || {}) } };
}

module.exports = { runAuto: runAuto, applyPreset: applyPreset };
