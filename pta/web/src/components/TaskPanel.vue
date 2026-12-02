<template>
  <section class="drawer open vue-card task-card">
    <div class="drawer-head">
      <div class="drawer-t"><div class="drawer-title">发布任务</div><div class="drawer-desc">只看状态，不改流程</div></div>
      <div class="drawer-head-right">
        <span class="drawer-meta">{{ tasks.length }} 条</span>
        <button class="btn ghost slim" type="button" :disabled="busy" @click="loadTasks">{{ busy ? '刷新中…' : '刷新' }}</button>
      </div>
    </div>
    <div class="drawer-body task-body">
      <div v-if="!tasks.length" class="task-empty">还没有任务。先跑抓取，再从队列生成发布任务。</div>
      <div v-for="t in tasks" :key="t.id" class="task-row">
        <span class="task-type">{{ typeText(t.type) }}</span>
        <span class="task-state" :class="stateClass(t.state)">{{ stateText(t.state) }}</span>
        <div class="task-main">
          <b>{{ titleOf(t) }}</b>
          <em>{{ metaOf(t) }}</em>
        </div>
        <span v-if="errorOf(t)" class="task-err">{{ errorOf(t) }}</span>
      </div>
    </div>
  </section>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { getJson } from '../utils/api'

const tasks = ref([])
const busy = ref(false)
let timer = null
let loaded = false

const TYPES = { run: '运行', crawl: '抓取', publish: '发布' }
const STATES = {
  created: '新建', precheck: '预检', preparing_package: '准备资料', package_ready: '资料就绪',
  evaluate_download: '判断下载', deferred: '暂缓', downloading: '下载中', source_ready: '下载完成',
  publish_recheck: '发布复检', uploading: '上传中', verifying: '回查中', hr: 'HR 做种',
  done: '完成', needs_review: '待人工', skipped: '跳过', failed: '失败', paused: '暂停', cancelled: '取消',
  running: '运行中', waiting: '等待中', ingested: '已入库', filtered: '已筛选', partial_failed: '部分失败'
}
function typeText(t) { return TYPES[t] || t || '' }
function stateText(s) { return STATES[s] || s || '' }
function stateClass(s) {
  if (s === 'failed' || s === 'partial_failed') return 'bad'
  if (s === 'done') return 'ok'
  if (s === 'hr' || s === 'deferred' || s === 'needs_review' || s === 'paused') return 'warn'
  return ''
}
function titleOf(t) {
  const d = t.data || {}
  return d.title || d.siteHost || t.queueId || t.site || t.id
}
function metaOf(t) {
  const d = t.data || {}
  if (t.type === 'publish') {
    const base = [d.targetHost || t.targetHost, d.sourceSite || t.site].filter(Boolean).join(' · ')
    const hr = d.hr && d.hr.stats
    if (t.state === 'hr' && hr) return base + ' · HR ' + Math.round((Number(hr.seedingTime) || 0) / 3600) + 'h · 分享率 ' + (Number(hr.ratio) || 0)
    return base
  }
  if (t.type === 'crawl') return d.siteHost || t.site || ''
  return d.siteHost || ''
}
function errorOf(t) {
  const d = t.data || {}
  return d.message || d.error || (d.result && d.result.err && d.result.err.message) || ''
}
async function loadTasks() {
  if (busy.value) return
  busy.value = true
  const j = await getJson('/api/tasks?limit=20')
  busy.value = false
  if (j && j.ok) tasks.value = Array.isArray(j.data) ? j.data : []
}
onMounted(function () {
  loadTasks()
  timer = setInterval(function () { if (document.visibilityState !== 'hidden') loadTasks() }, 5000)
})
onBeforeUnmount(function () { if (timer) clearInterval(timer) })
</script>

<style scoped>
.task-body { padding-top: 6px; }
.task-empty { color: var(--muted); font-size: 12px; padding: 8px 0 4px; }
.task-row { display: grid; grid-template-columns: 42px 74px minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 7px 0; border-bottom: 1px solid #f2f4f7; font-size: 12px; }
.task-row:last-child { border-bottom: 0; }
.task-type { color: var(--muted); }
.task-state { display: inline-flex; justify-content: center; border-radius: 999px; padding: 2px 8px; background: #f1f3f6; color: var(--muted); white-space: nowrap; }
.task-state.ok { background: #eaf7ef; color: #1f7a43; }
.task-state.warn { background: #fff7e8; color: #946200; }
.task-state.bad { background: #fdecec; color: #b42318; }
.task-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.task-main b { color: var(--ink); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.task-main em { color: var(--muted); font-style: normal; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.task-err { max-width: 320px; color: #b42318; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 700px) {
  .task-row { grid-template-columns: 40px 70px minmax(0, 1fr); }
  .task-err { grid-column: 1 / -1; max-width: none; }
}
</style>
