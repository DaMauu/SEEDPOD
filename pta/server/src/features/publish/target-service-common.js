/* 目标站服务公共段：源标题回填、权威种抓取、查重策略。 */
const fs = require('fs');
const path = require('path');
const flowConfig = require('../settings/flow-config');
const { dedupeSwitchOn } = require('./target-rules');
const { CheckDuplicate } = require('../screen/duplicate-check');

/* 标题判断：文件名不是标题；中文名、年份、分辨率/媒介任一出现才算像标题。 */
function looksLikeTitle(value) {
  const s = String(value || '').trim();
  if (!s) return false;
  if (/\.(mkv|mp4|avi|ts|m2ts|iso|wmv|mov|flv|webm|m4v)$/i.test(s)) return false;
  if (/种子详情|种子列表|torrent details?|torrents list|发布页|首页/i.test(s)) return false;
  return /[\u4e00-\u9fa5]/.test(s) || /\b(19|20)\d{2}\b/.test(s) || /\b(2160p|1080p|1080i|720p|WEB-DL|Blu-ray|Remux)\b/i.test(s);
}

/* 权威种：只在目标站回查通过、发布完成后抓一次并落盘。
   上传阶段不抓，避免“还没发布完成就先取种”。 */
function makePublishedTorrent(deps) {
  const target = deps.target;
  const ctx = deps.ctx;
  const DATA_DIR = deps.DATA_DIR;
  const now = deps.now;
  const saveQueue = deps.saveQueue;

  async function ensure(host, itemData, opts) {
    const o = opts || {};
    const h = String(host || '').toLowerCase();
    if (!h) return { ok: false, code: 'NO_HOST', message: '没有目标站' };
    const results = (itemData && itemData.targetResults) || {};
    const tr = results[h] || {};
    const cached = tr.publishedTorrent || tr.targetTorrent;
    if (cached && cached.path && fs.existsSync(cached.path)) return { ok: true, data: cached, cached: true };
    if (!o.force && !flowConfig.on(flowConfig.read(ctx), '发布后抓权威种子', true)) {
      return { ok: false, code: 'PUBLISHED_TORRENT_OFF', message: '发布后抓权威种子已关闭' };
    }
    /* 没有回查通过就不算发布完成，先不抓权威种 */
    const verified = !!(tr.verified || (tr.verify && tr.verify.found));
    if (!o.force && !verified) {
      return { ok: false, code: 'NOT_PUBLISHED', message: '目标站还没发布完成（回查未通过）' };
    }
    const detailsUrl = tr.detailsUrl || (tr.verify && tr.verify.url) || (itemData.targetUpload && itemData.targetUpload.detailsUrl) || '';
    if (!detailsUrl) return { ok: false, code: 'NO_DETAILS_URL', message: '没有目标站详情地址' };
    const tt = await target.fetchDetailsTorrent(h, detailsUrl);
    if (!tt.ok) return tt;
    try {
      const dir = path.join(DATA_DIR, 'torrents');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const safeHost = String(h).replace(/[^a-z0-9.-]/gi, '_');
      const file = path.join(dir, safeHost + '-' + tt.data.meta.hash + '.published.torrent');
      fs.writeFileSync(file, tt.data.buf, { mode: 0o600 });
      const rec = {
        host: h, infohash: tt.data.meta.hash, size: tt.data.buf.length, path: file,
        sameInfohash: tt.data.meta.hash === String(tr.infohash || ''), source: 'published'
      };
      tr.publishedTorrent = rec;
      tr.targetTorrent = rec;
      tr.publishedTorrentError = '';
      tr.targetTorrentError = '';
      itemData.targetResults = itemData.targetResults || {};
      itemData.targetResults[h] = tr;
      saveQueue(itemData);
      return { ok: true, data: rec };
    } catch (e) {
      return { ok: false, code: 'SAVE_FAILED', message: '目标站发布种子保存失败' };
    }
  }
  return { ensure };
}

