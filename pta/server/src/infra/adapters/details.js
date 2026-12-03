/* 详情页解析：纯函数，不发请求。把 NexusPHP / UNIT3D 常见详情页里的
   大小、分类、媒介、标签、副标题、infohash、简介、海报地址抠出来。
   站点版式差异大，所以先按「rowhead → 下一个 td」的表格结构找，
   找不到再退回全文正则；认不出就留空，绝不猜。 */
const sizeLib = require('./size');
const { NormalizeText } = require('../../shared/text-normalize');
const rowTags = require('./row-tags');

function decode(s) {
  return String(s == null ? '' : s)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(Number(d)); });
}
function text(s) { return decode(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(); }
function preText(s) {
  return decode(String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
/* Unit3D 把原始 BBCode 塞进“复制”按钮的 atob('...')，直接解出来最准 */
function unit3dBbcode(html) {
  const re = /atob\(\s*['"]([A-Za-z0-9+/=]{40,})['"]\s*\)/g;
  let best = '';
  let m;
  while ((m = re.exec(String(html || '')))) {
    try {
      const raw = Buffer.from(m[1], 'base64').toString('utf8');
      if (raw.length < 20) continue;
      if (!/\[/.test(raw)) continue;
      if (raw.length > best.length) best = raw;
    } catch (e) { /* ignore */ }
  }
  return best;
}
/* 简介 HTML → BBCode：保留图片与换行，其余标签丢掉；目标站 descr 直接可用 */
function toBbcode(html) {
  let s = String(html || '');
  /* 简介容器没闭合时可能把整页带进来：脚本/样式内容先整段丢掉，避免 JS/CSS 混进简介 */
  s = s.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[\s\S]*?<\/style>/gi, ' ');
  /* NexusPHP：codetop + hide/codemain 还原成 [hide=MediaInfo] / [code] */
  s = s.replace(/<div\b[^>]*class=["'][^"']*codetop[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<div\b[^>]*class=["'][^"']*hide[^"']*["'][^>]*>\s*<div\b[^>]*class=["'][^"']*codemain[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi, function (_, top, inner) {
    const label = text(top);
    let open = '[code]', close = '[/code]';
    if (/^mediainfo\b/i.test(label)) { open = '[hide=mediainfo]'; close = '[/hide]'; }
    else if (/^bdinfo\b/i.test(label)) { open = '[hide=bdinfo]'; close = '[/hide]'; }
    else if (/隐藏内容/i.test(label)) { open = '[hide]'; close = '[/hide]'; }
    return '\n' + open + '\n' + inner + '\n' + close + '\n';
  });
  /* 其它 code 块 */
  s = s.replace(/<div\b[^>]*class=["'][^"']*codemain[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi, function (_, inner) { return '\n[code]\n' + inner + '\n[/code]\n'; })
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, function (_, inner) { return '\n[code]' + text(inner) + '[/code]\n'; })
    .replace(/<fieldset\b[^>]*>/gi, '\n[quote]\n')
    .replace(/<\/fieldset>/gi, '\n[/quote]\n')
    .replace(/<legend\b[^>]*>/gi, '').replace(/<\/legend>/gi, '\n')
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, function (_, inner) { return '\n[quote]' + text(inner) + '[/quote]\n'; });
  s = s.replace(/<br\s*\/?>/gi, '\n');
  /* <br> 后紧跟 </div>/</p> 时只留一个换行，避免每行被拆成两行 */
  s = s.replace(/\n(?=<\/(?:p|div|li|tr|h\d)>)/gi, '');
  s = s.replace(/<\/(?:p|div|li|tr|h\d)>/gi, '\n');
  s = s.replace(/<img\b[^>]*(?:data-src|src)\s*=\s*["']([^"']+)["'][^>]*>/gi, function (_, src) {
    const u = decode(src).trim();
    return /^https?:\/\//i.test(u) ? '[img]' + u + '[/img]\n' : '';
  });
  s = s.replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, function (_, href, txt) {
    const t = text(txt);
    return t || (/^https?:\/\//i.test(href) ? decode(href) : '');
  });
  s = s.replace(/<[^>]+>/g, ' ');
  return decode(s).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim().slice(0, 60000);
}
function attr(s, name) {
  const m = new RegExp(name + '\\s*=\\s*["\']([^"\']*)["\']', 'i').exec(String(s || ''));
  return m ? decode(m[1]) : '';
}

const LABELS = {
  size: ['大小', '文件大小', 'Size'],
  category: ['分类', '类别', 'Category'],
  medium: ['媒介', '类型', 'Type', 'Medium'],
  tags: ['标签', 'Tags'],
  subtitle: ['副标题', 'Subtitle'],
  region: ['地区', '国家', 'Region', 'Country'],
  bdinfo: ['BDInfo', 'BD Info', 'BDINFO', 'Disc Info', '影片参数', '视频参数'],
  mediainfo: ['MediaInfo', 'Media Info', 'MEDIAINFO', '媒体信息'],
  language: ['语言', 'Language'],
  infohash: ['Info Hash', '信息哈希', '哈希'],
  uploader: ['发布者', 'Uploader', '上传者']
};

/* 表格里的 rowhead 行：<td class="rowhead">大小</td><td>9.07 GB</td> */
function tableRows(html) {
  const map = {};
  const re = /<(?:td|th)\b[^>]*class=["'][^"']*rowhead[^"']*["'][^>]*>([\s\S]{0,80}?)<\/(?:td|th)>\s*<(?:td|th)\b[^>]*>([\s\S]{0,800}?)<\/(?:td|th)>/gi;
  let m;
  while ((m = re.exec(html))) {
    const k = text(m[1]).replace(/[:：]\s*$/, '');
    if (!k || map[k]) continue;
    map[k] = text(m[2]);
  }
  return map;
}

/* HR 识别：只认独立的 HR / H&R / Hit and Run，避开 HR-HDTV 这类组名。
   时间/分享率只在 HR 附近的文本里找，不扫全页用户统计。 */
const HR_MARK = /(^|[\s\[\(（])HR($|[\s\]\)）])|H&R|hit[\s&-]*and[\s&-]*run/i;
function parseHrRule(html, tags) {
  const tagText = String(tags || '');
  const all = text(html);
  const tagHit = HR_MARK.test(tagText);
  const m = HR_MARK.exec(all);
  const hrWord = '(?:HR|H&R|hit[\\s&-]*and[\\s&-]*run)(?=$|[\\s\\]\\)）])';
  const explicitText = new RegExp(hrWord + '[^。\\n]{0,100}(?:考核|做种|保种|分享率|ratio|seeding)|(?:考核|做种|保种|分享率)[^。\\n]{0,100}' + hrWord, 'i').test(all);
  if (!tagHit && !explicitText) return { required: false, minHours: 0, minRatio: 0 };
  const start = m ? Math.max(0, m.index - 180) : 0;
  const ctx = m ? all.slice(start, Math.min(all.length, m.index + 600)) : all.slice(0, 1200);
  let minHours = 0;
  let minRatio = 0;
  const hm = /(?:HR|H&R|hit[\s&-]*and[\s&-]*run|做种|保种|seeding|seed)[^。\n]{0,100}?(\d+(?:\.\d+)?)\s*(?:小时|个?小时|h|hours?)/i.exec(ctx);
  if (hm) minHours = Number(hm[1]) || 0;
  const rm = /(?:分享率|ratio)[^0-9]{0,24}(\d+(?:\.\d+)?)/i.exec(ctx);
  if (rm) minRatio = Number(rm[1]) || 0;
  return { required: true, minHours: minHours, minRatio: minRatio };
}

function pick(map, names) {
  for (const n of names) {
    if (map[n]) return map[n];
    const key = Object.keys(map).filter(function (k) { return NormalizeText(k).indexOf(NormalizeText(n)) >= 0; })[0];
    if (key) return map[key];
  }
  return '';
}

/* NexusPHP 中文站常把“大小/类型/媒介/编码/音频编码/分辨率/制作组”塞进同一个
   “基本信息”单元格，用 <b>标签：</b>值 排列。按标签切段，不猜整页文字。 */
const BASIC_LABELS = [
  ['sizeText', '大小'], ['category', '类型'], ['medium', '媒介'],
  ['codec', '编码'], ['audio', '音频编码'], ['resolution', '分辨率'],
  ['team', '制作组'], ['region', '地区'], ['language', '语言'],
  ['subtitle', '字幕'], ['tags', '标签']
];
function basicInfoOf(textValue) {
  const s = String(textValue || '');
  const hits = [];
  BASIC_LABELS.forEach(function (pair) {
    const re = new RegExp('(^|[\\s　])' + pair[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[:：]', 'g');
    const m = re.exec(s);
    if (m) hits.push({ key: pair[0], start: m.index + m[1].length, end: re.lastIndex });
  });
  hits.sort(function (a, b) { return a.start - b.start; });
  const out = {};
  hits.forEach(function (h, i) {
    const value = s.slice(h.end, i + 1 < hits.length ? hits[i + 1].start : s.length).trim();
    if (value) out[h.key] = value;
  });
  return out;
}

/* kdescr 里常套着多层 div（引用、表格、图片），不能用第一个 </div> 截断。
   NexusPHP 的 kdescr 经常少一个 </div>，浏览器会在 </td>/</tr> 处自动收口；
   这里也以表格单元格/行边界作为容器终点，避免把“其它版本/评论/脚本”整段吞进简介。 */
function extractDivByAttr(html, attr, value) {
  const re = new RegExp('<div\\b[^>]*' + attr + '\\s*=\\s*["\'][^"\']*' + value + '[^"\']*["\'][^>]*>', 'i');
  const m = re.exec(html);
  if (!m) return '';
  const i = m.index + m[0].length;
  let depth = 1;
  let tableDepth = 0;
  const tagRe = /<(\/)?(div|table|td|tr)\b[^>]*>/gi;
  tagRe.lastIndex = i;
  let t;
  while ((t = tagRe.exec(html))) {
    const closing = !!t[1];
    const tag = String(t[2] || '').toLowerCase();
    if (tag === 'div') {
      if (closing) {
        depth--;
        if (depth <= 0) return html.slice(i, t.index);
      } else depth++;
      continue;
    }
    if (tag === 'table') {
      if (closing) { if (tableDepth > 0) tableDepth--; }
      else tableDepth++;
      continue;
    }
    /* td/tr：只有不在嵌套表格里时才是外层单元格/行的收口 */
    if (closing && tableDepth === 0) return html.slice(i, t.index);
  }
  return html.slice(i);
}

function parse(html) {
  const s = String(html || '');
  const rows = tableRows(s);
  const out = {};
  const basic = basicInfoOf(rows['基本信息'] || '');
  if (basic.category) out.category = basic.category;
  if (basic.medium) out.medium = basic.medium;
  if (basic.codec) out.codec = basic.codec;
  if (basic.audio) out.audio = basic.audio;
  if (basic.region) out.region = basic.region;
  if (basic.language) out.language = basic.language;
  if (basic.team) out.team = basic.team;
  if (basic.tags) out.tags = basic.tags;
  if (basic.subtitle) out.subtitle = basic.subtitle;
  if (basic.resolution) {
    const rm = /\b(2160p|1080p|1080i|720p|576p|480p)\b/i.exec(basic.resolution);
    out.resolution = rm ? rm[1].toLowerCase() : basic.resolution;
  }

  const sizeText = pick(rows, LABELS.size) || basic.sizeText;
  if (sizeText) {
    out.sizeText = sizeText;
    out.sizeBytes = sizeLib.parseSize(sizeText);
  } else {
    const m = /(?:大小|Size)[^0-9]{0,40}([\d.,]+\s*(?:TiB|GiB|MiB|KiB|TB|GB|MB|KB))/i.exec(text(s));
    if (m) { out.sizeText = m[1].trim(); out.sizeBytes = sizeLib.parseSize(m[1]); }
  }

  const category = pick(rows, LABELS.category);
  if (category) out.category = category;

  const medium = pick(rows, LABELS.medium);
  if (medium) out.medium = medium;

  const tags = pick(rows, LABELS.tags);
  if (tags) out.tags = tags;
  /* 详情页自己的 tag 链接/图标和 h1 里的 [禁转] 也算；全站筛选表单不算 */
  const htmlTags = rowTags.detailTags(s);
  if (htmlTags.length) {
    const merged = String(out.tags || '').split(/[,，;；、\s]+/).concat(htmlTags)
      .map(function (x) { return String(x || '').trim(); }).filter(Boolean);
    out.tags = merged.filter(function (x, i, a) { return a.indexOf(x) === i; }).join(',');
  }

  const subtitle = pick(rows, LABELS.subtitle);
  if (subtitle) out.subtitle = subtitle;

  const hr = parseHrRule(s, out.tags || '');
  if (hr.required) out.hr = hr;

  const region = pick(rows, LABELS.region);
  if (region) out.region = region;
  const language = pick(rows, LABELS.language);
  if (language) out.language = language;
  const bdinfo = pick(rows, LABELS.bdinfo);
  if (bdinfo) out.bdinfo = bdinfo.slice(0, 60000);
  const mediainfo = pick(rows, LABELS.mediainfo);
  if (mediainfo) out.mediainfo = mediainfo.slice(0, 60000);

  const infohash = pick(rows, LABELS.infohash);
  if (infohash) out.infohash = infohash.toLowerCase();

  const uploader = pick(rows, LABELS.uploader);
  if (uploader) out.uploader = uploader;

  /* 简介：kdescr 是 NexusPHP 的固定容器；没有就退到第一个描述块 */
  const rawUnit3d = unit3dBbcode(s);
  if (rawUnit3d) out.descrBb = rawUnit3d.slice(0, 60000);
  const rendered = extractDivByAttr(s, 'class', 'bbcode-rendered');
  if (rendered) {
    const plain = text(rendered);
    if (plain) out.descr = plain.slice(0, 1200);
  }
  if (!out.descrBb) {
    let descHtml = extractDivByAttr(s, 'id', 'kdescr');
    if (!descHtml) descHtml = extractDivByAttr(s, 'class', '(?:description|kdescr)');
    if (descHtml) {
      const plain = text(descHtml);
      if (plain) out.descr = plain.slice(0, 1200);
      const bb = toBbcode(descHtml);
      if (bb) out.descrBb = bb.slice(0, 60000);
    }
  }

  /* 海报 */
  const poster = /<img\b[^>]*class=["'][^"']*poster[^"']*["'][^>]*src=["']([^"']+)["']/i.exec(s)
    || /<img\b[^>]*src=["']([^"']+)["'][^>]*class=["'][^"']*poster[^"']*["']/i.exec(s);
  if (poster) out.poster = poster[1];

  /* 原盘判定：原盘/Full Disc/BDMV 才算；Blu-ray 只有没写 Remux/Encode 时才按原盘处理。
     副标题/标题里的“英版原盘 DIY”也算证据，但 Remux/Encode/WEB-DL 优先排除。 */
  const disc = [out.medium, out.tags, out.subtitle, out.title].filter(Boolean).join(' ');
  if (disc) {
    const remuxish = /remux|encode|web-?dl|hdtv/i.test(disc);
    out.fullDisc = (!remuxish && /(原盘|full\s*disc|bdmv|\biso\b)/i.test(disc))
      || (/blu-?ray/i.test(disc) && !remuxish);
  }

  const title = /<title>([\s\S]{1,200}?)<\/title>/i.exec(s);
  if (title) out.pageTitle = text(title[1]);
  /* 标题以详情页 h1 为准；torrent 里的 info.name 是文件名/目录名，不能拿来当标题 */
  const h1 = /<h1\b[^>]*>([\s\S]{1,1000}?)<\/h1>/i.exec(s);
  if (h1) {
    const t = text(h1[1])
      .replace(/\[[^\]]{0,24}\]/g, ' ')
      .replace(/\s*剩余时间\s*[:：]?\s*.*$/i, '')
      .replace(/\s*(?:免费|free)\s*$/i, ' ')
      .replace(/\s+/g, ' ').trim();
    if (t) out.title = t.slice(0, 300);
  }

  /* Unit3D 独立面板：torrent-mediainfo-dump / torrent-bdinfo-dump / x-ref */
  if (!out.mediainfo) {
    const mi = /<div\b[^>]*class=["'][^"']*torrent-mediainfo-dump[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(s)
      || /<pre>\s*<code[^>]*(?:x-ref=["']mediainfo["']|id=["']mediainfo["'])[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/i.exec(s);
    if (mi) out.mediainfo = preText(mi[1]).slice(0, 60000);
  }
  if (!out.bdinfo) {
    const bd = /<div\b[^>]*class=["'][^"']*torrent-bdinfo-dump[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(s)
      || /<pre>\s*<code[^>]*(?:x-ref=["']bdinfo["']|id=["']bdinfo["'])[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/i.exec(s);
    if (bd) out.bdinfo = preText(bd[1]).slice(0, 60000);
  }
  if (!out.bdinfo) {
    const bd = extractDivByAttr(s, 'class', 'bdinfo') || extractDivByAttr(s, 'id', 'bdinfo')
      || extractDivByAttr(s, 'class', 'bd-info') || extractDivByAttr(s, 'id', 'bd-info');
    if (bd) out.bdinfo = toBbcode(bd).slice(0, 60000);
  }
  if (!out.mediainfo) {
    const mi = extractDivByAttr(s, 'class', 'mediainfo') || extractDivByAttr(s, 'id', 'mediainfo')
      || extractDivByAttr(s, 'class', 'media-info') || extractDivByAttr(s, 'id', 'media-info');
    if (mi) out.mediainfo = toBbcode(mi).slice(0, 60000);
  }

  return out;
}

module.exports = { parse: parse, tableRows: tableRows, unit3dBbcode: unit3dBbcode, parseHrRule: parseHrRule };
