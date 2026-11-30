/* 抓取卡的站点筛选参数：类型已改为全局流程配置，这里只读写当前预览站的媒介/编码等筛选。 */
export function useCrawlFetchFilters(opts) {
  const rules = opts.rules
  const sourceHost = opts.sourceHost
  const toast = opts.toast
  const getJson = opts.getJson

  async function loadFilters() {
    if (!sourceHost.value) return
    const j = await getJson('/api/crawl/filters/' + encodeURIComponent(sourceHost.value))
    const labels = (j && j.ok && j.data && j.data.selectedLabels) || {}
    const rows = (rules.fetch[0] && rules.fetch[0].rows) || []
    const byName = { '媒介': 'medium', '编码': 'codec', '音频编码': 'audio', '分辨率': 'resolution', '优惠': 'discount' }
    const MEDIA_MERGE = ['原盘(Full Disc)', 'UHD 原盘', '3D 原盘', 'Blu-ray', 'full_disc', 'uhd_full_disc', '3d_full_disc', 'bluray']
    Object.keys(byName).forEach(name => {
      const r = rows.find(x => x.t === name)
      if (!r) return
      r.sel = labels[byName[name]] || []
      if (name === '媒介') {
        const seen = []
        r.sel = r.sel.map(function (x) { return MEDIA_MERGE.indexOf(x) >= 0 ? 'Blu-ray' : x; }).filter(function (x) { if (seen.indexOf(x) >= 0) return false; seen.push(x); return true; })
      }
    })
  }

  async function saveFilters(opts) {
    if (!sourceHost.value) return { ok: true, skipped: true }
    try {
      const get = (t) => {
        const r = ((rules.fetch[0] && rules.fetch[0].rows) || []).find(x => x.t === t)
        return (r && r.sel) || []
      }
      const body = { selected: { medium: get('媒介'), codec: get('编码'), audio: get('音频编码'), resolution: get('分辨率'), discount: get('优惠') } }
      const r = await fetch('/api/crawl/filters/' + encodeURIComponent(sourceHost.value), {
        method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })
      const j = await r.json().catch(() => null)
      const vals = (j && j.ok && j.data && j.data.filters && j.data.filters.values) || {}
      const missing = Object.keys(body.selected).filter(k => body.selected[k].length && !Object.keys(vals[k] || {}).length)
      if (missing.length && !(opts && opts.silent)) toast('本站搜索页没有这些选项：' + missing.join('/'))
      return { ok: !!(r.ok && j && j.ok), error: j && j.error && j.error.message }
    } catch (e) { if (!(opts && opts.silent)) toast('过滤条件请求发不出去'); return { ok: false, error: 'NETWORK' } }
  }

  return { loadFilters, saveFilters }
}
