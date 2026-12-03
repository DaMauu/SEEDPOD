/* 词条发布身份：从标题/详情提取 ID、归一标题、年份、分辨率、媒介、编码、地区、季集、版本键。
   纯函数，抓取和查重共用；ID 只用于搜索/候选，不作为唯一判重依据。 */
function textOf(x) { return String(x == null ? '' : x); }
function cleanTitle(raw) {
  let s = textOf(raw).replace(/\.(mkv|mp4|avi|iso|ts|m2ts|mka|flac|mp3|epub|pdf)$/i, '');
  s = s.replace(/[._]+/g, ' ').replace(/[\[\](){}【】]/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}
function titleCore(raw) {
  const s = cleanTitle(raw);
  const m = /(?:^|\s)((?:19|20)\d{2})(?:\s|$)/.exec(s);
  let core = m ? s.slice(0, m.index) : s;
  /* 季/集是独立字段，不混进作品名 */
  core = core.replace(/\bS\d{1,2}(?:E\d{1,3})?\b/ig, ' ').replace(/第\s*\d+\s*[季集]/g, ' ').replace(/全\s*\d+\s*集/g, ' ').replace(/\bSeason\s*\d+\b/ig, ' ');
  /* 没有年份时去掉常见技术尾巴，保留片名 */
  if (!m) core = core.replace(/\b(?:2160p|1080p|1080i|720p|576p|480p|4k|8k|uhd|blu-?ray|remux|web-?dl|webrip|hdtv|dvdrip|x264|x265|h\.?26[45]|hevc|avc|aac|dts|truehd|atmos|ddp?|flac|mp3)\b.*$/i, '').trim();
  return core.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function idsOf(raw) {
  const s = textOf(raw);
  const out = { imdb: '', tmdb: '', douban: '' };
  const imdb = /\b(tt\d{5,})\b/i.exec(s); if (imdb) out.imdb = imdb[1].toLowerCase();
  const tmdb = /(?:themoviedb\.org\/(?:movie|tv)\/|tmdb[_ -]?id["'\s:=]*)(\d{2,})/i.exec(s); if (tmdb) out.tmdb = tmdb[1];
  const douban = /douban\.com\/subject\/(\d+)/i.exec(s); if (douban) out.douban = douban[1];
  return out;
}
function kindOf(cat, title) {
  const c = textOf(cat).toLowerCase();
  if (/电影|movie|film/.test(c)) return 'movie';
  if (/剧集|电视|tv|series/.test(c)) return 'tv';
  if (/综艺|variety|show/.test(c)) return 'show';
  if (/动漫|动画|anime/.test(c)) return 'anime';
  if (/纪录|documentary/.test(c)) return 'doc';
  if (/音乐|music|concert|演唱会/.test(c)) return 'music';
  if (/体育|sport/.test(c)) return 'sport';
  if (/游戏|game|playstation|xbox|switch/.test(c)) return 'game';
  if (/软件|software|app/.test(c)) return 'software';
  if (/有声|audiobook/.test(c)) return 'audiobook';
  if (/电子书|ebook|book/.test(c)) return 'book';
  return /S\d{1,2}(?:E\d{1,3})?|第\s*\d+\s*[季集]|Season\s*\d+/i.test(textOf(title)) ? 'tv' : 'movie';
}
function mediumOf(title) {
  const s = textOf(title);
  /* 组合优先级：Remux > WEB 源 > DVD/HDTV > DIY > 压制 > 原盘。
     同样是 Blu-ray 标题，BluRay Remux / BluRay DIY / BluRay x264 不能被当成原盘。 */
  if (/\bremux\b/i.test(s)) return 'remux';
  if (/\bweb-?dl\b/i.test(s)) return 'webdl';
  if (/\bweb-?rip\b/i.test(s)) return 'webrip';
  if (/\bhdtv\b/i.test(s)) return 'hdtv';
  if (/\b(?:dvdrip|dvd)\b/i.test(s)) return 'dvd';
  if (/\bdiy\b/i.test(s)) return 'diy';
  if (/\b(?:encode|x264|x265|bdrip|brrip|hdrip)\b/i.test(s) || /重编码|压制/.test(s)) return 'encode';
  if (/\bfull\s*disc\b|\bbdmv\b|\biso\b|原盘/i.test(s)) return 'full_disc';
  if (/\b(?:sacd|vinyl|cassette|soundboard)\b/i.test(s)) {
    const m = /\b(sacd|vinyl|cassette|soundboard)\b/i.exec(s); return m ? m[1].toLowerCase() : 'other';
  }
  if (/\b(?:flac|alac|wav|dsd\d*|dsf|dff|aiff|ape|wv|mp3|aac|m4a)\b/i.test(s)) {
    const m = /\b(flac|alac|wav|dsd\d*|dsf|dff|aiff|ape|wv|mp3|aac|m4a)\b/i.exec(s);
    return m ? (/^dsd/i.test(m[1]) ? 'dsd' : m[1].toLowerCase()) : 'other';
  }
  if (/\b(?:track|cd)\b/i.test(s)) {
    const m = /\b(track|cd)\b/i.exec(s); return m ? m[1].toLowerCase() : 'other';
  }
  if (/\b(?:ps5|ps4|xbox|switch|nintendo)\b/i.test(s)) {
    const m = /\b(ps5|ps4|xbox|switch|nintendo)\b/i.exec(s); return m ? m[1].toLowerCase() : 'other';
  }
  if (/\b(?:pc|windows|linux)\b/i.test(s)) return 'pc';
  if (/\b(?:epub|pdf|mobi|azw3)\b/i.test(s)) return 'ebook';
  if (/\b(?:m4b|audiobook)\b/i.test(s)) return 'audiobook';
  if (/\bdigital\b/i.test(s)) return 'digital';
  if (/\bblu-?ray\b/i.test(s)) return 'bluray';
  return 'other';
}
/* 标题是主证据；标题只写 BluRay/未知时，用副标题细化 Remux/DIY/压制/原盘。
   标题已经明确 Remux/WEB-DL/HDTV/DVD/DIY/Encode 时，副标题不覆盖。 */
function mediumOfItem(item) {
  const it = item || {};
  const titleMedium = mediumOf(it.title || '');
  if (titleMedium && titleMedium !== 'bluray' && titleMedium !== 'other') return titleMedium;
  const subMedium = mediumOf(it.subtitle || '');
  if (!subMedium || subMedium === 'other') return titleMedium;
  if (titleMedium === 'bluray') {
    return ['full_disc', 'remux', 'diy', 'encode'].indexOf(subMedium) >= 0 ? subMedium : titleMedium;
  }
  return subMedium;
}

function codecOf(title) {
  const t = textOf(title).toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (/h264|avc|x264/.test(t)) return 'h264';
  if (/h265|hevc|x265/.test(t)) return 'h265';
  if (/mpeg2/.test(t)) return 'mpeg2';
  if (/mpeg1/.test(t)) return 'mpeg1';
  if (/vc1/.test(t)) return 'vc1';
  if (/xvid/.test(t)) return 'xvid';
  if (/av1/.test(t)) return 'av1';
  return '';
}
function audioOf(title) {
  const s = textOf(title);
  if (/truehd|atmos/i.test(s)) return 'truehd';
  if (/dts[- .]?(hd|x|ma)\b/i.test(s)) return 'dts_hd';
  if (/\bac-?3\b|dolby\s*digital/i.test(s)) return 'ac3';
  if (/\blpcm\b|\bpcm\b/i.test(s)) return 'lpcm';
  if (/\bflac\b/i.test(s)) return 'flac';
  if (/\bmp3\b/i.test(s)) return 'mp3';
  if (/\baac\b/i.test(s)) return 'aac';
  if (/\bape\b/i.test(s)) return 'ape';
  if (/\be-?ac-?3\b|\bdd\+|\bddp\b/i.test(s)) return 'eac3';
  if (/\bopus\b/i.test(s)) return 'opus';
  if (/\bmp2\b/i.test(s)) return 'mp2';
  if (/\bmp1\b/i.test(s)) return 'mp1';
  if (/no\s*audio|无音轨|无声/i.test(s)) return 'noaudio';
  return '';
}
function regionOf(text) {
  const s = textOf(text);
  if (/国粤|国语|大陆|简中|中字/.test(s)) return 'cn';
  if (/粤语|港版|香港/.test(s)) return 'hk';
  if (/台版|台湾|繁中/.test(s)) return 'tw';
  if (/日语|日版|日本/.test(s)) return 'jp';
  if (/韩语|韩版|韩国/.test(s)) return 'kr';
  return '';
}
function resolutionOf(title) {
  const s = textOf(title);
  const m = /\b(2160p|1080p|1080i|720p|576p|480p)\b/i.exec(s);
  if (m) return m[1].toLowerCase();
  if (/\b(?:4k|uhd)\b/i.test(s)) return '2160p';
  if (/\b8k\b/i.test(s)) return '4320p';
  return '';
}
function seasonEpisodeOf(title) {
  const s = textOf(title);
  const sm = /\bS(\d{1,2})(?:E(\d{1,3}))?\b/i.exec(s) || /第\s*(\d+)\s*季/.exec(s);
  const em = /\bE(\d{1,3})\b/i.exec(s) || /第\s*(\d+)\s*集/.exec(s);
  const all = /全\s*(\d+)\s*集/.exec(s);
  return { season: sm ? String(Number(sm[1])) : '', episode: em ? String(Number(em[1])) : '', complete: !!all };
}
function parse(title, opts) {
  const o = opts || {};
  const text = [title, o.text, o.tags, o.descr].filter(Boolean).join(' ');
  const yearM = /(?:^|\s)((?:19|20)\d{2})(?:\s|$)/.exec(cleanTitle(title));
  const se = seasonEpisodeOf(title);
  let kind = kindOf(o.SearchCategoryName || o.kind || o.category, title);
  if (kind === 'movie' && /\bS\d{1,2}(?:E\d{1,3})?\b|第\s*\d+\s*[季集]|Season\s*\d+/i.test(title)) kind = 'tv';
  const medium = mediumOf(title);
  const resolution = resolutionOf(title);
  const codec = codecOf(title);
  const audio = audioOf(title);
  const region = regionOf(text);
  const ids = idsOf(text);
  return {
    kind: kind,
    ids: ids,
    titleNorm: titleCore(title),
    year: yearM ? Number(yearM[1]) : null,
    resolution: resolution,
    medium: medium,
    codec: codec,
    audio: audio,
    region: region,
    season: se.season,
    episode: se.episode,
    complete: se.complete,
    variantKey: [kind, medium, resolution, codec, region, se.season, se.episode].join('|')
  };
}
module.exports = { parse: parse, idsOf: idsOf, cleanTitle: cleanTitle, titleCore: titleCore, kindOf: kindOf, mediumOf: mediumOf, mediumOfItem: mediumOfItem, codecOf: codecOf, audioOf: audioOf, regionOf: regionOf, resolutionOf: resolutionOf };
