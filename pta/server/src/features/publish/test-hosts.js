/* 测试目标站白名单：test./127./localhost 之外，允许配置额外测试站。 */
const TEST_RE = /^(test[.-]|127\.0\.0\.1$|localhost$)/i;

function isTestHost(host, cfg) {
  const h = String(host == null ? '' : host).trim().toLowerCase();
  if (!h) return false;
  if (TEST_RE.test(h)) return true;
  const list = cfg && Array.isArray(cfg.testTargets) ? cfg.testTargets : [];
  return list.some(function (x) { return String(x == null ? '' : x).trim().toLowerCase() === h; });
}

module.exports = { isTestHost };
