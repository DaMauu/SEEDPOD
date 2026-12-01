/* 初筛阶段：调用 FilterAndQueueCatalog，再跑 screen hooks。 */
function makeScreenPhase() {
  return async function runScreenPhase(o) {
    const { want, screen, ctx, screenLimit, pipeline, steps } = o;
    if (!want('screen')) return { screen: { skipped: 'step not selected' }, hooks: undefined };
    const out = screen.FilterAndQueueCatalog(ctx, { limit: screenLimit });
    const hooks = await pipeline.run('screen', ctx, steps);
    return { screen: out, hooks: hooks };
  };
}

module.exports = { makeScreenPhase };
