# 密钥与轮换

## 现状

- 面板账号、通知 Bot Token / Chat ID / webhook：`data/setting.env`（明文 `KEY=VALUE`，0600）；通知环境变量优先，面板账号环境变量只用于初始化/迁移。
- 旧 `data/secrets.env` 会在首次写入时并入 `setting.env` 后删除；旧 `data/auth.json`（scrypt 哈希）只作登录兼容，改一次密码即迁到 `setting.env`。
- 站点 cookie、下载器密码：`secretbox` AES-256-GCM，密文 `v2:<keyId>:<payload>`。
- 旧密文 `v1:` 仍可解；keyId 只用于选 key，不泄露密钥。
- 当前 key：`PTA_SECRET` → `PTA_SECRET_FILE` → `data/.secret`（自动生成，0600）。
- 旧 key：`PTA_SECRET_PREVIOUS`（逗号/空白分隔）或 `data/.secret.previous`（一行一个）。
- 站点包密钥：`PTA_SITE_PACK_KEY`，旧 key 放 `PTA_SITE_PACK_KEY_PREVIOUS`。
- `data/setting.env` 不加密，由安装机器的用户负责保护、备份和权限；已登录面板读取 token 时响应带 `no-store`，不写日志。

## setting.env

- 键：`PANEL_USER`、`PANEL_PASS`（明文密码）、`PANEL_PASS_HASH`（旧账号迁移用 scrypt JSON）、`PANEL_UPDATED_AT`、`TELEGRAM_BOT_TOKEN`、`TELEGRAM_CHAT_ID`、`NOTIFY_WEBHOOK`、`NOTIFY_EVENTS`。
- 密码优先读 `PANEL_PASS`；只有 `PANEL_PASS_HASH` 时仍可登录，在面板改一次密码会自动写明文并删掉哈希。也可以直接编辑文件，用 `PANEL_PASS=...` 替换 `PANEL_PASS_HASH=...`。
- 可直接编辑文件后重启；面板保存会重写文件，手写注释不保留。
- 旧 `data/secrets.env` 自动并入；旧 `data/auth.json` 保持只读兼容，改一次密码即完成迁移。

## 轮换步骤

1. 生成新 key，写入 `data/.secret`；把旧 key 写进 `data/.secret.previous`，或设环境变量：
   ```bash
   PTA_SECRET_PREVIOUS=<old-key> PTA_DATA=/data node pta/scripts/rotate-secret.js
   ```
2. 先看预览计数，确认 `跳过=0`。
3. 加 `--apply` 写库；脚本会先备份 `seedpod.db`。
4. 重启服务，确认 `/api/health`、凭据可读、下载器可连。
5. 确认没有 `v1` 密文后，再移除旧 key。

## 不做的事

- 不在日志回显明文或 key；凭据列表只回 `hasCookie`，单站详情按用户要求回显时 `Cache-Control: no-store`、不写日志。
- 不自动删除旧 key 文件；移除旧 key 前先跑预览确认 `跳过=0`。
