import { computed, ref } from 'vue'

export function useCrawlSites(opts) {
  const getJson = opts.getJson
  const patchUser = opts.patchUser
  const toast = opts.toast
  const reportError = opts.reportError
  const loadFilters = opts.loadFilters
  const loadSched = opts.loadSched
  const sourceHost = opts.sourceHost
  const targetHost = opts.targetHost

  const sites = ref([])
  const publishTargets = ref([])
  const siteStatus = ref({})
  const siteCfg = ref({})
  const targetOpen = ref(false)
  const targetQ = ref('')
  const siteOptions = computed(() => sites.value.map(s => ({ host: s.host, title: s.title || s.host })))
  const targetSite = computed(() => sites.value.find(s => s.host === targetHost.value) || null)
  const targetLabel = computed(() => {
    const list = publishTargets.value.length ? publishTargets.value : (targetHost.value ? [targetHost.value] : [])
    return list.map(h => {
      const s = sites.value.find(x => x.host === h)
      return (s && (s.title || s.host)) || h
    }).join('、')
  })
  const targetOptions = computed(() => {
    const q = targetQ.value.trim().toLowerCase()
    const score = s => (siteCfg.value[s.host] && siteCfg.value[s.host].enabled === false ? 0 : 2) + (siteStatus.value[s.host] && siteStatus.value[s.host].pass ? 1 : 0)
    return sites.value.slice()
      .sort((a, b) => score(b) - score(a) || String(a.title || a.host).localeCompare(String(b.title || b.host), 'zh-CN'))
      .filter(s => !q || ((s.title || '') + ' ' + s.host).toLowerCase().includes(q))
      .map(s => ({ host: s.host, title: s.title || s.host }))
  })

async function loadSites() {
  const [sj, cj, cf] = await Promise.all([getJson('/api/sites'), getJson('/api/site-config'), getJson('/api/config')])
  if (sj && sj.ok) {
    sites.value = Array.isArray(sj.data.sites) ? sj.data.sites : []
    siteStatus.value = sj.data.status || {}
  }
  if (cj && cj.ok) siteCfg.value = cj.data.sites || {}
  try { sourceHost.value = localStorage.getItem('pta.crawlSite') || '' } catch (e) { reportError('Crawl', e) }
  let list = []
  if (cf && cf.ok && cf.data && cf.data.user) {
    const u = cf.data.user
    list = Array.isArray(u.publishTargets) && u.publishTargets.length
      ? u.publishTargets.slice()
      : (u.targetHost ? [u.targetHost] : [])
  }
  if (!list.length) {
    try { const legacy = localStorage.getItem('pta.target') || ''; if (legacy) list = [legacy] } catch (e) { reportError('Crawl', e) }
  }
  list = list.map(h => String(h || '').toLowerCase()).filter((h, i, a) => h && a.indexOf(h) === i)
  list = list.filter(h => sites.value.some(s => s.host === h))
  publishTargets.value = list
  targetHost.value = list[0] || ''
  if (!siteOptions.value.some(s => s.host === sourceHost.value)) sourceHost.value = ''
  loadFilters()
  loadSched()
}

function saveSource() {
  try { localStorage.setItem('pta.crawlSite', sourceHost.value) } catch (e) { reportError('Crawl', e) }
  loadFilters()
}

async function saveTargets(hosts) {
  const list = Array.from(new Set((Array.isArray(hosts) ? hosts : []).map(function (h) { return String(h || '').toLowerCase(); }).filter(Boolean)))
  if (!list.length) { toast('至少选一个目标站'); return }
  const j = await patchUser({ publishTargets: list, targetHost: list[0] })
  if (!j || !j.ok) { toast((j && j.error && j.error.message) || '目标站保存失败'); return }
  publishTargets.value = list
  targetHost.value = list[0]
  try { localStorage.setItem('pta.target', list[0]) } catch (e) { reportError('Crawl', e) }
  targetOpen.value = false
  toast('目标站改为：' + targetLabel.value)
}

  return { sites, siteStatus, siteCfg, publishTargets, targetOpen, targetQ, targetLabel, siteOptions, targetSite, targetOptions, loadSites, saveSource, saveTargets };
}
