/* 目标站服务公共段：源标题回填、权威种抓取、查重策略。 */
const fs = require('fs');
const path = require('path');
const flowConfig = require('../settings/flow-config');
const { dedupeSwitchOn } = require('./target-rules');
const { CheckDuplicate } = require('../screen/duplicate-check');

function cleanTorrentTitle(name) {
  return String(name || '').replace(/\.(mkv|mp4|avi|ts|m2ts|iso|wmv|mov|flv|webm|m4v)$/i, '').trim();
}

function makeServiceCommon(deps) {
  const target = deps.target;
  const ctx = deps.ctx;
  const DATA_DIR = deps.DATA_DIR;
  const now = deps.now;
  const saveQueue = deps.saveQueue;
  const preparedItem = deps.preparedItem;

  async function fillSourceTitle(itemData) {
    if (!itemData) return { ok: false, error: 'NO_ITEM' };
    if (itemData.sourceTitleAt) return { ok: true, title: itemData.title, cached: true };
    if (itemData.sourceTitleErrorAt && Date.now() - Date.parse(itemData.sourceTitleErrorAt) < 3600000) {
      return { ok: false, error: 'RETRY_LATER' };
    }
    let name = '';
    try {
      const trs = itemData.targetResults || {};
      for (const h of Object.keys(trs)) {
        const src = trs[h] && trs[h].sourceTorrent && trs[h].sourceTorrent.path;
        if (src && fs.existsSync(src)) {
          const meta = target.torrentMeta(fs.readFileSync(src));
          name = (meta && meta.name) || '';
          if (name) break;
        }
      }
      if (!name && itemData.downloadUrl) {
        const f = await target.fetchSourceTorrent(itemData);
        if (f.buf) { const meta = target.torrentMeta(f.buf); name = (meta && meta.name) || ''; }
      }
    } catch (e) { name = ''; }
    if (!name) {
      itemData.sourceTitleErrorAt = now();
      return { ok: false, error: 'NO_SOURCE_TITLE' };
    }
    itemData.title = cleanTorrentTitle(name).slice(0, 300) || String(name).slice(0, 300);
    itemData.sourceTitle = itemData.title;
    itemData.sourceTitleAt = now();
    delete itemData.sourceTitleErrorAt;
    return { ok: true, title: itemData.title };
  }

  async function fetchPublished(host, itemData) {
    const tr = ((itemData.targetResults || {})[host]) || {};
    if (tr.publishedTorrent) return { ok: true, data: tr.publishedTorrent, cached: true };
    const detailsUrl = tr.detailsUrl || (itemData.targetUpload && itemData.targetUpload.detailsUrl) || '';
    if (!detailsUrl) return { ok: false, code: 'NO_DETAILS_URL', message: '没有目标站详情地址' };
    const tt = await target.fetchDetailsTorrent(host, detailsUrl);
    if (!tt.ok) return tt;
    try {
      const dir = path.join(DATA_DIR, 'torrents');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const safeHost = String(host).replace(/[^a-z0-9.-]/gi, '_');
      const file = path.join(dir, safeHost + '-' + tt.data.meta.hash + '.published.torrent');
      fs.writeFileSync(file, tt.data.buf, { mode: 0o600 });
      const rec = {
        host: host, infohash: tt.data.meta.hash, size: tt.data.buf.length, path: file,
        sameInfohash: tt.data.meta.hash === String(tr.infohash || ''), source: 'published'
      };
      tr.publishedTorrent = rec;
      tr.targetTorrent = rec;
      tr.publishedTorrentError = '';
      tr.targetTorrentError = '';
      itemData.targetResults = itemData.targetResults || {};
      itemData.targetResults[host] = tr;
      saveQueue(itemData);
      return { ok: true, data: rec };
    } catch (e) {
      return { ok: false, code: 'SAVE_FAILED', message: '目标站发布种子保存失败' };
    }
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

module.exports = { makeServiceCommon, cleanTorrentTitle };
