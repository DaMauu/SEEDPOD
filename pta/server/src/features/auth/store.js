/* 面板账号：data/setting.env。
   密码优先用明文 PANEL_PASS；旧账号迁移时先存 PANEL_PASS_HASH（scrypt JSON），
   下次在面板改密码会自动换成明文。旧 data/auth.json 只作兼容读取，不再写入。
   环境变量 PANEL_USER/PTA_USER、PANEL_PASS/PTA_PASS 只在没有账号时初始化，
   或在密码校验通过后以明文迁到 setting.env。 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const settings = require('../../infra/setting-file');

const LEGACY_VERSION = 1;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };

function validUser(user) {
  return /^[^\s\u0000-\u001F\u007F]{1,64}$/.test(String(user || ''));
}

function hashPassword(pass) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pass), salt, SCRYPT.keylen, SCRYPT);
  return { algo: 'scrypt', N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, salt: salt.toString('base64'), hash: hash.toString('base64') };
}

function verifyPassword(pass, rec) {
  if (!rec || rec.algo !== 'scrypt' || !rec.salt || !rec.hash) return false;
  try {
    const salt = Buffer.from(rec.salt, 'base64');
    const want = Buffer.from(rec.hash, 'base64');
    const got = crypto.scryptSync(String(pass), salt, want.length, { N: rec.N, r: rec.r, p: rec.p, maxmem: 64 * 1024 * 1024 });
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  } catch (e) { return false; }
}

function parseHash(text) {
  try {
    const rec = JSON.parse(String(text || ''));
    if (!rec || rec.algo !== 'scrypt' || !rec.salt || !rec.hash) return null;
    return rec;
  } catch (e) { return null; }
}

function safeEqual(a, b) {
  const left = crypto.createHash('sha256').update(String(a)).digest();
  const right = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(left, right);
}

function makeAuth(DATA_DIR) {
  const FILE = path.join(DATA_DIR, 'auth.json');

  function readLegacy() {
    let doc;
    try { doc = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { return null; }
    if (!doc || doc.version !== LEGACY_VERSION || !validUser(doc.user)) return null;
    if (!doc.pass || doc.pass.algo !== 'scrypt' || !doc.pass.salt || !doc.pass.hash) return null;
    return { user: doc.user, hash: doc.pass, updatedAt: doc.updatedAt || '', source: 'legacy' };
  }
  function readFileCreds() {
    const all = settings.readAll(DATA_DIR);
    const user = String(all.PANEL_USER || '').trim();
    if (!validUser(user)) return null;
    const pass = String(all.PANEL_PASS || '');
    const hash = parseHash(all.PANEL_PASS_HASH);
    if (!pass && !hash) return null;
    const rec = { user: user, updatedAt: String(all.PANEL_UPDATED_AT || ''), source: 'file' };
    if (pass) rec.pass = pass; else rec.hash = hash;
    return rec;
  }
  function get() {
    return readFileCreds() || readLegacy();
  }
  function writePlain(user, pass) {
    const updatedAt = new Date().toISOString();
    settings.setMany(DATA_DIR, { PANEL_USER: String(user), PANEL_PASS: String(pass), PANEL_PASS_HASH: '', PANEL_UPDATED_AT: updatedAt });
    return updatedAt;
  }
  function writeHash(user, hash) {
    const updatedAt = new Date().toISOString();
    settings.setMany(DATA_DIR, { PANEL_USER: String(user), PANEL_PASS: '', PANEL_PASS_HASH: JSON.stringify(hash), PANEL_UPDATED_AT: updatedAt });
    return updatedAt;
  }
  function ensureBootstrap(user, pass) {
    const cur = get();
    if (cur) {
      if (cur.source === 'legacy') {
        if (validUser(user) && String(user).trim() === cur.user && verifyPassword(pass, cur.hash)) writePlain(cur.user, pass);
        else writeHash(cur.user, cur.hash);
        return get();
      }
      return cur;
    }
    if (!validUser(user) || !pass) return null;
    writePlain(String(user).trim(), pass);
    return get();
  }
  function verify(pass, doc) {
    const cur = doc || get();
    if (!cur) return false;
    if (cur.pass !== undefined) return safeEqual(pass, cur.pass);
    return verifyPassword(pass, cur.hash);
  }
  function update(opts) {
    const cur = get();
    if (!cur) return { ok: false, code: 'NO_ACCOUNT', message: '面板账号还不存在' };
    const user = opts && opts.user !== undefined ? String(opts.user).trim() : cur.user;
    if (!validUser(user)) return { ok: false, code: 'BAD_USER', message: '用户名不能为空、不能有空格，最多 64 字' };
    const newPass = opts && opts.newPass ? String(opts.newPass) : '';
    if (newPass && (newPass.length < 8 || newPass.length > 200)) return { ok: false, code: 'BAD_PASS', message: '新密码至少 8 位，最多 200 位' };
    let updatedAt;
    if (newPass) updatedAt = writePlain(user, newPass);
    else if (cur.pass !== undefined) updatedAt = writePlain(user, cur.pass);
    else updatedAt = writeHash(user, cur.hash);
    return { ok: true, user: user, passwordChanged: !!newPass, updatedAt: updatedAt, source: 'file', passwordPlain: !!(newPass || cur.pass !== undefined) };
  }
  function status() {
    if (readFileCreds()) return { ok: true, source: 'file' };
    if (fs.existsSync(FILE)) return readLegacy() ? { ok: true, source: 'legacy' } : { ok: false, reason: 'AUTH_BROKEN' };
    return { ok: false, reason: 'NO_ACCOUNT' };
  }

  return { FILE: FILE, STORE_FILE: settings.FILE, get: get, status: status, ensureBootstrap: ensureBootstrap, verify: verify, update: update, validUser: validUser };
}

module.exports = makeAuth;
module.exports.makeAuth = makeAuth;
module.exports.validUser = validUser;
module.exports.hashPassword = hashPassword;
module.exports.verifyPassword = verifyPassword;
module.exports.parseHash = parseHash;
module.exports.VERSION = LEGACY_VERSION;
