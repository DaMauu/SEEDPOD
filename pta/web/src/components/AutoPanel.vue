<template>
  <section class="drawer open vue-card auto-card">
    <div class="drawer-head">
      <div class="drawer-t"><div class="drawer-title">一键发布</div><div class="drawer-desc">选一个目标，默认先演练</div></div>
      <div class="drawer-head-right"><span class="drawer-meta">{{ busy ? '运行中…' : '不发布，除非点自动发布' }}</span></div>
    </div>
    <div class="drawer-body auto-body">
      <div class="auto-gates">
        <label>真抓取 <button class="switch" :class="{ on: gates.realCrawl }" type="button" @click="$emit('toggle', 'realCrawl')"><i></i></button></label>
        <label>自动发布 <button class="switch" :class="{ on: gates.realPublish }" type="button" @click="$emit('toggle', 'realPublish')"><i></i></button></label>
        <span>不打开真抓取，演练只会跑本地阶段；不打开自动发布，不会提交目标站。</span>
      </div>
      <div class="auto-grid">
        <div v-for="p in presets" :key="p.id" class="auto-item" :class="{ off: !p.enabled }">
          <div class="auto-main">
            <b>{{ p.label }}</b>
            <span>{{ p.hint }}</span>
          </div>
          <div class="auto-actions">
            <template v-if="p.enabled">
              <button class="btn ghost slim" type="button" :disabled="busy" @click="$emit('run', { preset: p, dryRun: true })">演练</button>
              <button class="btn primary slim" type="button" :disabled="busy" @click="$emit('run', { preset: p, dryRun: false })">自动发布</button>
            </template>
            <em v-else>开发中</em>
          </div>
        </div>
      </div>
      <div v-if="result" class="auto-result">
        <b>{{ result.preset && result.preset.label }} · {{ result.dryRun ? '演练' : '自动发布' }}</b>
        <span>抓取 {{ count('crawl', 'sites') }} 站 · 初筛 {{ count('screen', 'selected') }} · 终审 ready {{ count('review', 'ready') }} · 发布 {{ count('publish', 'published') }}</span>
        <span v-if="warnText()" class="auto-warn">{{ warnText() }}</span>
        <span v-else-if="result.steps && result.steps.errors && result.steps.errors.length" class="auto-warn">有阶段失败，详情看日志</span>
      </div>
    </div>
  </section>
</template>

<script setup>
const props = defineProps({
  presets: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
  result: { type: Object, default: null },
  gates: { type: Object, default: () => ({}) }
})
defineEmits(['run', 'toggle'])
function count(phase, key) {
  const s = props.result && props.result.steps && props.result.steps[phase]
  return Number(s && s[key]) || 0
}
function warnText() {
  const steps = (props.result && props.result.steps) || {}
  if (steps.crawl && steps.crawl.skipped) return '真抓取没开，先打开真抓取'
  if (props.result && props.result.dryRun) return ''
  if (steps.publish && steps.publish.skipped) return '真发布没开，已准备但没提交'
  return ''
}
</script>

<style scoped>
.auto-body { padding-top: 10px; }
.auto-gates { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; margin: 0 0 12px; font-size: 12px; color: var(--muted); }
.auto-gates label { display: inline-flex; align-items: center; gap: 6px; color: var(--ink); }
.auto-gates span { font-size: 11.5px; color: var(--muted); }
.auto-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; }
.auto-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; background: #fafbfd; }
.auto-item.off { opacity: .55; background: #f7f8fa; }
.auto-main { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.auto-main b { font-size: 13.5px; color: var(--ink); }
.auto-main span { font-size: 11.5px; color: var(--muted); line-height: 1.4; }
.auto-actions { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.auto-actions em { font-style: normal; font-size: 11px; color: var(--muted-2); }
.auto-result { margin-top: 12px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 12px; color: var(--muted); }
.auto-result b { color: var(--ink); font-size: 12.5px; }
.auto-warn { color: var(--amber); }
@media (max-width: 700px) {
  .auto-item { align-items: flex-start; flex-direction: column; }
  .auto-actions { width: 100%; }
}
</style>
