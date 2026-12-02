/* 详情页字段合并：详情优先补空，已有 ID 不被空值覆盖；纯函数，便于检查。 */
const rm = require('./release-meta');
function hasId(d) {
  const r = (d && d.release && d.release.ids) || {};
  return !!(d && (d.imdb || d.tmdb || d.douban || r.imdb || r.tmdb || r.douban));
}
function mergeDetail(it, d, html) {
  const item = it || {};
  const det = d || {};
  const rel = rm.parse(item.title || '', { SearchCategoryName: det.category || item.SearchCategoryName, tags: [item.tags, det.tags].filter(Boolean).join(','), text: html });
  const old = (item.release && item.release.ids) || {};
  const ids = {
    imdb: rel.ids.imdb || old.imdb || item.imdb || '',
    tmdb: rel.ids.tmdb || old.tmdb || item.tmdb || '',
    douban: rel.ids.douban || old.douban || item.douban || ''
  };
  item.release = Object.assign({}, item.release || {}, rel, { ids: ids, source: 'detail' });
  item.imdb = ids.imdb; item.tmdb = ids.tmdb; item.douban = ids.douban;
  if (det.sizeBytes) { item.sizeBytes = det.sizeBytes; item.size = det.sizeText || item.size; }
  if (det.category && !item.SearchCategoryName) item.SearchCategoryName = det.category;
  if (det.medium) item.medium = det.medium;
  if (det.subtitle) item.subtitle = det.subtitle;
  if (det.region) item.region = det.region;
  if (det.language) item.language = det.language;
  if (det.resolution) item.res = det.resolution;
  if (det.codec) item.codec = det.codec;
  if (det.audio) item.audio = det.audio;
  if (det.team) item.team = det.team;
  if (det.bdinfo) item.bdinfo = det.bdinfo;
  if (det.mediainfo) item.mediainfo = det.mediainfo;
  if (det.infohash && !item.infohash) item.infohash = det.infohash;
  if (det.descr) item.descr = det.descr;
  if (det.descrBb) item.descrBb = det.descrBb;
  if (det.tags) {
    const merged = String(item.tags || '').split(',').concat(String(det.tags).split(/[,，;；、\s]+/))
      .map(function (x) { return String(x || '').trim(); }).filter(Boolean);
    item.tags = merged.filter(function (x, i, a) { return a.indexOf(x) === i; }).join(',');
  }
  if (det.poster) item.poster = det.poster;
  if (typeof det.fullDisc === 'boolean') item.fullDisc = det.fullDisc;
  item.detailAt = new Date().toISOString();
  delete item.detailAttempts; delete item.detailFailedAt; delete item.detailNextRetryAt;
  return hasId(item);
}
module.exports = { mergeDetail: mergeDetail, hasId: hasId };
