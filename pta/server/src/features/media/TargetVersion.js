/* TargetVersion: 全局目标版本。抓取、初筛、查重、发布都读同一个值。
   全部 = 不按版本过滤；原盘 = full_disc；Remux/Encode/WEB-DL 等按 release.medium 匹配。 */
const ReleaseInfo = require('./release-meta');

const LABEL_TO_KEY = {
  '全部': '',
  '原盘': 'full_disc',
  'Remux': 'remux',
  'Encode': 'encode',
  'WEB-DL': 'webdl',
  'WEBRip': 'webrip',
  'HDTV': 'hdtv',
  'DVD': 'dvd',
  'Blu-ray': 'bluray',
  '无损音乐': 'lossless_music',
  'Win游戏': 'windows_game',
  'TXT书籍': 'txt_book'
};

function LabelOf(row) {
  if (!row) return '全部';
  if (Array.isArray(row.sel) && row.sel.length) return String(row.sel[0]);
  return String(row.v || '全部');
}
function FromLabel(label) {
  const raw = String(label || '全部').trim();
  const key = Object.prototype.hasOwnProperty.call(LABEL_TO_KEY, raw) ? LABEL_TO_KEY[raw] : '';
  return { label: key ? raw : '全部', key: key, raw: raw };
}
function FromRow(row) { return FromLabel(LabelOf(row)); }
function FromFlow(flow) {
  const map = flow || {};
  return FromRow(map['目标版本']);
}
function FromSets(sets) {
  const groups = sets && Array.isArray(sets.fetch) ? sets.fetch : [];
  let row = null;
  groups.forEach(function (g) {
    (Array.isArray(g) ? g : []).forEach(function (r) {
      if (!row && r && r.t === '目标版本') row = r;
    });
  });
  return FromRow(row);
}
function MediumOf(item) {
  const it = item || {};
  if (it.release && it.release.medium) return String(it.release.medium);
  return String(ReleaseInfo.parse(it.title || '', { SearchCategoryName: it.SearchCategoryName || it.category, tags: it.tags }).medium || '');
}
function TextOf(item) {
  const it = item || {};
  return [it.title, it.tags, it.SearchCategoryName, it.category, it.descr, it.intro].filter(Boolean).join(' ');
}
function Match(item, target) {
  const t = target || { label: '全部', key: '' };
  if (!t.key) return { ok: true, reason: 'ALL', message: '' };
  const text = TextOf(item);
  if (t.key === 'lossless_music') {
    return /\b(flac|alac|wav|dsd|ape|wv|aiff)\b/i.test(text)
      ? { ok: true, reason: 'IN_TARGET', message: '' }
      : { ok: false, reason: 'OUT_OF_TARGET', message: '不是无损音乐' };
  }
  if (t.key === 'windows_game') {
    return /\b(windows|win32|win64|steam|gog|pc)\b/i.test(text)
      ? { ok: true, reason: 'IN_TARGET', message: '' }
      : { ok: false, reason: 'OUT_OF_TARGET', message: '不是 Win 平台游戏' };
  }
  if (t.key === 'txt_book') {
    return /(^|[\s.\[\]_-])txt([\s.\[\]_-]|$)/i.test(text)
      ? { ok: true, reason: 'IN_TARGET', message: '' }
      : { ok: false, reason: 'OUT_OF_TARGET', message: '不是 TXT 书籍' };
  }
  const medium = MediumOf(item);
  if (!medium) return { ok: false, unknown: true, reason: 'NO_MEDIUM', message: '词条缺媒介' };
  if (medium === t.key) return { ok: true, reason: 'IN_TARGET', message: '' };
  return { ok: false, reason: 'OUT_OF_TARGET', message: '媒介 ' + medium + ' 不是 ' + t.label };
}

module.exports = { LabelOf, FromLabel, FromRow, FromFlow, FromSets, MediumOf, Match, LABEL_TO_KEY };
