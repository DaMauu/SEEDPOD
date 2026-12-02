/* qBittorrent 适配：探测、登录（4.x SID / 5.x QBT_SID_端口）、分类读取。从旧服务搬过来复用。 */
const secretbox = require('../../infra/secretbox');
const crypto = require('crypto');
const path = require('path');
const env = require('../../infra/env');
function passOf(v, ring) {
  const s = String(v || '');
  if (!s) return '';
  if (/^v[12]:/.test(s)) {
    try { return secretbox.decrypt(s, ring); } catch (e) { return ''; }
  }
  /* 兼容旧明文；下一次保存会换成 v2 密文 */
  return s;
}

function makeQb(DATA_DIR) {
const KEYRING = secretbox.loadKey(DATA_DIR);
const DL_TIMEOUT = Math.max(100, Math.min(60000, Number(env.read('DOWNLOADER_TIMEOUT_MS', 'PTA_DL_TIMEOUT_MS') || 8000)));

function publicDl(d) {
  return { id: d.id, name: d.name || '', url: d.url, user: d.user || '', hasPass: !!d.pass, disableAuth: !!d.disableAuth,
    lastProbe: d.lastProbe || null };
}
function normDlUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  /* 只填 host:port 也认，统一补成 http:// */
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'http://' + s;
  s = s.replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/@]+/i.test(s)) return null;
  if (/\s/.test(s) || s.indexOf('@') >= 0) return null;
  return s;
}
function sanitizeDl(body, prev) {
  const out = Object.assign({}, prev || {});
  if (body.name !== undefined) {
    const n = String(body.name).trim();
    if (n.length > 60) return { err: { code: 'BAD_REQUEST', message: 'name 最多 60 字' } };
    out.name = n;
  }
  if (body.url !== undefined) {
    const u = normDlUrl(body.url);
    if (!u) return { err: { code: 'BAD_URL', message: '地址必须是 http/https 开头' } };
    out.url = u;
  }
  if (body.user !== undefined) out.user = String(body.user).slice(0, 100);
  if (body.pass !== undefined) {
    /* 密码只存密文，和站点 cookie 用同一套 AES-256-GCM；空串表示清掉 */
    out.pass = body.pass ? secretbox.encrypt(String(body.pass).slice(0, 200), KEYRING.key) : '';
  }
  if (body.disableAuth !== undefined) out.disableAuth = !!body.disableAuth;
  return { dl: out };
}

/* 老数据里可能是明文密码，读到明文就原样用，下次保存自然换成密文 */
function dlPass(d) { return passOf(d && d.pass, KEYRING); }

