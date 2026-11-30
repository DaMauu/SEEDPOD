
export function useCrawlFlow(opts) {
  const rules = opts.rules
  const rx = opts.rx
  const limits = opts.limits
  const detail = opts.detail
  const autoDupe = opts.autoDupe
  const busy = opts.busy
  const toast = opts.toast
  const getJson = opts.getJson
  const putFlow = opts.putFlow
  const patchUser = opts.patchUser
  const saveFilters = opts.saveFilters

function serialize(groups) {
  return (groups || []).map(g => (g.rows || []).map(r => ({ t: r.t, v: r.v, on: r.on, sel: r.sel })))
}

function migrateDedupeSwitches(saved) {
  if (!Array.isArray(saved)) return
  const rows = (rules.dedupe[0] && rules.dedupe[0].rows) || []
  saved.forEach(group => (group || []).forEach(v => {
    if (!v || v.v === undefined) return
    const r = rows.find(x => x.t === v.t)
    if (!r || r.type !== 'switch') return
    if (r.t === '目标站只有 DIY') r.on = v.v !== '跳过'
    else if (r.t === '禁转/限转处理') r.on = v.v !== '不检查'
    else if (r.t === '目标站已有原盘') r.on = true
  }))
}

function migratePubSwitches(saved) {
  if (!Array.isArray(saved)) return
  const rows = []
  ;(rules.pub || []).forEach(g => (g.rows || []).forEach(r => rows.push(r)))
  const byT = {}
  saved.forEach(group => (group || []).forEach(v => { if (v && v.t) byT[v.t] = v }))
  const set = (t, on) => { const r = rows.find(x => x.t === t); if (r && r.type === 'switch') r.on = !!on }
  if (byT['BDInfo'] && byT['BDInfo'].v !== undefined) set('BDInfo', String(byT['BDInfo'].v) !== '不要求')
  if (byT['截图至少几张'] && byT['截图至少几张'].v !== undefined) set('截图至少几张', Number(byT['截图至少几张'].v) > 0)
  if (byT['简介图片'] && byT['简介图片'].v !== undefined) set('简介图片', !/保留外链|不保留图片/.test(String(byT['简介图片'].v)))
  if (byT['允许联网补简介'] && byT['允许联网补简介'].on === false) set('简介回填', false)
}

function applySaved(groups, saved) {
  if (!Array.isArray(saved)) return
  const byT = {}
  saved.forEach(rows => { if (Array.isArray(rows)) rows.forEach(v => { if (v && v.t) byT[v.t] = v }) })
  const sameShape = saved.length === groups.length
  groups.forEach((g, gi) => (g.rows || []).forEach((r, ri) => {
    const v = byT[r.t] || (sameShape && Array.isArray(saved[gi]) ? saved[gi][ri] : null)
    if (!v) return
    if (v.v !== undefined) r.v = v.v
    if (r.t === '发布版本范围') {
      if (r.v === '指定范围' || r.v === '跟当前抓取版本') r.v = '按当前抓取设定'
      else if (r.v !== '全部' && r.v !== '按当前抓取设定') r.v = '全部'
    }
    if (v.on !== undefined) r.on = v.on
    if (v.sel) r.sel = v.sel
  }))
}

async function loadFlow() {
  const j = await getJson('/api/flow')
  if (j && j.ok) {
    const sets = j.data && j.data.sets
    if (sets) {
      applySaved(rules.fetch, sets.fetch)
      applySaved(rules.dedupe, sets.dedupe)
      migrateDedupeSwitches(sets.dedupe)
      applySaved(rules.pub, sets.pub)
      migratePubSwitches(sets.pub)
    }
    if (j.data && j.data.rx) {
      rx.deny = j.data.rx.deny || ''
    }
  }
  const c = await getJson('/api/config')
  if (c && c.ok) {
    const u = c.data.user || {}
    ;['interval', 'windowMinutes', 'maxPerWindow', 'breaker'].forEach(k => { if (u[k] != null) limits[k] = Number(u[k]) })
    if (u.detail != null) detail.value = !!u.detail
    if (u.autoDupe != null) autoDupe.value = !!u.autoDupe
  }
}

async function saveFetch() {
  if (busy.fetch) return
  busy.fetch = true
  try {
    const [a, b, c] = await Promise.all([
      patchUser({ listInterval: limits.listInterval, interval: limits.interval, windowMinutes: limits.windowMinutes, maxPerWindow: limits.maxPerWindow, breaker: limits.breaker, detail: !!detail.value }),
      putFlow({ fetch: serialize(rules.fetch) }, { deny: rx.deny }),
      saveFilters()
    ])
    const bad = [a, b, c].find(j => !j || !j.ok)
    toast(bad ? ((bad && bad.error && bad.error.message) || '服务端拒绝了这次保存') : '抓取设置已保存')
  } catch (e) {
    toast('保存请求发不出去')
  } finally {
    busy.fetch = false
  }
}

/* 类型是全局流程配置：点 chip 后只保存 flow，不依赖来源站 */
async function saveFetchTypes() {
  try {
    const j = await putFlow({ fetch: serialize(rules.fetch) })
    return j || { ok: false, error: 'FLOW_SAVE_FAILED' }
  } catch (e) { return { ok: false, error: 'NETWORK' } }
}

async function saveScreen() {
  if (busy.dedupe) return
  busy.dedupe = true
  try {
    const [a, b] = await Promise.all([
      putFlow({ fetch: serialize(rules.fetch), dedupe: serialize(rules.dedupe) }, { deny: rx.deny }),
      patchUser({ autoDupe: !!autoDupe.value })
    ])
    const bad = [a, b].find(j => !j || !j.ok)
    toast(bad ? ((bad && bad.error && bad.error.message) || '服务端拒绝了这次保存') : '初筛与查重已保存')
  } catch (e) { toast('保存请求发不出去') } finally { busy.dedupe = false }
}

async function savePub() {
  if (busy.pub) return
  busy.pub = true
  try {
    /* 发布范围依赖抓取筛选；保存发布设置前先把当前筛选落库，避免两边不同步 */
    try { await saveFilters({ silent: true }) } catch (e) { /* 筛选保存失败不挡发布设置，手动保存会再试 */ }
    const j = await putFlow({ pub: serialize(rules.pub) }, { deny: rx.deny })
    toast(j && j.ok ? '发布设置已保存' : ((j && j.error && j.error.message) || '服务端拒绝了这次保存'))
  } catch (e) { toast('保存请求发不出去') } finally { busy.pub = false }
}

async function toggleDetail() {
  const prev = detail.value
  detail.value = !prev
  try {
    const j = await patchUser({ detail: !!detail.value })
    if (!j || !j.ok) { detail.value = prev; toast((j && j.error && j.error.message) || '开关没存上') }
    else toast(detail.value ? '已开启抓详情页：每条多一次请求' : '已关闭抓详情页')
  } catch (e) { detail.value = prev; toast('开关请求发不出去') }
}

  return { loadFlow, saveFetch, saveFetchTypes, saveScreen, savePub, toggleDetail };
}
