/* 一键任务接口：列方案、跑演练/自动发布。 */
const { runAuto } = require('../features/auto/run');
const definitions = require('../features/auto/definitions');

module.exports = function (app, ctx) {
  const { ok, bad } = ctx;
  app.get('/api/auto/presets', async () => ok(definitions.map(function (d) {
    return { id: d.id, label: d.label, hint: d.hint, targetVersion: d.targetVersion, types: d.types, max: d.max, enabled: d.enabled };
  })));
  app.post('/api/auto/run', async (req, reply) => {
    const b = req.body || {};
    const id = String(b.id || '').trim();
    if (!id) return bad(reply, 'BAD_REQUEST', 'id 必填');
    const r = await runAuto(ctx, id, { dryRun: b.dryRun !== false });
    if (!r.ok) return bad(reply, r.code || 'AUTO_FAILED', r.message || '一键任务失败', r.code === 'NOT_FOUND' ? 404 : 409);
    return ok(reply, r.data);
  });
};