async function probeDownloader(d, opts) {
  const o = opts || {};
  const limit = Math.max(100, Math.min(60000, Number(o.timeoutMs) || DL_TIMEOUT));
  const baseSignal = o.signal ? (typeof AbortSignal.any === 'function' ? AbortSignal.any([o.signal, AbortSignal.timeout(limit)]) : AbortSignal.timeout(limit)) : AbortSignal.timeout(limit);
  const steps = [];
  const base = d.url;
  const cookie = { value: '' };
  function ms(t0) { return Date.now() - t0; }
  async function hit(path, opts) {
    const t0 = Date.now();
    const h = Object.assign({}, (opts && opts.headers) || {});
    if (cookie.value) h.cookie = cookie.value;
    const res = await fetch(base + path, Object.assign({}, opts || {}, {
      headers: h, redirect: 'manual', signal: baseSignal
    }));
    return { res: res, ms: ms(t0) };
  }
  try {
    let r = await hit('/api/v2/app/version');
    steps.push({ step: 'version', status: r.res.status, ms: r.ms });
    if ((r.res.status === 401 || r.res.status === 403) && (d.user || d.pass)) {
      const t0 = Date.now();
      const login = await fetch(base + '/api/v2/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', referer: base, origin: base },
        body: 'username=' + encodeURIComponent(d.user || '') + '&password=' + encodeURIComponent(dlPass(d)),
        redirect: 'manual', signal: baseSignal
      });
      const setCookie = login.headers.get('set-cookie') || '';
      /* qBittorrent 4.x 用 SID，5.x 改成 QBT_SID_<端口>，而且 5.x 成功时返回 204 无正文 */
      const m = /((?:QBT_)?SID[^=;\s]*)=([^;]+)/i.exec(setCookie);
      if (m) cookie.value = m[1] + '=' + m[2];
      const text = await login.text().catch(function () { return ''; });
      const okLogin = !!m && (login.status === 200 || login.status === 204 || login.status === 303) && !/fails/i.test(text);
      steps.push({ step: 'login', status: login.status, ms: ms(t0), ok: okLogin });
      r = await hit('/api/v2/app/version');
      steps.push({ step: 'version', status: r.res.status, ms: r.ms });
    }
    const version = (await r.res.text().catch(function () { return ''; })).trim().slice(0, 40);
    const pass = r.res.status === 200 && !!version;
    /* 顺手问一下磁盘余量：qBittorrent 在 sync/maindata 的 server_state 里给 */
    let freeSpace = 0, savePath = '', totalSpace = 0;
    if (pass) {
      try {
        const t1 = Date.now();
        const main = await hit('/api/v2/sync/maindata');
        const data = await main.res.json().catch(function () { return null; });
        const st = (data && data.server_state) || {};
        freeSpace = Number(st.free_space_on_disk) || 0;
        savePath = String(st.save_path || '');
        steps.push({ step: 'space', status: main.res.status, ms: ms(t1), ok: freeSpace > 0 });
      } catch (e) {
        steps.push({ step: 'space', status: 0, ms: 0, error: '拿不到磁盘余量：' + String(e && e.message || e).slice(0, 80) });
      }
      /* qB 只给剩余空间，不给总量；远端下载器更没法知道它的盘有多大。
         所以只回 qB 上报的真实剩余，总量留空，页面不画百分比进度条，也不拿本机盘去顶。 */
    }
    return { pass: pass, version: pass ? version : '', freeSpace: freeSpace, totalSpace: totalSpace, savePath: savePath, steps: steps };
  } catch (e) {
    steps.push({ step: 'connect', status: 0, ms: 0, error: e && (e.name === 'TimeoutError' || e.name === 'AbortError') ? '连接超时' : String(e && e.message || e).slice(0, 160) });
    return { pass: false, version: '', freeSpace: 0, totalSpace: 0, steps: steps };
  }
}

async function qbLoginCookie(d) {
  try {
    const res = await fetch(d.url + '/api/v2/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', referer: d.url, origin: d.url },
      body: 'username=' + encodeURIComponent(d.user || '') + '&password=' + encodeURIComponent(dlPass(d)),
      redirect: 'manual', signal: AbortSignal.timeout(DL_TIMEOUT)
    });
    const sc = res.headers.get('set-cookie') || '';
    const m = /((?:QBT_)?SID[^=;\s]*)=([^;]+)/i.exec(sc);
    const txt = await res.text().catch(function () { return ''; });
    if (/fails/i.test(txt)) return '';
    /* 4.x 回 200 "Ok."，5.x 回 204 且正文为空，认 cookie 更稳 */
    return m && (res.status === 200 || res.status === 204 || res.status === 303) ? m[1] + '=' + m[2] : '';
  } catch (e) {
    return '';
  }
}
async function qbGet(d, path, cookie) {
  const opt = { redirect: 'manual', signal: AbortSignal.timeout(DL_TIMEOUT), headers: cookie ? { cookie: cookie } : {} };
  let res = await fetch(d.url + path, opt);
  let ck = cookie;
  if (res.status === 401 || res.status === 403) {
    const got = await qbLoginCookie(d);
    if (got) {
      ck = got;
      res = await fetch(d.url + path, { redirect: 'manual', signal: AbortSignal.timeout(DL_TIMEOUT), headers: { cookie: ck } });
    }
  }
  return { res: res, cookie: ck };
}

