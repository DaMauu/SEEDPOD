/* 上传提交与回查：取种、提交、发布后校验。 */
const adapters = require('../../infra/adapters/index');
const match = require('../screen/match');
const urlGuard = require('../../infra/url-guard');
const { fetchPage } = require('../../infra/fetch-page');

/* 来源种子下载地址必须落在来源站（含子域）或其 base 域，避免把 cookie 带到外部 host */
/* 把 GET 上传页下发的新 cookie 合并进提交请求；Laravel 会轮换 session/XSRF。 */
function mergeCookies(base, setCookies) {
  const jar = {};
  const add = function (pair) {
    const s = String(pair || '').trim();
    const i = s.indexOf('=');
    if (i <= 0) return;
    const k = s.slice(0, i).trim();
    const v = s.slice(i + 1).trim();
    if (k) jar[k] = v;
  };
  String(base || '').split(';').forEach(add);
  (Array.isArray(setCookies) ? setCookies : []).forEach(function (line) {
    add(String(line || '').split(';')[0]);
  });
  return Object.keys(jar).map(function (k) { return k + '=' + jar[k]; }).join('; ');
}
function cookieValue(cookie, name) {
  const m = new RegExp('(?:^|;\\s*)' + name + '=([^;]*)').exec(String(cookie || ''));
  return m ? m[1] : '';
}

function sameSiteUrl(site, base, raw) {
  let u;
  try { u = new URL(String(raw || ''), base ? String(base).replace(/\/+$/, '') + '/' : undefined); }
  catch (e) { return false; }
  const hosts = [];
  const siteHost = String(site || '').toLowerCase().trim();
  if (siteHost) hosts.push(siteHost);
  try { const b = new URL(String(base || '')); if (b.hostname) hosts.push(b.hostname.toLowerCase()); } catch (e) { /* 忽略 */ }
  if (!hosts.length) return false;
  const h = u.hostname.toLowerCase();
  return hosts.some(function (x) { return h === x || h.endsWith('.' + x); });
}

