/* 真实抓取：从站点列表页取条目写进 SQLite。
   默认关闭，由 config.realCrawl 或环境变量 ALLOW_REAL=1 打开；
   每次抓取受站点间隔与每日上限约束，失败也记时间戳，避免连续重试。 */
const adapters = require('../../infra/adapters/index');
const marksMod = require('../screen/marks');
const { sourceFactsOf } = require('./source-facts');
const releaseMeta = require('../media/release-meta');
const TargetVersion = require('../media/TargetVersion');
const urlGuard = require('../../infra/url-guard');
const { fetchPage } = require('../../infra/fetch-page');
const flowConfig = require('../settings/flow-config');
const { typeOf, selectedTypesOf } = require('./category');
const makePresets = require('../presets/store');
const { buildSiteSearchUrl } = require('../sites/search-url');
const { setCookieHeaders } = require('../sites/cookie-format');
const configSchema = require('../settings/config-schema');
const log = require('../../infra/log');

const BUSY = new Set();

function nowISO() { return new Date().toISOString(); }
function parseTotal(html) {
  const s = String(html || '');
  const pats = [
    /共\s*([\d,]+)\s*(?:条|个|項|项|筆|笔)/i,
    /(?:总计|合计|Total|Results?)\s*[:：]?\s*([\d,]+)/i,
    /(?:of|共)\s*([\d,]+)\s*(?:results?|items?|torrents?|条)/i,
    /([\d,]+)\s*(?:results?|torrents?)\s*(?:found|条)/i
  ];
  for (const re of pats) { const m = re.exec(s); if (m) { const n = Number(String(m[1]).replace(/,/g, '')); if (Number.isFinite(n) && n >= 0) return n; } }
  return 0;
}
function parseTotalPages(html) {
  const m = /共\s*([\d,]+)\s*页/i.exec(String(html || ''));
  if (!m) return 0;
  const n = Number(String(m[1]).replace(/,/g, ''));
  return Number.isFinite(n) && n >= 0 ? n : 0;
}
function sleep(ms) { return new Promise(function (r) { setTimeout(r, Math.max(0, ms)); }); }

// SearchCategoryListFromCats: 把站点分类对象展开成搜索用分类列表。
function SearchCategoryListFromCats(cats) {
  if (!cats || typeof cats !== 'object') return [];
  const out = [];
  Object.keys(cats).forEach(function (p) {
    (Array.isArray(cats[p]) ? cats[p] : []).forEach(function (id) { out.push({ id: String(id), label: p, purpose: p }); });
  });
  return out;
}

// CreateSearchService: 创建来源站搜索服务，负责列表/详情请求、解析和入库。
/* 每日硬顶：站点上限 + 全局上限，按 crawl-state 的 dayCount 计算。 */
function dailyLimitHit(state, host, day, lim) {
  const today = String(day || '');
  const rec = (state && state[host]) || {};
  const siteCount = Number(rec.dayCount) || 0;
  let allCount = 0;
  Object.keys(state || {}).forEach(function (h) {
    const r = state[h] || {};
    if (String(r.day || '') === today) allCount += Number(r.dayCount) || 0;
  });
  const siteMax = Number(lim && lim.dailySite) || 20;
  const allMax = Number(lim && lim.dailyAll) || 100;
  return { hit: siteCount >= siteMax || allCount >= allMax, siteCount: siteCount, siteMax: siteMax, allCount: allCount, allMax: allMax };
}