/* 分类只认下载器里真实存在的那些，数量按种子归到分类上 */
async function qbCategories(d) {
  try {
    const c = await qbGet(d, '/api/v2/torrents/categories', '');
    if (c.res.status !== 200) {
      return { pass: false, error: c.res.status === 403 ? 'qB 拒绝访问（IP 可能没在白名单或账号不对）' : 'qB 返回 ' + c.res.status };
    }
    const obj = await c.res.json().catch(function () { return null; });
    const counts = {};
    const info = await qbGet(d, '/api/v2/torrents/info', c.cookie);
    if (info.res.status === 200) {
      const list = await info.res.json().catch(function () { return []; });
      (Array.isArray(list) ? list : []).forEach(function (t) {
        const k = String((t && t.category) || '');
        counts[k] = (counts[k] || 0) + 1;
      });
    }
    const cats = Object.keys(obj || {}).map(function (k) {
      const v = obj[k] || {};
      return { name: String(v.name || k).slice(0, 60), savePath: String(v.savePath || '').slice(0, 200), count: counts[k] || 0 };
    });
    return { pass: true, cats: cats };
  } catch (e) {
    return { pass: false, error: e && e.name === 'TimeoutError' ? '连接超时' : String(e && e.message || e).slice(0, 160) };
  }
}

/* 解析 .torrent 的 info.name 与 infohash（SHA-1 of info dict）。 */
function parseTorrent(buf) {
  let infoStart = -1, infoEnd = -1;
  function parseAt(i) {
    const c = String.fromCharCode(buf[i]);
    if (c === 'i') {
      const e = buf.indexOf(0x65, i);
      if (e < 0) throw new Error('bad bencode');
      return { v: Number(buf.slice(i + 1, e).toString()), end: e + 1 };
    }
    if (c === 'l') {
      let p = i + 1; const a = [];
      while (buf[p] !== 0x65) {
        const r = parseAt(p);
        if (r.end <= p) throw new Error('bad bencode');
        a.push(r.v); p = r.end;
      }
      return { v: a, end: p + 1 };
    }
    if (c === 'd') {
      let p = i + 1; const o = {};
      while (buf[p] !== 0x65) {
        const kr = parseAt(p); const vr = parseAt(kr.end);
        if (vr.end <= p) throw new Error('bad bencode');
        if (kr.v === 'info') { infoStart = kr.end; infoEnd = vr.end; }
        o[kr.v] = vr.v; p = vr.end;
      }
      return { v: o, end: p + 1 };
    }
    const colon = buf.indexOf(0x3a, i);
    if (colon < 0) throw new Error('bad bencode');
    const len = Number(buf.slice(i, colon).toString());
    if (!Number.isFinite(len) || len < 0) throw new Error('bad bencode');
    const end = colon + 1 + len;
    if (end > buf.length || end <= i) throw new Error('bad bencode');
    return { v: buf.slice(colon + 1, end).toString('utf8'), end: end };
  }
  try {
    const top = parseAt(0);
    const info = (top.v && top.v.info) || {};
    const hash = infoStart >= 0 ? crypto.createHash('sha1').update(buf.slice(infoStart, infoEnd)).digest('hex') : '';
    return { name: info.name ? String(info.name) : '', hash: hash, size: Number(info.length) || 0 };
  } catch (e) {
    return { name: '', hash: '', size: 0 };
  }
}

