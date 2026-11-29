/* 通用 setting.env：读写、0600、环境变量优先、旧 secrets.env 迁移。 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const settings = require(path.join(__dirname, '..', 'src', 'infra', 'setting-file.js'));

const results = [];
function check(name, fn) {
  try { fn(); results.push([true, name, '']); }
  catch (e) { results.push([false, name, e && e.message ? e.message : String(e)]); }
}
function need(c, m) { if (!c) throw new Error(m); }

['SETTING_FILE', 'PTA_SETTING_FILE', 'SECRETS_FILE', 'PTA_SECRETS_FILE'].forEach(function (k) { delete process.env[k]; });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-setting-'));
try {
  check('读写 KEY=VALUE 并保持 0600', function () {
    const file = settings.setMany(dir, { TELEGRAM_BOT_TOKEN: 'abc', NOTIFY_WEBHOOK: 'https://example.invalid/hook?a=1' });
    need(file === path.join(dir, 'setting.env'), '文件名不是 setting.env：' + file);
    need(fs.existsSync(file), '文件没生成');
    need((fs.statSync(file).mode & 0o777) === 0o600, '权限不是 0600：' + (fs.statSync(file).mode & 0o777).toString(8));
    const all = settings.readAll(dir);
    need(all.TELEGRAM_BOT_TOKEN === 'abc', 'token 读不出');
    need(all.NOTIFY_WEBHOOK === 'https://example.invalid/hook?a=1', '带 = 的值被截断');
  });

  check('引号、反斜杠、换行可原样读回', function () {
    const pass = 'p@ss "quoted" \\ back\nline';
    settings.setMany(dir, { PANEL_PASS: pass });
    need(settings.readAll(dir).PANEL_PASS === pass, '特殊字符没原样读回：' + JSON.stringify(settings.readAll(dir).PANEL_PASS));
  });

  check('环境变量优先于文件', function () {
    process.env.TELEGRAM_BOT_TOKEN = 'env-token';
    const got = settings.get(dir, 'TELEGRAM_BOT_TOKEN');
    delete process.env.TELEGRAM_BOT_TOKEN;
    need(got.value === 'env-token' && got.source === 'env', '环境变量没优先：' + JSON.stringify(got));
    need(settings.get(dir, 'UNKNOWN_KEY').value === '', '未知 key 不该有值');
  });

  check('删除空值不留下 KEY=', function () {
    settings.setMany(dir, { TELEGRAM_BOT_TOKEN: '' });
    need(settings.readAll(dir).TELEGRAM_BOT_TOKEN === undefined, '空值没删除');
  });

  const oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-setting-legacy-'));
  try {
    check('旧 secrets.env 首次写入后并进 setting.env 并删除', function () {
      fs.writeFileSync(path.join(oldDir, 'secrets.env'), 'TELEGRAM_BOT_TOKEN=old-token\nTELEGRAM_CHAT_ID=12345\n', { mode: 0o600 });
      settings.setMany(oldDir, { PANEL_USER: 'admin' });
      const all = settings.readAll(oldDir);
      need(all.TELEGRAM_BOT_TOKEN === 'old-token', '旧 token 没迁过来');
      need(all.TELEGRAM_CHAT_ID === '12345', '旧 chat 没迁过来');
      need(all.PANEL_USER === 'admin', '新值没写进去');
      need(!fs.existsSync(path.join(oldDir, 'secrets.env')), '旧 secrets.env 没删除');
    });
  } finally { fs.rmSync(oldDir, { recursive: true, force: true }); }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

for (const [ok, name, why] of results) console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok ? '' : '  → ' + why));
const failed = results.filter(function (r) { return !r[0]; }).length;
console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
process.exit(failed ? 1 : 0);
