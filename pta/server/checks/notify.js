/* Telegram 通知夹具：本地 mock Bot API，验证发送、跳过、未配置。不连真实 Telegram。 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dns = require('dns');

const ROOT = path.resolve(__dirname, '..', '..');
const { makeNotify } = require(path.join(ROOT, 'server', 'src', 'features', 'notifications', 'service.js'));
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pta-notify-'));
const secretbox = require(path.join(ROOT, 'server', 'src', 'infra', 'secretbox.js'));
const results = [];
const hits = [];
let events = 'error';
let server = null;
let port = 0;

function check(name, fn) {
  return Promise.resolve().then(fn)
    .then(function () { results.push([true, name, '']); })
    .catch(function (e) { results.push([false, name, e && e.message ? e.message.split('\n')[0] : String(e)]); });
}
function need(cond, msg) { if (!cond) throw new Error(msg); }
function listen() {
  return new Promise(function (resolve) {
    server = http.createServer(function (req, res) {
      let body = '';
      req.on('data', function (c) { body += c; });
      req.on('end', function () {
        hits.push({ url: req.url, body: body ? JSON.parse(body) : null });
        if (req.url === '/webhook-redirect') {
          res.writeHead(302, { location: '/webhook-target' }); res.end(); return;
        }
        if (req.url === '/webhook-target') { res.writeHead(200); res.end('ok'); return; }
        if (req.url.indexOf('/redir/') === 0) {
          res.writeHead(302, { location: '/telegram-target' }); res.end(); return;
        }
        if (req.url === '/telegram-target') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return; }
        if (req.url === '/webhook-delay2') {
          const n = hits.filter(function (x) { return x.url === '/webhook-delay2'; }).length;
          if (n === 1) { res.writeHead(500); res.end('delay2 fail'); return; }
          res.writeHead(200); res.end('ok'); return;
        }
        if (req.url === '/webhook-delay') {
          const n = hits.filter(function (x) { return x.url === '/webhook-delay'; }).length;
          if (n === 1) { res.writeHead(500); res.end('delay fail'); return; }
          res.writeHead(200); res.end('ok'); return;
        }
        if (req.url === '/webhook-shared-fail') {
          res.writeHead(500); res.end('shared fail'); return;
        }
        if (req.url === '/webhook-always-fail') {
          res.writeHead(500); res.end('fail'); return;
        }
        if (req.url === '/webhook-flaky') {
          const n = hits.filter(function (x) { return x.url === '/webhook-flaky'; }).length;
          if (n === 1) { res.writeHead(500); res.end('fail'); return; }
          res.writeHead(200); res.end('ok'); return;
        }
        if (/^\/bad\//.test(req.url)) {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, description: 'fixture telegram down' }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result: { message_id: hits.length } }));
      });
    });
    server.listen(0, '127.0.0.1', function () { port = server.address().port; resolve(); });
  });
}
function ctx(cfg) {
  return { DATA_DIR: DATA, one: function () { return { v: JSON.stringify(cfg || { notifyEvents: events }) }; } };
}

async function main() {
  await listen();
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_ALLOWED_USER_ID = '12345';
  process.env.PTA_TELEGRAM_API = 'http://127.0.0.1:' + port;
  delete process.env.PTA_NOTIFY_WEBHOOK;
  const notify = makeNotify(ctx());

  await check('status 回显 token/chat 给已登录面板', async function () {
    const st = notify.status();
    need(st.telegram === true, 'telegram 未识别为已配置');
    need(st.channel === 'telegram', 'channel 不对：' + st.channel);
    need(st.events === 'error', 'events 不对：' + st.events);
    need(st.token === 'test-token', 'token 没回显：' + JSON.stringify(st.token));
    need(st.chat === '12345', 'chat 没回给面板：' + st.chat);
  });

  await check('setting.env 可作为 token 来源', async function () {
    const settings = require(path.join(ROOT, 'server', 'src', 'infra', 'setting-file.js'));
    settings.setMany(DATA, { TELEGRAM_BOT_TOKEN: 'file-token', TELEGRAM_CHAT_ID: '54321' });
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ALLOWED_USER_ID;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_USER_ID;
    const st = makeNotify(ctx()).status();
    if (token !== undefined) process.env.TELEGRAM_BOT_TOKEN = token; else delete process.env.TELEGRAM_BOT_TOKEN;
    if (chat !== undefined) process.env.TELEGRAM_ALLOWED_USER_ID = chat; else delete process.env.TELEGRAM_ALLOWED_USER_ID;
    settings.setMany(DATA, { TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' });
    need(st.telegram === true && st.source === 'file' && st.chat === '54321', '文件来源没生效：' + JSON.stringify(st));
  });

  await check('失败事件发到 Telegram', async function () {
    const r = await notify.send('publish.failed', 'SEEDPOD 发布失败 · q_0001');
    need(r.ok === true && r.channel === 'telegram', '发送结果不对：' + JSON.stringify(r));
    need(hits.length === 1, '请求次数不对：' + hits.length);
    need(hits[0].url === '/bottest-token/sendMessage', 'Bot API 路径不对：' + hits[0].url);
    need(hits[0].body.chat_id === '12345', 'chat_id 不对：' + hits[0].body.chat_id);
    need(hits[0].body.text.indexOf('发布失败') >= 0, '消息内容不对：' + hits[0].body.text);
  });

  await check('非失败事件默认跳过', async function () {
    const r = await notify.send('scheduler.run', '调度完成');
    need(r.skipped === true && r.reason === 'not_error', '非失败事件没跳过：' + JSON.stringify(r));
    need(hits.length === 1, '跳过时不该发请求');
  });

  await check('测试通知强制发送', async function () {
    const r = await notify.send('test', 'SEEDPOD 通知测试', {}, { force: true });
    need(r.ok === true, '测试发送失败：' + JSON.stringify(r));
    need(hits.length === 2, '测试请求次数不对：' + hits.length);
    need(hits[1].body.text.indexOf('通知测试') >= 0, '测试内容不对');
  });

  await check('Telegram 失败时 webhook 兜底', async function () {
    const prev = process.env.PTA_TELEGRAM_API;
    process.env.PTA_TELEGRAM_API = 'http://127.0.0.1:' + port + '/bad';
    const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyWebhook: 'http://127.0.0.1:' + port + '/webhook' }));
    const r = await n2.send('publish.failed', 'fallback test');
    if (prev === undefined) delete process.env.PTA_TELEGRAM_API; else process.env.PTA_TELEGRAM_API = prev;
    need(r.ok === true && r.channel === 'webhook', '没走 webhook：' + JSON.stringify(r));
    need(hits[hits.length - 1].body.event === 'publish.failed', 'webhook 事件不对：' + JSON.stringify(hits[hits.length - 1].body));
  });

  await check('webhook 302 不跟随，目标地址一次都不打', async function () {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ALLOWED_USER_ID;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_USER_ID;
    const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyWebhook: 'http://127.0.0.1:' + port + '/webhook-redirect' }));
    const r = await n2.send('publish.failed', 'redirect webhook', {}, { force: true, webhookRetries: 0 });
    if (token !== undefined) process.env.TELEGRAM_BOT_TOKEN = token;
    if (chat !== undefined) process.env.TELEGRAM_ALLOWED_USER_ID = chat;
    need(r.ok === false && /跳转/.test(String(r.error || '')), '302 没报错：' + JSON.stringify(r));
    need(hits.filter(function (x) { return x.url === '/webhook-target'; }).length === 0, '302 之后仍跟到了目标');
  });

  await check('Telegram API 302 不跟随', async function () {
    const prev = process.env.PTA_TELEGRAM_API;
    process.env.PTA_TELEGRAM_API = 'http://127.0.0.1:' + port + '/redir';
    const n2 = makeNotify(ctx({ notifyEvents: 'error' }));
    const r = await n2.send('publish.failed', 'telegram redirect', {}, { force: true });
    if (prev === undefined) delete process.env.PTA_TELEGRAM_API; else process.env.PTA_TELEGRAM_API = prev;
    need(r.ok === false && /跳转/.test(String(r.error || '')), 'Telegram 302 没报错：' + JSON.stringify(r));
    need(hits.filter(function (x) { return x.url === '/telegram-target'; }).length === 0, 'Telegram 302 之后仍跟到了目标');
  });

  await check('webhook 域名解析到内网时拒绝且不发请求', async function () {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ALLOWED_USER_ID;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_USER_ID;
    const real = dns.promises.lookup;
    dns.promises.lookup = async function (h) {
      if (String(h || '').toLowerCase() === 'notify-internal.example') return [{ address: '10.0.0.9', family: 4 }];
      return real(h);
    };
    const before = hits.length;
    try {
      const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyWebhook: 'http://notify-internal.example/hook' }));
      const r = await n2.send('publish.failed', 'rebind webhook', {}, { force: true, webhookRetries: 0 });
      need(r.ok === false && /内网/.test(String(r.error || '')), '内网解析没拦住：' + JSON.stringify(r));
      need(hits.length === before, '拦住后仍发了请求：' + (hits.length - before));
    } finally {
      dns.promises.lookup = real;
      if (token !== undefined) process.env.TELEGRAM_BOT_TOKEN = token;
      if (chat !== undefined) process.env.TELEGRAM_ALLOWED_USER_ID = chat;
    }
  });

  await check('webhook 密文配置能正常读取', async function () {
    const key = secretbox.loadKey(DATA);
    const url = 'http://127.0.0.1:' + port + '/webhook';
    const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyWebhookEnc: secretbox.encrypt(url, key.key) }));
    const cfg = n2.readCfg();
    need(cfg.webhook === url, '密文 webhook 没解开：' + cfg.webhook);
    need(n2.status().webhook === true, '密文 webhook 状态不对');
  });

  await check('webhook 失败按次数重试', async function () {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ALLOWED_USER_ID;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_USER_ID;
    const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyWebhook: 'http://127.0.0.1:' + port + '/webhook-flaky' }));
    const r = await n2.send('publish.failed', 'retry webhook', {}, { force: true, webhookRetries: 1, webhookDelayMs: 0 });
    if (token === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = token;
    if (chat === undefined) delete process.env.TELEGRAM_ALLOWED_USER_ID; else process.env.TELEGRAM_ALLOWED_USER_ID = chat;
    need(r.ok === true && r.channel === 'webhook' && r.attempts === 2, 'webhook 重试不对：' + JSON.stringify(r));
    const got = hits.filter(function (x) { return x.url === '/webhook-flaky'; });
    need(got.length === 2, 'webhook 请求次数不对：' + got.length);
  });

  await check('webhook 重试有上限', async function () {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ALLOWED_USER_ID;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_USER_ID;
    const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyWebhook: 'http://127.0.0.1:' + port + '/webhook-always-fail' }));
    const before = hits.filter(function (x) { return x.url === '/webhook-always-fail'; }).length;
    const r = await n2.send('publish.failed', 'always fail', {}, { force: true, webhookRetries: 99, webhookDelayMs: 0 });
    if (token === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = token;
    if (chat === undefined) delete process.env.TELEGRAM_ALLOWED_USER_ID; else process.env.TELEGRAM_ALLOWED_USER_ID = chat;
    const after = hits.filter(function (x) { return x.url === '/webhook-always-fail'; }).length;
    need(r.ok === false && r.attempts === 4, '重试上限不对：' + JSON.stringify(r));
    need(after - before === 4, '实际请求次数不对：' + (after - before));
  });

  await check('Telegram 和 webhook 同时失败返回错误', async function () {
    const api = process.env.PTA_TELEGRAM_API;
    process.env.PTA_TELEGRAM_API = 'http://127.0.0.1:' + port + '/bad';
    const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyWebhook: 'http://127.0.0.1:' + port + '/webhook-always-fail' }));
    const r = await n2.send('publish.failed', 'both fail', {}, { force: true, webhookRetries: 0 });
    if (api === undefined) delete process.env.PTA_TELEGRAM_API; else process.env.PTA_TELEGRAM_API = api;
    need(r.ok === false && r.channel === 'webhook', '双通道失败结果不对：' + JSON.stringify(r));
  });

  await check('Telegram 关闭后自动切到 webhook', async function () {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ALLOWED_USER_ID;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_USER_ID;
    const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyWebhook: 'http://127.0.0.1:' + port + '/webhook' }));
    const st = n2.status();
    need(st.channel === 'webhook' && st.telegram === false && st.webhook === true, '渠道切换状态不对：' + JSON.stringify(st));
    const before = hits.length;
    const r = await n2.send('publish.failed', 'webhook switch', {}, { force: true });
    if (token === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = token;
    if (chat === undefined) delete process.env.TELEGRAM_ALLOWED_USER_ID; else process.env.TELEGRAM_ALLOWED_USER_ID = chat;
    need(r.ok === true && r.channel === 'webhook', '没切到 webhook：' + JSON.stringify(r));
    need(hits.length === before + 1 && hits[hits.length - 1].url === '/webhook', 'webhook 请求不对');
  });

  await check('webhook 默认重试一次并等待退避', async function () {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ALLOWED_USER_ID;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_USER_ID;
    const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyWebhook: 'http://127.0.0.1:' + port + '/webhook-delay' }));
    const t = Date.now();
    const r = await n2.send('publish.failed', 'delay retry', {}, { force: true, webhookDelayMs: 80 });
    if (token === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = token;
    if (chat === undefined) delete process.env.TELEGRAM_ALLOWED_USER_ID; else process.env.TELEGRAM_ALLOWED_USER_ID = chat;
    need(r.ok === true && r.channel === 'webhook' && r.attempts === 2, '默认重试结果不对：' + JSON.stringify(r));
    need(Date.now() - t >= 70, '重试没有退避等待：' + (Date.now() - t));
  });

  await check('双通道失败后进入冷却，不重复打接口', async function () {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ALLOWED_USER_ID;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_USER_ID;
    const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyWebhook: 'http://127.0.0.1:' + port + '/webhook-always-fail' }));
    const before = hits.length;
    const r1 = await n2.send('publish.failed', 'fail once', {}, { webhookRetries: 0 });
    const afterFirst = hits.length;
    const r2 = await n2.send('publish.failed', 'fail twice', {}, { webhookRetries: 0 });
    if (token === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = token;
    if (chat === undefined) delete process.env.TELEGRAM_ALLOWED_USER_ID; else process.env.TELEGRAM_ALLOWED_USER_ID = chat;
    need(r1.ok === false && afterFirst === before + 1, '首次失败请求数不对：' + JSON.stringify({ r: r1, hits: afterFirst - before }));
    need(r2.ok === false && r2.skipped === true && r2.reason === 'cooldown', '没进入冷却：' + JSON.stringify(r2));
    need(hits.length === afterFirst, '冷却期又打了接口：' + (hits.length - afterFirst));
  });

  await check('冷却到期后重发成功并清掉冷却', async function () {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ALLOWED_USER_ID;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_USER_ID;
    const prevCd = process.env.PTA_NOTIFY_COOLDOWN_MS;
    process.env.PTA_NOTIFY_COOLDOWN_MS = '100';
    const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyWebhook: 'http://127.0.0.1:' + port + '/webhook-delay2' }));
    const r1 = await n2.send('publish.failed', 'delay2 first', {}, { webhookRetries: 0 });
    const r2 = await n2.send('publish.failed', 'delay2 cooldown', {}, { webhookRetries: 0 });
    await new Promise(function (r) { setTimeout(r, 140); });
    const r3 = await n2.send('publish.failed', 'delay2 after', {}, { webhookRetries: 0 });
    const r4 = await n2.send('publish.failed', 'delay2 clear', {}, { webhookRetries: 0 });
    if (prevCd === undefined) delete process.env.PTA_NOTIFY_COOLDOWN_MS; else process.env.PTA_NOTIFY_COOLDOWN_MS = prevCd;
    if (token === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = token;
    if (chat === undefined) delete process.env.TELEGRAM_ALLOWED_USER_ID; else process.env.TELEGRAM_ALLOWED_USER_ID = chat;
    need(r1.ok === false, '首次应失败：' + JSON.stringify(r1));
    need(r2.skipped === true && r2.reason === 'cooldown', '冷却没生效：' + JSON.stringify(r2));
    need(r3.ok === true && r3.channel === 'webhook', '冷却到期没恢复：' + JSON.stringify(r3));
    need(r4.ok === true && r4.skipped !== true, '成功后冷却没清：' + JSON.stringify(r4));
  });

  await check('同一 webhook 的多个实例共享冷却', async function () {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chat = process.env.TELEGRAM_ALLOWED_USER_ID;
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_USER_ID;
    const cfg = ctx({ notifyEvents: 'error', notifyWebhook: 'http://127.0.0.1:' + port + '/webhook-shared-fail' });
    const a = makeNotify(cfg);
    const b = makeNotify(cfg);
    const before = hits.length;
    const r1 = await a.send('publish.failed', 'shared fail', {}, { webhookRetries: 0 });
    const r2 = await b.send('publish.failed', 'shared cooldown', {}, { webhookRetries: 0 });
    if (token === undefined) delete process.env.TELEGRAM_BOT_TOKEN; else process.env.TELEGRAM_BOT_TOKEN = token;
    if (chat === undefined) delete process.env.TELEGRAM_ALLOWED_USER_ID; else process.env.TELEGRAM_ALLOWED_USER_ID = chat;
    need(r1.ok === false, '首次应失败');
    need(r2.skipped === true && r2.reason === 'cooldown', '另一实例没共享冷却：' + JSON.stringify(r2));
    need(hits.length === before + 1, '共享冷却仍重复请求：' + (hits.length - before));
  });

  await check('events=off 全部跳过', async function () {
    events = 'off';
    const before = hits.length;
    const r = await notify.send('publish.failed', '不会发');
    need(r.skipped === true && r.reason === 'off', 'off 没跳过：' + JSON.stringify(r));
    need(hits.length === before, 'off 时不该发请求');
  });

  await check('面板加密配置兜底', async function () {
    events = 'error';
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ALLOWED_USER_ID;
    const key = secretbox.loadKey(DATA);
    const enc = secretbox.encrypt('cfg-token', key.key);
    const n2 = makeNotify(ctx({ notifyEvents: 'error', notifyTgToken: enc, notifyTgChat: '777' }));
    const st = n2.status();
    need(st.telegram === true && st.source === 'config' && st.chat === '777', '面板配置没生效：' + JSON.stringify(st));
    const r = await n2.send('test', 'config test', {}, { force: true });
    need(r.ok === true, '面板配置发送失败：' + JSON.stringify(r));
    need(hits[hits.length - 1].body.chat_id === '777', 'chat_id 不对：' + hits[hits.length - 1].body.chat_id);
  });

  await check('没有 token 时返回 no_channel', async function () {
    events = 'error';
    delete process.env.TELEGRAM_BOT_TOKEN;
    const n2 = makeNotify(ctx());
    need(n2.status().telegram === false, '没 token 仍显示已配置');
    const r = await n2.send('test', 'x', {}, { force: true });
    need(r.skipped === true && r.reason === 'no_channel', '没 token 没跳过：' + JSON.stringify(r));
  });

  if (server) server.close();
  results.forEach(function (r) {
    console.log((r[0] ? 'PASS  ' : 'FAIL  ') + r[1] + (r[2] ? '  → ' + r[2] : ''));
  });
  const failed = results.filter(function (r) { return !r[0]; }).length;
  console.log('\n' + (results.length - failed) + '/' + results.length + ' 通过');
  process.exit(failed ? 1 : 0);
}

main().catch(function (e) {
  console.error('检查脚本自身出错：' + (e && e.message ? e.message : String(e)));
  if (server) server.close();
  process.exit(1);
});
