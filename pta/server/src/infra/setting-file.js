/* 通用明文设置/密钥文件：data/setting.env（KEY=VALUE）。
   不加密，默认 0600，由安装机器的用户负责保护。
   旧 data/secrets.env 只作兼容：首次写入时并入 setting.env，然后删掉旧文件。
   环境变量是否优先由调用方决定（通知读取时环境变量优先）。 */
const fs = require('fs');
const path = require('path');
const env = require('./env');

const FILE = 'setting.env';
const LEGACY_FILE = 'secrets.env';

function explicitFile() {
  const p = String(env.read('SETTING_FILE', 'PTA_SETTING_FILE') || env.read('SECRETS_FILE', 'PTA_SECRETS_FILE') || '').trim();
  return p ? path.resolve(p) : '';
}
function fileOf(dataDir) {
  const explicit = explicitFile();
  if (explicit) return explicit;
  return path.join(path.resolve(dataDir || '.'), FILE);
}
function legacyFileOf(dataDir) {
  if (explicitFile()) return '';
  return path.join(path.resolve(dataDir || '.'), LEGACY_FILE);
}
function unquote(raw) {
  const val = String(raw == null ? '' : raw).trim();
  if (val.length >= 2 && val.charAt(0) === '"' && val.charAt(val.length - 1) === '"') {
    return val.slice(1, -1).replace(/\\(.)/g, function (m, c) {
      if (c === 'n') return '\n';
      if (c === 'r') return '\r';
      return c;
    });
  }
  if (val.length >= 2 && val.charAt(0) === "'" && val.charAt(val.length - 1) === "'") return val.slice(1, -1);
  return val;
}
function parse(text) {
  const out = {};
  String(text || '').split(/\r?\n/).forEach(function (line) {
    const s = line.trim();
    if (!s || s.charAt(0) === '#') return;
    const eq = s.indexOf('=');
    if (eq <= 0) return;
    const key = s.slice(0, eq).trim().replace(/^export\s+/, '');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return;
    out[key] = unquote(s.slice(eq + 1));
  });
  return out;
}
function readFile(file) {
  try { return parse(fs.readFileSync(file, 'utf8')); } catch (e) { return {}; }
}
function readAll(dataDir) {
  const file = fileOf(dataDir);
  if (fs.existsSync(file)) return readFile(file);
  const legacy = legacyFileOf(dataDir);
  return legacy ? readFile(legacy) : {};
}
function get(dataDir, name) {
  const key = String(name || '');
  const envVal = process.env[key];
  if (envVal !== undefined && envVal !== '') return { value: String(envVal), source: 'env' };
  const val = readAll(dataDir)[key];
  if (val !== undefined && val !== '') return { value: String(val), source: 'file' };
  return { value: '', source: '' };
}
function quote(v) {
  return '"' + String(v)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n') + '"';
}
function writeAll(dataDir, obj) {
  const file = fileOf(dataDir);
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const lines = ['# SEEDPOD 通用设置/密钥文件（明文，0600）', '# 机器用户自行保护；不要提交到仓库', ''];
  Object.keys(obj).sort().forEach(function (k) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) return;
    const v = String(obj[k] == null ? '' : obj[k]);
    if (v === '') return;
    const safe = /^[^\s"'#]+$/.test(v) ? v : quote(v);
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
  const file = writeAll(dataDir, all);
  const legacy = legacyFileOf(dataDir);
  if (legacy && fs.existsSync(legacy)) {
    try { fs.unlinkSync(legacy); } catch (e) { /* 下次读取以 setting.env 为准 */ }
  }
  return file;
}
function remove(dataDir, names) {
  const updates = {};
  (Array.isArray(names) ? names : []).forEach(function (k) { updates[k] = ''; });
  return setMany(dataDir, updates);
}

module.exports = { FILE: FILE, LEGACY_FILE: LEGACY_FILE, fileOf, legacyFileOf, parse, readAll, get, setMany, remove };
