/* 共用格式化：字节数。 */
export function fmtBytes(n) {
  let v = Number(n) || 0
  if (!v) return ''
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  let i = 0
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + ' ' + u[i]
}

/* 统一时间显示：按浏览器本地时区，只留月-日 时:分 */
export function stageTime(iso) {
  const t = new Date(iso)
  if (!iso || isNaN(t.getTime())) return ''
  const p2 = n => String(n).padStart(2, '0')
  return p2(t.getMonth() + 1) + '-' + p2(t.getDate()) + ' ' + p2(t.getHours()) + ':' + p2(t.getMinutes())
}

/* 日志时间：按浏览器本地时区，只留时:分:秒 */
export function localTime(iso) {
  const t = new Date(iso)
  if (!iso || isNaN(t.getTime())) return ''
  const p2 = n => String(n).padStart(2, '0')
  return p2(t.getHours()) + ':' + p2(t.getMinutes()) + ':' + p2(t.getSeconds())
}
