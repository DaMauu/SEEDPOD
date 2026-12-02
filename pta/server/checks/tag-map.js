/* 目标站标签字段识别夹具：只认内容标签，不碰分类/技术字段。 */
const path = require('path');
const { detectTagMap } = require(path.join(__dirname, '..', 'src', 'features', 'publish', 'tag-map.js'));

const results = [];
function check(name, fn) {
  try { fn(); results.push([true, name, '']); }
  catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); }
}
function need(c, m) { if (!c) throw new Error(m); }

check('同名字段多个标签各自带值', function () {
  const map = detectTagMap([
    { name: 'tags[]', type: 'checkbox', label: '标签', options: [
      { value: '1', label: '国语' }, { value: '2', label: '粤语' }, { value: '3', label: '中字' },
      { value: '4', label: '电影' }, { value: '5', label: 'HDTV' }
    ] }
  ]);
  need(map['国语'] && map['国语'].field === 'tags[]' && map['国语'].value === '1', '国语没识别：' + JSON.stringify(map));
  need(map['粤语'] && map['粤语'].value === '2' && map['中字'] && map['中字'].value === '3', '粤语/中字没识别：' + JSON.stringify(map));
  need(!map['电影'] && !map['HDTV'], '分类/技术字段被当标签：' + JSON.stringify(map));
});

check('分类/制作组字段即使选项像标签也跳过', function () {
  const map = detectTagMap([
    { name: 'category_id', type: 'select', label: '类别', options: [{ value: '1', label: '国语' }] },
    { name: 'team_sel', type: 'select', label: '制作组', options: [{ value: '2', label: 'DIY' }] }
  ]);
  need(Object.keys(map).length === 0, '分类/制作组被当标签：' + JSON.stringify(map));
});

check('禁转/官方/自购/原创/应求也能识别', function () {
  const map = detectTagMap([
    { name: 'jinzhuan', type: 'checkbox', label: '禁转', options: [{ value: 'yes', label: '禁转' }] },
    { name: 'guanfang', type: 'checkbox', label: '官方', options: [{ value: 'yes', label: '官方' }] },
    { name: 'bim', type: 'checkbox', label: '自购', options: [{ value: 'yes', label: '自购' }] },
    { name: 'pr', type: 'checkbox', label: '原创', options: [{ value: 'yes', label: '原创' }] },
    { name: 'yingqiu', type: 'checkbox', label: '应求', options: [{ value: 'yes', label: '应求' }] }
  ]);
  ['禁转', '官方', '自购', '原创', '应求'].forEach(function (label) {
    need(map[label] && map[label].value === 'yes', label + ' 没识别：' + JSON.stringify(map));
  });
});

check('下拉字幕和 DIY 能识别', function () {
  const map = detectTagMap([
    { name: 'sub', type: 'select', label: '字幕', options: [{ value: 'Subs', label: '中文字幕' }] },
    { name: 'tags[4][]', type: 'checkbox', label: '原盘DIY', options: [{ value: '9', label: 'DIY' }] }
  ]);
  need(map['中字'] && map['中字'].field === 'sub' && map['中字'].value === 'Subs', '中字下拉没识别：' + JSON.stringify(map));
  need(map['DIY'] && map['DIY'].field === 'tags[4][]' && map['DIY'].value === '9', 'DIY 没识别：' + JSON.stringify(map));
});

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
