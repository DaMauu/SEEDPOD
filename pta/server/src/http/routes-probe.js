/* 站点会话自检与凭据导入（Fastify v2）。 */
const fs = require('fs');
const path = require('path');
const adapters = require('../infra/adapters/index');
const jsonFile = require('../infra/json-file');
const urlGuard = require('../infra/url-guard');
const { setCookieHeaders } = require('../features/sites/cookie-format');
const { sessionPath } = require('../features/sites/defaults');

module.exports = function (app, ctx) {
  const { db, DATA_DIR, one, all, ok, bad, jparse } = ctx;
  const cookieStore = require('../features/sites/credentials')(DATA_DIR);
  const siteStore = require('../features/sites/store')(DATA_DIR);
  const now = () => new Date().toISOString();
  const STATUS_FILE = path.join(DATA_DIR, 'site-status.json');

  function readStatus() { try { return JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')) || {}; } catch (e) { return {}; } }
  function writeStatus(host, rec) {
    try { const all2 = readStatus(); all2[host] = rec; jsonFile.writeAtomic(STATUS_FILE, all2, 0o600); } catch (e) { console.warn('[seedpod] ignored:', e && e.message ? e.message : e) }
  }
  function readDef(host) { return siteStore.legacyDef(host); }
  function cred(host) {
    const c = cookieStore.get(host);
    return c.cookie || '';
  }

  app.post('/api/sites/:host/session-test', async (req, reply) => {
    const host = String(req.params.host || '');
    if (!/^[a-z0-9][a-z0-9.-]*$/i.test(host)) return bad(reply, 'BAD_HOST', '站点域名不合法');
    const cookie = cred(host);
    if (!cookie) return bad(reply, 'NO_COOKIE', '这个站还没导入 cookie', 409);
    const def = readDef(host);
    if (def && def.base && !urlGuard.baseOk(host, def.base)) return bad(reply, 'BAD_BASE', '站点 base 不是该站域名');
    const base = (def && def.base ? String(def.base) : 'https://' + host).replace(/\/+$/, '');
    const engine = (def && def.engine) || '';
    const probePath = sessionPath(engine, def && def.searchPath);
    const t0 = Date.now();
    try {
      const res = await fetch(base + probePath, {
        headers: { cookie: cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        redirect: 'manual', signal: AbortSignal.timeout(15000)
      });
      const html = await res.text().catch(function () { return ''; });
      try { cookieStore.mergeSetCookie(host, setCookieHeaders(res.headers), db); } catch (e) { /* 续期失败不挡自检 */ }
      const verdict = adapters.isLoggedIn(html);
      const pass = res.status === 200 && verdict === true;
      const cloudflare = /cloudflare/i.test(String(res.headers.get('server') || '')) || !!res.headers.get('cf-ray');
      const reason = pass ? '' : (cloudflare && [302, 403, 503].indexOf(res.status) >= 0 ? 'cloudflare' : 'login');
      const message = reason === 'cloudflare'
        ? 'Cloudflare 校验未通过：cookie 与服务器 IP/UA 不匹配，换站或从服务器网络重新获取'
        : (pass ? '' : 'cookie 失效，重新导入后再试');
      writeStatus(host, { at: now(), pass: pass, engine: engine, status: res.status, reason: reason });
      return ok(reply, { pass: pass, engine: engine, reason: reason, message: message, steps: [{ step: 'session', path: probePath, status: res.status, ms: Date.now() - t0, ok: pass }] });
    } catch (e) {
      writeStatus(host, { at: now(), pass: false, engine: engine, status: 0, error: String(e && e.message || e).slice(0, 120) });
      return ok(reply, { pass: false, engine: engine, steps: [{ step: 'connect', status: 0, error: String(e && e.message || e).slice(0, 120) }] });
    }
  });

  app.get('/api/site-status', async () => ok(readStatus()));

  /* 批量导入 cookie：{ items: [{host, cookie}] } */
  app.put('/api/credentials/import', async (req, reply) => {
    const b = req.body || {};
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) return bad(reply, 'BAD_REQUEST', 'items 不能为空');
    const r = cookieStore.importMany(items, db);
    if (r.saved === 0 && r.skipped) return bad(reply, 'CRYPTO_UNAVAILABLE', '凭据密钥不可用或数据不合法', 409);
    try {
      const st = readStatus();
      let dirty = false;
      items.forEach(function (it) {
        const h = String((it && it.host) || '').trim().toLowerCase();
        if (h && st[h] !== undefined) { delete st[h]; dirty = true; }
      });
      if (dirty) jsonFile.writeAtomic(STATUS_FILE, st, 0o600);
    } catch (e) { /* 状态文件坏了不挡导入 */ }
    return ok(reply, { saved: r.saved, skipped: r.skipped });
  });
};
