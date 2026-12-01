/* 发布版本范围：只决定哪些词条进入自动发布，不改变查重规则。
   统一读全局“目标版本”，不再维护抓取快照。 */
const TargetVersion = require('../media/TargetVersion');
function evaluate(scopeRow, item) {
  return TargetVersion.Match(item, TargetVersion.FromRow(scopeRow));
}
function matches(scopeRow, item) { return evaluate(scopeRow, item).ok; }
module.exports = { evaluate: evaluate, matches: matches };
