/* 上传表单解析夹具：只读本地 HTML，不联网。 */
const fs = require('fs');
const path = require('path');
const form = require('../src/infra/form');

const ROOT = path.resolve(__dirname, '..', '..');
const HTML = fs.readFileSync(path.join(ROOT, 'server', 'fixtures', 'upload-form.html'), 'utf8');
const results = [];

function check(name, fn) {
  try { fn(); results.push([true, name, '']); }
  catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); }
}
function need(cond, msg) { if (!cond) throw new Error(msg); }

check('识别上传表单基本信息', function () {
  const forms = form.parse(HTML);
  need(forms.length === 1, '表单数量不对：' + forms.length);
  need(forms[0].action === '/takeupload.php', 'action 不对：' + forms[0].action);
  need(forms[0].method === 'post', 'method 不对');
  need(/multipart/.test(forms[0].enctype), 'enctype 不对');
  need(forms[0].fileField === 'torrent', '文件字段不对：' + forms[0].fileField);
});

check('字段集合与提交流略正确', function () {
  const fields = form.parse(HTML)[0].fields;
  need(fields.length === 6, '字段数量不对：' + fields.length);
  const names = fields.map(function (f) { return f.name }).sort().join(',');
  need(names === 'anon,descr,name,small_desc,torrent,type', '字段集合不对：' + names);
  need(!fields.some(function (f) { return f.type === 'submit' }), 'submit 不该进映射');
});

check('默认值模板猜对', function () {
  const by = {};
  form.parse(HTML)[0].fields.forEach(function (f) { by[f.name] = f.template });
  need(by.name === '{title}', '标题模板不对：' + by.name);
  need(by.small_desc === '{subtitle}', '副标题模板不对：' + by.small_desc);
  need(by.descr === '{description}', '简介模板不对：' + by.descr);
  need(by.type === '{SearchCategoryId}', '分类模板不对：' + by.type);
  need(by.anon === '{anonymous}', '匿名模板不对：' + by.anon);
  need(by.torrent === '', '文件字段不该有值模板：' + by.torrent);
});

check('外部 ID 和存在标记不乱套模板', function () {
  need(form.guessTemplate('imdb', 'hidden', 'IMDb ID', '') === '{imdb}', 'imdb 应保留 ID 模板');
  need(form.guessTemplate('igdb', 'text', 'IGDB ID (游戏类别需要)', '') === '', 'igdb 不该当分类');
  need(form.guessTemplate('tmdb_movie_id', 'hidden', 'TMDB ID', '') === '', 'tmdb 不该有模板');
  need(form.guessTemplate('title_exists_on_imdb', 'checkbox', 'IMDb exists', '') === '', '存在标记不该复用 ID 模板');
  need(form.guessTemplate('category_id', 'select', '类别', '') === '{SearchCategoryId}', 'category_id 仍应识别');
  need(form.guessTemplate('audiocodec_sel[4]', 'select', '音频编码', '') === '{audio}', 'audiocodec 应映射到音频');
  need(form.guessTemplate('audio_sel', 'select', '音轨', '') === '{audio}', 'audio_sel 应映射到音频');
  need(form.guessTemplate('codec_sel[4]', 'select', '视频编码', '') === '{codec}', 'codec_sel 应映射到视频编码');
  need(form.guessTemplate('audiobook', 'text', '有声书', '') === '', 'audiobook 不该当音频编码');
});

check('同名复选/单选合并成选项组', function () {
  const html = '<form action="/upload.php" method="post"><input type="checkbox" id="c401" name="categories[0][]" value="401"><label for="c401">电影</label><input type="checkbox" id="c402" name="categories[0][]" value="402"><label for="c402">剧集</label><input type="radio" id="r1" name="category_id" value="1"><label for="r1">电影</label><input type="radio" id="r2" name="category_id" value="2"><label for="r2">剧集</label></form>';
  const fs = form.parse(html)[0].fields;
  const cb = fs.filter(function (f) { return f.name === 'categories[0][]' })[0];
  const radio = fs.filter(function (f) { return f.name === 'category_id' })[0];
  need(cb && cb.type === 'checkbox' && cb.options.length === 2, '复选组没合并：' + JSON.stringify(cb));
  need(cb.options[0].value === '401' && cb.options[0].label === '电影', '复选选项不对：' + JSON.stringify(cb.options));
  need(radio && radio.type === 'radio' && radio.options.length === 2, '单选组没合并：' + JSON.stringify(radio));
  need(radio.options[1].value === '2' && radio.options[1].label === '剧集', '单选选项不对：' + JSON.stringify(radio.options));
});

check('select 选项保留', function () {
  const f = form.parse(HTML)[0].fields.filter(function (x) { return x.name === 'type' })[0];
  need(f && f.type === 'select', '分类不是 select');
  need(f.options.length === 2 && f.options[0].value === '401', 'select 选项不对');
});

check('没有 form 时按片段解析，空 HTML 返回空', function () {
  const frag = form.parse('<div><input name="title" type="text"></div>');
  need(frag.length === 1 && frag[0].action === '' && frag[0].fields.length === 1, '片段解析不对');
  need(form.parse('').length === 0, '空 HTML 不该有表单');
});

const pass = results.filter(function (r) { return r[0] }).length;
results.forEach(function (r) { console.log((r[0] ? 'PASS  ' : 'FAIL  ') + r[1] + (r[2] ? '  → ' + r[2] : '')); });
console.log('\n' + pass + '/' + results.length + ' 通过');
process.exit(pass === results.length ? 0 : 1);
