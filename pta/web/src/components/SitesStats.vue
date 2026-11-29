<template>
  <div class="sites-stats" id="sites-stats">
    <div class="ss-progress">
      <div class="ss-bar" :title="'共 ' + stats.total + ' 个站'">
        <i v-for="(x, i) in stats.segs" :key="i" class="sbar-seg" :style="{ width: x.w + '%', background: x.color }"></i>
      </div>
      <div class="ss-legend">
        <span v-for="x in stats.legend" :key="x.name"><i class="dot" :style="{ background: x.color }"></i>{{ x.name }} {{ x.count }}</span>
      </div>
    </div>
    <div class="ss-nums">
      <div><span>总站点</span><b>{{ stats.total }}</b></div>
      <div><span>启用</span><b>{{ stats.enabled }}</b></div>
      <div><span>登录失效</span><b class="warn">{{ stats.loginFail }}</b></div>
      <div><span>还没自检</span><b>{{ stats.unknown }}</b></div>
    </div>
  </div>
</template>

<script setup>
defineProps({
  stats: { type: Object, default: function () { return { total: 0, enabled: 0, loginFail: 0, unknown: 0, segs: [], legend: [] } } }
})
</script>

<style scoped>
.sites-stats {
  flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between;
  gap: 10px 20px; flex-wrap: nowrap;
  background: #fff; border-radius: 12px; box-shadow: var(--shadow);
  padding: 9px 16px; margin-bottom: 8px;
}
.ss-progress { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 22px; }
.ss-bar { flex: 0 0 320px; width: 320px; max-width: 46%; display: flex; gap: 0; height: 8px; border-radius: 99px; overflow: hidden; background: #eef0f6; }
.ss-bar .sbar-seg { display: block; height: 100%; border-radius: 0; padding: 0; background: none; }
.ss-legend { flex: 1 1 auto; display: flex; flex-wrap: wrap; justify-content: flex-start; gap: 3px 12px; font-size: 10.5px; color: var(--muted-2); line-height: 1.2; }
.ss-legend span { display: inline-flex; align-items: center; white-space: nowrap; }
.ss-legend .dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; margin-right: 4px; vertical-align: 0; }
.ss-legend span { gap: 0; }
.ss-nums { display: flex; align-items: center; gap: 15px; flex: 0 0 auto; margin-left: 10px; }
.ss-nums div { display: flex; align-items: baseline; gap: 5px; white-space: nowrap; }
.ss-nums span { font-size: 10px; color: var(--muted-2); }
.ss-nums b { font-size: 15px; font-weight: 650; color: var(--ink); font-variant-numeric: tabular-nums; line-height: 1; }
.ss-nums b.warn { color: var(--amber); }
@media (max-width: 900px) {
  .sites-stats { padding: 10px 13px; gap: 10px; flex-wrap: wrap; align-items: stretch; }
  .ss-progress { flex: 1 1 100%; max-width: none; flex-wrap: wrap; justify-content: flex-start; gap: 6px 10px; }
  .ss-bar { flex: 1 1 100%; width: 100%; max-width: 100%; height: 8px; }
  .ss-legend { flex: 1 1 100%; justify-content: flex-start; }
  .ss-nums { width: 100%; justify-content: space-between; gap: 6px 12px; margin-left: 0; align-items: center; flex-wrap: wrap; }
  .ss-nums b { font-size: 14px; }
}
@media (max-width: 600px) {
  .ss-nums div { flex: 1 1 42%; }
}
</style>
