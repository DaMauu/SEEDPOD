/* 目标站提交服务：HTTP 路由和 CLI core 共用。
   默认干跑；真提交门禁、截图门槛、阶段、幂等都在这里。 */
const { dupeDecision, dedupeSwitchOn } = require('./target-rules');
const { CreateUploadTarget } = require('./target-upload');
const { makeServiceCommon } = require('./target-service-common');
const uploadLock = require('../../infra/upload-lock');

/* 查重开关语义：其他重复一律跳过；DIY 开关开=仍可发；原盘/禁转开关开=跳过 */

/* 旧下拉值兼容：新开关没有 on 时，按旧 v 迁移一次 */

// CreateTargetSiteService: 创建目标站操作服务，负责查重、准备、上传和回查。
function CreateTargetSiteService(ctx, target) {
  const { db, one, jparse, DATA_DIR } = ctx;
  const now = () => new Date().toISOString();

  function loadQueue(id) {
    const row = one('SELECT id, data FROM queue WHERE id = ?', String(id || ''));
    return row ? { id: row.id, data: jparse(row.data) || {} } : null;
  }
  function saveQueue(it) {
    db.prepare('UPDATE queue SET data = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(it), now(), it.id);
  }
  function checkHost(item, host) {
    const want = String(host || '').toLowerCase();
    const allowed = [];
    if (item.targetSite) allowed.push(String(item.targetSite).toLowerCase());
    (Array.isArray(item.targets) ? item.targets : []).forEach(function (h) { allowed.push(String(h || '').toLowerCase()); });
    if (item.prepared && Array.isArray(item.prepared.targets)) item.prepared.targets.forEach(function (t) { if (t && t.host) allowed.push(String(t.host).toLowerCase()); });
    if (allowed.length && allowed.indexOf(want) < 0) {
      return { code: 'TARGET_MISMATCH', message: '条目目标站是 ' + allowed.join(', ') + '，跟请求的 ' + host + ' 不一致' };
    }
    return null;
  }
  function targetResults(item) {
    if (!item.targetResults || typeof item.targetResults !== 'object' || Array.isArray(item.targetResults)) item.targetResults = {};
    return item.targetResults;
  }
  function targetHosts(item) {
    const list = [];
    if (item.targetSite) list.push(String(item.targetSite).toLowerCase());
    (Array.isArray(item.targets) ? item.targets : []).forEach(function (h) { h = String(h || '').toLowerCase(); if (h && list.indexOf(h) < 0) list.push(h); });
    return list;
  }
  function allDone(item) {
    const hosts = targetHosts(item);
    if (!hosts.length) return false;
    return hosts.every(function (h) { const r = targetResults(item)[h]; return r && (r.stage === 'submitted' || r.stage === 'injected' || r.stage === 'skipped'); });
  }
  function setTargetResult(item, host, rec) {
    const r = targetResults(item);
    r[String(host).toLowerCase()] = Object.assign({ at: now() }, rec || {});
    return r;
  }
  function preparedPlan(item, host) {
    const p = item && item.prepared;
    if (!p) return null;
    const list = Array.isArray(p.targets) ? p.targets : [];
    const hit = list.filter(function (t) { return t && String(t.host).toLowerCase() === String(host).toLowerCase(); })[0];
    if (hit) return hit.target || null;
    if (p.targetHost && String(p.targetHost).toLowerCase() === String(host).toLowerCase()) return p.target || null;
    return null;
  }
  function flowMap() {
    const row = one("SELECT v FROM meta WHERE k = 'flow'");
    const flow = JSON.parse(row ? row.v : 'null') || {};
    const sets = flow.sets || {};
    const out = {};
    ['fetch', 'dedupe', 'pub'].forEach(function (k) {
      (Array.isArray(sets[k]) ? sets[k] : []).forEach(function (g) {
        (Array.isArray(g) ? g : []).forEach(function (r) {
          if (r && r.t && out[r.t] === undefined) out[r.t] = r;
        });
      });
    });
    return out;
  }
  function decodeTorrent(b) {
    const raw = String((b && b.torrentBase64) || '');
    if (!raw) return null;
    let buf;
    try { buf = Buffer.from(raw, 'base64'); } catch (e) { return { err: '种子 base64 解不开' }; }
    if (!buf.length) return { err: '种子是空文件' };
    if (buf.length > 10 * 1024 * 1024) return { err: '种子超过 10MB' };
    if (buf[0] !== 0x64) return { err: '不是种子文件（bencode 应以 d 开头）' };
    const meta = target.torrentMeta(buf);
    if (!meta.hash) return { err: '种子解析不出 infohash' };
    return { buf: buf, meta: meta };
  }
  async function torrentFor(b, item) {
    const local = decodeTorrent(b);
    if (local && local.err) return local;
    if (local) return local;
    return target.fetchSourceTorrent(item);
  }

  function preparedItem(item, host) {
    const p = item && item.prepared;
    if (!p) return item;
    /* 队列字段是事实源；标题/副标题只兜底，最终简介用最近一次 prepared */
    const out = Object.assign({}, item);
    if (!out.title && p.title) out.title = p.title;
    if (!out.cn && p.subtitle) out.cn = p.subtitle;
    /* 最终简介以 prepared 为准：里面才有图床链接、媒体块和清洗后的空行 */
    if (p.description) { out.descrBb = p.description; out.intro = p.description; }
    return out;
  }

  const { fillSourceTitle, fetchPublished, checkDupe } = makeServiceCommon({ target: target, ctx: ctx, DATA_DIR: DATA_DIR, now: now, saveQueue: saveQueue, preparedItem: preparedItem });
  const { upload } = CreateUploadTarget({ ctx: ctx, target: target, DATA_DIR: DATA_DIR, now: now, loadQueue: loadQueue, saveQueue: saveQueue, checkHost: checkHost, checkDupe: checkDupe, flowMap: flowMap, preparedItem: preparedItem, targetResults: targetResults, torrentFor: torrentFor, targetHosts: targetHosts, setTargetResult: setTargetResult, preparedPlan: preparedPlan, allDone: allDone });

  /* 源资源标题：优先用已缓存源种，没有再取一次；成功才覆盖 title */

  /* 目标站已发布但权威种子没抓下来（保存失败/超时）时，单独补抓一次 */

  /* 独立查重：初筛后先跑一次，命中就跳过，避免补齐/详情请求。 */


  async function uploadMany(body) {
    const b = body || {};
    const item = loadQueue(b.queueId);
    if (!item) return { ok: false, code: 'NOT_FOUND', message: '队列条目不存在', http: 404 };
    let hosts = Array.isArray(b.targets) ? b.targets : (typeof b.targets === 'string' ? b.targets.split(',') : []);
    hosts = hosts.map(function (h) { return String(h || '').trim().toLowerCase() }).filter(function (h, i, a) { return h && a.indexOf(h) === i; });
    if (!hosts.length) hosts = targetHosts(item.data);
    if (!hosts.length) return { ok: false, code: 'NO_TARGET', message: '没有配置目标站', http: 400 };
    const perTarget = {};
    const raw = b.targetTorrents;
    if (Array.isArray(raw)) {
      raw.forEach(function (x) { if (x && x.host) perTarget[String(x.host).toLowerCase()] = x.torrentBase64 || x.torrent || ''; });
    } else if (raw && typeof raw === 'object') {
      Object.keys(raw).forEach(function (h) { perTarget[String(h).toLowerCase()] = raw[h]; });
    }
    const perAnnounce = {};
    const rawAnn = b.targetAnnounces;
    if (Array.isArray(rawAnn)) {
      rawAnn.forEach(function (x) { if (x && x.host) perAnnounce[String(x.host).toLowerCase()] = x.announce || x.url || ''; });
    } else if (rawAnn && typeof rawAnn === 'object') {
      Object.keys(rawAnn).forEach(function (h) { perAnnounce[String(h).toLowerCase()] = rawAnn[h]; });
    }
    const dryRun = b.dryRun !== false;
    if (!dryRun && !uploadLock.acquire(item.id, db)) return { ok: false, code: 'UPLOAD_IN_PROGRESS', message: '这个条目正在提交，等这次结束', http: 409 };
    const out = [];
    try {
      for (const host of hosts) {
        const prev = targetResults(item.data)[host];
        if (prev && ['submitted', 'injected', 'skipped'].indexOf(String(prev.stage || '')) >= 0 && prev.verified !== false) {
          out.push({ host: host, ok: true, skipped: true, code: 'ALREADY_SUBMITTED', message: '这个目标站已经提交过，跳过重复上传', data: { detailsUrl: prev.detailsUrl || '', verify: prev.verify || null } });
          continue;
        }
        const one = Object.assign({}, b);
        one[uploadLock.SKIP] = true;
        if (perTarget[host]) one.torrentBase64 = perTarget[host];
        if (perAnnounce[host]) one.cleanAnnounce = perAnnounce[host];
        else if (hosts.length > 1) one.cleanAnnounce = '';
        let r;
        try { r = await upload(host, one); }
        catch (e) { r = { ok: false, code: 'UPLOAD_EXCEPTION', message: String(e && e.message || e).slice(0, 160) }; }
        out.push({ host: host, ok: !!r.ok, skipped: !!r.skipped, code: r.code || '', message: r.message || '', data: r.data || null });
      }
    } finally { if (!dryRun) uploadLock.release(item.id, db); }
    return { ok: true, data: { queueId: item.id, dryRun: dryRun, targets: out, allOk: out.every(function (x) { return x.ok || x.skipped; }) } };
  }

  async function probe(body) {
    const b = body || {};
    const hosts = Array.isArray(b.hosts) ? b.hosts.map(function (h) { return String(h || '').trim().toLowerCase() }).filter(Boolean) : [];
    const limit = Math.max(1, Math.min(50, Number(b.limit) || 20));
    const delay = Math.max(0, Math.min(10000, b.delay === undefined ? 1200 : Number(b.delay) || 0));
    const sample = { title: 'Probe Test 2026 1080p', cat: 'movie', res: '1080p', size: '20 GB', source: 'Blu-ray', codec: 'AVC', audio: '国语', team: 'Probe', anonymous: true };
    const list = target.list().filter(function (t) {
      if (hosts.length && hosts.indexOf(t.host) < 0) return false;
      return b.all ? true : t.hasCookie;
    }).slice(0, limit);
    const out = { total: list.length, checked: 0, ok: 0, missing: 0, failed: 0, noCookie: 0, sites: [] };
    for (const t of list) {
      if (!t.hasCookie) {
        out.noCookie++;
        out.sites.push({ host: t.host, engine: t.engine, status: 'no_cookie', ready: false });
        continue;
      }
      const d = await target.detectUploadForm(t.host);
      if (!d.ok) {
        out.failed++;
        out.sites.push({ host: t.host, engine: t.engine, status: 'error', code: d.code || 'DETECT_FAILED', message: d.message || '' });
      } else {
        const plan = target.plan(t.host, sample);
        const formNames = new Set((d.data.fields || []).map(function (f) { return f.name; }));
        const planFields = plan.ok ? Object.keys(plan.data.fields || {}) : [];
        const criticalNames = ['name', 'small_descr', 'descr', 'type', 'type_id', 'category', 'category_id'].filter(function (n) { return planFields.indexOf(n) >= 0; });
        const missingCritical = criticalNames.filter(function (n) { return !formNames.has(n); });
        const extraPlanFields = planFields.filter(function (n) { return !formNames.has(n); });
        const hasFileField = !!d.data.fileField;
        const status = !plan.ok ? 'plan_failed' : (!hasFileField ? 'no_file_field' : (missingCritical.length ? 'missing_fields' : 'ok'));
        if (status === 'ok') out.ok++; else out.missing++;
        const cats = (d.data.fields || []).filter(function (f) {
          return /^(type|type_id|category|category_id|cat)$/i.test(f.name) || /categor/i.test(f.name);
        }).map(function (f) {
          return { name: f.name, label: f.label || '', options: (f.options || []).slice(0, 40) };
        });
        out.sites.push({
          host: t.host, engine: t.engine, status: status, ready: !!t.ready,
          formPath: d.data.formPath || '', fileField: d.data.fileField || '',
          fileFieldCurrent: plan.ok ? (plan.data.fileField || '') : '',
          fileFieldMismatch: !!(plan.ok && d.data.fileField && plan.data.fileField && d.data.fileField !== plan.data.fileField),
          hasFileField: hasFileField, formCount: d.data.formCount || 0,
          fieldCount: (d.data.fields || []).length,
          fields: (d.data.fields || []).slice(0, 60).map(function (f) {
            return { name: f.name, type: f.type || '', label: f.label || '', template: f.template || '', options: (f.options || []).length };
          }),
          planFields: planFields, missing: missingCritical, missingCritical: missingCritical,
          extraPlanFields: extraPlanFields, categories: cats,
          SearchCategoryMapCount: (target.resolve(t.host) && target.resolve(t.host).SearchCategoryMap || []).length,
          warnings: plan.ok ? (plan.data.warnings || []) : []
        });
        out.checked++;
      }
      if (delay && out.sites.length < list.length) await new Promise(function (r) { setTimeout(r, delay); });
    }
    return { ok: true, data: out };
  }

  return { upload: upload, uploadMany: uploadMany, checkDupe: checkDupe, fillSourceTitle: fillSourceTitle, fetchPublished: fetchPublished, probe: probe, loadQueue: loadQueue, saveQueue: saveQueue, checkHost: checkHost, flowMap: flowMap };
}

module.exports = { CreateTargetSiteService, _dupeDecision: dupeDecision, _dedupeSwitchOn: dedupeSwitchOn };
