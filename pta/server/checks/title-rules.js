/* 标题版本规则：视频/音乐/电子书/软件/游戏各分类的代表性 token。 */
const { mediumOfItem } = require('../src/features/media/release-meta');
const results = [];
function check(name, fn) {
  try { fn(); results.push([true, name, '']); }
  catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); }
}
function need(c, m) { if (!c) throw new Error(m); }
const medium = function (title, subtitle) { return mediumOfItem({ title: title, subtitle: subtitle || '' }); };

check('视频分类：原盘/Remux/压制/流媒体', function () {
  need(medium('Movie 2024 1080p BluRay AVC') === 'bluray', '纯 BluRay 不对');
  need(medium('Movie 2024 1080p BluRay Remux') === 'remux', 'Remux 不对');
  need(medium('Movie 2024 1080p BluRay DIY') === 'diy', 'DIY 不对');
  need(medium('Movie 2024 2160p BluRay x264') === 'encode', 'BluRay x264 应为压制');
  need(medium('Movie 2024 1080p WEB-DL x264') === 'webdl', 'WEB-DL 不对');
  need(medium('Show 2024 S01 1080p HDTV') === 'hdtv', '剧集 HDTV 不对');
  need(medium('Anime 2024 1080p BDRip') === 'encode', '动漫 BDRip 应为压制');
});

check('标题不明确时副标题细化', function () {
  need(medium('Movie 2024 1080p BluRay', '英版原盘 DIY简繁字幕') === 'diy', '副标题 DIY 没细化');
  need(medium('Movie 2024 1080p BluRay', 'BluRay Remux') === 'remux', '副标题 Remux 没细化');
  need(medium('Movie 2024 1080p BluRay', '重编码') === 'encode', '副标题压制没细化');
});

check('音乐格式', function () {
  need(medium('Album 2024 FLAC 24bit') === 'flac', 'FLAC 不对');
  need(medium('Album 2024 DSD64') === 'dsd', 'DSD 不对');
  need(medium('Album 2024 SACD') === 'sacd', 'SACD 不对');
  need(medium('Album 2024 Vinyl') === 'vinyl', 'Vinyl 不对');
  need(medium('Album 2024 MP3 320') === 'mp3', 'MP3 不对');
});

check('电子书/有声书', function () {
  need(medium('Book 2024 EPUB') === 'ebook', 'EPUB 不对');
  need(medium('Book 2024 PDF') === 'ebook', 'PDF 不对');
  need(medium('Book 2024 M4B Audiobook') === 'audiobook', 'M4B 不对');
});

check('软件/游戏', function () {
  need(medium('App 2024 Windows x64') === 'pc', 'Windows 不对');
  need(medium('Game 2024 PS5') === 'ps5', 'PS5 不对');
  need(medium('Game 2024 Switch') === 'switch', 'Switch 不对');
});

check('非视频不误判成原盘', function () {
  ['Album 2024 FLAC', 'Book 2024 EPUB', 'Game 2024 PS5'].forEach(function (t) {
    need(medium(t) !== 'bluray' && medium(t) !== 'full_disc', t + ' 被误判成原盘');
  });
});

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
