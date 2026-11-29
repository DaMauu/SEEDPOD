/* 通知配置与测试。token 环境变量优先，其次 data/setting.env。 */
const settings = require('../infra/setting-file');

module.exports = function (app, ctx) {
  const { one, db, ok, bad, DATA_DIR } = ctx;
  const notify = ctx.notify;
  const now = () => new Date().toISOString();

  function readCfg() {
    const row = one("SELECT v FROM meta WHERE k = 'config'");
    return JSON.parse(row ? row.v : 'null') || {};
  }
  function saveCfg(next) {
    db.prepare("INSERT INTO meta(k, v) VALUES('config', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v")
      .run(JSON.stringify(next));
  }

  app.get('/api/notify', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    return ok(notify.status());
  });

  app.put('/api/notify', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const b = req.body || {};
    const cfg = readCfg();
    const updates = {};
    if (b.events !== undefined) {
      const e = String(b.events);
      if (['off', 'error', 'always'].indexOf(e) < 0) return bad(reply, 'BAD_REQUEST', 'events 只能是 off / error / always');
      cfg.notifyEvents = e;
    }
    if (b.webhook !== undefined) {
      const u = String(b.webhook || '').trim();
      if (u && !/^https?:\/\//i.test(u)) return bad(reply, 'BAD_WEBHOOK', 'webhook 必须是 http/https');
      updates.NOTIFY_WEBHOOK = u.slice(0, 500);
      delete cfg.notifyWebhookEnc;
      delete cfg.notifyWebhook;
    }
    if (b.clearTelegram) {
      updates.TELEGRAM_BOT_TOKEN = '';
      updates.TELEGRAM_CHAT_ID = '';
      delete cfg.notifyTgToken;
      delete cfg.notifyTgChat;
    } else {
      if (b.telegramToken !== undefined) {
        const tok = String(b.telegramToken || '').trim();
        if (tok) updates.TELEGRAM_BOT_TOKEN = tok.slice(0, 200);
      }
      if (b.telegramChat !== undefined) {
        const chat = String(b.telegramChat || '').trim();
        if (chat && !/^-?\d{3,25}$/.test(chat)) return bad(reply, 'BAD_CHAT', 'chat id 只能是数字（可带负号）');
        updates.TELEGRAM_CHAT_ID = chat.slice(0, 40);
      }
    }
    if (updates.TELEGRAM_BOT_TOKEN !== undefined) delete cfg.notifyTgToken;
    if (updates.TELEGRAM_CHAT_ID !== undefined) delete cfg.notifyTgChat;
    if (Object.keys(updates).length) {
      try { settings.setMany(DATA_DIR, updates); }
      catch (e) { return bad(reply, 'STORAGE_FAILED', 'setting.env 写入失败：检查数据目录权限', 500); }
    }
    cfg.notifyUpdatedAt = now();
    saveCfg(cfg);
    return ok(reply, notify.status());
  });

  app.post('/api/notify/test', async (req, reply) => {
    const r = await notify.send('test', 'SEEDPOD 通知测试 · ' + now(), {}, { force: true });
    if (r.skipped) return bad(reply, 'NO_CHANNEL', '通知通道未配置：环境变量或 data/setting.env 缺 Telegram token/chat', 409);
    if (!r.ok) return bad(reply, 'NOTIFY_FAILED', r.error || '发送失败', 502);
    return ok(reply, { channel: r.channel, status: r.status });
  });
};
