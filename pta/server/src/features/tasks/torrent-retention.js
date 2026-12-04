/* 种子/下载保留：任务完成或取消 7 天后，从 qB 删除源种及文件，并清掉本地 .torrent 缓存。
   活动任务、HR 未完成、deferred 等一律不碰；目标站种子副本在发布成功时已单独清理。 */
const fs = require('fs');
const path = require('path');
const { makeQb } = require('../downloaders/qb');

const DAY_MS = 24 * 3600 * 1000;
const DEFAULT_TTL_DAYS = 7;
const DEFAULT_CHECK_MS = 6 * 3600 * 1000;

function sourceHashOf(task) {
  const d = (task && task.data) || {};
  const src = d.source || {};
  const up = d.upload || {};
  const st = d.sourceState || {};
  const fromUpload = up.sourceTorrent && up.sourceTorrent.infohash;
  return String(src.hash || st.hash || fromUpload || '').toLowerCase();
}

/* 纯函数：只挑“完成/取消超过 TTL、且没有活动任务引用”的源种 hash。 */
function pickExpiredHashes(tasks, nowMs, ttlDays) {
  const ttl = Math.max(1, Number(ttlDays) || DEFAULT_TTL_DAYS) * DAY_MS;
  const active = new Set();
  const expired = new Set();
  (Array.isArray(tasks) ? tasks : []).forEach(function (t) {
    const hash = sourceHashOf(t);
    if (!hash) return;
    const state = String(t && t.state || '');
    const at = Date.parse((t && (t.updatedAt || t.createdAt)) || '') || 0;
    if (state === 'done' || state === 'cancelled' || state === 'skipped') {
      if (at && nowMs - at >= ttl) expired.add(hash);
      return;
    }
    active.add(hash);
  });
  return Array.from(expired).filter(function (h) { return !active.has(h); });
}

function listDownloaders(ctx) {
  try {
    return (ctx.all('SELECT data FROM downloaders') || []).map(function (r) {
      try { return ctx.jparse ? ctx.jparse(r.data) : JSON.parse(r.data); } catch (e) { return null; }
    }).filter(Boolean);
  } catch (e) { return []; }
}

function removeLocalTorrentFiles(dataDir, hashes) {
  const dir = path.join(dataDir, 'torrents');
  let removed = 0;
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return 0; }
  names.forEach(function (name) {
    const lower = name.toLowerCase();
    const hit = hashes.some(function (h) { return h && lower.indexOf(h) >= 0; });
    if (!hit) return;
    try { fs.unlinkSync(path.join(dir, name)); removed++; } catch (e) { /* 忽略 */ }
  });
  return removed;
}

async function runCleanup(ctx, opts) {
  const o = opts || {};
  const nowMs = Number(o.nowMs) || Date.now();
  const ttlDays = Number(o.ttlDays) || DEFAULT_TTL_DAYS;
  const tasks = (ctx.all('SELECT state, data, created_at, updated_at FROM tasks ORDER BY updated_at ASC LIMIT 5000') || []).map(function (r) {
    return { state: r.state, data: ctx.jparse ? ctx.jparse(r.data) : {}, createdAt: r.created_at, updatedAt: r.updated_at };
  });
  const hashes = pickExpiredHashes(tasks, nowMs, ttlDays);
  if (!hashes.length) return { ok: true, hashes: 0, removed: 0, failed: 0, files: 0 };
  const qb = o.qb || makeQb(ctx.DATA_DIR);
  const downloaders = o.downloaders || listDownloaders(ctx);
  let removed = 0;
  let failed = 0;
  for (const hash of hashes) {
    let gone = false;
    /* 同一个 hash 可能在多个 qB 里；按 hash 计数，别把一次清理记成多次 */
    for (const d of downloaders) {
      try {
        const r = await qb.removeTorrent(d, hash, { deleteFiles: true });
        if (r && r.ok) gone = true;
      } catch (e) { failed++; }
    }
    if (gone) removed++;
    else if (!downloaders.length) failed++;
  }
  const files = removeLocalTorrentFiles(ctx.DATA_DIR, hashes);
  try {
    ctx.db.prepare("INSERT INTO meta(k, v) VALUES('torrentRetentionAt', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v")
      .run(String(nowMs));
  } catch (e) { /* 记录失败不影响清理 */ }
  if (ctx.logEvent) {
    ctx.logEvent('info', '清理', '种子保留到期：处理 ' + hashes.length + ' 个 hash，qB 删除 ' + removed + ' 个，本地文件 ' + files + (failed ? '，失败 ' + failed : ''));
  }
  return { ok: true, hashes: hashes.length, removed: removed, failed: failed, files: files };
}

function StartTorrentRetention(ctx, opts) {
  const o = opts || {};
  const checkMs = Number(o.intervalMs) || DEFAULT_CHECK_MS;
  const delayMs = Number(o.delayMs) || 60000;
  const ttlDays = Number(o.ttlDays) || DEFAULT_TTL_DAYS;
  let timer = null;
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      const row = ctx.one("SELECT v FROM meta WHERE k = 'torrentRetentionAt'");
      const last = Number(row && row.v) || 0;
      if (last && Date.now() - last < DAY_MS) return;
      await runCleanup(ctx, { ttlDays: ttlDays });
    } catch (e) {
      if (ctx.logEvent) ctx.logEvent('warn', '清理', '种子保留清理失败：' + String(e && e.message || e).slice(0, 160));
    } finally { running = false; }
  }
  const first = setTimeout(function () { tick(); }, delayMs);
  if (first.unref) first.unref();
  timer = setInterval(tick, checkMs);
  if (timer.unref) timer.unref();
  return { tick: tick, stop: function () { clearTimeout(first); clearInterval(timer); } };
}

module.exports = { pickExpiredHashes: pickExpiredHashes, runCleanup: runCleanup, StartTorrentRetention: StartTorrentRetention, sourceHashOf: sourceHashOf };
