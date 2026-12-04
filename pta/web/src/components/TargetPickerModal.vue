<template>
  <Teleport to="body">
    <div v-if="open" class="modal-mask" id="crawl-target-modal">
      <div class="modal wide">
        <div class="modal-head">
          <h2>目标站（可多选）</h2>
          <button class="btn ghost slim" type="button" @click="$emit('close')">关闭</button>
        </div>
        <p class="modal-sub">选一个或多个；抓取、送审、发布都用这份列表。队列页不再逐条选择。</p>
        <input :value="query" class="input" placeholder="搜索站点名 / 域名" autocomplete="off" @input="$emit('update:query', $event.target.value)">
        <div class="target-list" id="target-list">
          <button v-for="t in options" :key="t.host" class="target-item" :class="{ on: draft.includes(t.host) }" type="button" @click="toggle(t.host)">
            <span class="ti-check" :class="{ on: draft.includes(t.host) }">{{ draft.includes(t.host) ? '✓' : '' }}</span>
            <span class="ti-name">{{ t.title }}</span>
            <span class="ti-host">{{ t.host }}</span>
          </button>
          <div v-if="!options.length" class="sites-empty">没有可用的目标站（先在站点页存 cookie 并自检通过）</div>
        </div>
        <div class="modal-foot">
          <span class="t-sub">已选 {{ draft.length }} 个</span>
          <div class="spacer"></div>
          <button class="btn primary slim" type="button" :disabled="!draft.length" @click="save">保存目标站</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { ref, watch } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  query: { type: String, default: '' },
  options: { type: Array, default: () => [] },
  selected: { type: Array, default: () => [] },
  current: { type: String, default: '' }
})
const emit = defineEmits(['close', 'update:query', 'save'])

const draft = ref([])

watch(() => props.open, function (open) {
  if (!open) return
  const list = Array.isArray(props.selected) && props.selected.length
    ? props.selected.slice()
    : (props.current ? [props.current] : [])
  draft.value = list
})

function toggle(host) {
  const i = draft.value.indexOf(host)
  if (i >= 0) draft.value.splice(i, 1)
  else draft.value.push(host)
}

function save() {
  if (!draft.value.length) return
  emit('save', draft.value.slice())
}
</script>

<style scoped>
.target-list { max-height: 46vh; overflow-y: auto; margin-top: 12px; }
.target-item { display: grid; grid-template-columns: 22px 1fr 150px; gap: 10px; align-items: center; width: 100%; text-align: left; border: 0; background: none; padding: 10px 12px; border-radius: 10px; cursor: pointer; font: inherit; }
.target-item:hover { background: #f7f8fa; }
.target-item.on { background: var(--accent-soft); }
.ti-check { width: 18px; height: 18px; border: 1px solid var(--line, #d7dbe3); border-radius: 5px; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; color: #fff; background: #fff; }
.ti-check.on { background: var(--accent, #3b82f6); border-color: var(--accent, #3b82f6); }
.ti-name { font-size: 13px; font-weight: 600; color: var(--ink); }
.ti-host { font-size: 11.5px; color: var(--muted-2); font-family: var(--mono, monospace); text-align: right; }
.modal-foot { display: flex; align-items: center; gap: 10px; margin-top: 12px; }
@media (max-width: 600px) {
  .target-item { grid-template-columns: 20px minmax(0, 1fr); gap: 4px 8px; }
  .ti-name { grid-column: 2; }
  .ti-host { grid-column: 2; grid-row: 2; text-align: left; }
  .ti-check { grid-row: 1 / 3; align-self: center; }
}
</style>
