/* PublishTask 下载段：预检 → 资料包 → 下载决策 → 下载 → source_ready。
   上传/回查/HR 由后续执行器接；这里不复制发布逻辑。 */
const fs = require('fs');
const path = require('path');
const { CreateTaskStore } = require('./task-store');
const { IsTargetReady } = require('../publish/release-gates');
const marksMod = require('../screen/marks');
const { markPublished } = require('../publish/record-published');

/* 发布成功后丢掉任务期资料：简介/截图/BDInfo/目标种子副本；只留结果哈希和审计状态。 */
function ClearPublishPayload(ctx, queueId) {
  const row = ctx.one('SELECT id, data FROM queue WHERE id = ?', String(queueId || ''));
  if (!row) return { ok: false, files: 0 };
  const d = ctx.jparse(row.data) || {};
  const dir = path.resolve(path.join(ctx.DATA_DIR, 'torrents'));
  const files = [];
  const addFile = function (f) { if (f && f.path) files.push(String(f.path)); };
  if (d.targetUpload) { addFile(d.targetUpload.sourceTorrent); addFile(d.targetUpload.targetTorrent); }
  Object.keys(d.targetResults || {}).forEach(function (host) {
    const r = d.targetResults[host] || {};
    addFile(r.sourceTorrent); addFile(r.targetTorrent); addFile(r.publishedTorrent);
  });
  let removed = 0;
  files.forEach(function (f) {
    try {
      const abs = path.resolve(f);
      if (abs.indexOf(dir + path.sep) !== 0) return;
      fs.unlinkSync(abs);
      removed++;
    } catch (e) { /* 文件已经不在了不算失败 */ }
  });
  if (d.targetUpload) { delete d.targetUpload.sourceTorrent; delete d.targetUpload.targetTorrent; }
  Object.keys(d.targetResults || {}).forEach(function (host) {
    const r = d.targetResults[host] || {};
    if (r.sourceTorrent) delete r.sourceTorrent.path;
    if (r.targetTorrent) delete r.targetTorrent.path;
    if (r.publishedTorrent) delete r.publishedTorrent.path;
  });
  ['descrBb', 'descr', 'intro', 'sourceImages', 'bdinfo', 'mediainfo', 'meta', 'prepared', 'preparedAt'].forEach(function (k) { delete d[k]; });
  d.payloadClearedAt = new Date().toISOString();
  ctx.db.prepare('UPDATE queue SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(d), new Date().toISOString(), row.id);
  return { ok: true, files: removed };
}

function loadQueue(ctx, id) {
  const row = ctx.one('SELECT id, status, data FROM queue WHERE id = ?', String(id || ''));
  return row ? { id: row.id, status: row.status, data: ctx.jparse(row.data) || {} } : null;
}

/* 一个 PublishTask 可以带多个目标站；旧任务回退到 targetHost/targetSite。 */
function taskHosts(cur, item) {
  const out = [];
  const push = function (h) { const v = String(h || '').toLowerCase(); if (v && out.indexOf(v) < 0) out.push(v); };
  const data = (cur && cur.data) || {};
  (Array.isArray(data.targetHosts) ? data.targetHosts : []).forEach(push);
  push(cur && cur.targetHost);
  push(item && item.targetSite);
  (Array.isArray(item && item.targets) ? item.targets : []).forEach(push);
  (Array.isArray(item && item.prepared && item.prepared.targets) ? item.prepared.targets : []).forEach(function (t) { push(t && t.host); });
  return out;
}

async function StartPublishTask(ctx, taskId) {
  const store = CreateTaskStore(ctx.db);
  const task = store.get(taskId);
  if (!task) return { ok: false, code: 'NOT_FOUND', message: '任务不存在' };
  if (task.type !== 'publish') return { ok: false, code: 'BAD_TYPE', message: '不是发布任务' };
  let cur = task;
  const go = function (state, meta) {
    cur = store.updateState(cur.id, state, meta || {});
    return cur;
  };
  if (cur.state === 'created') cur = go('precheck', { code: 'PRECHECK' });
  const q = loadQueue(ctx, cur.queueId);
  if (!q) { cur = go('needs_review', { code: 'QUEUE_NOT_FOUND', message: '队列条目不存在' }); return { ok: false, code: 'QUEUE_NOT_FOUND', task: cur }; }
  const it = q.data;
  const hosts = taskHosts(cur, it);
  const missing = Array.isArray(it.review && it.review.missing) ? it.review.missing.filter(Boolean) : [];
  if (!it.review || it.review.ok !== true || missing.length) {
    cur = go('needs_review', { code: 'NOT_REVIEWED', message: '终审未通过' }); return { ok: false, code: 'NOT_REVIEWED', task: cur };
  }
  if (!hosts.length) { cur = go('needs_review', { code: 'NO_TARGET', message: '没有目标站' }); return { ok: false, code: 'NO_TARGET', task: cur }; }
  for (const h of hosts) {
    const gate = IsTargetReady(it, h);
    if (!gate.ok) { cur = go('needs_review', { code: 'TARGET_NOT_READY', message: h + ' · ' + gate.message }); return { ok: false, code: 'TARGET_NOT_READY', task: cur }; }
  }
  if (cur.state === 'precheck') cur = go('preparing_package', { code: 'PACKAGE_PREPARE' });
  if (!it.title) { cur = go('needs_review', { code: 'NO_TITLE', message: '没有标题' }); return { ok: false, code: 'NO_TITLE', task: cur }; }
  cur = go('package_ready', { code: 'PACKAGE_READY' });
  cur = go('evaluate_download', { code: 'DOWNLOAD_EVALUATE', data: { seeders: Number(it.seeders) || 0, sizeBytes: Number(it.sizeBytes) || 0, targetHosts: hosts } });
  if (!Number(it.seeders)) {
    cur = go('deferred', { code: 'NO_SEEDERS', message: '做种人数为 0，先不下' });
    return { ok: true, deferred: true, task: cur };
  }
  cur = go('downloading', { code: 'DOWNLOAD_START', data: { downloadStartedAt: new Date().toISOString() } });
  if (!ctx.publisher) { cur = go('failed', { code: 'NO_PUBLISHER', message: '发布服务未就绪' }); return { ok: false, task: cur }; }
  let src;
  try { src = await ctx.publisher.ensureSource(cur.queueId, {}); }
  catch (e) { src = { ok: false, code: 'SOURCE_EXCEPTION', message: String(e && e.message || e).slice(0, 160) }; }
  if (!src.ok) {
    cur = go('failed', { code: src.code || 'SOURCE_FAILED', message: src.message || '源种检查失败' });
    return { ok: false, task: cur };
  }
  if (src.complete) cur = go('source_ready', { code: 'SOURCE_READY', data: { source: src } });
  else cur = go('downloading', { code: 'DOWNLOADING', data: { source: src } });
  return { ok: true, task: cur, source: src };
}

module.exports = { StartPublishTask: StartPublishTask, loadQueue: loadQueue, ClearPublishPayload: ClearPublishPayload };

/* ContinuePublishTask: 源种已下完，复检后上传目标站并写结果。
   上传/查重/回查复用 targetService.uploadMany，不复制发布逻辑。 */
async function ContinuePublishTask(ctx, taskId) {
  const store = CreateTaskStore(ctx.db);
  const task = store.get(taskId);
  if (!task) return { ok: false, code: 'NOT_FOUND', message: '任务不存在' };
  if (task.type !== 'publish') return { ok: false, code: 'BAD_TYPE', message: '不是发布任务' };
  if (task.state !== 'source_ready' && task.state !== 'uploading') {
    return { ok: false, code: 'BAD_STATE', message: '任务不在 source_ready/uploading：' + task.state };
  }
  /* 从 paused(uploading) 恢复时已经是 uploading，不再重复走 publish_recheck */
  let cur = task;
  if (task.state === 'source_ready') cur = store.updateState(task.id, 'publish_recheck', { code: 'PUBLISH_RECHECK' });
  const q = loadQueue(ctx, cur.queueId);
  if (!q) { cur = store.updateState(cur.id, 'needs_review', { code: 'QUEUE_NOT_FOUND', message: '队列条目不存在' }); return { ok: false, code: 'QUEUE_NOT_FOUND', task: cur }; }
  const it = q.data;
  const hosts = taskHosts(cur, it);
  const missing = Array.isArray(it.review && it.review.missing) ? it.review.missing.filter(Boolean) : [];
  if (!it.review || it.review.ok !== true || missing.length) {
    cur = store.updateState(cur.id, 'needs_review', { code: 'NOT_REVIEWED', message: '终审未通过' });
    return { ok: false, code: 'NOT_REVIEWED', task: cur };
  }
  if (!hosts.length) { cur = store.updateState(cur.id, 'needs_review', { code: 'NO_TARGET', message: '没有目标站' }); return { ok: false, code: 'NO_TARGET', task: cur }; }
  for (const h of hosts) {
    const gate = IsTargetReady(it, h);
    if (!gate.ok) { cur = store.updateState(cur.id, 'needs_review', { code: 'TARGET_NOT_READY', message: h + ' · ' + gate.message }); return { ok: false, code: 'TARGET_NOT_READY', task: cur }; }
  }
  const host = hosts[0];
  cur = store.updateState(cur.id, 'uploading', { code: 'UPLOAD_START', data: { targetHost: host, targetHosts: hosts } });
  if (!ctx.targetService || !ctx.targetService.uploadMany) {
    cur = store.updateState(cur.id, 'failed', { code: 'NO_TARGET_SERVICE', message: '目标站服务未就绪' });
    return { ok: false, code: 'NO_TARGET_SERVICE', task: cur };
  }
  let r;
  try { r = await ctx.targetService.uploadMany({ queueId: cur.queueId, targets: hosts, dryRun: false }); }
  catch (e) { r = { ok: false, code: 'UPLOAD_EXCEPTION', message: String(e && e.message || e).slice(0, 160) }; }
  if (!r || !r.ok) {
    const code = r && r.code || 'UPLOAD_FAILED';
    const to = code === 'TARGET_EXISTS' || (r && r.skipped) ? 'skipped' : 'failed';
    cur = store.updateState(cur.id, to, { code: code, message: (r && r.message) || '上传失败' });
    return { ok: !!r && !!r.skipped, skipped: to === 'skipped', code: code, task: cur };
  }
  cur = store.updateState(cur.id, 'verifying', { code: 'VERIFY', data: { upload: r.data || null } });
  const targets = (r.data && Array.isArray(r.data.targets)) ? r.data.targets : [];
  const allOk = r.data && r.data.allOk !== false && targets.every(function (x) { return x && (x.ok || x.skipped); });
  if (!allOk) {
    cur = store.updateState(cur.id, 'failed', { code: 'VERIFY_FAILED', message: '目标站回查未通过' });
    return { ok: false, code: 'VERIFY_FAILED', task: cur };
  }
  /* 所有目标都跳过：要区分“目标站已有同种”和“之前已经发布过”。
     已有 verified 结果的，是重复提交/续跑，应继续落账，不能把已发布任务误标 skipped。 */
  if (targets.length && targets.every(function (x) { return x && x.skipped && !x.ok; })) {
    const latest = loadQueue(ctx, cur.queueId);
    const data = latest ? latest.data : it;
    const alreadyPublished = Object.keys(data.targetResults || {}).some(function (host) {
      const tr = data.targetResults[host] || {};
      return tr.verified || (tr.verify && tr.verify.found);
    });
    if (!alreadyPublished) {
      const first = targets[0] || {};
      try {
        const row = ctx.one('SELECT data FROM queue WHERE id = ?', String(cur.queueId || ''));
        if (row) {
          const qd = ctx.jparse(row.data) || {};
          qd.status = 'skipped';
          ctx.db.prepare('UPDATE queue SET status = ?, data = ?, updated_at = ? WHERE id = ?')
            .run('skipped', JSON.stringify(qd), new Date().toISOString(), cur.queueId);
        }
      } catch (e) { /* 队列状态写失败不挡任务收尾 */ }
      try { ClearPublishPayload(ctx, cur.queueId); } catch (e) { /* 清理失败不影响跳过结果 */ }
      cur = store.updateState(cur.id, 'skipped', { code: first.code || 'TARGET_EXISTS', message: first.message || '目标站已有这个种子，跳过' });
      return { ok: true, skipped: true, task: cur };
    }
  }
  /* 回查通过后先辅种：crossseed 需要目标种子副本，必须在清理前跑。
     辅种失败不改变发布结果，错误落在 targetResults.crossseed，后续可重试。 */
  try {
    const latest = loadQueue(ctx, cur.queueId);
    const data = latest ? latest.data : it;
    const crossseed = ctx.crossseed || require('../publish/crossseed').CreateCrossSeed(ctx);
    for (const host of Object.keys(data.targetResults || {})) {
      const tr = data.targetResults[host] || {};
      if (!(tr.verified || (tr.verify && tr.verify.found) || tr.publishedTorrent || tr.targetTorrent)) continue;
      try { await crossseed.run({ id: cur.queueId, data: data }, host, {}); } catch (e) { /* 不挡发布 */ }
    }
  } catch (e) { /* 辅种服务不可用不挡发布 */ }
  /* 辅种需要的数据已经用完，简介/截图/目标种子副本本地不再保留 */
  try { ClearPublishPayload(ctx, cur.queueId); } catch (e) { /* 清理失败不影响发布结果 */ }
  /* 发布成功落账：队列 published、published 历史、catalog published。
     必须先落账再进 HR/完成，否则下一轮调度会重复建任务，辅种重试也扫不到。 */
  let publishedData = it;
  try {
    const latest = loadQueue(ctx, cur.queueId);
    publishedData = latest ? latest.data : it;
    publishedData.id = cur.queueId;
    publishedData.status = 'published';
    publishedData.publishedAt = new Date().toISOString();
    publishedData.publishedBy = 'task';
    publishedData.publishedTaskId = cur.id;
    markPublished(ctx, publishedData);
  } catch (e) {
    const msg = '发布成功但落账失败：' + String(e && e.message || e).slice(0, 160);
    cur = store.updateState(cur.id, 'failed', { code: 'PUBLISH_RECORD_FAILED', message: msg, data: { recordError: msg } });
    return { ok: false, code: 'PUBLISH_RECORD_FAILED', task: cur, upload: r.data || null };
  }
  const sourceHrRule = it.sourceHrRule || null;
  const sourceHr = !!(marksMod.effectiveMarks(it).hr || (sourceHrRule && sourceHrRule.required));
  /* 目标站 HR 只约束下载者，发布者不受限；不拿它把任务卡进 hr。
     目标详情里的 hr 仍保留在 targetResults 里供审计。 */
  if (sourceHr) {
    const rule = {
      source: true, target: false,
      minHours: Number(sourceHrRule && sourceHrRule.minHours) || 0,
      minRatio: Number(sourceHrRule && sourceHrRule.minRatio) || 0,
      at: new Date().toISOString()
    };
    cur = store.updateState(cur.id, 'hr', { code: 'HR_REQUIRED', message: '源站 HR 要求，保留源种做种', data: { upload: r.data || null, hr: rule } });
    return { ok: true, hr: true, task: cur, upload: r.data || null };
  }
  cur = store.updateState(cur.id, 'done', { code: 'PUBLISH_DONE', data: { upload: r.data || null } });
  return { ok: true, task: cur, upload: r.data || null };
}

module.exports.ContinuePublishTask = ContinuePublishTask;
