# 最终交付（DELIVERY）

一句话：**一个能自己跑完「抓取 → 查重 → 送审 → 发布 → 校验」的个人 PT 面板，Docker 一键部署，页面上的每个开关都真的生效。**

这份文件是验收标准。行数、页面漂不漂亮都不算，下面七条全过才算项目落地。

## 一、交付清单

1. **页面** ✅：七个页面全部是 Vue SFC；登录/路由/顶栏/Toast/Confirm/页脚在 `App.vue`，`src/legacy` 已删除（0.7.127）；旧 `pta/web` 已删，v1 后端已删，退休测试已删。
2. **规则**：页面上每个开关/条件，服务端必须有读者；没有读者的删除、禁用或明确标「未接」，不许留着当装饰。2026-11-16 对账：已接 10、禁用标未接 40、删除 8；`audit-rules` 0 缺读者（见 `pta/docs/RULES-RECONCILIATION.md`）。
3. **主流程**：导入 cookie → 抓一页 → 查重 → 按条件送审 → 队列 → 草稿/通过 → 真发布到 qB → 目标站提交/回查，全程能跑通。
4. **调度**：定时抓取/送审/发布，能在界面暂停和恢复，失败有记录。
5. **安全**：登录限速与失败锁定、会话落库、cookie 带 Secure、加密密钥与数据分离、凭据只回 `hasCookie`。
6. **部署**：`docker compose up` 一条命令起，数据卷 `/data` 持久化，health 正常，备份/恢复有文档。
7. **质量**：adapter / security / api-v2 / build / 规则体检全绿；`audit-quality.js` 全库基线不回退、无「差」；一条端到端脚本能在 mock 站上跑完主流程。

## 二、怎么验收

- 机器：`bash pta/server/checks/run.sh` 全绿；`node pta/server/scripts/audit-quality.js --project pta --fail` 通过；`node pta/server/scripts/audit-rules.js` 的「未接」为 0 或全部显式禁用。
- 端到端：`bash pta/server/checks/run.sh` 的 target/scheduler 夹具覆盖上传→回查→删除和阶段顺序；不碰真实站。
- 人工：Docker 起一份，按七个页面各点一遍主按钮，无报错、无空转。
- 数据：重启容器后数据还在；备份恢复一次成功。

## 三、里程碑

| 阶段 | 内容 | 完成标志 |
| --- | --- | --- |
| M1 | 规则收敛 + 抓取正确性 | 每个开关有读者；分类轮转、每日上限、禁转拦截正确 |
| M2 | 真发布 + 调度 | qB 能 add torrent；定时任务能跑能停 |
| M3 | 安全 + Docker | 登录限速/会话/密钥分离；compose 一键起 |
| M4 | SFC 收尾 + 文档 | 页面全 SFC、共享壳搬 App.vue、旧 web/v1 已删除、验收脚本全绿 |

## 四、不做什么

- 多用户、多机、云服务、移动端
- 换框架/数据库/前端 UI 库
- 为“看起来完整”加空开关
- 行数不是验收标准：单文件 2000 行只是提示“该拆了”，不是“做对了”

## 五、当前进度

- 已完成：v2 后端、Vite 上线、日志页 SFC、安全头、unit 降权、api-v2/build 检查
- M1 完成：禁转/限转、分类轮转、每日硬顶、规则分诊
- M2 完成：qB 添加/回查、调度器（可开关/暂停/失败记录）
- M3 完成：登录限速、会话落库、cookie Secure、密钥分离、Docker 两阶段
- M4 完成：smoke-live 20/20；七个页面全部 SFC；旧 `pta/web` 已删除
- M8 完成：目标站提交/回查（0.7.111，target 6/6，私有包 `data/site-pack.json`）
- M5 进行中：标题解析/命名已接（0.7.112，meta 11/11）；TMDB/豆瓣等外部元数据待 key
- M6 完成：媒体探测/截图/种子（0.7.116，模块 + API + 队列页入口；media 7/7、media-api 6/6）
- M7 完成：qB + watch（0.7.188 移除 rTorrent/Deluge；clients 7/7）
- M9 完成：`pta` CLI 已接（0.7.117，cli 7/7）；Docker 两阶段已有
- M10 完成：Telegram 通知 + failed 重试（0.7.119，notify 7/7、clients 5/5）

## 六、V2 · 对标 UA/upbrr

七条是“第一版落地”的门槛；之后按 `UPSTREAM.md` / `ROADMAP.md` 的 M5–M10 做完整替代：元数据、截图、种子、客户端、按站提交、CLI、Docker。原则：clean-room，不复制上游代码/品牌/key；站点适配内置引擎 + 私有包（data/，不入库），用户不需要自己写适配。

