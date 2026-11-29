/* 通用明文密钥文件：data/secrets.env（KEY=VALUE）。
   不加密，默认 0600，由安装机器的用户负责保护；环境变量优先于文件。 */
const fs = require('fs');
const path = require('path');
const env = require('./env');

function fileOf(dataDir) {
  const explicit = String(env.read('SECRETS_FILE', 'PTA_SECRETS_FILE') || '').trim();
  if (explicit) return path.resolve(explicit);
  return path.join(path.resolve(dataDir || '.'), 'secrets.env');
}
function parse(text) {
  const out = {};
  String(text || '').split(/\r?\n/).forEach(function (line) {
    const s = line.trim();
    if (!s || s.charAt(0) === '#') return;
    const eq = s.indexOf('=');
    if (eq <= 0) return;
    let key = s.slice(0, eq).trim().replace(/^export\s+/, '');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return;
    let val = s.slice(eq + 1).trim();
    if ((val.charAt(0) === '"' && val.charAt(val.length - 1) === '"') || (val.charAt(0) === "'" && val.charAt(val.length - 1) === "'")) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  });
  return out;
}
function readAll(dataDir) {
  try { return parse(fs.readFileSync(fileOf(dataDir), 'utf8')); } catch (e) { return {}; }
}
function get(dataDir, name) {
  const key = String(name || '');
  const envVal = process.env[key];
  if (envVal !== undefined && envVal !== '') return { value: String(envVal), source: 'env' };
  const val = readAll(dataDir)[key];
  if (val !== undefined && val !== '') return { value: String(val), source: 'file' };
  return { value: '', source: '' };
}
function writeAll(dataDir, obj) {
  const file = fileOf(dataDir);
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const lines = ['# SEEDPOD 通用密钥文件（明文，0600）', '# 机器用户自行保护；不要提交到仓库', ''];
  Object.keys(obj).sort().forEach(function (k) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) return;
    const v = String(obj[k] == null ? '' : obj[k]);
    if (v === '') return;
    const safe = /^[^\s"'#]+$/.test(v) ? v : '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
    lines.push(k + '=' + safe);
  });
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, lines.join('\n') + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch (e) { /* 忽略 */ }
  return file;
}
function setMany(dataDir, updates) {
  const all = readAll(dataDir);
  Object.keys(updates || {}).forEach(function (k) {
    const v = updates[k];
    if (v === '' || v == null) delete all[k];
    else all[k] = String(v);
  });
  return writeAll(dataDir, all);
}
function remove(dataDir, names) {
  const updates = {};
  (Array.isArray(names) ? names : []).forEach(function (k) { updates[k] = ''; });
  return setMany(dataDir, updates);
}

module.exports = { FILE: 'secrets.env', fileOf, parse, readAll, get, setMany, remove };
