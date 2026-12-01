/* 文本归一：只用于“比较”，不改变原始标题/标签的显示。
   NormalizeText: 全角转半角、去首尾空格、连续空格合一、转小写。
   NormalizeToken: 在 NormalizeText 基础上去掉空格/下划线/点/横线，适合媒介/编码/音频 key。
   NormalizeDisplayText: 只做全角转半角和空格整理，保留大小写，适合回显。 */
function NormalizeDisplayText(value) {
  let s = String(value == null ? '' : value);
  if (s.normalize) s = s.normalize('NFKC');
  return s.replace(/\s+/g, ' ').trim();
}
function NormalizeText(value) { return NormalizeDisplayText(value).toLowerCase(); }
function NormalizeToken(value) { return NormalizeText(value).replace(/[\s_.-]+/g, ''); }
function SameText(a, b) { return NormalizeText(a) === NormalizeText(b); }
module.exports = { NormalizeText: NormalizeText, NormalizeToken: NormalizeToken, NormalizeDisplayText: NormalizeDisplayText, SameText: SameText };
