/* 安全相关检查：TOTP（RFC 6238 向量）与凭据加密，全程离线。 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const box = require(path.join(ROOT, 'server', 'src', 'infra', 'secretbox.js'));
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');

const results = [];
function check(name, fn) {
  try { fn(); results.push([true, name, '']); }
  catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); }
}
function need(cond, msg) { if (!cond) throw new Error(msg); }

check('凭据加密往返', () => {
  const key = crypto.randomBytes(32);
  const plain = 'p@ssw0rd-测试-2FA';
  const enc = box.encrypt(plain, key);
  need(/^v2:[0-9a-f]{8}:/.test(enc), '密文格式不对');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  const v1 = 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
  need(box.decrypt(v1, key) === plain, 'v1 旧密文解不开');
  need(enc.indexOf(plain) < 0, '密文里出现了明文');
  need(box.decrypt(enc, key) === plain, '解密回不来');
  const key2 = crypto.randomBytes(32);
  let failed = false;
  try { box.decrypt(enc, key2); } catch (e) { failed = true; }
  need(failed, '换错密钥居然解开了');
  const e1 = box.encrypt(plain, key), e2 = box.encrypt(plain, key);
  need(e1 !== e2, '同样明文两次加密结果相同（IV 没随机）');
});

check('密钥解析', () => {
  const hex = crypto.randomBytes(32).toString('hex');
  need(box.parseKey(hex).length === 32, 'hex 密钥没解对');
  need(box.parseKey(crypto.randomBytes(32).toString('base64')).length === 32, 'base64 密钥没解对');
  need(box.parseKey('short') === null, '短密钥应判为无效');
  need(box.parseKey('') === null, '空密钥应判为无效');
});

check('下载器密码 v2 可读', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-qbpass-'));
  const key = box.loadKey(dir);
  const enc = box.encrypt('qb-pass', key.key);
  const qb = require('../src/features/downloaders/qb');
  const got = qb._dlPass({ pass: enc }, dir);
  fs.rmSync(dir, { recursive: true, force: true });
  need(got === 'qb-pass', 'v2 下载器密码读不出：' + got.slice(0, 12));
});

check('密钥可从独立文件读取', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-key-'));
  const key = crypto.randomBytes(32);
  const file = path.join(dir, 'secret');
  fs.writeFileSync(file, key.toString('hex') + '\n', { mode: 0o600 });
  const prevFile = process.env.PTA_SECRET_FILE, prevEnv = process.env.PTA_SECRET;
  delete process.env.PTA_SECRET;
  process.env.PTA_SECRET_FILE = file;
  try {
    const got = box.loadKey(dir);
    need(got.source === 'secret-file', '来源不对：' + got.source);
    need(got.key.equals(key), 'key 不一致');
    need(got.path === file, '密钥路径不对：' + got.path);
  } finally {
    if (prevFile === undefined) delete process.env.PTA_SECRET_FILE; else process.env.PTA_SECRET_FILE = prevFile;
    if (prevEnv !== undefined) process.env.PTA_SECRET = prevEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

check('显式密钥文件无效时不生成 data/.secret', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-nokey-'));
  const prevFile = process.env.PTA_SECRET_FILE, prevEnv = process.env.PTA_SECRET;
  delete process.env.PTA_SECRET;
  process.env.PTA_SECRET_FILE = path.join(dir, 'missing-secret');
  try {
    const got = box.loadKey(dir);
    need(got.ok === false && got.source === 'invalid-secret-file', '来源不对：' + JSON.stringify({ ok: got.ok, source: got.source }));
    need(got.path === path.join(dir, 'missing-secret'), '无效密钥路径不对：' + got.path);
    need(!fs.existsSync(path.join(dir, '.secret')), '无效密钥文件时不该生成 data/.secret');
    const st = box.status(dir);
    need(st.ok === false && st.source === 'invalid-secret-file', 'status 不对：' + JSON.stringify(st));
    need(st.path === path.join(dir, 'missing-secret'), 'status 密钥路径不对：' + st.path);
  } finally {
    if (prevFile === undefined) delete process.env.PTA_SECRET_FILE; else process.env.PTA_SECRET_FILE = prevFile;
    if (prevEnv !== undefined) process.env.PTA_SECRET = prevEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(r => !r[0]).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
