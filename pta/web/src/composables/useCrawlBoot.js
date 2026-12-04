import { onMounted, onUnmounted } from 'vue'
import { loggedIn, viewVisible } from '../utils/ui'

/* 页面启动：首次进入和 hashchange 时补齐站点/闸门/流程；只跑一次加载。 */
export function useCrawlBoot(opts) {
  const sites = opts.sites
  const gates = opts.gates
  const loadSites = opts.loadSites
  const loadGates = opts.loadGates
  const loadFlow = opts.loadFlow

  let booted = false
  let loading = false
  async function ensureCrawlPage() {
    if (!viewVisible('crawl') || !loggedIn() || loading) return
    if (sites.value.length && gates.loaded) {
      if (!booted) { loadFlow(); booted = true }
      return
    }
    loading = true
    try {
      if (!sites.value.length) await loadSites()
      if (!sites.value.length) return
      if (!gates.loaded) await loadGates()
      if (!booted) { loadFlow(); booted = true }
    } finally { loading = false }
  }
  let timer = null
  onMounted(() => {
    window.addEventListener('hashchange', ensureCrawlPage)
    ensureCrawlPage()
    timer = setInterval(ensureCrawlPage, 1500)
  })
  onUnmounted(() => {
    window.removeEventListener('hashchange', ensureCrawlPage)
    if (timer) clearInterval(timer)
  })
  return { ensureCrawlPage }
}
