/* 旧词条列表回填：按站重抓搜索列表页，按 siteId 更新已有词条的 release/ID，不新增队列。
   每站独立串行、间隔可调、断点续跑；失败只停该站。 */
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const DATA = path.resolve(require('../src/infra/env').read('DATA_DIR', 'PTA_DATA') || path.join(__dirname, '..', '..', '..', 'data'));
const siteStore = require('../src/features/sites/store')(DATA);
const cred = require('../src/features/sites/credentials')(DATA);
const presets = require('../src/features/presets/store')(DATA);
const adapters = require('../src/infra/adapters');
const rm = require('../src/features/media/release-meta');
const { buildSiteSearchUrl } = require('../src/features/sites/search-url');
const { parseTotal, parseTotalPages } = require('../src/features/crawl/service');
const db = new DatabaseSync(path.join(DATA, 'seedpod.db'));
db.exec('PRAGMA busy_timeout=15000');
const only = process.env.BACKFILL_SITE || '';
const maxPages = Number(process.env.BACKFILL_MAX_PAGES) || 5000;
const gap = Math.max(10000, Number(process.env.BACKFILL_INTERVAL_MS) || 12000);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const stateKey = 'release-backfill';
function state() { try { const r = db.prepare("SELECT v FROM meta WHERE k=?").get(stateKey); return r ? JSON.parse(r.v) : {}; } catch (e) { return {}; } }
function saveState(st) { db.prepare("INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(stateKey, JSON.stringify(st)); }
function upd(host, row) {
  if (!row || !row.id) return 0;
  const hit = db.prepare('SELECT id,data FROM catalog WHERE site=? AND site_id=?').get(host, String(row.id));
  if (!hit) return 0;
  let d; try { d = JSON.parse(hit.data); } catch (e) { return 0; }
  const rel = rm.parse(row.title || d.title, { catName: row.catName || d.catName, tags: row.tags || d.tags, text: [row.title, row.tags, row.imdb, row.tmdb, row.douban].filter(Boolean).join(' ') });
  rel.ids = Object.assign({}, rel.ids || {}, { imdb: row.imdb || '', tmdb: row.tmdb || '', douban: row.douban || '' });
  d.release = Object.assign({}, d.release || {}, rel, { ids: Object.assign({}, (d.release && d.release.ids) || {}, rel.ids), source: 'list' });
  d.imdb = rel.ids.imdb || d.imdb || '';
  d.tmdb = rel.ids.tmdb || d.tmdb || '';
  d.douban = rel.ids.douban || d.douban || '';
  db.prepare('UPDATE catalog SET data=? WHERE id=?').run(JSON.stringify(d), hit.id);
  return 1;
}
(async function () {
  const st = state();
  const catalogHosts = db.prepare('SELECT DISTINCT site FROM catalog').all().map(function (r) { return String(r.site); });
  const sites = siteStore.list().filter(s => only ? s.host === only : catalogHosts.indexOf(s.host) >= 0);
  const results = [];
  await Promise.all(sites.map(async function (s) {
    const host = s.host;
    const c = cred.get(host);
    if (!c || !c.cookie) { results.push({ host, status: 'NO_COOKIE' }); return; }
    const def = siteStore.legacyDef(host);
    const ids = (def && def.catList || []).map(x => String(x.id));
    if (!def || !ids.length) { results.push({ host, status: 'NO_CATEGORY' }); return; }
    const rec = st[host] || { page: 1, updated: 0, status: 'running' };
    if (rec.status === 'DONE') { results.push({ host, status: 'DONE', page: rec.page, updated: rec.updated, total: rec.total, pages: rec.pages }); return; }
    const base = buildSiteSearchUrl(def, ids, '', presets);
    for (let page = Number(rec.page) || 1; page <= maxPages; page++) {
      if (page > 1) await sleep(gap);
      const url = adapters.withPage(base, page);
      let res;
      try { res = await fetch(url, { headers: { cookie: c.cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, redirect: 'manual', signal: AbortSignal.timeout(25000) }); }
      catch (e) { rec.status = 'FETCH_FAILED'; rec.error = String(e && e.message || e).slice(0, 120); break; }
      if ([429, 403, 503].indexOf(res.status) >= 0) { rec.status = 'HTTP_' + res.status; break; }
      if (res.status !== 200) { rec.status = 'HTTP_' + res.status; break; }
      const html = await res.text().catch(function () { return ''; });
      if (/takelogin\.php|请先登录|captcha|cf_clearance|Just a moment/i.test(html)) { rec.status = 'LOGIN_OR_CF'; break; }
      let rows = [];
      try { rows = adapters.parseList(html, def.engine) || []; } catch (e) { rows = []; }
      const total = parseTotal(html), pages = parseTotalPages(html);
      let n = 0;
      rows.forEach(function (r) { n += upd(host, r); });
      rec.updated = (Number(rec.updated) || 0) + n;
      rec.page = page + 1;
      rec.lastAt = new Date().toISOString();
      rec.total = total || rec.total || 0;
      rec.pages = pages || rec.pages || 0;
      st[host] = rec; saveState(st);
      if (!rows.length || (pages && page >= pages) || (total && page * rows.length >= total)) { rec.status = 'DONE'; break; }
    }
    if (rec.status === 'running') rec.status = 'PAGE_LIMIT';
    st[host] = rec; saveState(st);
    results.push({ host, status: rec.status, page: rec.page, updated: rec.updated, total: rec.total, pages: rec.pages, error: rec.error || '' });
  }));
  db.close();
  console.log(JSON.stringify({ at: new Date().toISOString(), results }));
})().catch(e => { console.error(e && e.message ? e.message : e); process.exit(1); });
