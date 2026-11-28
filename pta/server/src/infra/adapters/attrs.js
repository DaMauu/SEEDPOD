/* HTML 属性取值：双引号里允许单引号，单引号里允许双引号。
   标题里常见 L'empire 这类写法，不能再用 [^"']+ 截断。 */
function attrValue(text, name) {
  const n = String(name || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\s)' + n + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i');
  const m = re.exec(String(text || ''));
  if (!m) return '';
  if (m[1] != null) return m[1];
  if (m[2] != null) return m[2];
  return m[3] || '';
}

module.exports = { attrValue };
