<template>
  <div class="drawers">
    <div id="crawl-panel">
      <div class="flow-mode-tabs">
        <button class="seg" :class="{ on: mode === 'auto' }" type="button" @click="mode = 'auto'">一键发布</button>
        <button class="seg" :class="{ on: mode === 'custom' }" type="button" @click="mode = 'custom'">自定义流程</button>
      </div>
      <AutoPanel v-if="mode === 'auto'" :presets="autoPresets" :busy="autoBusy" :result="autoResult" :gates="gates" @run="runAutoPreset" @toggle="toggleGate" />
      <template v-if="mode === 'custom'">
      <FlowGates :gates="gates" :sched="sched" @toggle="toggleGate" @toggle-auto="toggleAuto" @run-round="runRound" />
      <SchedulerBar :sched="sched" :sched-text="schedText" :limits="limits" @every="setEveryValue" @save="saveLimits" />
      <CrawlCard :source-host="sourceHost" @update:source-host="onSourceHost" :site-options="siteOptions" :busy="busy" :fetch-sum="fetchSum" :plan="plan" :fetch-rows="fetchRows" :detail="detail" @show-plan="showPlan" @save-fetch="saveFetch" @toggle-fetch-chip="toggleFetchChip" @toggle-detail="toggleDetail" />
      <ScreenDedupeCard :busy="busy" :rx-rows="rxRows" :auto-dupe="autoDupe" :dedupe-switches="dedupeSwitches" :dedupe-inputs="dedupeInputs" :rule-component="RuleOrSpecial" :rule-control="RuleControl" @save="saveScreen" @toggle-auto-dupe="autoDupe = !autoDupe" />
      <PublishCard :groups="pubGroups" :busy="busy" :rule-component="RuleOrSpecial" @maps="mapOpen = true" @save="savePub" @change="onPubRuleChange" />
      </template>
    </div>

    <SiteMapModal v-model:open="mapOpen" />

    <Nodes />
  </div>

  <TargetPickerModal :open="targetOpen" :query="targetQ" :options="targetOptions" :current="targetHost" @close="targetOpen = false" @update:query="targetQ = $event" @pick="pickTarget" />
</template>