function makeServiceCommon(deps) {
  const target = deps.target;
  const ctx = deps.ctx;
  const DATA_DIR = deps.DATA_DIR;
  const now = deps.now;
  const saveQueue = deps.saveQueue;
  const preparedItem = deps.preparedItem;
  const published = makePublishedTorrent({ target: target, ctx: ctx, DATA_DIR: DATA_DIR, now: now, saveQueue: saveQueue });

  async function fillSourceTitle(itemData) {
    if (!itemData) return { ok: false, error: 'NO_ITEM' };
    if (itemData.sourceTitleAt) return { ok: true, title: itemData.title, cached: true };
    /* 列表/详情页标题优先；标题已经是像样的发布名时，绝不拿 torrent 文件名覆盖 */
    if (looksLikeTitle(itemData.title)) {
      itemData.sourceTitleAt = now();
      return { ok: true, title: itemData.title, cached: true, source: 'page' };
    }
    if (looksLikeTitle(itemData.detailTitle)) {
      itemData.title = String(itemData.detailTitle).slice(0, 300);
      itemData.sourceTitle = itemData.title;
      itemData.titleSource = 'detail';
      itemData.sourceTitleAt = now();
      delete itemData.sourceTitleErrorAt;
      return { ok: true, title: itemData.title, source: 'detail' };
    }
    if (itemData.sourceTitleErrorAt && Date.now() - Date.parse(itemData.sourceTitleErrorAt) < 3600000) {
      return { ok: false, error: 'RETRY_LATER' };
    }
    /* 页面标题和详情 h1 都没有时，不用 torrent 文件名冒充标题；留给终审报缺标题 */
    itemData.sourceTitleErrorAt = now();
    return { ok: false, error: 'NO_TITLE_SOURCE' };
  }

  /* 手动补抓：显式调用时跳过开关和“已回查”检查 */
  async function fetchPublished(host, itemData) {
    return published.ensure(host, itemData, { force: true });
  }

  async function checkDupe(host, itemData, buf) {
    const flowCfg = flowConfig.read(ctx);
    let pre = null;
    try { pre = await target.verify(host, preparedItem(itemData, host), buf || null, buf ? {} : { hash: String(itemData.infohash || '') }); }
    catch (e) { return { ok: false, code: 'TARGET_UNREACHABLE', message: String(e && e.message || e).slice(0, 160) }; }
    if (pre && pre.ok === false) return { ok: false, code: pre.code || 'TARGET_UNREACHABLE', message: String(pre.message || '目标站验证失败').slice(0, 160) };
    if (!pre || !pre.data || !pre.data.found) return { ok: true, found: false };
    let foundTitle = String(pre.data.title || '');
    if (pre.data.detailsUrl) {
      try {
        const di = await target.fetchDetailsInfo(host, pre.data.detailsUrl);
        if (di.ok) foundTitle += ' ' + [di.data.subtitle, di.data.descr, di.data.tags, di.data.medium].filter(Boolean).join(' ');
      } catch (e) { /* 详情读不到就只用标题判定 */ }
    }
    foundTitle = foundTitle.slice(0, 4000);
    const restricted = /禁转|限转/.test(foundTitle);
    const ruleRestrict = dedupeSwitchOn(flowCfg, '禁转/限转处理', true);
    const cmp = CheckDuplicate(itemData, [{ title: foundTitle, SearchCategoryName: itemData.SearchCategoryName, tags: itemData.tags, text: foundTitle }]);
    if (cmp.status === 'unknown') return { ok: false, code: 'DUPE_UNKNOWN', message: '目标站版本无法确认' };
    const skip = cmp.status === 'dupe' || (restricted && ruleRestrict);
    return { ok: true, found: true, skip: skip, kind: cmp.status, title: foundTitle.slice(0, 200), verify: pre.data, restricted: restricted, compare: cmp };
  }

  return { fillSourceTitle, fetchPublished, checkDupe };
}

module.exports = { makeServiceCommon, makePublishedTorrent, looksLikeTitle };
