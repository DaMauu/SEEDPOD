/* 目标站标签字段识别：只认语言/字幕/DIY 这类内容标签，不碰分类、媒介、编码。
   返回 { 标签: { field: 表单字段名, value: 该选项的值 } }，同一个 field 可以有多个值。 */
const TAGS = [
  ['禁转', /禁转|禁止转载|禁止转发/i],
  ['限转', /限转/i],
  ['官方', /官方|官组/i],
  ['自购', /自购/i],
  ['原创', /原创/i],
  ['应求', /应求/i],
  ['国语', /国语|国配|mandarin/i],
  ['粤语', /粤语|粤配|cantonese/i],
  ['中字', /中字|中文字幕|chinese\s*sub/i],
  ['英字', /英字|英文字幕|english\s*sub/i],
  ['简繁', /简繁|简体|繁体|chs|cht/i],
  ['双语', /双语|dual\s*audio/i],
  ['DIY', /^diy$|原盘\s*diy|diy\s*原盘/i]
];
const SKIP_FIELD = /^(?:cat|category|type|medium|source|standard|resolution|codec|audio|audiocodec|team|group|size|bitrate|genre|tags_type)(?:_|\[|$)/i;

function norm(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}
function detectTagMap(fields) {
  const out = {};
  (Array.isArray(fields) ? fields : []).forEach(function (f) {
    const name = String(f && f.name || '');
    if (!name || SKIP_FIELD.test(name)) return;
    if (!/checkbox|radio|select/i.test(String(f && f.type || ''))) return;
    const options = Array.isArray(f && f.options) ? f.options : [];
    options.forEach(function (o) {
      const label = norm(o && o.label);
      if (!label) return;
      const hit = TAGS.filter(function (x) { return x[1].test(label); })[0];
      if (!hit) return;
      if (!out[hit[0]]) out[hit[0]] = { field: name, value: String(o.value == null ? '' : o.value) };
    });
  });
  return out;
}

module.exports = { detectTagMap, TAGS };
