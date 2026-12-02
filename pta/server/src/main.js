/* SEEDPOD 后端 v2：Node + Fastify + SQLite，线上唯一后端。
   旧 server/app.js 已删除，只保留 v2。 */
const path = require('path');
const secretbox = require('./infra/secretbox');
const fs = require('fs');
const crypto = require('crypto');
const Fastify = require('fastify');
const fastifyStatic = require('@fastify/static');
const { openDB } = require('./infra/db');
const { CreateSearchService } = require('./features/crawl/service');
const siteHidden = require('./features/sites/hidden');

const PORT = Number((require('./infra/env').read('PANEL_PORT','PTA_PORT')) || 8090);
const DATA_DIR = path.resolve(require('./infra/env').read('DATA_DIR','PTA_DATA') || path.join(__dirname, '..', '..', '..', 'data'));
const WEB_DIR = (function () {
  const webDir = require('./infra/env').read('WEB_DIR','PTA_WEB');
  if (webDir) return path.resolve(webDir);
  const dist = path.join(__dirname, '..', '..', 'web', 'dist');
  return fs.existsSync(path.join(dist, 'index.html')) ? dist : path.join(__dirname, '..', '..', 'web');
})();
const siteStore = require('./features/sites/store')(DATA_DIR);
const cookieStore = require('./features/sites/credentials')(DATA_DIR);
const PKG = require('../../../package.json');
const VERSION = PKG.version;
const DEV_DATE = '2026-11-14';
const DEP = PKG.dependencies || {};
const DEV_DEP = PKG.devDependencies || {};
const KEYRING = secretbox.loadKey(DATA_DIR);
const trimVer = (v) => String(v || '').replace(/^[~^]/, '');
const FRONT_STACK = 'Vue ' + trimVer(DEP.vue) + ' + Vite ' + trimVer(DEV_DEP.vite) + ' + SFC（构建）';
const BACK_STACK = 'Node ' + process.version.replace(/^v/, '') + ' + Fastify ' + trimVer(DEP.fastify) + ' + SQLite';
const PTA_USER = require('./infra/env').read('PANEL_USER','PTA_USER') || '';
const PTA_PASS = require('./infra/env').read('PANEL_PASS','PTA_PASS') || '';
const auth = require('./features/auth/store')(DATA_DIR);
/* 面板账号存 data/setting.env；环境变量只用于首次初始化或迁移旧 auth.json。 */
try { auth.ensureBootstrap(PTA_USER, PTA_PASS); } catch (e) { console.warn('[seedpod] 面板账号初始化失败:', e && e.message ? e.message : e); }
/* 七个页面固定（dashboard/sites/crawl/queue/sources/logs/settings）；接口数按实际注册的路由算 */
const PAGE_COUNT = 7;
let ENDPOINT_COUNT = 0;

const db = openDB(path.join(DATA_DIR, 'seedpod.db'));
/* 旧 credentials 表一次性迁到总 cookie 文件；文件已存在则不覆盖 */
try { require('./features/sites/credentials')(DATA_DIR).migrateFromDB(db); }
catch (e) { console.warn('[seedpod] cookie 文件迁移失败:', e && e.message ? e.message : e); }
/* 首次启动把 pack 模板复制成 data/presets.json；之后用户改的是 data 这份 */
const presets = require('./features/presets/store')(DATA_DIR);
try { presets.ensure(); }
catch (e) { console.warn('[seedpod] 全局预设初始化失败:', e && e.message ? e.message : e); }
const LOGIN_FAILS = new Map();
const ACCOUNT_FAILS = new Map();
const SESSION_TTL = 12 * 3600 * 1000;

function one(sql, ...args) { try { return db.prepare(sql).get(...args); } catch (e) { return null; } }
function all(sql, ...args) { try { return db.prepare(sql).all(...args); } catch (e) { return []; } }
function jparse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
function body(req) { return req.body && typeof req.body === 'object' ? req.body : {}; }
function bad(reply, code, msg, http) { return reply.code(http || 400).send({ ok: false, error: { code: code, message: msg } }); }
function ok(reply, data) { if (arguments.length === 1) return { ok: true, data: reply }; return reply.send({ ok: true, data: data }); }

