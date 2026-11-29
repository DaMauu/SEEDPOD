/* 通用 secrets.env：读写、0600、环境变量优先。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const secrets = require(path.join(__dirname, '..', 'src', 'infra', 'secrets-file.js'));

const results = [];
function check(name, fn) {
  try { fn(); results.push([true, name, '']); }
  catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); }
}
function need(c, m) { if (!c) throw new Error(m); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-secrets-'));
try {
  check('读写 KEY=VALUE 并保持 0600', function () {
    const file = secrets.setMany(dir, { TELEGRAM_BOT_TOKEN: 'abc', NOTIFY_WEBHOOK: 'https://example.invalid/hook?a=1' });
    need(fs.existsSync(file), '文件没生成');
    need((fs.statSync(file).mode & 0o777) === 0o600, '权限不是 0600：' + (fs.statSync(file).mode & 0o777).toString(8));
    const all = secrets.readAll(dir);
    need(all.TELEGRAM_BOT_TOKEN === 'abc', 'token 读不出');
    need(all.NOTIFY_WEBHOOK === 'https://example.invalid/hook?a=1', '带 = 的值被截断');
  });

  check('环境变量优先于文件', function () {
    process.env.TELEGRAM_BOT_TOKEN = 'env-token';
    const got = secrets.get(dir, 'TELEGRAM_BOT_TOKEN');
    delete process.env.TELEGRAM_BOT_TOKEN;
    need(got.value === 'env-token' && got.source === 'env', '环境变量没优先：' + JSON.stringify(got));
    need(secrets.get(dir, 'UNKNOWN_KEY').value === '', '未知 key 不该有值');
  });

  check('删除空值不留下 KEY=', function () {
    secrets.setMany(dir, { TELEGRAM_BOT_TOKEN: '' });
    need(secrets.readAll(dir).TELEGRAM_BOT_TOKEN === undefined, '空值没删除');
  });
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
