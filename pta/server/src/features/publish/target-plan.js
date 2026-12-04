/* 上传计划：字段映射、标签、BDInfo/MediaInfo、必填下拉默认值。 */
const flowConfig = require('../settings/flow-config');
const meta = require('../media/meta');
const ReleaseInfo = require('../media/release-meta');
const { typeOf } = require('../crawl/category');
const targetDefaults = require('./target-defaults');
const mediainfo = require('../media/mediainfo');
const { composeSubtitle, expand, hideContent, stripHide, infoFieldKey, descrFieldKey } = require('./target-html');

// CreatePublishPlan: 生成发布计划，决定目标站、分类、标题和字段。
function CreatePublishPlan(deps) {
  const resolve = deps.resolve;
  const ctx = deps.ctx;
  const one = deps.one;
  const cookieStore = require('../sites/credentials')(ctx.DATA_DIR);
  const presets = require('../presets/store')(ctx.DATA_DIR);
  const { NormalizeToken } = require('../../shared/text-normalize');
  /* NexusPHP 常见标签字段名兜底：只有目标上传表单里确实有这个字段才用 */
  const GENERIC_TAG_FIELDS = {
    '禁转': 'jinzhuan', '官方': 'guanfang',
    '国语': 'guoyu', '国配': 'guoyu', '粤语': 'yueyu',
    '中字': 'zhongzi', '简繁': 'zhongzi', '英字': 'ensub',
    '应求': 'yingqiu', '自购': 'bim', '原创': 'pr',
    'DIY': 'diy', 'DIY原盘': 'diy', 'MV母盘': 'mp'
  };

  function tagList(item) {
    if (!flowConfig.on(flowConfig.read(ctx), '自动勾选标签', true)) return [];
    const raw = item && item.tags;
    let list = Array.isArray(raw) ? raw : String(raw == null ? '' : raw).split(/[,，、\s]+/);
    list = list.map(function (x) { return String(x == null ? '' : x).trim(); }).filter(Boolean);
    /* 来源没有单独的 tags 字段时，只从详情页明确字段推断，不扫整页文字。
       中字/英字看副标题，国语/粤语看语言/音轨，DIY 看制作信息，原盘必须不是 Remux。 */
    const subtitle = String((item && (item.subtitle || item.cn)) || '');
    const audioText = [item && item.language, item && item.audio, item && item.title, subtitle].filter(Boolean).join(' ');
    const mediaText = [item && item.title, item && item.medium, item && item.source].filter(Boolean).join(' ');
    const negSub = /无[中英]?字|没[有]?[中英]?字|无字幕|不带字幕/i.test(subtitle);
    const add = function (label) { if (list.indexOf(label) < 0) list.push(label); };
    if (!negSub && /中字|简繁|简体|繁体|简中|繁中|中英|双语字幕/i.test(subtitle)) add('中字');
    if (!negSub && /英字|简繁英|中英|双语字幕|英语字幕/i.test(subtitle)) add('英字');
    if (/国语|国配|普通话|mandarin/i.test(audioText)) add('国语');
    if (/粤语|粤配|广东话|cantonese/i.test(audioText)) add('粤语');
    if (/\bDIY\b|DIY原盘/i.test(mediaText)) add('DIY');
    const titleMedium = ReleaseInfo.mediumOfItem(item || {});
    if (titleMedium === 'full_disc' || titleMedium === 'bluray') add('原盘');
    /* 标题里的 国配/中字 等标签也合并进来；不能因为已有推断就丢掉标题证据 */
    try { (meta.parseRelease(String((item && item.title) || '')).tags || []).forEach(add); } catch (e) { /* 忽略 */ }
    return list.filter(function (x, i, a) { return a.indexOf(x) === i; });
  }

  function vars(item) {
    const title = String(item.title || '');
    const resTitle = /\b(4320p|2160p|1080p|1080i|720p|576p|576i|480p|480i)\b/i.exec(title);
    const res = String(item.res || (resTitle ? resTitle[1] : ''));
    const size = String(item.size || '');
    const se = /(?:^|[\s._-])S(\d{1,2})[\s._-]*E(\d{1,3})(?:[\s._-]|$)/i.exec(title);
    const season = item.season !== undefined && item.season !== '' ? String(item.season) : (se ? String(Number(se[1])) : '');
    const episode = item.episode !== undefined && item.episode !== '' ? String(item.episode) : (se ? String(Number(se[2])) : '');
    return {
      season: season,
      episode: episode,
      tags: tagList(item).join(','),
      title: String(item.title || '').replace(/\s+/g, ' ').trim(),
      subtitle: composeSubtitle(item),
      description: String(item.descrBb || item.intro || [item.title, res ? res + ' 原盘' : '', item.site ? '来源 ' + item.site : ''].filter(Boolean).join('，') + '。'),
      SearchCategoryId: String(item.SearchCategoryId || ''),
      category: String(item.cat || item.SearchCategoryId || ''),
      source: String(item.medium || item.source || ''),
      codec: String(item.codec || ''),
      resolution: res,
      region: String(item.region || ''),
      language: String(item.language || ''),
      bdinfo: String(item.bdinfo || '').slice(0, 60000),
      mediainfo: String(item.mediainfo || '').slice(0, 60000),
      audio: String(item.audio || ''),
      /* NexusPHP 的 team_sel 实际是地区；源站制作组名不要直接塞进去 */
      team: String(item.region || item.team || item.group || ''),
      anonymous: (item.anonymous !== undefined ? !!item.anonymous : flowConfig.on(flowConfig.read(ctx), '默认匿名', false)) ? '1' : '0',
      anonymousYes: (item.anonymous !== undefined ? !!item.anonymous : flowConfig.on(flowConfig.read(ctx), '默认匿名', false)) ? 'yes' : '',
      typeId: String(item.typeId || ''),
      resolutionId: String(item.resolutionId || ''),
      year: String(item.year || ''),
      imdb: String(item.imdb || ''),
      shots: String((item.shots || []).length),
      bitrate: String(item.bitrate || ''),
      releaseType: String(item.releaseType || '')
    };
  }

  function plan(host, item) {
    const t = resolve(host);
    if (!t) return { ok: false, code: 'NO_TARGET_DEF', message: '这个站还没有引擎或私有站点包，提交不了', http: 400 };
    const v = vars(item);
    if (!v.SearchCategoryId) {
      /* 分类映射：全局 key（movie）→ 中文名（电影）→ 本站 401；也允许直接写站点分类 */
      let raw = String(item.cat || item.SearchCategoryName || item.category || '').trim();
      if (!raw && item.catalogId) {
        try {
          const crow = one('SELECT data FROM catalog WHERE id = ?', item.catalogId);
          const cd = crow ? (ctx.jparse ? ctx.jparse(crow.data) : JSON.parse(crow.data)) : null;
          raw = String((cd && (cd.SearchCategoryName || cd.category || cd.cat)) || '').trim();
        } catch (e) { raw = ''; }
      }
      if (!raw) {
        try { const p = meta.parseRelease(item.title); raw = String(p.SearchCategoryName || p.category || '').trim(); } catch (e) { raw = ''; }
      }
      const normKey = function (x) { return NormalizeToken(x); };
      const generic = presets.keyOf(raw);
      const keys = [raw];
      if (generic) keys.push(generic, presets.labelOf(generic));
      const catKeys = Object.keys(t.SearchCategoryMap || {});
      let mapped = null;
      for (const k of keys) {
        if (!k) continue;
        if (t.SearchCategoryMap[k] != null) { mapped = t.SearchCategoryMap[k]; break; }
        const hit = catKeys.filter(function (x) { return normKey(x) === normKey(k); })[0];
        if (hit && t.SearchCategoryMap[hit] != null) { mapped = t.SearchCategoryMap[hit]; break; }
        const nk = normKey(k);
        const fuzzy = catKeys.filter(function (x) { const nx = normKey(x); return nx.length >= 2 && (nx.indexOf(nk) >= 0 || nk.indexOf(nx) >= 0); })[0];
        if (fuzzy && t.SearchCategoryMap[fuzzy] != null) { mapped = t.SearchCategoryMap[fuzzy]; break; }
      }
      /* 数字源分类不能直通目标站：必须经过目标站 SearchCategoryMap/类型映射，否则会把源站 413 当目标站 413 */
      if (mapped != null) v.SearchCategoryId = String(mapped);
    }
    let categoryUnsupported = '';
    const typeOpts = t.form && t.form.selects && t.form.selects.type;
    if (v.SearchCategoryId && Array.isArray(typeOpts) && typeOpts.length
      && !typeOpts.some(function (o) { return String(o.value) === String(v.SearchCategoryId); })) {
      categoryUnsupported = v.SearchCategoryId;
      v.SearchCategoryId = '';
    }
    const fields = {};
    Object.keys(t.upload.fields || {}).forEach(function (k) {
      const val = expand(t.upload.fields[k], v);
      if (val !== '') fields[k] = val;
    });
    const tags = tagList(item);
    const tagFields = [];
    const tagMap = t.tagMap || {};
    tags.forEach(function (label) {
      const raw = tagMap[label];
      const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
      let field = String(obj ? (obj.field || '') : (raw || ''));
      /* 站点没配 tagMap 时，按 NexusPHP 常见字段名兜底；字段不存在就不提交 */
      if (!field && t.engine === 'nexusphp') {
        const fallback = GENERIC_TAG_FIELDS[label];
        if (fallback && t.upload.fields && t.upload.fields[fallback] !== undefined) field = fallback;
      }
      if (!/^[a-z][a-z0-9_\[\]]{0,60}$/i.test(field)) return;
      const value = String(obj ? (obj.value == null ? '' : obj.value) : (t.tagValue || 'yes'));
      if (!value) return;
      if (fields[field] === undefined) fields[field] = value;
      else if (Array.isArray(fields[field])) { if (fields[field].indexOf(value) < 0) fields[field].push(value); }
      else if (fields[field] !== value) fields[field] = [fields[field], value];
      if (tagFields.indexOf(field) < 0) tagFields.push(field);
    });
    const warnings = [];
    const notes = [];
    if (categoryUnsupported) warnings.push('目标站上传表单没有这个分类（' + categoryUnsupported + '），先补映射或换站');
    /* 源站单独的 BDInfo/MediaInfo 框，或简介里的 [hide=bdinfo]/[hide=mediainfo]：
       目标站有专用字段就填字段，并把简介里的重复块去掉。 */
    const bdKey = infoFieldKey(t.upload.fields, 'bdinfo');
    const miKey = infoFieldKey(t.upload.fields, 'mediainfo');
    const descrKey = descrFieldKey(t.upload.fields);
    const ex = mediainfo.extractFromBbcode(item.descrBb || item.intro || '');
    let srcBd = String(item.bdinfo || '').trim();
    if (mediainfo.isWeakMedia(srcBd)) srcBd = (ex.bdinfo && ex.bdinfo.raw) || hideContent(item.descrBb || item.intro, 'bdinfo') || '';
    let srcMi = String(item.mediainfo || '').trim();
    if (mediainfo.isWeakMedia(srcMi)) srcMi = (ex.mediainfo && ex.mediainfo.raw) || hideContent(item.descrBb || item.intro, 'mediainfo') || '';
    let descrLive = descrKey ? String(fields[descrKey] || '') : '';
    if (bdKey && srcBd) {
      fields[bdKey] = srcBd;
      if (descrLive) { descrLive = stripHide(descrLive, 'bdinfo'); fields[descrKey] = descrLive; }
    }
    if (miKey && srcMi) {
      fields[miKey] = srcMi;
      if (descrLive) { descrLive = stripHide(descrLive, 'mediainfo'); fields[descrKey] = descrLive; }
    }
    /* 目标站没有专用字段：把源站单独的 BDInfo/MediaInfo 补成 hide 块，别丢信息。
       简介里已经有 DISC INFO/General 时不再追加，避免同一段技术信息出现两次。 */
    if (descrKey && descrLive) {
      const hasBd = /\[hide=bdinfo\]|DISC INFO|Disc Title:|BDInfo:/i.test(descrLive);
      const hasMi = /\[hide=mediainfo\]|\bMediaInfo\b/i.test(descrLive);
      if (!bdKey && srcBd && !hasBd) {
        descrLive = (descrLive.trim() + '\n\n[hide=bdinfo]\n' + srcBd + '\n[/hide]').slice(0, 60000);
        fields[descrKey] = descrLive;
      }
      if (!miKey && srcMi && !hasMi) {
        descrLive = (descrLive.trim() + '\n\n[hide=mediainfo]\n' + srcMi + '\n[/hide]').slice(0, 60000);
        fields[descrKey] = descrLive;
      }
    }
    /* 制作组：只认数字 id 或站点映射，组名直接塞下拉会填错 */
    const teamRaw = String(v.team || '').trim();
    const teamMap = (t.valueMaps && t.valueMaps.team) || {};
    let teamUnmapped = '';
    if (teamRaw) {
      if (/^\d+$/.test(teamRaw)) fields.team_sel = teamRaw;
      else if (teamMap[teamRaw] != null) fields.team_sel = String(teamMap[teamRaw]);
      else { delete fields.team_sel; teamUnmapped = teamRaw; }
    }
    if (!v.SearchCategoryId) warnings.push('目标站分类没映射，请到「站点映射」补上');
    /* 必填下拉没映射时：先按源地区/媒介对选项，再退站点默认值，避免“你必须选择地区” */
    const REQUIRED = ['type', 'source_sel', 'team_sel', 'standard_sel', 'codec_sel', 'audiocodec_sel', 'medium_sel'];
    const defaults = (t.form && t.form.defaults) || {};
    const selects = (t.form && t.form.selects) || {};
    /* Unit3D 的数字分辨率下拉：源没有 resolutionId 时按分辨率文本匹配选项标签 */
    Object.keys(t.upload.fields || {}).forEach(function (k) {
      if (fields[k] !== undefined) return;
      if (String(t.upload.fields[k] || '').indexOf('{resolutionId}') < 0 || !v.resolution) return;
      const opts = selects[k] || [];
      const want = String(v.resolution).trim().toLowerCase();
      const hit = opts.filter(function (o) { return String(o.label || '').trim().toLowerCase().indexOf(want) === 0; })[0];
      if (hit) { fields[k] = String(hit.value); notes.push(k); }
    });
    REQUIRED.forEach(function (k) {
      if (k === 'type' && categoryUnsupported) { delete fields.type; return; }
      const opts = selects[k];
      const current = fields[k];
      const valid = current !== undefined && (!Array.isArray(opts) || !opts.length
        || opts.some(function (o) { return String(o.value) === String(current); }));
      if (valid) return;
      let auto = '';
      if (Array.isArray(opts) && opts.length) auto = targetDefaults.betterDefault(opts, item);
      /* 音乐/电子书/软件/游戏没有视频媒介默认值：格式不明时选 Other，不能落回 UltraHD */
      const catType = typeOf(item.SearchCategoryName || item.cat || item.category || '');
      const video = !catType || ['电影', '剧集', '动漫', '综艺', '纪录片', '体育', '舞台演出', 'MV', '演唱会', '短剧'].indexOf(catType) >= 0;
      if (!auto && !video && (k === 'source_sel' || k === 'team_sel') && Array.isArray(opts) && opts.length) {
        const other = opts.filter(function (o) { return /^(?:other|其它|其他)$/i.test(String(o && o.label || '').trim()); })[0];
        if (other) auto = String(other.value);
      }
      if (auto) {
        fields[k] = auto;
        notes.push(k);
        return;
      }
      if (defaults[k] != null && defaults[k] !== '') {
        fields[k] = String(defaults[k]);
        notes.push(k);
        return;
      }
      delete fields[k];
    });
    if (teamUnmapped && fields.team_sel === undefined) {
      warnings.push('制作组「' + teamUnmapped + '」没映射到目标站，发布前需要手选');
    }
    /* 下拉值必须在站点选项里；不在就按标签纠正，纠不了留空 */
    Object.keys(fields).forEach(function (k) {
      const opts = selects[k];
      if (!Array.isArray(opts) || !opts.length) return;
      const vals = opts.map(function (o) { return String(o.value); });
      if (vals.indexOf(String(fields[k])) >= 0) return;
      const byLabel = opts.filter(function (o) { return String(o.label || '') === String(fields[k]); })[0];
      if (byLabel) { fields[k] = String(byLabel.value); return; }
      notes.push(k);
      delete fields[k];
    });
    /* 给预览用的可读标签：把数字 id 翻回站点选项文字，不额外请求站点 */
    const labels = {};
    const reverse = function (map, val) {
      return Object.keys(map || {}).filter(function (k) { return String(map[k]) === String(val); })[0] || '';
    };
    ['type', 'cat', 'category', 'source_sel', 'team_sel', 'medium_sel', 'standard_sel', 'codec_sel', 'audiocodec_sel'].forEach(function (k) {
      if (fields[k] === undefined) return;
      const opts = selects[k];
      if (Array.isArray(opts)) {
        const hit = opts.filter(function (o) { return String(o.value) === String(fields[k]); })[0];
        if (hit && hit.label) { labels[k] = String(hit.label); return; }
      }
      if (k === 'type' || k === 'cat' || k === 'category') {
        const key = reverse(t.SearchCategoryMap, fields[k]);
        labels[k] = key ? (presets.labelOf(key) || key) : '';
      } else if (k === 'team_sel') labels[k] = reverse((t.valueMaps && t.valueMaps.team) || {}, fields[k]);
    });
    const uv = Object.assign({}, v, { title: encodeURIComponent(v.title) });
    const hasCookie = cookieStore.has(t.host);
    const fieldCount = Object.keys(fields).length;
    if (!hasCookie) warnings.push('目标站没有 cookie');
    if (!t.upload.path) warnings.push('目标站没有上传地址');
    if (!fieldCount) warnings.push('目标站上传字段为空');
    if (!t.verify.path) warnings.push('目标站没有回查地址');
    return { ok: true, data: {
      host: t.host, engine: t.engine, url: t.base + t.upload.path, method: 'POST',
      formPath: t.upload.formPath || t.upload.path,
      fileField: t.upload.fileField, fields: fields,
      tags: tags, tagFields: tagFields, labels: labels,
      autoActions: (function () {
        const f = flowConfig.read(ctx);
        return [
          flowConfig.on(f, '上传前清洗 tracker', true)
            ? '上传前把 tracker 换成目标站通用 announce（源站 tracker 不保留）'
            : '不清洗 tracker：按源种直传，目标站可能拒',
          flowConfig.on(f, '发布后抓权威种子', true)
            ? '发布后自动抓目标站权威种子落盘'
            : '发布后不抓权威种子',
          flowConfig.on(f, '辅种跳过校验', true)
            ? '辅种时 qB skip_checking，复用源种保存路径'
            : '辅种时会完整校验'
        ];
      })(),
      anonymous: !!item.anonymous,
      verifyUrl: t.base + expand(t.verify.path || '', uv),
      hasCookie: hasCookie, ready: !!(hasCookie && t.upload.path && fieldCount),
      warnings: warnings, notes: notes
    } };
  }

  return { plan: plan };
}

module.exports = { CreatePublishPlan };