function makeSubmit(deps) {
  const throttle = deps.throttle;
  const resolve = deps.resolve;
  const plan = deps.plan;
  const cookieOf = deps.cookieOf;
  const one = deps.one;
  const ctx = deps.ctx;
  const siteStore = ctx && ctx.DATA_DIR ? require('../sites/store')(ctx.DATA_DIR) : null;
  const torrentMeta = deps.torrentMeta;
  const textOf = deps.textOf;
  const downloadLinksFromDetails = deps.downloadLinksFromDetails;
  const isDeletedPageText = deps.isDeletedPageText;
  const detectUploadForm = deps.detectUploadForm;

  async function fetchSourceTorrent(item) {
    const gate = await throttle(item && item.site, 'write');
    if (!gate.ok) return { err: gate.message || gate.code || '来源站请求受限' };
    /* 列表页给的下载地址常是 download.php?id=…，按来源站 base 补成绝对地址 */
    let dlUrl = String(item.downloadUrl || '');
    if (dlUrl && !/^https?:\/\//i.test(dlUrl)) {
      const def = resolve(item.site);
      if (def && def.base) {
        try { dlUrl = new URL(dlUrl, def.base + '/').toString(); } catch (e) { /* 留原样 */ }
      }
    }
    if (!/^https?:\/\//i.test(dlUrl)) return { err: '条目没有下载地址' };
    const srcDef = resolve(item.site);
    if (!sameSiteUrl(item.site, srcDef && srcDef.base, dlUrl)) {
      return { err: '下载地址不是来源站域名，拒绝发送 cookie' };
    }
    /* 来源站停用就不抓，避免对停用站发真实请求 */
    if (item.site && siteStore) {
      const rec = siteStore.get(item.site);
      if (rec && (rec.settings.enabled === false || rec.settings.hidden === true)) return { err: '来源站已停用：' + item.site };
    }
    const dnsGate = await urlGuard.assertNoRebind(dlUrl);
    if (!dnsGate.ok) return { err: dnsGate.err };
    const c = cookieOf(item.site);
    if (c.err) return { err: '来源站没有 cookie，取不到种子' };
    let res;
    try {
      res = await fetchPage(dlUrl, {
        headers: { cookie: c.cookie }, referer: item.detailsUrl || (srcDef && srcDef.base) || '', timeoutMs: 20000,
        onRetry: function () { if (ctx.logEvent) ctx.logEvent('warn', '来源站', item.site + ' · 种子下载连接被重置，退避后重试一次'); }
      });
    } catch (e) {
      return { err: '下载种子失败：' + String(e && e.message || e).slice(0, 120) };
    }
    if (res.status !== 200 && res.status >= 300 && res.status < 400) {
      return { err: '下载地址跳转了，为避免 cookie 外泄停止' };
    }
    if (res.status !== 200) {
      /* Unit3D 下载路由有 /torrents/download/ID 和 /torrents/ID/download 两种；
         404 时回详情页找真实下载链接再试一次 */
      const t = resolve(item.site);
      if (item.detailsUrl && t && t.base && urlGuard.sameSite(item.site, t.base, item.detailsUrl)) {
        try {
          const pageUrl = new URL(item.detailsUrl, t.base + '/').toString();
          const gate2 = await throttle(item.site, 'write');
          if (gate2.ok) {
            const page = await fetchPage(pageUrl, { headers: { cookie: c.cookie }, timeoutMs: 20000 });
            const html = (page.status >= 200 && page.status < 300) ? await page.text().catch(function () { return ''; }) : '';
            const links = downloadLinksFromDetails(html, t.base).filter(function (x) { return urlGuard.sameSite(item.site, t.base, x); });
            for (const link of links.slice(0, 4)) {
              const r2 = await fetchPage(link, { headers: { cookie: c.cookie }, timeoutMs: 20000 });
              if (r2.status !== 200) continue;
              if ((Number(r2.headers.get('content-length')) || 0) > 10 * 1024 * 1024) continue;
              const b2 = Buffer.from(await r2.arrayBuffer());
              if (b2.length && b2.length <= 10 * 1024 * 1024 && b2[0] === 0x64) return { buf: b2 };
            }
          }
        } catch (e) { /* 回退失败，按原错误返回 */ }
      }
      return { err: '下载种子返回 ' + res.status };
    }
    const clen = Number(res.headers.get('content-length')) || 0;
    if (clen > 10 * 1024 * 1024) { try { res.body && res.body.cancel(); } catch (e) { /* 取消失败不挡错误返回 */ } return { err: '种子超过 10MB' }; }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) return { err: '种子是空文件' };
    if (buf.length > 10 * 1024 * 1024) return { err: '种子超过 10MB' };
    if (buf[0] !== 0x64) return { err: '下载到的是网页，不是种子' };
    return { buf: buf };
  }

  function detailsFrom(text, base) {
    /* 上传响应里优先取带 uploaded=1 的详情链接，避免抓到侧栏的其它种子 */
    const up = /(?:href|location)["']?\s*[:=]\s*["']([^"']*details\.php\?id=\d+[^"']*uploaded=1[^"']*)["']/i.exec(text) ||
      /(details\.php\?id=\d+[^"'\s<>]*uploaded=1[^"'\s<>]*)/i.exec(text);
    const m = up || /(?:href|location)["']?\s*[:=]\s*["']([^"']*(?:details\.php\?id=\d+|\/torrents?\/\d+)[^"']*)["']/i.exec(text) ||
      /(details\.php\?id=\d+|\/torrents?\/\d+)/i.exec(text);
    if (!m) return '';
    const u = String(m[1]).replace(/&amp;/g, '&');
    if (/^https?:\/\//i.test(u)) return u;
    try { return new URL(u, base + '/').toString(); } catch (e) { return ''; }
  }

  /* 从退回的上传页里提取一句可读错误；不打印整页。 */
  function uploadErrorOf(html) {
    const block = /<(?:div|span|p)[^>]*class=["'][^"']*(?:alert-danger|invalid-feedback|text-danger|error)[^"']*["'][^>]*>([\s\S]{1,500}?)<\/(?:div|span|p)>/i.exec(String(html || ''));
    if (block) return textOf(block[1]).slice(0, 220);
    const text = textOf(html);
    const m = /(The\s+[^<]{1,120}\s+(?:field is required|must be|is invalid)[^<]{0,100}|[^<]{0,100}(?:必填|无效|不能为空)[^<]{0,100})/i.exec(text);
    return m ? String(m[1]).trim().slice(0, 220) : '';
  }
  async function readFormErrors(url, cookie) {
    if (!url) return '';
    try {
      const g = await fetch(url, { method: 'GET', headers: { cookie: cookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
      const html = await g.text().catch(function () { return ''; });
      return uploadErrorOf(html);
    } catch (e) { return ''; }
  }

  /* 被退回时用 JSON 方式再提交一次，只读校验错误；不创建种子。 */
  async function validationErrors(url, headers, formFactory) {
    if (!url || typeof formFactory !== 'function') return '';
    try {
      const h = Object.assign({}, headers || {}, { accept: 'application/json', 'x-requested-with': 'XMLHttpRequest' });
      const r = await fetch(url, { method: 'POST', headers: h, body: formFactory(), redirect: 'manual', signal: AbortSignal.timeout(20000) });
      const j = await r.json().catch(function () { return null; });
      if (j && j.errors && typeof j.errors === 'object') {
        return Object.keys(j.errors).slice(0, 5).map(function (k) {
          return k + ': ' + [].concat(j.errors[k] || []).join(', ');
        }).join('；').slice(0, 260);
      }
      if (j && j.message) return String(j.message).slice(0, 260);
    } catch (e) { return ''; }
    return '';
  }

  async function submit(host, item, buf, opts) {

    const gate = await throttle(host, 'write');
    if (!gate.ok) return gate;
    const p = opts && opts.plan ? { ok: true, data: opts.plan } : plan(host, item);
    if (!p.ok) return p;
    const meta = torrentMeta(buf);
    if (!meta.hash) return { ok: false, code: 'BAD_TORRENT', message: '种子解析不出 infohash', http: 400 };
    if (opts && opts.dryRun !== false) {
      return { ok: true, data: Object.assign({}, p.data, { dryRun: true, sent: false, torrent: meta }) };
    }
    if (!ctx.allowReal('realPublish')) {
      return { ok: false, code: 'REAL_PUBLISH_DISABLED', message: '真发布还没打开：把配置 realPublish 设为 true 再试', http: 409 };
    }
    const c = cookieOf(host);
    if (c.err) return { ok: false, code: 'NO_COOKIE', message: c.err, http: 409 };

    /* 提交前刷新上传页：只取现场隐藏字段和明确勾选的 checkbox/radio；
       未勾选的标签复选框不能因为“有 value=yes”就被当成已选，静态资料由计划提供。 */
    let fields = {};
    let submitUrl = p.data.url;
    let refererUrl = '';
    let csrf = '';
    let freshCookies = [];
    let freshOk = false;
    let formPath = String((p.data && p.data.formPath) || '');
    let mergedCookie = c.cookie;
    let submitHeaders = null;
    const dynamicKey = function (k) { return /^(?:hash|token|csrf|authenticity|torrent|nfo|action|submit|form|_token)$/i.test(String(k)) || /token|csrf|authenticity/i.test(String(k)); };
    const planFields = p.data.fields || {};
    if (typeof detectUploadForm === 'function') {
      try {
        const fresh = await detectUploadForm(host);
        if (fresh && fresh.ok && fresh.data) {
          freshOk = true;
          if (fresh.data.csrf) csrf = String(fresh.data.csrf);
          if (Array.isArray(fresh.data.setCookies)) freshCookies = fresh.data.setCookies;
          if (fresh.data.path) {
            try { submitUrl = new URL(fresh.data.path, p.data.url).toString(); } catch (e) { /* 保留计划地址 */ }
          }
          if (fresh.data.formPath) {
            formPath = String(fresh.data.formPath);
            try { refererUrl = new URL(fresh.data.formPath, p.data.url).toString(); } catch (e) { refererUrl = ''; }
          }
          (fresh.data.fields || []).forEach(function (f) {
            if (!f || !f.name || f.type === 'file' || f.name === p.data.fileField) return;
            const type = String(f.type || '').toLowerCase();
            const planned = planFields[f.name] !== undefined;
            if (type === 'checkbox' || type === 'radio') {
              /* 标签类勾选项照旧带上；外部 ID/存在标记没有真实 ID 时不带 0 值 */
              if (f.checked !== true) return;
              if (!planned && /exists_on_|^(?:tmdb|imdb|tvdb|mal|igdb)(?:_|$)/i.test(f.name)) return;
            } else if (type === 'hidden') {
              /* 隐藏字段只保留 CSRF/token 类，或计划自己提供了值；其它 0 值外部 ID 不带 */
              if (!dynamicKey(f.name) && !planned) return;
            } else {
              return;
            }
            if (f.value !== undefined && f.value !== '') fields[f.name] = f.value;
          });
        }
      } catch (e) { freshOk = false; }
    }
    Object.keys(p.data.fields || {}).forEach(function (k) {
      if (freshOk && dynamicKey(k) && fields[k] !== undefined) return;
      fields[k] = p.data.fields[k];
    });
    const makeForm = function () {
      const f = new FormData();
      Object.keys(fields).forEach(function (k) {
        const v = fields[k];
        (Array.isArray(v) ? v : [v]).forEach(function (x) { f.append(k, x); });
      });
      f.append(p.data.fileField, new Blob([buf], { type: 'application/x-bittorrent' }), String(item.title || 'upload').slice(0, 60) + '.torrent');
      return f;
    };
    const form = makeForm();

    const submitGate = await urlGuard.assertNoRebind(submitUrl);
    if (!submitGate.ok) return { ok: false, code: 'DNS_BLOCKED', message: submitGate.err, http: 422 };
    let res;
    try {
      mergedCookie = mergeCookies(c.cookie, freshCookies);
      const headers = { cookie: mergedCookie, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };
      submitHeaders = headers;
      if (refererUrl) headers.referer = refererUrl;
      /* Laravel/Unit3D 有的版本同时校验 meta CSRF 头；隐藏 _token 已在字段里。
         XSRF cookie 是新下发的，优先用它的解码值，避免和旧 session 对不上。 */
      const xsrf = (function () { try { return decodeURIComponent(cookieValue(mergedCookie, 'XSRF-TOKEN')); } catch (e) { return cookieValue(mergedCookie, 'XSRF-TOKEN'); } })();
      if (xsrf) headers['x-xsrf-token'] = xsrf;
      else if (csrf) headers['x-xsrf-token'] = csrf;
      if (csrf) headers['x-csrf-token'] = csrf;
      try { headers.origin = new URL(submitUrl).origin; } catch (e) { /* 没有 origin 也不挡提交 */ }
      res = await fetch(submitUrl, {
        method: 'POST', headers: headers,
        body: form, redirect: 'manual', signal: AbortSignal.timeout(30000)
      });
    } catch (e) {
      return { ok: false, code: 'TARGET_UNREACHABLE', message: '目标站连不上：' + String(e && e.message || e).slice(0, 120), http: 502 };
    }
    const text = await res.text().catch(function () { return ''; });
    const location = res.headers.get('location') || '';
    const origin = (function () { try { return new URL(submitUrl).origin; } catch (e) { return submitUrl; } })();
    /* 目标站明确说“种子已存在”时，不能当成功；也不能去抓页面侧栏的详情链接 */
    const existsText = /该种子已存在|种子已存在|种子已发布过|duplicate\s+torrent|torrent\s+already\s+exists/i.test(text);
    if (existsText) {
      const hintText = textOf(text);
      return {
        ok: false, skipped: true, code: 'TARGET_EXISTS',
        message: '目标站已有同 infohash 的种子（可能在回收站），跳过重复上传',
        http: 200, data: { status: res.status, responseHint: hintText.slice(0, 300) }
      };
    }
    const successText = /上传成功|发布成功|种子已(?:成功)?(?:发布|上传)|发布完成|success(?:fully)?\s+(?:uploaded|posted)|torrent\s+(?:uploaded|created)/i.test(text);
    const whereRaw = location || (successText ? detailsFrom(text, origin) : '') || '';
    let where = /^https?:\/\//i.test(whereRaw) ? whereRaw
      : (function () { try { return new URL(whereRaw, origin + '/').toString(); } catch (e) { return ''; } })();
    /* Unit3D 成功后会跳到 /torrents/download_check/<id>，规范化成详情地址 */
    const checkId = /\/torrents\/download_check\/(\d+)/i.exec(where || '');
    if (checkId) {
      try { where = new URL('/torrents/' + checkId[1], origin + '/').toString(); } catch (e) { /* 保留原地址 */ }
    }
    const wherePath = (function () { try { return new URL(where).pathname; } catch (e) { return ''; } })();
    /* 校验失败时 Laravel 会 302 回上传页；这不是成功 */
    if (res.status >= 300 && res.status < 400 && formPath && wherePath && wherePath === formPath) {
      let hint = await readFormErrors(where, mergedCookie);
      if (!hint) hint = await validationErrors(submitUrl, submitHeaders, makeForm);
      return { ok: false, code: 'UPLOAD_REJECTED',
        message: '目标站退回上传页：' + (hint || '表单校验失败，检查必填分类/季集/外部 ID'),
        http: 502, data: { status: res.status, locationPath: wherePath, responseHint: hint } };
    }
    /* 200 但页面还是上传表单，也说明没接受 */
    const hasUploadForm = /<input[^>]+type=["']file["'][^>]*name=["']torrent["']/i.test(text) ||
      /<form[^>]+action=["'][^"']*(?:\/torrents\/create|\/upload\/\d+)/i.test(text);
    if (res.status === 200 && hasUploadForm) {
      const hint = uploadErrorOf(text);
      return { ok: false, code: 'UPLOAD_REJECTED',
        message: '目标站没接受上传：' + (hint || '上传页仍在，通常是表单校验失败'),
        http: 502, data: { status: res.status, responseHint: hint } };
    }
    if (where && !sameSiteUrl(host, submitUrl, where)) {
      return { ok: false, code: 'UPLOAD_REDIRECTED', message: '提交跳转到外部域名，停止', http: 502, data: { status: res.status } };
    }
    if (res.status >= 300 && res.status < 400 && where && /login|takelogin/i.test(where)) {
      return { ok: false, code: 'LOGIN_REQUIRED', message: '提交被跳到登录页，cookie 可能失效', http: 401, data: { status: res.status } };
    }
    const loginHit = /takelogin\.php|name=["']?username|请先登录|not\s+authorized|login/i.test(text) && !/logout|上传成功|success/i.test(text);
    if (res.status >= 400 || loginHit) {
      return { ok: false, code: loginHit ? 'LOGIN_REQUIRED' : 'UPLOAD_REJECTED',
        message: loginHit ? '目标站要重新登录，cookie 可能失效'
          : ('目标站返回 ' + res.status + (text ? '：' + text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) : '')),
        http: 502, data: { status: res.status } };
    }
    const uncertain = !where && !successText;
    const hintText = textOf(text);
    const hi = hintText.search(/上传失败|上传成功|发布成功|错误|Error/i);
    const responseHint = (hi >= 0 ? hintText.slice(hi) : hintText).slice(0, 300);
    return { ok: true, data: {
      dryRun: false, sent: true, status: res.status, url: submitUrl, detailsUrl: where,
      infohash: meta.hash, torrent: meta, fields: Object.keys(p.data.fields), uncertain: uncertain,
      responseHint: responseHint,
      message: uncertain ? '提交返回 200，但没拿到详情页/成功提示，需人工确认' : '已提交到目标站'
    } };
  }

  async function verify(host, item, buf, opts) {

    const gate = await throttle(host, 'search');
    if (!gate.ok) return gate;
    const p = plan(host, item);
    if (!p.ok) return p;
    const c = cookieOf(host);
    if (c.err) return { ok: false, code: 'NO_COOKIE', message: c.err, http: 409 };
    const meta = buf ? torrentMeta(buf) : { hash: '', name: '' };
    const url = (opts && opts.url) || p.data.verifyUrl;
    /* 手工回查地址必须落在目标站，否则会把 cookie 带到外部 host */
    let targetUrl = '';
    try {
      const base = new URL(p.data.url);
      const u = new URL(url, p.data.url);
      const bh = base.hostname.toLowerCase();
      const uh = u.hostname.toLowerCase();
      if (uh !== bh && !uh.endsWith('.' + bh)) return { ok: false, code: 'BAD_VERIFY_URL', message: '回查地址不是目标站域名', http: 400 };
      targetUrl = u.toString();
    } catch (e) { return { ok: false, code: 'BAD_VERIFY_URL', message: '回查地址不合法', http: 400 }; }
    const verifyGate = await urlGuard.assertNoRebind(targetUrl);
    if (!verifyGate.ok) return { ok: false, code: 'DNS_BLOCKED', message: verifyGate.err, http: 422 };
    let res;
    try {
      res = await fetchPage(targetUrl, {
        headers: { cookie: c.cookie }, referer: p.data.url, timeoutMs: 20000,
        onRetry: function () { if (ctx.logEvent) ctx.logEvent('warn', '目标站', host + ' · 回查连接被重置，退避后重试一次'); }
      });
    } catch (e) {
      return { ok: false, code: 'TARGET_UNREACHABLE', message: '目标站连不上', http: 502 };
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = String(res.headers.get('location') || '');
      let locUrl = '';
      try { locUrl = new URL(loc, targetUrl).toString(); } catch (e) { locUrl = ''; }
      if (!locUrl || !sameSiteUrl(host, p.data.url, locUrl)) {
        return { ok: false, code: 'VERIFY_REDIRECTED', message: '回查跳转到外部域名，停止', http: 502 };
      }
      return { ok: false, code: 'LOGIN_REQUIRED', message: '回查被跳转，cookie 可能失效', http: 401 };
    }
    const text = await res.text().catch(function () { return ''; });
    const norm = function (s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); };
    const title = norm(item.title);
    const hash = String((opts && opts.hash) || meta.hash || '').toLowerCase();
    const isDetails = /details\.php\?id=\d+|\/torrents?\/\d+/i.test(targetUrl);
    /* 同 infohash 被删进回收站时，上传会 302 回旧 ID；详情页仍能打开但带回收站标记，
       不能当成“刚发布成功”，否则会拿旧种子去辅种。 */
    if (res.status === 200 && isDetails && isDeletedPageText(text)) {
      return { ok: true, data: {
        found: false, deleted: true, url: targetUrl, status: res.status, title: '', detailsUrl: '',
        infohash: meta.hash, rows: 0, mode: 'details',
        message: '目标站同 infohash 的种子已在回收站'
      } };
    }
    let found = false;
    let matchedTitle = '';
    let matchedUrl = '';
    let rows = 0;
    let hr = null;
    if (res.status === 200 && isDetails) {
      /* 详情页用解析后的标题/副标题比对，别拿整页 HTML 硬找 */
      const page = adapters.parseDetail(text);
      hr = page.hr || null;
      const pageText = norm([page.pageTitle, page.subtitle, page.descr].filter(Boolean).join(' '));
      found = !!(title && pageText.indexOf(title) >= 0) || !!(hash && String(page.infohash || '').toLowerCase().indexOf(hash) >= 0);
      if (!found && page.subtitle) {
        const cn = norm(item.cn || '');
        const sub = norm(page.subtitle);
        if (cn && sub && (sub.indexOf(cn) >= 0 || cn.indexOf(sub) >= 0)) found = true;
        if (!found) {
          try { const cmp = match.compare(item, { title: page.subtitle, infohash: page.infohash || '' }); found = cmp.same && cmp.score >= 50; } catch (e) { /* ignore */ }
        }
      }
      if (!found) found = !!(title && norm(text).indexOf(title) >= 0) || !!(hash && text.toLowerCase().indexOf(hash) >= 0);
      if (found) { matchedUrl = targetUrl; matchedTitle = String(page.subtitle || page.pageTitle || item.title || '').slice(0, 200); }
    } else if (res.status === 200) {
      const list = adapters.parseList(text, p.data.engine);
      rows = list.length;
      const hit = list.filter(function (r) {
        const d = norm(r.detailsUrl + ' ' + r.downloadUrl);
        if (hash && d.indexOf(hash) >= 0) return true;
        if (title && norm(r.title).indexOf(title) >= 0) return true;
        try {
          const cmp = match.compare(item, { title: r.title, size: r.size || '', res: r.res || '', year: r.year || 0, infohash: r.infohash || '' });
          return cmp.same && cmp.score >= 50;
        } catch (e) { return false; }
      })[0];
      found = !!hit;
      matchedTitle = hit ? String(hit.title || '').slice(0, 200) : '';
      matchedUrl = hit && hit.detailsUrl ? String(hit.detailsUrl) : '';
    }
    return { ok: true, data: {
      found: found, url: targetUrl, status: res.status, title: found ? (matchedTitle || item.title) : '', detailsUrl: matchedUrl,
      infohash: meta.hash, rows: rows, mode: isDetails ? 'details' : 'search', hr: hr,
      message: found ? '目标站列表里找到这个种子' : '目标站列表里没找到这个种子'
    } };
  }

  return { submit: submit, verify: verify, fetchSourceTorrent: fetchSourceTorrent };
}

module.exports = { makeSubmit, sameSiteUrl };