<script setup>
import { computed, h, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { reportError } from '../utils/errors'
import { toast, confirmBox, loggedIn, viewVisible, initialsOf } from '../utils/ui'
import RuleControl from '../components/RuleControl.vue'
import Nodes from './Nodes.vue'
import FlowGates from '../components/FlowGates.vue'
import SchedulerBar from '../components/SchedulerBar.vue'
import TargetPickerModal from '../components/TargetPickerModal.vue'
import CrawlCard from '../components/CrawlCard.vue'
import ScreenDedupeCard from '../components/ScreenDedupeCard.vue'
import PublishCard from '../components/PublishCard.vue'
import AutoPanel from '../components/AutoPanel.vue'
import SiteMapModal from '../components/SiteMapModal.vue'
import { apiJson, errorText, getJson, patchUser, putFlow } from '../utils/api'
import { useCrawlPlan } from '../composables/useCrawlPlan'
import { useCrawlScheduler } from '../composables/useCrawlScheduler'
import { useCrawlFlow } from '../composables/useCrawlFlow'
import { useCrawlSites } from '../composables/useCrawlSites'
import { useCrawlFetchFilters } from '../composables/useCrawlFetchFilters'
import { useRuleOrSpecial } from '../composables/useRuleOrSpecial'
import { useCrawlBoot } from '../composables/useCrawlBoot'
import { applyPresetChips, loadRuntimePresets, runtimePresets } from '../utils/presets-runtime'

const clone = x => JSON.parse(JSON.stringify(x || []))
const RULES = (typeof window !== 'undefined' && window.PTA_RULES) || {}
const rules = reactive({
  fetch: clone(RULES.fetch),
  dedupe: clone(RULES.dedupe),
  pub: clone(RULES.pub)
})
const TPL_DEMO = { 电影名: '金瓶双艳', 地区: '港版', 导演: '李翰祥', 主演1: '胡锦', 主演2: '恬妮', 主演3: '陈萍', 音轨: '国语 2.0', 字幕: '中文字幕' }
const SPECIAL = { 发布到: 'target', 中文副标题模板: 'tpl', 排除匹配: 'deny', 测试匹配: 'rx' }

const detail = ref(false)
const autoDupe = ref(false)
const fetchRows = computed(() => (rules.fetch[0] && rules.fetch[0].rows) || [])
const rxRows = computed(() => (rules.fetch[1] && rules.fetch[1].rows) || [])
const dedupeRows = computed(() => (rules.dedupe[0] && rules.dedupe[0].rows) || [])
const dedupeSwitches = computed(() => dedupeRows.value.filter(r => r.type === 'switch'))
const dedupeInputs = computed(() => dedupeRows.value.filter(r => r.type !== 'switch'))
const fetchSum = computed(() => {
  let n = 0
  fetchRows.value.forEach(r => { n += (r.sel || []).length })
  return n ? n + ' 项条件' : '跟随默认'
})
const fetchNote = computed(() => '每 ' + limits.interval + ' 秒最多一次 · ' + limits.windowMinutes + ' 分钟内最多 ' + limits.maxPerWindow + ' 次请求')

const rx = reactive({ deny: '', sample: '', out: '未测试', outClass: '' })
const mapOpen = ref(false)
const tpl = ref('')
const tplPreview = computed(() => {
  let t = tpl.value || ''
  Object.keys(TPL_DEMO).forEach(k => { t = t.split('{' + k + '}').join(TPL_DEMO[k]) })
  return t
})

const sourceHost = ref('')
const targetHost = ref('')
const busy = reactive({ fetch: false, dedupe: false, pub: false, plan: false })
const mode = ref('auto')
const autoPresets = ref([])
const autoBusy = ref(false)
const autoResult = ref(null)
let typeSaveTimer = null
let filterSaveTimer = null
let pubSaveTimer = null
const { loadFilters, saveFilters } = useCrawlFetchFilters({ rules: rules, sourceHost: sourceHost, toast: toast, getJson: getJson })
const { limits, sched, schedText, gates, loadSched, setEveryValue, saveLimits, runRound, loadGates, toggleGate, toggleAuto } = useCrawlScheduler({ getJson: getJson, toast: toast, confirmBox: confirmBox, patchUser: patchUser, targetHost: targetHost, detail: detail })
const { loadFlow, saveFetch, saveFetchTypes, saveScreen, savePub, toggleDetail } = useCrawlFlow({ rules: rules, rx: rx, limits: limits, detail: detail, autoDupe: autoDupe, busy: busy, toast: toast, getJson: getJson, putFlow: putFlow, patchUser: patchUser, saveFilters: saveFilters })
const { plan, showPlan } = useCrawlPlan({ sourceHost: sourceHost, busy: busy, toast: toast })
const { sites, siteStatus, siteCfg, targetOpen, targetQ, siteOptions, targetSite, targetOptions, loadSites, saveSource, pickTarget } = useCrawlSites({ getJson: getJson, patchUser: patchUser, toast: toast, reportError: reportError, loadFilters: loadFilters, loadSched: function () { return loadSched() }, sourceHost: sourceHost, targetHost: targetHost })
function onSourceHost(v) {
  if (typeSaveTimer) { clearTimeout(typeSaveTimer); typeSaveTimer = null; Promise.resolve(saveFetchTypes()).catch(function (e) { reportError('Crawl.saveTypes', e) }) }
  if (filterSaveTimer) { clearTimeout(filterSaveTimer); filterSaveTimer = null; Promise.resolve(saveFilters({ silent: true })).catch(function (e) { reportError('Crawl.saveFilters', e) }) }
  sourceHost.value = v
  saveSource()
}
function onPubRuleChange(r) {
  if (!r || r.t !== '发布版本范围') return
  if (pubSaveTimer) clearTimeout(pubSaveTimer)
  pubSaveTimer = setTimeout(function () {
    pubSaveTimer = null
    if (filterSaveTimer) { clearTimeout(filterSaveTimer); filterSaveTimer = null }
    Promise.resolve(savePub()).catch(function (e) { reportError('Crawl.savePub', e) })
  }, 150)
}
useCrawlBoot({ sites: sites, gates: gates, loadSites: loadSites, loadGates: loadGates, loadFlow: loadFlow })
function refreshChips() { applyPresetChips(rules, runtimePresets.value) }
async function loadAutoPresets() {
  const j = await getJson('/api/auto/presets')
  if (j && j.ok) autoPresets.value = Array.isArray(j.data) ? j.data : []
}
function runAutoPreset(payload) {
  if (!payload || !payload.preset) return
  if (!payload.dryRun) {
    confirmBox('开始自动发布？', '会先抓取、初筛、查重、终审，再按真发布闸门提交。建议先演练。', function () { doRunAuto(payload) })
    return
  }
  doRunAuto(payload)
}
async function doRunAuto(payload) {
  if (autoBusy.value) return
  autoBusy.value = true
  const r = await apiJson('/api/auto/run', { method: 'POST', body: { id: payload.preset.id, dryRun: payload.dryRun } })
  autoBusy.value = false
  if (!r.ok) { toast(errorText(r.body, '一键任务没跑起来')); return }
  autoResult.value = r.body.data
  toast(payload.dryRun ? '演练完成，结果在卡片里' : '自动发布这一轮完成')
}

onMounted(function () {
  loadAutoPresets()
  refreshChips()
  loadRuntimePresets().then(refreshChips)
  window.addEventListener('pta-presets', refreshChips)
})
onBeforeUnmount(function () {
  window.removeEventListener('pta-presets', refreshChips)
  if (typeSaveTimer) { clearTimeout(typeSaveTimer); typeSaveTimer = null; Promise.resolve(saveFetchTypes()).catch(function (e) { reportError('Crawl.saveTypes', e) }) }
  if (filterSaveTimer) { clearTimeout(filterSaveTimer); filterSaveTimer = null; Promise.resolve(saveFilters({ silent: true })).catch(function (e) { reportError('Crawl.saveFilters', e) }) }
  if (pubSaveTimer) { clearTimeout(pubSaveTimer); pubSaveTimer = null; Promise.resolve(savePub()).catch(function (e) { reportError('Crawl.savePub', e) }) }
})

const pubGroups = computed(() => (rules.pub || []).map(g => {
  const cells = []
  ;(g.rows || []).forEach(r => {
    const last = cells[cells.length - 1]
    if (r.same && last && last.same === r.same) last.rows.push(r)
    else cells.push({ same: r.same || null, rows: [r] })
  })
  return { name: g.name, cls: g.cls || '', cells }
}))
function specialOf(r) { return SPECIAL[r.t] || '' }
function toggleFetchChip(r, c) {
  if (r.todo) return
  let sel
  if (r.t === '目标版本') sel = [c]
  else {
    sel = Array.isArray(r.sel) ? r.sel.slice() : []
    const i = sel.indexOf(c)
    if (i >= 0) sel.splice(i, 1)
    else sel.push(c)
  }
  r.sel = sel
  /* 筛选自动保存，保证发布范围看到的“当前设定”就是后端保存的值 */
  if (filterSaveTimer) clearTimeout(filterSaveTimer)
  filterSaveTimer = setTimeout(function () {
    filterSaveTimer = null
    Promise.resolve(saveFilters({ silent: true })).catch(function () { /* 失败保留本地选择，手动保存会再试 */ })
  }, 400)
  /* 类型是抓取的硬闸门：点完自动保存，避免只选不改、抓取还用旧类型 */
  if (r.t === '类型' || r.t === '目标版本') {
    if (typeSaveTimer) clearTimeout(typeSaveTimer)
    typeSaveTimer = setTimeout(function () { Promise.resolve(saveFetchTypes()).catch(function () { /* 失败保留本地选择，手动保存会再试 */ }) }, 250)
  }
}
function testRx() {
  const sample = String(rx.sample || '').trim()
  if (!sample) { rx.out = '先填一条标题'; rx.outClass = 'rx-warn'; return }
  const compile = (src) => {
    const s = String(src || '').trim()
    if (!s) return { re: null, err: '' }
    if (s.length > 200) return { re: null, err: '超过 200 字，按纯文本处理' }
    try { return { re: new RegExp(s, 'i'), err: '' } } catch (e) { return { re: null, err: '正则写错，按纯文本处理' } }
  }
  const hit = (src) => {
    const c = compile(src)
    if (c.re) return c.re.test(sample)
    const p = String(src || '').trim()
    return p ? sample.toLowerCase().includes(p.toLowerCase()) : false
  }
  const d = compile(rx.deny)
  const deny = hit(rx.deny)
  const msg = deny ? '命中排除规则，不转载' : '通过，可以转载'
  rx.out = msg + (d.err ? '（' + d.err + '）' : '')
  rx.outClass = deny ? 'rx-warn' : 'rx-ok'
}


// 页面独立：需要 siteStatus/siteCfg 驱动目标站列表，不能和 Queue 的简化版共用。


const RuleOrSpecial = useRuleOrSpecial({ specialOf: specialOf, targetSite: targetSite, targetQ: targetQ, targetOpen: targetOpen, tpl: tpl, tplPreview: tplPreview, rx: rx, testRx: testRx })


</script>

<style scoped src="./Crawl.css"></style>

/* 流程页布局冻结：查重卡单行 8/20、发布卡五列；改前先确认，改后 ui-freeze --update */
