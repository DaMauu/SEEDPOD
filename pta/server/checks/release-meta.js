/* 发布身份解析：标题归一、年份/分辨率/媒介/编码/地区/季集、ID 提取。 */
const path = require('path');
const rm = require(path.join(__dirname, '..', 'src', 'features', 'media', 'release-meta.js'));
const results = [];
function check(name, fn) { try { fn(); results.push([true, name, '']); } catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); } }
function need(c, m) { if (!c) throw new Error(m); }
check('电影标题点号/空格归一，版本字段正确', function () {
  const r = rm.parse('Movie.2024.2160p.UHD.BluRay.Remux.HEVC.TrueHD.7.1-GRP', { SearchCategoryName: '电影' });
  need(r.kind === 'movie' && r.titleNorm === 'movie', '标题/类型不对：' + JSON.stringify(r));
  need(r.year === 2024 && r.resolution === '2160p' && r.medium === 'remux' && r.codec === 'h265' && r.audio === 'truehd', '版本字段不对：' + JSON.stringify(r));
});
check('剧集季集单独提取，不混进标题', function () {
  const r = rm.parse('Ta Na Me Jiao S01 2026 1080p WEB-DL H.264-GROUP', { SearchCategoryName: '电影' });
  need(r.kind === 'tv' && r.season === '1', '季集/类型不对：' + JSON.stringify(r));
  need(r.titleNorm === 'ta na me jiao', '标题混入季集：' + r.titleNorm);
});
check('ID 从文本提取，ID 不作为版本字段', function () {
  const ids = rm.idsOf('imdb tt1234567 douban.com/subject/1234567/ themoviedb.org/movie/7654321');
  need(ids.imdb === 'tt1234567' && ids.douban === '1234567' && ids.tmdb === '7654321', 'ID 不对：' + JSON.stringify(ids));
  const r = rm.parse('Movie 2024 1080p BluRay x264-GRP', { text: 'tt1234567' });
  need(r.ids.imdb === 'tt1234567' && r.medium === 'encode' && r.codec === 'h264', '解析不对：' + JSON.stringify(r));
});
check('Blu-ray 组合：纯 Blu-ray 原盘，Remux/DIY/x264 分开', function () {
  need(rm.parse('Movie 2024 1080p BluRay AVC').medium === 'bluray', '纯 BluRay 原盘不对');
  need(rm.parse('Movie 2024 1080p BluRay Remux').medium === 'remux', 'BluRay Remux 不对');
  need(rm.parse('Movie 2024 1080p BluRay DIY').medium === 'diy', 'BluRay DIY 不对');
  need(rm.parse('Movie 2024 2160p BluRay x264').medium === 'encode', 'BluRay x264 应为压制');
});

check('BDRip/BRRip/HDRip 是压制，不是原盘', function () {
  need(rm.parse('Movie 2024 1080p BDRip x264').medium === 'encode', 'BDRip 不对');
  need(rm.parse('Movie 2024 1080p BRRip').medium === 'encode', 'BRRip 不对');
  need(rm.parse('Movie 2024 1080p HDRip').medium === 'encode', 'HDRip 不对');
});

check('标题不明确时副标题细化，明确标题不被覆盖', function () {
  need(rm.mediumOfItem({ title: 'Movie 2024 1080p BluRay', subtitle: '英版原盘 DIY简繁字幕' }) === 'diy', '副标题 DIY 没细化');
  need(rm.mediumOfItem({ title: 'Movie 2024 1080p BluRay', subtitle: 'BluRay Remux' }) === 'remux', '副标题 Remux 没细化');
  need(rm.mediumOfItem({ title: 'Movie 2024 1080p BluRay', subtitle: '重编码' }) === 'encode', '副标题压制没细化');
  need(rm.mediumOfItem({ title: 'Movie 2024 1080p BluRay', subtitle: '简繁字幕' }) === 'bluray', '普通副标题不该改版本');
  need(rm.mediumOfItem({ title: 'Movie 2024 1080p WEB-DL', subtitle: '原盘' }) === 'webdl', '明确 WEB-DL 被副标题覆盖');
  need(rm.mediumOfItem({ title: 'Movie 2024', subtitle: '原盘' }) === 'full_disc', '未知标题没吃副标题原盘');
});

check('H.264/AVC/x264 同级，x265 是 HEVC', function () {
  need(rm.parse('Movie 2024 1080p BluRay H.264-GRP').codec === 'h264', 'H.264 没归一');
  need(rm.parse('Movie 2024 1080p BluRay AVC-GRP').codec === 'h264', 'AVC 没归一');
  need(rm.parse('Movie 2024 1080p BluRay x264-GRP').codec === 'h264', 'x264 没归一');
  need(rm.parse('Movie 2024 1080p BluRay H.265-GRP').codec === 'h265', 'H.265 没归一');
  need(rm.parse('Movie 2024 1080p BluRay x265-GRP').codec === 'h265', 'x265 没归一');
});

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