/* 在 qB 里找刚加的种子：先按 infohash，找不到再按名字。 */
async function findTorrent(d, hash, name) {
  try {
    if (hash) {
      const r = await qbGet(d, '/api/v2/torrents/info?hashes=' + encodeURIComponent(hash), '');
      if (r.res.status === 200) {
        const list = await r.res.json().catch(function () { return []; });
        const t = Array.isArray(list) ? list[0] : null;
        if (t) return { found: true, hash: t.hash || hash, name: t.name || name || '', state: t.state || '', progress: Number(t.progress) || 0, savePath: String(t.save_path || ''), contentPath: String(t.content_path || ''), category: String(t.category || ''), dlspeed: Number(t.dlspeed) || 0, upspeed: Number(t.upspeed) || 0, numSeeds: Number(t.num_seeds) || 0, numLeechs: Number(t.num_leechs) || 0, numComplete: Number(t.num_complete) || 0, numIncomplete: Number(t.num_incomplete) || 0, eta: Number(t.eta) || 0, tracker: String(t.tracker || ''), amountLeft: Number(t.amount_left) || 0, size: Number(t.size) || 0, uploaded: Number(t.uploaded) || 0, downloaded: Number(t.downloaded) || 0, ratio: Number(t.ratio) || 0, seedingTime: Number(t.seeding_time) || 0, timeActive: Number(t.time_active) || 0 };
      }
    }
    const all = await qbGet(d, '/api/v2/torrents/info', '');
    if (all.res.status === 200) {
      const list = await all.res.json().catch(function () { return []; });
      const t = (Array.isArray(list) ? list : []).filter(function (x) { return (hash && x.hash === hash) || (name && x.name === name); })[0];
      if (t) return { found: true, hash: t.hash || hash || '', name: t.name || name || '', state: t.state || '', progress: Number(t.progress) || 0, savePath: String(t.save_path || ''), contentPath: String(t.content_path || ''), category: String(t.category || ''), dlspeed: Number(t.dlspeed) || 0, upspeed: Number(t.upspeed) || 0, numSeeds: Number(t.num_seeds) || 0, numLeechs: Number(t.num_leechs) || 0, numComplete: Number(t.num_complete) || 0, numIncomplete: Number(t.num_incomplete) || 0, eta: Number(t.eta) || 0, tracker: String(t.tracker || ''), amountLeft: Number(t.amount_left) || 0, size: Number(t.size) || 0, uploaded: Number(t.uploaded) || 0, downloaded: Number(t.downloaded) || 0, ratio: Number(t.ratio) || 0, seedingTime: Number(t.seeding_time) || 0, timeActive: Number(t.time_active) || 0 };
    }
    return { found: false };
  } catch (e) {
    return { found: false, error: String(e && e.message || e).slice(0, 120) };
  }
}

/* 把 .torrent 加进 qB。cookie 失效会重登一次；成功返回 Ok. */
async function addTorrent(d, buf, opts) {
  const o = opts || {};
  if (!d || !d.url) return { ok: false, error: 'NO_DOWNLOADER', message: '没有可用的下载器' };
  if (!buf || !buf.length) return { ok: false, error: 'EMPTY_TORRENT', message: '种子是空文件' };
  const base = d.url;
  function form() {
    const f = new FormData();
    f.append('torrents', new Blob([buf], { type: 'application/x-bittorrent' }), String(o.filename || 'upload.torrent'));
    if (o.savePath) f.append('savepath', String(o.savePath));
    if (o.category) f.append('category', String(o.category));
    if (o.tags) f.append('tags', String(o.tags));
    f.append('paused', o.paused ? 'true' : 'false');
    if (o.skipChecking) f.append('skip_checking', 'true');
    f.append('autoTMM', o.autoTMM ? 'true' : 'false');
    return f;
  }
  async function post(cookie) {
    const headers = { referer: base, origin: base };
    if (cookie) headers.cookie = cookie;
    const res = await fetch(base + '/api/v2/torrents/add', {
      method: 'POST', headers: headers, body: form(), redirect: 'manual', signal: AbortSignal.timeout(20000)
    });
    const text = (await res.text().catch(function () { return ''; })).trim();
    return { res: res, text: text };
  }
  try {
    let cookie = await qbLoginCookie(d);
    let r = await post(cookie);
    if ((r.res.status === 401 || r.res.status === 403) && cookie) {
      cookie = await qbLoginCookie(d);
      if (cookie) r = await post(cookie);
    }
    const okAdd = r.res.status === 200 && /^ok\.?$/i.test(r.text);
    if (!okAdd) return { ok: false, error: 'QB_ADD_FAILED', status: r.res.status, message: r.text.slice(0, 200) || ('HTTP ' + r.res.status) };
    return { ok: true, status: r.res.status, message: 'Ok.', authed: !!cookie };
  } catch (e) {
    const cause = e && e.cause && e.cause.message ? '（' + String(e.cause.message).slice(0, 80) + '）' : '';
    return { ok: false, error: e && e.name === 'TimeoutError' ? 'TIMEOUT' : 'QB_ADD_FAILED', message: (e && e.name === 'TimeoutError' ? '连接 qB 超时' : String(e && e.message || e).slice(0, 160)) + cause };
  }
}