function counts() {
  const one2 = (t) => { const r = one('SELECT COUNT(*) AS n FROM ' + t); return r ? r.n : 0; };
  return { catalog: one2('catalog'), queue: one2('queue'), sites: siteStore.list().length, downloaders: one2('downloaders'), credentials: cookieStore.list().length };
}

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(function (p) {
    const i = p.indexOf('=');
    if (i < 0) return;
    const k = p.slice(0, i).trim();
    let v = p.slice(i + 1).trim();
    try { v = decodeURIComponent(v); } catch (e) { /* 畸形 cookie 不抛异常 */ }
    if (k) out[k] = v;
  });
  return out;
}
function sessionOk(req) {
  const tok = parseCookies(req).pta_sid;
  if (!tok) return false;
  const row = db.prepare('SELECT expires_at FROM sessions WHERE token = ?').get(tok);
  if (!row) return false;
  if (Number(row.expires_at) < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(tok);
    return false;
  }
  return true;
}
function cookieSecure(req) {
  return require('./infra/env').read('COOKIE_SECURE','PTA_COOKIE_SECURE') === '1' ||
    String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

let logEvent = null;

async function build() {
  const app = Fastify({ logger: false, bodyLimit: 8 * 1024 * 1024 });
  /* 统一错误出口：内部细节只进服务端日志，不回给客户端 */
  app.setErrorHandler(function (err, req, reply) {
    const code = err && err.statusCode && err.statusCode < 500 ? (err.code || 'BAD_REQUEST') : 'INTERNAL';
    const status = err && err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    try { console.error('[seedpod] request error', req && req.url, err && err.message ? err.message : err); } catch (e) { /* 日志失败不影响响应 */ }
    reply.code(status).send({ ok: false, error: { code: code, message: status === 500 ? '服务器内部错误' : (err && err.message ? String(err.message).slice(0, 200) : '请求不合法') } });
  });
  ENDPOINT_COUNT = 0;
  app.addHook('onRoute', function (route) {
    if (String(route.url || '').indexOf('/api/') === 0) ENDPOINT_COUNT += 1;
  });

  /* 与旧后端一致的静态安全头；CSP 放行 Cloudflare 分析脚本 */
  app.addHook('onSend', async (req, reply, payload) => {
    if (String(req.raw.url || '').indexOf('/api/') === 0) reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' https://static.cloudflareinsights.com; connect-src 'self' https://cloudflareinsights.com; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    return payload;
  });

  /* ---- 认证 ---- */
  app.post('/api/login', async (req, reply) => {
    const st = auth.status();
    if (!st.ok) {
      const msg = st.reason === 'AUTH_BROKEN' ? '面板账号文件损坏，检查 data/auth.json 或 data/setting.env' : '面板账号还没初始化：先设置 PANEL_USER / PANEL_PASS 或 data/setting.env';
      return bad(reply, st.reason === 'AUTH_BROKEN' ? 'AUTH_BROKEN' : 'NO_ACCOUNT', msg, 503);
    }
    const a = auth.get();
    const b = body(req);
    const ip = String((req.headers['x-forwarded-for'] || '').split(',')[0] || req.ip || '').trim();
    const key = ip + '|' + String((b && b.user) || '').slice(0, 60);
    const nowMs = Date.now();
    const rec = LOGIN_FAILS.get(key);
    if (rec && rec.lockUntil > nowMs) {
      return bad(reply, 'RATE_LIMITED', '尝试太多，' + Math.ceil((rec.lockUntil - nowMs) / 1000) + ' 秒后再试', 429);
    }
    if (!b || b.user !== a.user || !auth.verify(b.pass, a)) {
      if (LOGIN_FAILS.size >= 5000) {
        for (const k of LOGIN_FAILS.keys()) {
          const x = LOGIN_FAILS.get(k);
          if (!x || (x.lockUntil || 0) < nowMs) LOGIN_FAILS.delete(k);
          if (LOGIN_FAILS.size < 4000) break;
        }
        if (LOGIN_FAILS.size >= 5000) LOGIN_FAILS.clear();
      }
      const r = rec && nowMs - rec.firstAt < 10 * 60000 ? rec : { count: 0, firstAt: nowMs, lockUntil: 0 };
      r.count += 1;
      if (r.count >= 5) { r.lockUntil = nowMs + 10 * 60000; r.count = 0; }
      LOGIN_FAILS.set(key, r);
      if (r.lockUntil > nowMs) return bad(reply, 'RATE_LIMITED', '尝试太多，10 分钟后再试', 429);
      return bad(reply, 'BAD_CREDENTIALS', '用户名或密码不对', 401);
    }
    LOGIN_FAILS.delete(key);
    /* 旧版只存哈希：登录成功时拿到明文密码，顺手改成 PANEL_PASS 明文。 */
    try {
      if (a.pass === undefined && auth.promotePlain(b.pass) && logEvent) logEvent('info', '账号', '面板密码已转为明文存储');
    } catch (e) { console.warn('[seedpod] 面板密码转明文失败:', e && e.message ? e.message : e); }
    const tok = crypto.randomBytes(24).toString('hex');
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowMs);
    db.prepare('INSERT INTO sessions(token, user, expires_at) VALUES(?, ?, ?)').run(tok, a.user, nowMs + SESSION_TTL);
    const secure = cookieSecure(req) ? '; Secure' : '';
    reply.header('set-cookie', 'pta_sid=' + tok + '; Path=/; HttpOnly; SameSite=Lax' + secure + '; Max-Age=' + (SESSION_TTL / 1000));
    if (logEvent) logEvent('info', '登录', '登录成功 · 用户 ' + a.user);
    return ok(reply, { user: a.user });
  });
  app.get('/api/session', async (req, reply) => {
    const a = auth.get();
    if (!a) return reply.code(503).send({ ok: false, error: { code: 'NO_ACCOUNT', message: '面板账号还没初始化' } });
    return sessionOk(req) ? ok(reply, { user: a.user }) : reply.code(401).send({ ok: false, error: { code: 'UNAUTHORIZED', message: '需要登录' } });
  });
  app.post('/api/logout', async (req, reply) => {
    const tok = parseCookies(req).pta_sid;
    if (tok) db.prepare('DELETE FROM sessions WHERE token = ?').run(tok);
    const secure = cookieSecure(req) ? '; Secure' : '';
    reply.header('set-cookie', 'pta_sid=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax' + secure);
    return ok(reply, {});
  });

  app.get('/api/health', async () => ({ ok: true, data: { version: VERSION, uptime: Math.round(process.uptime()), db: 'sqlite', counts: counts() } }));

  /* 外部触发：带 token 才能跑调度；没配 PTA_HOOK_TOKEN 就完全关闭 */
  app.post('/api/hooks/run', async (req, reply) => {
    const token = String(require('./infra/env').read('HOOK_TOKEN','PTA_HOOK_TOKEN') || '').trim();
    if (!token) return bad(reply, 'HOOK_DISABLED', '没有配置 HOOK_TOKEN，外部触发关闭', 404);
    const got = String((req.headers && (req.headers['x-hook-token'] || req.headers['x-api-token'])) || (req.body && req.body.token) || '').trim();
    const a = Buffer.from(got), b = Buffer.from(token);
    if (!a.length || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return bad(reply, 'UNAUTHORIZED', 'token 不对', 401);
    const body = req.body || {};
    const r = await ctx.scheduler.runNow({
      steps: Array.isArray(body.steps) ? body.steps : null,
      batchLimit: body.batchLimit,
      screenLimit: body.screenLimit,
      publishLimit: body.publishLimit
    });
    if (!r.ok) return bad(reply, 'SCHEDULER_BUSY', r.error, 409);
    return ok(reply, { steps: r.steps, stepsFilter: Array.isArray(body.steps) ? body.steps : null });
  });


  /* 之后的接口都要求登录 */
  app.addHook('preHandler', async (req, reply) => {
    const p = req.raw.url.split('?')[0];
    if (!p.startsWith('/api/')) return;
    /* 浏览器跨站写请求带 Origin 时必须同源；curl/CLI 不带 Origin 仍可用 */
    const origin = String(req.headers.origin || '').trim();
    if (origin && ['POST', 'PUT', 'PATCH', 'DELETE'].indexOf(String(req.method || '').toUpperCase()) >= 0) {
      let oh = '';
      try { oh = new URL(origin).host.toLowerCase(); } catch (e) { oh = ''; }
      const hh = String(req.headers.host || '').toLowerCase();
      const fh = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim().toLowerCase();
      if (!oh || (oh !== hh && oh !== fh)) return bad(reply, 'BAD_ORIGIN', '跨站请求被拒绝', 403);
    }
    if (p === '/api/health' || p === '/api/login' || p === '/api/hooks/run') return;
    const a = auth.get();
    if (!a) return bad(reply, 'NO_ACCOUNT', '面板账号还没初始化', 503);
    if (!sessionOk(req)) return bad(reply, 'UNAUTHORIZED', '需要登录', 401);
  });

  app.get('/api/account', async () => {
    const a = auth.get();
    return ok({ user: a ? a.user : '', updatedAt: a ? a.updatedAt || '' : '', source: a ? a.source : '', file: auth.STORE_FILE });
  });
  app.put('/api/account', async (req, reply) => {
    const a = auth.get();
    if (!a) return bad(reply, 'NO_ACCOUNT', '面板账号还没初始化', 503);
    const b = body(req);
    const ip = String((req.headers['x-forwarded-for'] || '').split(',')[0] || req.ip || '').trim();
    const nowMs = Date.now();
    const rec = ACCOUNT_FAILS.get(ip);
    if (rec && rec.lockUntil > nowMs) return bad(reply, 'RATE_LIMITED', '尝试太多，' + Math.ceil((rec.lockUntil - nowMs) / 1000) + ' 秒后再试', 429);
    if (!auth.verify(b.currentPass, a)) {
      const r = rec && nowMs - rec.firstAt < 10 * 60000 ? rec : { count: 0, firstAt: nowMs, lockUntil: 0 };
      r.count += 1;
      if (r.count >= 5) { r.lockUntil = nowMs + 10 * 60000; r.count = 0; }
      ACCOUNT_FAILS.set(ip, r);
      if (r.lockUntil > nowMs) return bad(reply, 'RATE_LIMITED', '尝试太多，10 分钟后再试', 429);
      return bad(reply, 'BAD_CURRENT', '当前密码不对', 401);
    }
    ACCOUNT_FAILS.delete(ip);
    const user = b.user == null ? a.user : String(b.user).trim();
    const newPass = b.newPass == null ? '' : String(b.newPass);
    if (!auth.validUser(user)) return bad(reply, 'BAD_USER', '用户名不能为空、不能有空格，最多 64 字');
    if (newPass && (newPass.length < 8 || newPass.length > 200)) return bad(reply, 'BAD_PASS', '新密码至少 8 位，最多 200 位');
    if (user === a.user && !newPass) return bad(reply, 'NO_CHANGE', '用户名和密码都没改');
    const r = auth.update({ user: user, newPass: newPass || null });
    if (!r.ok) return bad(reply, r.code || 'ACCOUNT_FAILED', r.message || '账号更新失败', 400);
    if (newPass) {
      db.prepare('DELETE FROM sessions').run();
      const secure = cookieSecure(req) ? '; Secure' : '';
      reply.header('set-cookie', 'pta_sid=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax' + secure);
      if (logEvent) logEvent('info', '账号', '面板密码已更新，所有会话已失效');
      return ok(reply, { user: r.user, relogin: true });
    }
    db.prepare('UPDATE sessions SET user = ?').run(r.user);
    if (logEvent) logEvent('info', '账号', '面板用户名已更新');
    return ok(reply, { user: r.user, relogin: false });
  });

  app.get('/api/dev', async () => ({
    ok: true,
    data: {
      version: VERSION, devDate: DEV_DATE, node: process.version,
      stack: { front: FRONT_STACK, back: BACK_STACK },
      counts: Object.assign(counts(), { pages: PAGE_COUNT, endpoints: ENDPOINT_COUNT }),
      crypto: secretbox.status(DATA_DIR),
      paths: { data: DATA_DIR, log: path.join(DATA_DIR, 'seedpod.db') }
    }
  }));

  /* ---- 词条库 ---- */
  app.get('/api/catalog', async (req) => {
    const q = String(req.query.q || '').toLowerCase();
    const status = String(req.query.status || '');
    const site = String(req.query.site || '').toLowerCase();
    const type = String(req.query.type || '');
    const mark = String(req.query.mark || '');
    const limit = Math.max(1, Math.min(2000, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const where = [], args = [];
    if (status) { where.push('status = ?'); args.push(status); }
    if (site) { where.push('site = ?'); args.push(site); }
    if (type === '__none__') where.push("(json_extract(data, '$.SearchCategoryName') IS NULL OR json_extract(data, '$.SearchCategoryName') = '')");
    else if (type) { where.push("json_extract(data, '$.SearchCategoryName') = ?"); args.push(type); }
    if (mark === 'any') where.push("json_extract(data, '$.marks') IS NOT NULL AND json_extract(data, '$.marks') != '{}'");
    else if (mark && ['noRedistribute', 'exclusive', 'diy', 'limited', 'limitedDays', 'existing'].indexOf(mark) >= 0) {
      where.push("json_extract(data, '$.marks." + mark + "') IS NOT NULL");
    }
    if (q) {
      where.push("(LOWER(title) LIKE ? OR LOWER(COALESCE(json_extract(data, '$.res'), '')) LIKE ? OR LOWER(site) LIKE ?)");
      args.push('%' + q + '%', '%' + q + '%', '%' + q + '%');
    }
    const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const total = (one('SELECT COUNT(*) AS n FROM catalog' + w, ...args) || { n: 0 }).n;
    const rows = all('SELECT data FROM catalog' + w + ' ORDER BY created_at DESC LIMIT ? OFFSET ?', ...args, limit, offset);
    const byStatus = {};
    all('SELECT status, COUNT(*) AS n FROM catalog GROUP BY status').forEach(function (r) { byStatus[r.status] = r.n; });
    const siteFacets = all('SELECT site, COUNT(*) AS n FROM catalog GROUP BY site ORDER BY LOWER(site)');
    const typeFacets = all("SELECT json_extract(data, '$.SearchCategoryName') AS k, COUNT(*) AS n FROM catalog WHERE json_extract(data, '$.SearchCategoryName') IS NOT NULL AND json_extract(data, '$.SearchCategoryName') != '' GROUP BY k ORDER BY n DESC");
    const typeCounts = {};
    typeFacets.forEach(function (r) { typeCounts[r.k] = r.n; });
    const typeSeen = {};
    const types = [];
    Object.keys(presets.types() || {}).forEach(function (k) {
      const label = String(presets.types()[k] || '');
      if (label && !typeSeen[label]) { typeSeen[label] = 1; types.push(label); }
    });
    typeFacets.forEach(function (r) { if (r.k && !typeSeen[r.k]) { typeSeen[r.k] = 1; types.push(r.k); } });
    return ok({ total: total, matched: total, byStatus: byStatus, items: rows.map(function (r) { return jparse(r.data); }).filter(Boolean),
      facets: { sites: siteFacets.map(function (r) { return { site: r.site, count: r.n }; }), types: types, typeCounts: typeCounts } });
  });

  /* ---- 队列 ---- */
  app.get('/api/queue', async (req) => {
    const statuses = String(req.query.status || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    const q = String(req.query.q || '').trim().toLowerCase();
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 100, 500));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const where = [], args = [];
    if (statuses.length) {
      where.push('status IN (' + statuses.map(function () { return '?'; }).join(',') + ')');
      statuses.forEach(function (x) { args.push(x); });
    }
    if (q) { where.push('LOWER(title) LIKE ?'); args.push('%' + q + '%'); }
    const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const matched = (one('SELECT COUNT(*) AS n FROM queue' + w, ...args) || { n: 0 }).n;
    const rows = all('SELECT data FROM queue' + w + ' ORDER BY created_at ASC LIMIT ? OFFSET ?', ...args, limit, offset);
    const countsBy = {};
    all('SELECT status, COUNT(*) AS n FROM queue GROUP BY status').forEach(function (r) { countsBy[r.status] = r.n; });
    return ok({ items: rows.map(function (r) { const it = jparse(r.data); if (it) delete it.shots; return it; }).filter(Boolean),
      counts: countsBy, matched: matched, limit: limit, offset: offset });
  });
  app.get('/api/queue/:id', async (req, reply) => {
    const row = one('SELECT data FROM queue WHERE id = ?', req.params.id);
    if (!row) return bad(reply, 'NOT_FOUND', '条目不存在', 404);
    return ok(reply, jparse(row.data));
  });

  /* ---- 下载器 ---- */
  app.get('/api/downloaders', async () => ok(publicDls()));

  function publicDls() {
    return all('SELECT data FROM downloaders').map(function (r) {
      const d = jparse(r.data) || {};
      let passReadable = false;
      if (d.pass) { try { passReadable = !!secretbox.decrypt(d.pass, KEYRING); } catch (e) { passReadable = false; } }
      return { id: d.id, name: d.name, kind: d.kind || 'qb', url: d.url || '', watchPath: d.watchPath || '', user: d.user || '', hasPass: !!d.pass, passReadable: passReadable, disableAuth: !!d.disableAuth, lastProbe: d.lastProbe || null };
    });
  }

  /* ---- 统计总览：队列/词条/发布/失败原因/站点/抓取 ---- */
  app.get('/api/stats/overview', async () => {
    const q = {}, c = {};
    all('SELECT status, COUNT(*) AS n FROM queue GROUP BY status').forEach(function (r) { q[r.status] = r.n; });
    all('SELECT status, COUNT(*) AS n FROM catalog GROUP BY status').forEach(function (r) { c[r.status] = r.n; });
    const dls = all('SELECT data FROM downloaders').map(function (r) { return jparse(r.data) || {}; });
    const free = dls.reduce(function (a, d) { return a + Number((d.lastProbe && d.lastProbe.freeSpace) || 0); }, 0);
    const online = dls.filter(function (d) { return d.lastProbe && d.lastProbe.pass; }).length;

    const siteList = siteStore.list();
    const hiddenSites = siteList.filter(function (x) { return x.settings.hidden === true; }).map(function (x) { return x.host; });
    const sites = siteList.filter(function (x) { return x.settings.hidden !== true; }).map(function (x) { return Object.assign({}, x.settings, { host: x.host }); });
    let loginOk = 0, loginFail = 0;
    try {
      const st = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'site-status.json'), 'utf8')) || {};
      const withCookie = {};
      cookieStore.list().forEach(function (c) { withCookie[c.host] = true; });
      Object.keys(st).forEach(function (h) {
        if (hiddenSites.indexOf(String(h).toLowerCase()) >= 0) return;
        if (!withCookie[h]) return;
        if (st[h] && st[h].pass === true) loginOk++; else if (st[h] && st[h].pass === false) loginFail++;
      });
    } catch (e) { /* 没自检过就都算未知 */ }
    const enabled = sites.filter(function (x) { return x.enabled !== false; }).length;
    const paused = sites.filter(function (x) { return x.enabled === false && (x.pausedAt || x.pauseReason); }).length;

    const today = new Date().toISOString().slice(0, 10);
    let runsToday = 0, hostsToday = 0;
    try {
      const st = JSON.parse((one("SELECT v FROM meta WHERE k = 'crawl-state'") || {}).v || 'null') || {};
      Object.keys(st).forEach(function (h) {
        if (hiddenSites.indexOf(String(h).toLowerCase()) >= 0) return;
        const rec = st[h] || {};
        if (String(rec.day || '') === today) { runsToday += Number(rec.dayCount) || 0; hostsToday++; }
      });
    } catch (e) { /* 没抓过 */ }

    const nowMs = Date.now();
    const pubRows = all('SELECT data, created_at FROM published');
    const bySite = {}, byDay = {};
    let last7 = 0, last30 = 0;
    /* 面板按服务器本地时区算“今天”，否则东八区凌晨发布会算到昨天 */
    const dayOf = require('./shared/day').dayOf;
    for (let i = 13; i >= 0; i--) byDay[dayOf(nowMs - i * 86400000)] = 0;
    pubRows.forEach(function (r) {
      const p = jparse(r.data) || {};
      const t = Date.parse(p.publishedAt || r.created_at || '') || 0;
      if (t) {
        if (nowMs - t <= 7 * 86400000) last7++;
        if (nowMs - t <= 30 * 86400000) last30++;
        const day = dayOf(t);
        if (byDay[day] !== undefined) byDay[day]++;
      }
      let hosts = Object.keys(p.targetResults || {}).filter(function (h) { return (p.targetResults[h] || {}).publishedTorrent; });
      if (!hosts.length) hosts = [String(p.targetSite || p.site || '')].filter(Boolean);
      hosts.forEach(function (h) {
        if (!bySite[h]) bySite[h] = { host: h, count: 0, lastAt: '' };
        bySite[h].count++;
        const at = p.publishedAt || r.created_at || '';
        if (at > bySite[h].lastAt) bySite[h].lastAt = at;
      });
    });

    /* 失败原因聚合：终审失败、目标站提交失败都算，同一句只留前 80 字 */
    const reasons = {};
    function addReason(msg) {
      const m = String(msg || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (m) reasons[m] = (reasons[m] || 0) + 1;
    }
    let failedItems = 0;
    all('SELECT status, data FROM queue').forEach(function (r) {
      const d = jparse(r.data) || {};
      if (r.status === 'failed' || d.stage === 'failed') {
        failedItems++;
        addReason(d.pubMsg || d.stageLastError);
      }
      const trs = d.targetResults || {};
      Object.keys(trs).forEach(function (h) {
        const tr = trs[h] || {};
        if (tr.stage === 'failed' || (tr.error && tr.stage !== 'skipped')) addReason(tr.error);
      });
    });

    return ok({
      generatedAt: new Date().toISOString(),
      queue: { total: Object.keys(q).reduce(function (a, k) { return a + q[k]; }, 0), counts: q },
      catalog: { total: Object.keys(c).reduce(function (a, k) { return a + c[k]; }, 0), byStatus: c },
      library: { total: 0 },
      published: {
        total: pubRows.length, last7d: last7, last30d: last30,
        bySite: Object.keys(bySite).map(function (h) { return bySite[h]; }).sort(function (a, b) { return b.count - a.count; }),
        byDay: Object.keys(byDay).sort().map(function (d) { return { day: d, count: byDay[d] }; })
      },
      failures: {
        items: failedItems,
        reasons: Object.keys(reasons).map(function (k) { return { reason: k, count: reasons[k] }; })
          .sort(function (a, b) { return b.count - a.count; }).slice(0, 8)
      },
      downloaders: { total: dls.length, online: online, freeSpace: free },
      sites: { total: sites.length, enabled: enabled, paused: paused, loginOk: loginOk, loginFail: loginFail, loginUnknown: Math.max(0, sites.length - loginOk - loginFail) },
      crawl: { runsToday: runsToday, hostsToday: hostsToday }
    });
  });

  /* ---- 静态文件 ---- */
  app.register(fastifyStatic, { root: WEB_DIR, prefix: '/', wildcard: false });
  app.setNotFoundHandler((req, reply) => {
    if (req.raw.url.startsWith('/api/')) return bad(reply, 'NOT_FOUND', '接口不存在：' + req.raw.url, 404);
    return reply.sendFile('index.html');
  });

  /* 写接口：词条库、队列、流程规则、配置 */
  const ctx = { db: db, one: one, all: all, ok: ok, bad: bad, jparse: jparse, DATA_DIR: DATA_DIR, WEB_DIR: WEB_DIR,
    allowReal: function (key) {
      if (String(require('./infra/env').read('ALLOW_REAL','PTA_ALLOW_REAL') || '') === '1') return true;
      const r = one("SELECT v FROM meta WHERE k = 'config'");
      const cfg = JSON.parse(r ? r.v : 'null') || {};
      return cfg[key] === true;
    } };
  require('./features/settings/config-schema').ensureAll(ctx);
  ctx.crawl = CreateSearchService(ctx);
  ctx.notify = require('./features/notifications/service').makeNotify(ctx);
  require('./http/routes-write')(app, ctx);
  require('./http/routes-data')(app, ctx);
  logEvent = ctx.logEvent || null;
  require('./http/routes-qb')(app, ctx);
  require('./http/routes-probe')(app, ctx);
  require('./http/routes-crawl')(app, ctx);
  require('./http/routes-tasks')(app, ctx);
  require('./http/routes-misc')(app, ctx);
  require('./http/routes-publish')(app, ctx);
  require('./http/routes-release')(app, ctx);
  require('./http/routes-target')(app, ctx);
  require('./http/routes-maps')(app, ctx);
  require('./http/routes-media')(app, ctx);
  require('./http/routes-notify')(app, ctx);
  require('./http/routes-extra')(app, ctx);

  require('./features/scheduler/pipeline').loadSteps();
  const publisher = require('./features/publish/service').CreatePublisher(ctx);
  ctx.publisher = publisher;
  ctx.scheduler = require('./features/scheduler/service').makeScheduler(ctx, {
    crawl: ctx.crawl,
    screen: require('./features/screen/service'),
    release: require('./features/publish/release').makeRelease(ctx),
    publish: publisher
  });
  ctx.scheduler.start();
  ctx.taskContinue = function (id) { return require('./features/tasks/publish-task').ContinuePublishTask(ctx, id); };
  const taskWatcher = require('./features/tasks/download-watcher').StartDownloadWatcher(ctx, { intervalMs: 3000 });
  ctx.taskWatcher = taskWatcher;
  taskWatcher.start();
  const hrWatcher = require('./features/tasks/hr-watcher').StartHrWatcher(ctx, { intervalMs: 60000 });
  ctx.hrWatcher = hrWatcher;
  hrWatcher.start();
  const runWatcher = require('./features/tasks/run-watcher').StartRunWatcher(ctx, { intervalMs: 5000 });
  ctx.runWatcher = runWatcher;
  runWatcher.start();
  ctx.torrentRetention = require('./features/tasks/torrent-retention').StartTorrentRetention(ctx, { ttlDays: 7 });
  ctx.retryWatcher = require('./features/tasks/retry-watcher').StartRetryWatcher(ctx, { intervalMs: 60000 });

  return app;
}

if (require.main === module) {
  build().then((app) => app.listen({ port: PORT, host: '0.0.0.0' }))
    .then(() => console.info('SEEDPOD v2 (fastify+sqlite) on :' + PORT))
    .catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { build, db, counts };