function CreateSearchService(ctx) {
  const { db, DATA_DIR, one, all, jparse } = ctx;
  const cookieStore = require('../sites/credentials')(DATA_DIR);
  const presets = makePresets(DATA_DIR);
  const siteStore = require('../sites/store')(DATA_DIR);
  const cfg = () => { const r = one("SELECT v FROM meta WHERE k = 'config'"); return JSON.parse(r ? r.v : 'null') || {}; };
  const readState = () => { const r = one("SELECT v FROM meta WHERE k = 'crawl-state'"); return JSON.parse(r ? r.v : 'null') || {}; };
  const saveState = (st) => { db.prepare("INSERT INTO meta(k, v) VALUES('crawl-state', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(JSON.stringify(st)); };
  const cookieOf = (host) => {
    const c = cookieStore.get(host);
    return c.cookie || '';
  };


  function limitsOf(host) {
    const rec = siteStore.get(host);
    const s = rec ? rec.settings : {};
    const L = (rec && rec.limits) || {};
    const C = configSchema.readWithDefaults(ctx);
    const OV = { '1 分钟': 60000, '5 分钟': 300000, '15 分钟': 900000, '1 小时': 3600000 };
    const listGap = Math.max(6, Math.min(Number(L.listIntervalSeconds) || Number(C.listInterval) || 10, 60)) * 1000;
    const detailGap = Math.max(8, Math.min(Number(L.detailIntervalSeconds) || Number(C.interval) || 600, 600)) * 1000;
    const winMin = Math.max(1, Math.min(Number(L.windowMinutes) || Number(C.windowMinutes) || 60, 1440));
    const maxWin = Math.max(1, Math.min(Number(L.maxPerWindow) || Number(C.maxPerWindow) || 20, 1000));
    const dailySite = Math.max(1, Math.min(Number(L.dailySite) || Number(C.dailySite) || 20, 1000));
    const dailyAll = Math.max(1, Math.min(Number(L.dailyAll) || Number(C.dailyAll) || 100, 10000));
    if (!s.override) return { listGapMs: listGap, detailGapMs: detailGap, windowMs: winMin * 60000, maxPerWindow: maxWin, dailySite: dailySite, dailyAll: dailyAll };
    const gap = Math.max(listGap, OV[String(s.ovInterval || '')] || 0);
    return { listGapMs: gap, detailGapMs: Math.max(detailGap, gap), windowMs: winMin * 60000, maxPerWindow: maxWin, dailySite: dailySite, dailyAll: dailyAll };
  }

  function upsertCatalog(items) {
    let added = 0, updated = 0, skipped = 0;
    const ids = {};
    const rows = {};
    let maxRow = one("SELECT MAX(CAST(SUBSTR(id, 5) AS INTEGER)) AS m FROM catalog WHERE id LIKE 'cat_%'") || { m: 0 };
    let seq = Number(maxRow.m) || 0;
    for (const it of items) {
      const ex = one('SELECT id FROM catalog WHERE site = ? AND site_id = ?', it.site, String(it.siteId));
      if (ex) {
        const row = one('SELECT data FROM catalog WHERE id = ?', ex.id);
        const prev = jparse(row && row.data) || {};
        const next = sourceFactsOf(Object.assign({}, prev, it, { id: ex.id, _key: prev._key || ('s:' + it.site + ':' + it.siteId), updatedAt: nowISO() }));
        db.prepare('UPDATE catalog SET data = ?, title = ?, infohash = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(next), it.title, it.infohash || prev.infohash || '', nowISO(), ex.id);
        ids[String(it.siteId)] = ex.id;
        rows[String(it.siteId)] = next;
        updated++;
      } else {
        const id = 'cat_' + String(++seq).padStart(6, '0');
        const item = sourceFactsOf(Object.assign({}, it, { id: id, _key: 's:' + it.site + ':' + it.siteId, status: 'new', createdAt: nowISO(), updatedAt: nowISO() }));
        db.prepare('INSERT INTO catalog(id, site, site_id, infohash, title, status, data, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, item.site, String(item.siteId), item.infohash || '', item.title, 'new', JSON.stringify(item), item.createdAt, item.updatedAt);
        ids[String(it.siteId)] = id;
        rows[String(it.siteId)] = item;
        added++;
      }
    }
    return { added: added, updated: updated, skipped: skipped, ids: ids, rows: rows };
  }

  async function crawlOnce(host, opts) {
    if (BUSY.has(host)) return { err: { code: 'BUSY', message: '这个站正在抓，等这次结束' } };
    BUSY.add(host);
    try { return await inner(host, opts || {}); } finally { BUSY.delete(host); }
  }

  async function inner(host, opts) {
    const def = siteStore.legacyDef(host);
    if (!def) return { err: { code: 'NO_DEF', message: '这个站还没有站点定义' } };
    if (def.hidden) return { err: { code: 'SITE_HIDDEN', message: '站点已从面板移除，先恢复再抓' } };
    if (def.enabled === false) return { err: { code: 'SITE_DISABLED', message: '站点已停用，先启用再抓' } };
    if (!def.engine || def.engine === '?') return { err: { code: 'NO_ENGINE', message: '这个站还没识别出引擎' } };
    const cookie = cookieOf(host);
    if (!cookie) return { err: { code: 'NO_COOKIE', message: '这个站还没导入 cookie' } };
    let SearchCategoryList = Array.isArray(def.SearchCategoryList) ? def.SearchCategoryList
      : (Array.isArray(def.SearchCategoryMap) ? def.SearchCategoryMap
        : (def.SearchCategoryMap && typeof def.SearchCategoryMap === 'object'
          ? Object.keys(def.SearchCategoryMap).map(function (k) { return { id: def.SearchCategoryMap[k], label: k }; })
          : SearchCategoryListFromCats(def.cats)));
    const seenCat = {};
    SearchCategoryList = SearchCategoryList.filter(function (x) { if (!x || x.id == null) return false; const k = String(x.id); if (seenCat[k]) return false; seenCat[k] = true; return true; });
    /* 流程页勾选的分类：只抓选中的 id；没选过就全抓 */
    let siteTypes = Array.isArray(def.types) ? def.types.map(String).filter(Boolean) : [];
    /* 流程页勾选的类型优先；站点里绑了全部分类，也不能绕过预选 */
    const flow = flowConfig.read(ctx);
    const wanted = selectedTypesOf(flow);
    if (wanted.length) siteTypes = siteTypes.filter(function (t) { return wanted.indexOf(t) >= 0; });
    /* 类型是硬闸门：没保存类型就停，保存过类型就只抓对应分类 */
    if (!siteTypes.length) {
      return { err: { code: 'NO_CATEGORY_TYPES', message: '流程页选的类型和这个站没有交集；先选类型并保存' } };
    }
    {
      const filtered = SearchCategoryList.filter(function (x) { return siteTypes.indexOf(typeOf(x.label)) >= 0 || siteTypes.indexOf(String(x.label)) >= 0; });
      if (!filtered.length) {
        return { err: { code: 'NO_CATEGORY_MATCH', message: '流程页选的类型在站点分类里没匹配到：' + siteTypes.join('/') } };
      }
      SearchCategoryList = filtered;
      if (ctx.logEvent) ctx.logEvent('info', '抓取', host + ' · 类型 ' + siteTypes.join('/') + ' · ' + SearchCategoryList.length + ' 个分类');
    }
    const SearchCategoryLabelById = {};
    SearchCategoryList.forEach(function (x) { SearchCategoryLabelById[String(x.id)] = String(x.label || x.purpose || ''); });
    const hasCat = opts.SearchCategoryIndex !== undefined && opts.SearchCategoryIndex !== '' && Number(opts.SearchCategoryIndex) >= 0;
    const SearchCategoryIndex = hasCat ? Math.max(0, Number(opts.SearchCategoryIndex) || 0) : 0;
    const ids = SearchCategoryList.length ? (hasCat ? [SearchCategoryList[Math.max(0, Math.min(SearchCategoryList.length - 1, SearchCategoryIndex))].id] : SearchCategoryList.map(function (x) { return x.id; })) : [];
    let url0 = buildSiteSearchUrl(def, ids, '', presets);
    const lim = limitsOf(host);
    const state = readState();
    const today = new Date().toISOString().slice(0, 10);
    const rec = state[host] || { lastAt: 0, day: today, count: 0, page: 0 };
    if (rec.day !== today) { rec.day = today; rec.count = 0; rec.page = 0; rec.dayCount = 0; }
    rec.dayCount = Number(rec.dayCount) || 0;
    const daily = dailyLimitHit(state, host, today, lim);
    if (daily.hit) {
      return { err: { code: 'DAILY_LIMIT', message: '今天抓取次数到上限（站点 ' + daily.siteCount + '/' + daily.siteMax + '，全局 ' + daily.allCount + '/' + daily.allMax + '）', extra: daily } };
    }
    const nowMs = Date.now();
    const times = Array.isArray(rec.times) ? rec.times.filter(function (t) { return t > nowMs - lim.windowMs; }) : [];
    rec.times = times;
    const lastList = Number(rec.lastListAt || rec.lastAt) || 0;
    if (nowMs - lastList < lim.listGapMs) {
      return { err: { code: 'TOO_SOON', message: '距上次列表页不到 ' + Math.round(lim.listGapMs / 1000) + ' 秒，等一下再抓', extra: { waitMs: lim.listGapMs - (nowMs - lastList) } } };
    }
    if (times.length >= lim.maxPerWindow) {
      return { err: { code: 'WINDOW_LIMIT', message: '最近 ' + Math.round(lim.windowMs / 60000) + ' 分钟已经发了 ' + times.length + ' 次，超过上限 ' + lim.maxPerWindow + ' 次', extra: { count: times.length, max: lim.maxPerWindow } } };
    }
    const page = Math.max(1, Math.min(10000, Number(opts.page) || 0 || ((rec.page || 0) + 1)));
    const url = adapters.withPage(url0, page);
    const t0 = Date.now();
    let html = '', status = 0;
    try {
      const dnsGate = await urlGuard.assertNoRebind(url);
      if (!dnsGate.ok) throw new Error(dnsGate.err);
      const res = await fetchPage(url, {
        headers: { cookie: cookie }, referer: def && def.base ? def.base + '/' : '', timeoutMs: 20000,
        onRetry: function () { if (ctx.logEvent) ctx.logEvent('warn', '抓取', host + ' · 列表连接被重置，退避后重试一次'); }
      });
      status = res.status;
      html = await res.text().catch(function () { return ''; });
      try { cookieStore.mergeSetCookie(host, setCookieHeaders(res.headers), db); } catch (e) { /* 续期失败不挡抓取 */ }
    } catch (e) {
      rec.dayCount += 1; rec.lastAt = nowMs; rec.lastListAt = nowMs; rec.lastError = 'CRAWL_FAILED'; state[host] = rec; saveState(state);
      if (ctx.logEvent) ctx.logEvent('warn', '抓取', host + ' · 抓取失败 · ' + (e && e.name === 'TimeoutError' ? '请求超时' : String(e && e.message || e).slice(0, 120)));
      return { err: { code: 'CRAWL_FAILED', message: e && e.name === 'TimeoutError' ? '请求超时' : String(e && e.message || e).slice(0, 160) } };
    }
    const loggedOut = status === 302 || /takelogin\.php|请先登录/i.test(html);
    function mark(code) {
      rec.dayCount = (Number(rec.dayCount) || 0) + 1; rec.lastAt = nowMs; rec.lastListAt = nowMs; rec.lastError = code; state[host] = rec; saveState(state);
      const CODE_CN = { LOGIN_REQUIRED: 'cookie 失效，需要重新登录', TOO_SOON: '抓取间隔未到', WINDOW_LIMIT: '窗口内请求过多', DAILY_LIMIT: '今日抓取到上限', BUSY: '站点正在抓取' };
      if (ctx.logEvent) ctx.logEvent('warn', '抓取', host + ' · ' + (CODE_CN[code] || (String(code).indexOf('CRAWL_HTTP_') === 0 ? '抓取返回 HTTP ' + String(code).slice(11) : code)));
    }
    if (loggedOut) { mark('LOGIN_REQUIRED'); return { err: { code: 'LOGIN_REQUIRED', message: 'cookie 已失效，先做一次会话自检' } }; }
    if (status !== 200) { mark('CRAWL_HTTP_' + status); return { err: { code: 'CRAWL_HTTP_' + status, message: '站点返回 ' + status } }; }
    rec.lastListAt = Date.now();
    let rows = [];
    try { rows = adapters.parseList(html, def.engine) || []; } catch (e) { rows = []; }
    const totalItems = parseTotal(html);
    const totalPages = parseTotalPages(html);
    const limit = Math.max(1, Math.min(500, Number(opts.limit) || 500));
    const absUrl = function (u) {
      const str = String(u || '');
      if (!str || /^https?:\/\//i.test(str)) return str;
      try { return new URL(str, def.base + '/').toString(); } catch (e) { return str; }
    };
    let items = rows.slice(0, limit).map(function (r) {
      const rawCatName = String(r.SearchCategoryName || '');
      const SearchCategoryId = String(r.SearchCategoryId || (/^\d+$/.test(rawCatName) ? rawCatName : ''));
      const catLabel = SearchCategoryLabelById[SearchCategoryId] || (rawCatName && !/^\d+$/.test(rawCatName) ? rawCatName : '');
      /* 只选了一个类型、列表又不给分类时，按本次请求的类型标记，避免整批变成未分类 */
      const inferredCat = !SearchCategoryId && !catLabel && siteTypes.length === 1 ? siteTypes[0] : '';
      /* 列表页没给下载链接时，用站点自己的 downloadLink 模板补 */
      const dlTpl = String(def.downloadLink || '');
      const dlRaw = r.downloadUrl || (dlTpl ? dlTpl.replace(/\{(?:ID|id|siteId|site_id)\}/g, String(r.id || '')) : '');
      const item = {
        site: host, siteId: String(r.id || ''), title: r.title || '', size: r.size || '',
        sizeBytes: Number(r.sizeBytes) || 0, cat: SearchCategoryId, SearchCategoryName: catLabel || inferredCat,
        detailsUrl: absUrl(r.detailsUrl), downloadUrl: absUrl(dlRaw), infohash: r.infohash || '',
        seeders: Number(r.seeders) || 0, addedAt: r.addedAt || '',
        tags: Array.isArray(r.tags) ? r.tags.join(',') : String(r.tags || '')
      };
      item.marks = marksMod.marksOf(item);
      item.release = releaseMeta.parse(item.title, { SearchCategoryName: item.SearchCategoryName, tags: item.tags, text: [item.title, item.tags, r.imdb, r.tmdb, r.douban].filter(Boolean).join(' ') });
      item.imdb = item.release.ids.imdb || '';
      item.tmdb = item.release.ids.tmdb || '';
      item.douban = item.release.ids.douban || '';
      return item;
    }).filter(function (x) { return x.title && x.siteId; });
    /* 站上发布时间不满 7 天的限转，按目标站规矩拦在送审前 */
    items.forEach(function (it) {
      const d = marksMod.limitedDaysOf(it, nowMs);
      if (d) { it.marks = it.marks || {}; it.marks.limitedDays = d; }
    });
    /* 站点搜索页偶尔不回分类参数：已知分类的行再按类型/选中 id 挡一次 */
    if (siteTypes.length) {
      const allowedTypes = new Set(siteTypes);
      const allowedIds = new Set(ids.map(String));
      const before = items.length;
      items = items.filter(function (it) {
        const label = String(it.SearchCategoryName || SearchCategoryLabelById[it.cat] || '');
        const t = typeOf(label);
        if (t) return allowedTypes.has(t);
        if (it.cat) return allowedIds.has(String(it.cat));
        return true;
      });
      if (items.length !== before && ctx.logEvent) ctx.logEvent('warn', '抓取', host + ' · 分类不符已丢弃 ' + (before - items.length) + ' 条');
    }
    let detail = { want: false, tried: 0, ok: 0, failed: 0, stopped: '', filtered: 0, restricted: 0, backlog: 0 };
    /* 目标版本是全局闸门：抓到的条目先按它筛一遍 */
    const target = TargetVersion.FromFlow(flow);
    if (target.key && items.length) {
      const keep = items.filter(function (it) { return TargetVersion.Match(it, target).ok; });
      if (keep.length !== items.length) {
        detail.filtered += items.length - keep.length;
        items = keep;
      }
    }
    let lastReqAt = rec.lastListAt || nowMs;

    /* 媒介/分辨率/编码/音频：站点搜索页没真正带上的维度，抓完按标题本地过滤 */
    try {
      const flt = def.filters || {};
      const vals = (flt && flt.values) || {};
      const sel = (flt && flt.selected) || {};
      const PARAM = { medium: 'medium', codec: 'codec', audio: 'audiocodec', resolution: 'standard', discount: 'spstate' };
      const urlObj = new URL(url0);
      /* 只有 URL 里真的带上且值一致，才算站点搜索已处理这个维度 */
      const applied = function (dim) {
        const names = flt.params || {};
        return presets.expandDims(dim, sel[dim]).some(function (k) {
          const raw = (vals[dim] || {})[k];
          if (raw == null || raw === '') return false;
          const pv = names[dim];
          const pvKey = pv && typeof pv === 'object' && !Array.isArray(pv) ? (pv[k] || pv['*']) : pv;
          const ps = Array.isArray(pvKey) ? pvKey : [pvKey];
          const vs = Array.isArray(raw) ? raw : [raw];
          return vs.every(function (v, i) {
            const param = String(ps[i] || ps[0] || PARAM[dim]);
            return urlObj.searchParams.has(param) && urlObj.searchParams.get(param) === String(v);
          });
        });
      };
      const MEDIA = {
        full_disc: /full\s*disc|bdmv|blu-?ray|\buhd\b|\biso\b|原盘/i,
        uhd_full_disc: /uhd.*(disc|iso)|2160p.*(disc|iso)|4k.*(disc|iso)/i,
        '3d_full_disc': /3d.*(disc|iso|blu-?ray)/i,
        remux: /remux/i,
        encode: /encode|x264|x265|h\.?26[45]/i,
        bluray: /blu-?ray/i,
        hddvd: /hddvd/i,
        dvd: /\bdvd/i,
        hdtv: /hdtv/i,
        webdl: /web-?dl/i,
        webrip: /web-?rip/i,
        tvrip: /tvrip/i,
        vhs: /vhs/i
      };
      const CODEC = {
        h264: /\b(h\.?264|avc|x264)\b/i, h265: /\b(h\.?265|hevc|x265)\b/i, mpeg2: /mpeg-?2/i,
        vc1: /vc-?1/i, xvid: /xvid/i, mpeg1: /mpeg-?1/i, av1: /\bav1\b/i
      };
      const AUDIO = {
        truehd: /truehd/i, dts_hd: /dts[- .]?(hd|x|ma)\b/i, ac3: /\bac-?3\b|dolby\s*digital/i,
        lpcm: /\blpcm\b|\bpcm\b/i, flac: /\bflac\b/i, mp3: /\bmp3\b/i, aac: /\baac\b/i,
        ape: /\bape\b/i, eac3: /\be-?ac-?3\b|\bdd\+?\b/i, opus: /\bopus\b/i, mp2: /\bmp2\b/i,
        mp1: /\bmp1\b/i, noaudio: /no\s*audio|无音轨|无声/i
      };
      const medSel = applied('medium') ? [] : presets.expandDims('medium', sel.medium).map(function (k) { return MEDIA[k]; }).filter(Boolean);
      const resSel = applied('resolution') ? [] : presets.expandDims('resolution', sel.resolution).map(function (k) { return String(k).toLowerCase(); });
      const codecSel = applied('codec') ? [] : presets.expandDims('codec', sel.codec).map(function (k) { return CODEC[k]; }).filter(Boolean);
      const audioSel = applied('audio') ? [] : presets.expandDims('audio', sel.audio).map(function (k) { return AUDIO[k]; }).filter(Boolean);
      if (medSel.length || resSel.length || codecSel.length || audioSel.length) {
        const keep = items.filter(function (it) {
          const t = String(it.title || '');
          const res = String(it.res || '');
          const okRes = !resSel.length || resSel.some(function (x) { return (res || t).toLowerCase().indexOf(x) >= 0; });
          const okMed = !medSel.length || medSel.some(function (re) { return re.test(t); });
          const okCodec = !codecSel.length || codecSel.some(function (re) { return re.test(t); });
          const okAudio = !audioSel.length || audioSel.some(function (re) { return re.test(t); });
          return okRes && okMed && okCodec && okAudio;
        });
        if (keep.length !== items.length) {
          detail.filtered = items.length - keep.length;
          items.length = 0;
          keep.forEach(function (x) { items.push(x); });
        }
      }
    } catch (e) { log.warn('crawl.detail-filter', e); }

    /* 限制行：选中即排除（禁转/限转/HR/独占/DIY），列表标签先拦一遍 */
    let limitSel = [];
    try {
      const flow = flowConfig.read(ctx);
      const row = flow['限制'];
      limitSel = Array.isArray(row && row.sel) ? row.sel.map(String) : [];
      if (limitSel.length && items.length) {
        const keep = items.filter(function (it) { return !marksMod.matchesLimit(it, limitSel, Date.now()); });
        if (keep.length !== items.length) {
          detail.restricted = items.length - keep.length;
          items.length = 0;
          keep.forEach(function (x) { items.push(x); });
        }
      }
    } catch (e) { log.warn('crawl.limit-rules', e); }

    /* 先入库：列表字段已经够进初筛；详情单独补，不阻塞翻页 */
    const out = items.length ? upsertCatalog(items) : { added: 0, updated: 0, skipped: 0, ids: {} };

    /* 详情：当前页优先，其余预算补 catalog 里最久缺详情的，保证每条最终都能轮到 */
    const siteRec = siteStore.get(host);
    const site = siteRec ? siteRec.settings : {};
    let wantDetail = !!(cfg() && cfg().detail);
    if (opts.detail === true) wantDetail = true;
    else if (opts.detail === false) wantDetail = false;
    if (site.override) wantDetail = !!site.ovDetail;
    detail.want = wantDetail;
    if (wantDetail) {
      const cap = Math.max(1, Math.min(10, Number(opts.detailLimit) || 10));
      const budget = Math.max(0, lim.maxPerWindow - rec.times.length - 1);
      const seen = {};
      const fresh = [];
      const cooling = function (d) { return Date.parse((d && d.detailNextRetryAt) || '') > Date.now(); };
      items.forEach(function (it) {
        const key = String(it.siteId);
        const id = out.ids && out.ids[key];
        const d = (out.rows && out.rows[key]) || it;
        if (!id || !d.detailsUrl || d.detailAt || cooling(d) || seen[key]) return;
        seen[key] = 1;
        fresh.push({ id: id, data: d });
      });
      const back = all("SELECT id, data FROM catalog WHERE site = ? AND status = 'new' AND data LIKE '%\"detailsUrl\"%' AND data NOT LIKE '%\"detailAt\"%' ORDER BY created_at ASC LIMIT 200", host);
      const older = [];
      back.forEach(function (r) {
        const d = jparse(r.data) || {};
        if (!d.detailsUrl || d.detailAt || cooling(d) || seen[String(d.siteId)]) return;
        seen[String(d.siteId)] = 1;
        older.push({ id: r.id, data: d });
      });
      const half = Math.max(1, Math.floor(cap / 2));
      const picks = fresh.slice(0, Math.min(half, budget));
      let freshUsed = picks.length;
      const rest = Math.max(0, Math.min(cap, budget) - picks.length);
      older.slice(0, rest).forEach(function (x) { picks.push(x); });
      const fill = Math.max(0, Math.min(cap, budget) - picks.length);
      fresh.slice(freshUsed, freshUsed + fill).forEach(function (x) { picks.push(x); });
      detail.backlog = Math.max(0, fresh.length + older.length - picks.length);
      if (budget <= 0) detail.stopped = 'WINDOW_LIMIT';
      const detailGap = lim.detailGapMs;
      for (const pick of picks) {
        const it = pick.data;
        const lastDetail = Number(rec.lastDetailAt) || 0;
        if (lastDetail) {
          const elapsed = Date.now() - lastDetail;
          if (elapsed < detailGap) await sleep(detailGap - elapsed);
        }
        if (rec.times.length >= lim.maxPerWindow - 1) { detail.stopped = 'WINDOW_LIMIT'; break; }
        detail.tried++;
        try {
          /* 详情地址可能来自列表页的绝对链接；不是来源站就不带 cookie 去抓 */
          let detailUrl = String(it.detailsUrl || '');
          try { detailUrl = new URL(detailUrl, def.base + '/').toString(); } catch (e) { /* 留原样 */ }
          if (!urlGuard.sameSite(host, def.base, detailUrl)) throw new Error('详情地址不是来源站域名');
          const dnsGate = await urlGuard.assertNoRebind(detailUrl);
          if (!dnsGate.ok) throw new Error(dnsGate.err);
          const res2 = await fetchPage(detailUrl, {
            headers: { cookie: cookie }, referer: url0, timeoutMs: 20000,
            onRetry: function () { if (ctx.logEvent) ctx.logEvent('warn', '抓取', host + ' · 详情连接被重置，退避后重试一次'); }
          });
          try { cookieStore.mergeSetCookie(host, setCookieHeaders(res2.headers), db); } catch (e) { /* 续期失败不挡详情 */ }
          rec.lastDetailAt = Date.now(); rec.lastAt = rec.lastDetailAt; lastReqAt = rec.lastAt;
          rec.times.push(rec.lastAt);
          rec.dayCount += 1;
          if (res2.status !== 200) {
            detail.failed++;
            it.detailNote = 'HTTP ' + res2.status;
            it.detailAttempts = (Number(it.detailAttempts) || 0) + 1;
            it.detailFailedAt = nowISO();
            it.detailNextRetryAt = new Date(Date.now() + Math.min(24 * 3600000, 15 * 60000 * it.detailAttempts)).toISOString();
          } else {
            const dh = await res2.text().catch(function () { return ''; });
            const d = adapters.parseDetail(dh);
            const rel = releaseMeta.parse(it.title, { SearchCategoryName: d.category || it.SearchCategoryName, tags: [it.tags, d.tags].filter(Boolean).join(','), text: dh });
            it.release = Object.assign({}, it.release || {}, rel, { ids: Object.assign({}, (it.release && it.release.ids) || {}, rel.ids) });
            it.imdb = it.release.ids.imdb || it.imdb || '';
            it.tmdb = it.release.ids.tmdb || it.tmdb || '';
            it.douban = it.release.ids.douban || it.douban || '';
            if (d.sizeBytes) { it.sizeBytes = d.sizeBytes; it.size = d.sizeText || it.size; }
            if (d.category && !it.SearchCategoryName) it.SearchCategoryName = d.category;
            if (d.medium) it.medium = d.medium;
            if (d.subtitle) it.subtitle = d.subtitle;
            if (d.region) it.region = d.region;
            if (d.language) it.language = d.language;
            if (d.resolution) it.res = d.resolution;
            if (d.codec) it.codec = d.codec;
            if (d.audio) it.audio = d.audio;
            if (d.team) it.team = d.team;
            if (d.hr) it.sourceHrRule = d.hr;
            if (d.bdinfo) it.bdinfo = d.bdinfo;
            if (d.mediainfo) it.mediainfo = d.mediainfo;
            if (d.infohash && !it.infohash) it.infohash = d.infohash;
            /* 简介/截图属于发布时才用的重资料，抓取阶段不落库；终审/发布任务按需回源取。 */
            if (d.tags) {
              const merged = String(it.tags || '').split(',').concat(String(d.tags).split(/[,，;；、\s]+/))
                .map(function (x) { return String(x || '').trim(); }).filter(Boolean);
              it.tags = merged.filter(function (x, i, a) { return a.indexOf(x) === i; }).join(',');
              it.marks = marksMod.marksOf(it);
            }
            if (d.poster) it.poster = d.poster;
            it.detailAt = nowISO();
            delete it.detailAttempts;
            delete it.detailFailedAt;
            delete it.detailNextRetryAt;
            detail.ok++;
          }
        } catch (e) {
          detail.failed++;
          const em = String(e && e.message || '');
          it.detailNote = /不是来源站|内网|不合法|只允许/.test(em) ? em : '详情请求失败';
          it.detailAttempts = (Number(it.detailAttempts) || 0) + 1;
          it.detailFailedAt = nowISO();
          it.detailNextRetryAt = new Date(Date.now() + Math.min(24 * 3600000, 15 * 60000 * it.detailAttempts)).toISOString();
          rec.lastDetailAt = Date.now(); rec.lastAt = rec.lastDetailAt; lastReqAt = rec.lastAt;
          rec.times.push(rec.lastAt);
          rec.dayCount += 1;
        }
        /* 写回 catalog；详情里新发现的限制命中就归档，不再进初筛 */
        const row = one('SELECT status FROM catalog WHERE id = ?', pick.id);
        let status = (row && row.status) || 'new';
        if (limitSel.length && marksMod.matchesLimit(it, limitSel, Date.now())) {
          status = 'archived';
          it.skipReason = '限制：' + (marksMod.complianceReason(it, Date.now()) || '命中限制');
          detail.restricted = (Number(detail.restricted) || 0) + 1;
        }
        db.prepare('UPDATE catalog SET data = ?, status = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(sourceFactsOf(Object.assign({}, it, { status: status }))), status, nowISO(), pick.id);
      }
      if (!picks.length && !detail.stopped) detail.stopped = 'NO_BACKLOG';
    }

    rec.lastAt = lastReqAt;
    rec.times = (rec.times || []).filter(function (t) { return t > nowMs - lim.windowMs; });
    rec.times.push(nowMs);
    rec.dayCount += 1;
    rec.count = rec.times.length;
    /* 合并搜索：不轮分类，翻到最后一页（0 条）或第 50 页就从第 1 页重开 */
    rec.page = rows.length > 0 ? page : 0;
    rec.lastRows = rows.length;
    rec.SearchCategoryIndex = 0;
    rec.SearchCategoryId = ids[0] || '';
    state[host] = rec;
    saveState(state);
    if (ctx.logEvent) {
      const bits = [host, '第 ' + page + ' 页', rows.length + ' 条', '新增 ' + out.added];
      if (totalItems || totalPages) bits.push('总数 ' + (totalItems || '?') + ' / ' + (totalPages || '?') + ' 页');
      if (detail.want) bits.push('详情 ' + detail.ok + '/' + detail.tried + (detail.stopped ? '（停了：' + detail.stopped + '）' : ''));
      ctx.logEvent('info', '抓取', bits.join(' · '));
    }
    return { host: host, url: url, page: page, status: status, ms: Date.now() - t0, rows: rows.length, stored: items.length, total: totalItems, totalPages: totalPages, limit: limit,
      categoryId: ids[0] || '', categories: SearchCategoryList.length, added: out.added, updated: out.updated, skipped: out.skipped,
      pageKey: rows.length ? (String(rows[0].id || '') + '|' + String(rows[rows.length - 1].id || '') + '|' + rows.length) : '', nextPage: rec.page + 1, daily: { day: rec.day, count: rec.dayCount }, rotated: false, window: { minutes: Math.round(lim.windowMs / 60000), count: rec.count, max: lim.maxPerWindow }, nextAllowedMs: lim.listGapMs, detail: detail };
  }

  return { crawlOnce: crawlOnce };
}

module.exports = { CreateSearchService, parseTotal, parseTotalPages, dailyLimitHit };
