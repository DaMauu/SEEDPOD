/* 面板账号：setting.env 明文存取、0600、旧 auth.json 兼容迁移。纯临时目录。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const makeAuth = require('../src/features/auth/store');

const results = [];
function check(name, fn) {
  try { fn(); results.push([true, name, '']); }
  catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); }
}
function need(c, m) { if (!c) throw new Error(m); }

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-auth-'));
const auth = makeAuth(DATA);
const LEGACY = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-auth-legacy-'));
const HASHFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-auth-hash-'));
const PROMOTE = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-auth-promote-'));

check('首次初始化写 setting.env，明文账号 0600', function () {
  need(auth.status().reason === 'NO_ACCOUNT', '空目录不该有账号');
  const d = auth.ensureBootstrap('admin', 'old-pass-123');
  need(d && d.user === 'admin' && d.source === 'file', '初始化失败：' + JSON.stringify(d));
  need(auth.verify('old-pass-123', d) === true, '正确密码验不过');
  need(auth.verify('wrong', d) === false, '错误密码通过了');
  const file = path.join(DATA, 'setting.env');
  need(fs.existsSync(file), '没生成 setting.env');
  need(!fs.existsSync(path.join(DATA, 'auth.json')), '不该再写 auth.json');
  need((fs.statSync(file).mode & 0o777) === 0o600, 'setting.env 权限不是 0600');
  const text = fs.readFileSync(file, 'utf8');
  need(text.indexOf('PANEL_USER=admin') >= 0, 'setting.env 里没有用户名');
  need(text.indexOf('PANEL_PASS=old-pass-123') >= 0, 'setting.env 里没有明文密码');
  need(text.indexOf('PANEL_PASS_HASH=') < 0, '新装不该生成密码哈希');
});

check('改名/改密后旧密码失效，环境变量不再覆盖', function () {
  const r = auth.update({ user: 'new-admin', newPass: 'new-pass-456' });
  need(r.ok && r.user === 'new-admin' && r.source === 'file', '更新失败：' + JSON.stringify(r));
  need(auth.verify('old-pass-123') === false, '旧密码还能用');
  need(auth.verify('new-pass-456') === true, '新密码不能用');
  const again = auth.ensureBootstrap('admin', 'old-pass-123');
  need(again && again.user === 'new-admin', '环境变量覆盖了面板账号');
  const text = fs.readFileSync(path.join(DATA, 'setting.env'), 'utf8');
  need(text.indexOf('PANEL_PASS=new-pass-456') >= 0, '新密码没写进 setting.env');
});

check('非法用户名/短密码被拒绝', function () {
  need(auth.update({ user: 'bad user', newPass: '' }).code === 'BAD_USER', '空格用户名没拦住');
  need(auth.update({ user: 'new-admin', newPass: '1234567' }).code === 'BAD_PASS', '短密码没拦住');
});

check('旧 auth.json 可登录，只改用户名要求新密码、改密后写明文', function () {
  const legacyUser = 'legacy-admin';
  const legacyPass = 'legacy-pass-123';
  const doc = { version: 1, user: legacyUser, pass: makeAuth.hashPassword(legacyPass), updatedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(LEGACY, 'auth.json'), JSON.stringify(doc), { mode: 0o600 });
  const old = makeAuth(LEGACY);
  const st = old.status();
  need(st.ok && st.source === 'legacy', '旧账号没识别：' + JSON.stringify(st));
  need(old.verify(legacyPass) === true, '旧密码验不过');
  const r1 = old.update({ user: 'legacy-new', newPass: '' });
  need(r1.code === 'NEED_PASS', '只改用户名应要求新密码：' + JSON.stringify(r1));
  need(!fs.existsSync(path.join(LEGACY, 'setting.env')), '不该主动写哈希文件');
  const r2 = old.update({ user: 'legacy-new', newPass: 'new-pass-789' });
  need(r2.ok && r2.passwordPlain === true, '改密没写明文：' + JSON.stringify(r2));
  need(old.verify(legacyPass) === false, '迁移后旧密码还能用');
  need(old.verify('new-pass-789') === true, '迁移后新密码不能用');
  const plainText = fs.readFileSync(path.join(LEGACY, 'setting.env'), 'utf8');
  need(plainText.indexOf('PANEL_PASS=new-pass-789') >= 0, '新密码没写成明文');
  need(plainText.indexOf('PANEL_PASS_HASH=') < 0, '迁移后不该保留哈希');
});

check('登录成功时可把旧哈希自动换成明文', function () {
  const user = 'promote-admin';
  const pass = 'promote-pass-123';
  const settings = require('../src/infra/setting-file');
  settings.setMany(PROMOTE, { PANEL_USER: user, PANEL_PASS_HASH: JSON.stringify(makeAuth.hashPassword(pass)), PANEL_UPDATED_AT: new Date().toISOString() });
  const a = makeAuth(PROMOTE);
  need(a.verify(pass) === true, '旧哈希密码验不过');
  need(a.promotePlain('wrong') === false, '错误密码不该转明文');
  need(a.promotePlain(pass) === true, '登录密码没转明文');
  const text = fs.readFileSync(path.join(PROMOTE, 'setting.env'), 'utf8');
  need(text.indexOf('PANEL_PASS=' + pass) >= 0, 'setting.env 里没有明文');
  need(text.indexOf('PANEL_PASS_HASH=') < 0, '旧哈希没删除');
  need(a.verify(pass) === true, '转明文后密码不能用');
});

check('setting.env 里的旧哈希仍可登录，改密后写明文', function () {
  const user = 'hash-admin';
  const pass = 'hash-pass-123';
  const settings = require('../src/infra/setting-file');
  settings.setMany(HASHFILE, { PANEL_USER: user, PANEL_PASS_HASH: JSON.stringify(makeAuth.hashPassword(pass)), PANEL_UPDATED_AT: new Date().toISOString() });
  const a = makeAuth(HASHFILE);
  const st = a.status();
  need(st.ok && st.source === 'file', '旧哈希文件没识别：' + JSON.stringify(st));
  need(a.verify(pass) === true, '旧哈希密码验不过');
  need(a.update({ user: user, newPass: '' }).code === 'NEED_PASS', '只改用户名应要求新密码');
  const r = a.update({ user: user, newPass: 'plain-pass-456' });
  need(r.ok && r.passwordPlain === true, '改密没变明文：' + JSON.stringify(r));
  need(a.verify(pass) === false, '改密后旧密码还能用');
  need(a.verify('plain-pass-456') === true, '改密后新密码不能用');
  const text = fs.readFileSync(path.join(HASHFILE, 'setting.env'), 'utf8');
  need(text.indexOf('PANEL_PASS=plain-pass-456') >= 0, '新密码没写成明文');
  need(text.indexOf('PANEL_PASS_HASH=') < 0, '改密后没删哈希');
});

try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
try { fs.rmSync(LEGACY, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
try { fs.rmSync(HASHFILE, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
try { fs.rmSync(PROMOTE, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
const pass = results.filter(function (r) { return r[0]; }).length;
results.forEach(function (r) { console.log((r[0] ? 'PASS  ' : 'FAIL  ') + r[1] + (r[2] ? '  → ' + r[2] : '')); });
console.log('\n' + pass + '/' + results.length + ' 通过');
process.exit(pass === results.length ? 0 : 1);
