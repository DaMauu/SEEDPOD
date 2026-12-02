/* 抓取入库白名单：catalog 只保留源站事实，简介/截图/发布资料不进这里。
   新增字段先问一句：发布时还能从源站现取吗？能就不进白名单。 */
const SOURCE_FACT_KEYS = [
  'id', '_key', 'status', 'createdAt', 'updatedAt',
  'title', 'site', 'siteId', 'catalogId', 'infohash', 'downloadUrl', 'detailsUrl',
  'cat', 'SearchCategoryName', 'SearchCategoryId', 'category',
  'res', 'size', 'sizeBytes', 'seeders',
  'subtitle', 'cn', 'year', 'region', 'language', 'medium', 'codec', 'audio', 'team',
  'fullDisc', 'tags', 'marks', 'poster', 'sourceHrRule',
  'imdb', 'tmdb', 'douban', 'release',
  'detailAt', 'detailNote', 'detailAttempts', 'detailFailedAt', 'detailNextRetryAt',
  'skipReason', 'sourceTitle'
];

function sourceFactsOf(item) {
  const out = {};
  const src = item || {};
  SOURCE_FACT_KEYS.forEach(function (k) {
    if (src[k] !== undefined) out[k] = src[k];
  });
  return out;
}

module.exports = { SOURCE_FACT_KEYS: SOURCE_FACT_KEYS, sourceFactsOf: sourceFactsOf };
