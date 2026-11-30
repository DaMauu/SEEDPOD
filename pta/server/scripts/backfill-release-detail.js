/* 旧词条详情兜底：列表没给 ID/字段的，按站串行抓详情页补。
   每站同一时间只发 1 个请求，默认间隔 15 秒；断点靠词条 detailAt，失败只停该站。 */
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const DATA = path.resolve(require('../src/infra/env').read('DATA_DIR', 'PTA_DATA') || path.join(__dirname, '..', '..', '..', 'data'));
const siteStore = require('../src/features/sites/store')(DATA);
const cred = require('../src/features/sites/credentials')(DATA);
const adapters = require('../src/infra/adapters');
const urlGuard = require('../src/infra/url-guard');
const db = new DatabaseSync(path.join(DATA, 'seedpod.db'));
db.exec('PRAGMA busy_timeout=15000');
const only = process.env.BACKFILL_SITE || '';
const gap = Math.max(10000, Number(process.env.BACKFILL_INTERVAL_MS) || 15000);
const maxPerSite = Math.max(0, Number(process.env.BACKFILL_DETAIL_LIMIT) || 0);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const stateKey = 'release-detail-backfill';
function state() { try { const r = db.prepare('SELECT v FROM meta WHERE k=?').get(stateKey); return r ? JSON.parse(r.v) : {}; } catch (e) { return {}; } }
function saveState(st) { db.prepare('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(stateKey, JSON.stringify(st)); }
function listRunning() { try { const r = db.prepare("SELECT v FROM meta WHERE k='release-backfill'").get(); const st = r ? JSON.parse(r.v) : {}; return st; } catch (e) { return {}; } }
const { mergeDetail, hasId } = require('../src/features/media/detail-merge');

(async function () {
  const st = state();
  const listState = listRunning();
  const hosts = db.prepare('SELECT DISTINCT site FROM catalog').all().map(r => String(r.site));
  const sites = siteStore.list().filter(s => (only ? s.host === only : hosts.indexOf(s.host) >= 0));
  const results = [];
  await Promise.all(sites.map(async function (s) {
    const host = s.host;
    const ls = listState[host];
    if (ls && ls.status === 'running') { results.push({ host, status: 'LIST_RUNNING' }); return; }
    const c = cred.get(host);
    if (!c || !c.cookie) { results.push({ host, status: 'NO_COOKIE' }); return; }
    const def = siteStore.legacyDef(host);
    if (!def || !def.base) { results.push({ host, status: 'NO_DEF' }); return; }
    const rec = st[host] || { tried: 0, updated: 0, status: 'running' };
    const rows = db.prepare('SELECT id, data FROM catalog WHERE site=? ORDER BY id').all(host);
    const todo = [];
    rows.forEach(function (r) {
      let d; try { d = JSON.parse(r.data); } catch (e) { return; }
      if (!d || d.detailAt || !d.detailsUrl) return;
      if (hasId(d)) return;                     /* 已有 ID 的不再抓详情 */
      todo.push({ rowId: r.id, data: d });
    });
    rec.todo = todo.length;
    let consecutiveFail = 0;
    let lastReqAt = 0;
    for (const pick of todo) {
      if (maxPerSite && rec.tried >= maxPerSite) { rec.status = 'LIMIT'; break; }
      const wait = gap - (Date.now() - lastReqAt);
      if (wait > 0) await sleep(wait);
      let detailUrl = String(pick.data.detailsUrl || '');
      try { detailUrl = new URL(detailUrl, def.base + '/').toString(); } catch (e) { /* 留原样 */ }
      if (!urlGuard.sameSite(host, def.base, detailUrl)) { rec.status = 'BAD_URL'; rec.error = '详情地址不是来源站域名'; break; }
      const dnsGate = await urlGuard.assertNoRebind(detailUrl);
      if (!dnsGate.ok) { rec.status = 'BAD_URL'; rec.error = String(dnsGate.err || '').slice(0, 120); break; }
      rec.tried += 1;
      lastReqAt = Date.now();
      let res;
      try {
        res = await fetch(detailUrl, { headers: { cookie: c.cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
      } catch (e) {
        consecutiveFail += 1;
        rec.error = String(e && e.message || e).slice(0, 120);
        if (consecutiveFail >= 2) { rec.status = 'FETCH_FAILED'; break; }
        continue;
      }
      if ([429, 403, 503].indexOf(res.status) >= 0) { rec.status = 'HTTP_' + res.status; break; }
      if (res.status >= 300 && res.status < 400) { rec.status = 'REDIRECT_' + res.status; break; }
      if (res.status !== 200) { rec.status = 'HTTP_' + res.status; consecutiveFail += 1; if (consecutiveFail >= 2) break; continue; }
      const html = await res.text().catch(function () { return ''; });
      if (/takelogin\.php|请先登录|captcha|cf_clearance|Just a moment/i.test(html)) { rec.status = 'LOGIN_OR_CF'; break; }
      let d;
      try { d = adapters.parseDetail(html); } catch (e) { d = {}; }
      const gotId = mergeDetail(pick.data, d, html);
      db.prepare('UPDATE catalog SET data=?, updated_at=? WHERE id=?').run(JSON.stringify(pick.data), new Date().toISOString(), pick.rowId);
      rec.updated += 1;
      if (gotId) rec.withIds = (Number(rec.withIds) || 0) + 1;
      consecutiveFail = 0;
      rec.lastAt = new Date().toISOString();
      rec.status = 'running';
      st[host] = rec; saveState(st);
    }
    if (rec.status === 'running') rec.status = 'DONE';
    st[host] = rec; saveState(st);
    results.push({ host, status: rec.status, tried: rec.tried, updated: rec.updated, withIds: rec.withIds || 0, todo: rec.todo, error: rec.error || '' });
  }));
  db.close();
  console.log(JSON.stringify({ at: new Date().toISOString(), results }));
})().catch(e => { console.error(e && e.message ? e.message : e); process.exit(1); });
