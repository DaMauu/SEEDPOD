/* HR 达标判断：只认任务里明确配置的 minHours/minRatio。
   没有规则就返回 unknown，不自动完成，避免猜站点 HR。 */
function Evaluate(stats, rule) {
  const s = stats || {};
  const r = rule || {};
  const minHours = Number(r.minHours) || 0;
  const minRatio = Number(r.minRatio) || 0;
  if (!minHours && !minRatio) return { ok: false, unknown: true, reason: 'NO_HR_RULE' };
  const hours = (Number(s.seedingTime) || 0) / 3600;
  const ratio = Number(s.ratio) || 0;
  if (minHours && hours < minHours) return { ok: false, reason: 'HOURS_NOT_MET', hours: hours, needHours: minHours };
  if (minRatio && ratio < minRatio) return { ok: false, reason: 'RATIO_NOT_MET', ratio: ratio, needRatio: minRatio };
  return { ok: true, reason: 'HR_MET', hours: hours, ratio: ratio };
}
module.exports = { Evaluate };