async function qbPostForm(d, path, body) {
  const base = d.url;
  async function post(ck) {
    const headers = { 'content-type': 'application/x-www-form-urlencoded', referer: base, origin: base };
    if (ck) headers.cookie = ck;
    return fetch(base + path, { method: 'POST', headers: headers, body: body.toString(), redirect: 'manual', signal: AbortSignal.timeout(DL_TIMEOUT) });
  }
  let ck = await qbLoginCookie(d);
  let res = await post(ck);
  if ((res.status === 401 || res.status === 403) && ck) {
    ck = await qbLoginCookie(d);
    if (ck) res = await post(ck);
  }
  return { res: res, cookie: ck };
}

async function addTrackers(d, hash, urls) {
  if (!d || !d.url) return { ok: false, error: 'NO_DOWNLOADER', message: '没有可用的下载器' };
  const h = String(hash || '').trim().toLowerCase();
  if (!/^[a-f0-9]{40}$/i.test(h)) return { ok: false, error: 'BAD_HASH', message: 'infohash 不合法' };
  const list = (Array.isArray(urls) ? urls : String(urls || '').split('\n'))
    .map(function (x) { return String(x || '').trim(); })
    .filter(function (x) { return /^https?:\/\//i.test(x); })
    .filter(function (x, i, a) { return a.indexOf(x) === i; })
    .slice(0, 50);
  if (!list.length) return { ok: false, error: 'NO_TRACKERS', message: '没有可追加的 tracker' };
  const body = new URLSearchParams();
  body.set('hash', h);
  body.set('urls', list.join('\n'));
  try {
    const r = await qbPostForm(d, '/api/v2/torrents/addTrackers', body);
    if (r.res.status !== 200 && r.res.status !== 204) {
      const txt = await r.res.text().catch(function () { return ''; });
      return { ok: false, error: 'QB_TRACKER_FAILED', status: r.res.status, message: (txt || ('HTTP ' + r.res.status)).slice(0, 160) };
    }
    return { ok: true, count: list.length, status: r.res.status };
  } catch (e) {
    return { ok: false, error: e && e.name === 'TimeoutError' ? 'TIMEOUT' : 'QB_TRACKER_FAILED', message: e && e.name === 'TimeoutError' ? '连接 qB 超时' : String(e && e.message || e).slice(0, 160) };
  }
}

async function resumeTorrent(d, hash) {
  if (!d || !d.url) return { ok: false, error: 'NO_DOWNLOADER', message: '没有可用的下载器' };
  const h = String(hash || '').trim().toLowerCase();
  if (!/^[a-f0-9]{40}$/i.test(h)) return { ok: false, error: 'BAD_HASH', message: 'infohash 不合法' };
  const body = new URLSearchParams();
  body.set('hashes', h);
  try {
    let r = await qbPostForm(d, '/api/v2/torrents/start', body);
    if (r.res.status === 404) r = await qbPostForm(d, '/api/v2/torrents/resume', body);
    if (r.res.status !== 200 && r.res.status !== 204) return { ok: false, error: 'QB_RESUME_FAILED', status: r.res.status, message: 'qB 返回 ' + r.res.status };
    return { ok: true, status: r.res.status };
  } catch (e) {
    return { ok: false, error: 'QB_RESUME_FAILED', message: String(e && e.message || e).slice(0, 160) };
  }
}

async function stopTorrent(d, hash) {
  if (!d || !d.url) return { ok: false, error: 'NO_DOWNLOADER', message: '没有可用的下载器' };
  const h = String(hash || '').trim().toLowerCase();
  if (!/^[a-f0-9]{40}$/i.test(h)) return { ok: false, error: 'BAD_HASH', message: 'infohash 不合法' };
  const body = new URLSearchParams();
  body.set('hashes', h);
  try {
    let r = await qbPostForm(d, '/api/v2/torrents/stop', body);
    if (r.res.status === 404) r = await qbPostForm(d, '/api/v2/torrents/pause', body);
    if (r.res.status !== 200 && r.res.status !== 204) return { ok: false, error: 'QB_STOP_FAILED', status: r.res.status, message: 'qB 返回 ' + r.res.status };
    return { ok: true, status: r.res.status };
  } catch (e) {
    return { ok: false, error: 'QB_STOP_FAILED', message: String(e && e.message || e).slice(0, 160) };
  }
}

async function removeTorrent(d, hash, opts) {
  if (!d || !d.url) return { ok: false, error: 'NO_DOWNLOADER', message: '没有可用的下载器' };
  const h = String(hash || '').trim().toLowerCase();
  if (!/^[a-f0-9]{40}$/i.test(h)) return { ok: false, error: 'BAD_HASH', message: 'infohash 不合法' };
  const o = opts || {};
  const body = new URLSearchParams();
  body.set('hashes', h);
  body.set('deleteFiles', o.deleteFiles ? 'true' : 'false');
  try {
    const r = await qbPostForm(d, '/api/v2/torrents/delete', body);
    if (r.res.status !== 200 && r.res.status !== 204) return { ok: false, error: 'QB_DELETE_FAILED', status: r.res.status, message: 'qB 返回 ' + r.res.status };
    return { ok: true, status: r.res.status, deleteFiles: !!o.deleteFiles };
  } catch (e) {
    return { ok: false, error: 'QB_DELETE_FAILED', message: String(e && e.message || e).slice(0, 160) };
  }
}

async function listTorrents(d, filter) {
  if (!d || !d.url) return { ok: false, error: 'NO_DOWNLOADER', message: '没有可用的下载器' };
  const f = String(filter || 'all');
  try {
    const r = await qbGet(d, '/api/v2/torrents/info?filter=' + encodeURIComponent(f), '');
    if (r.res.status !== 200) return { ok: false, error: 'QB_LIST_FAILED', status: r.res.status, message: 'qB 返回 ' + r.res.status };
    const list = await r.res.json().catch(function () { return []; });
    return { ok: true, torrents: (Array.isArray(list) ? list : []).map(function (t) {
      return { hash: String(t.hash || '').toLowerCase(), name: String(t.name || ''), size: Number(t.size) || 0,
        progress: Number(t.progress) || 0, state: String(t.state || ''), savePath: String(t.save_path || ''),
        category: String(t.category || ''), dlspeed: Number(t.dlspeed) || 0, upspeed: Number(t.upspeed) || 0,
        numSeeds: Number(t.num_seeds) || 0, numLeechs: Number(t.num_leechs) || 0, addedOn: Number(t.added_on) || 0 };
    }) };
  } catch (e) {
    return { ok: false, error: e && e.name === 'TimeoutError' ? 'TIMEOUT' : 'QB_LIST_FAILED', message: String(e && e.message || e).slice(0, 160) };
  }
}

async function trackerStatus(d, hash) {
  if (!d || !d.url) return { ok: false, error: 'NO_DOWNLOADER', message: '没有可用的下载器' };
  const h = String(hash || '').trim().toLowerCase();
  if (!/^[a-f0-9]{40}$/i.test(h)) return { ok: false, error: 'BAD_HASH', message: 'infohash 不合法' };
  try {
    const r = await qbGet(d, '/api/v2/torrents/trackers?hash=' + encodeURIComponent(h), '');
    if (r.res.status !== 200) return { ok: false, error: 'QB_TRACKERS_FAILED', status: r.res.status, message: 'qB 返回 ' + r.res.status };
    const list = await r.res.json().catch(function () { return []; });
    const trackers = (Array.isArray(list) ? list : []).map(function (x) {
      return {
        url: String(x.url || ''), status: Number(x.status) || 0, msg: String(x.msg || ''),
        tier: Number(x.tier) || 0, numPeers: Number(x.num_peers) || 0,
        numSeeds: Number(x.num_seeds) || 0, numLeeches: Number(x.num_leeches) || 0,
        working: Number(x.status) === 2
      };
    });
    return { ok: true, trackers: trackers };
  } catch (e) {
    return { ok: false, error: e && e.name === 'TimeoutError' ? 'TIMEOUT' : 'QB_TRACKERS_FAILED', message: e && e.name === 'TimeoutError' ? '连接 qB 超时' : String(e && e.message || e).slice(0, 160) };
  }
}

return { probeDownloader, qbCategories, addTorrent, addTrackers, resumeTorrent, stopTorrent, removeTorrent, listTorrents, trackerStatus, parseTorrent, findTorrent, dlPass, publicDl, normDlUrl, sanitizeDl };
}
module.exports = { makeQb, _dlPass: function (d, dir) { return passOf(d && d.pass, secretbox.loadKey(dir)); } };
