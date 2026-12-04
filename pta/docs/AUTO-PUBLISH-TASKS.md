# 自动发布任务结构

最后更新：2026-12-02

## 三层任务

```text
RunTask（一次自动运行 / 一批）
  ├─ CrawlTask（抓取任务）
  └─ PublishTask（一条发布任务）
       ├─ 发布前预检
       ├─ 资料包检查
       ├─ 下载决策
       ├─ 下载
       ├─ 下载后复检
       ├─ 上传目标站
       ├─ 回查
       ├─ 辅种
       ├─ 发布落账（queue/published/catalog）
       ├─ HR 做种
       └─ 清理
```

- `RunTask` 只负责创建/汇总，不直接抓取或上传。
- `CrawlTask` 负责来源站列表、详情、入库和本地版本筛选。
- `TaskFactory` 从队列条目生成一个 `PublishTask`，任务 `data.targetHosts` 覆盖 `targetSite` + `targets`；同一队列不重复 active 任务。
- `PublishTask` 不重新抓来源站；资料不齐停在 `needs_review`。
- 终审会检查 prepared 里每个目标；任一目标未就绪就 hold。上传、回查、辅种、落账按全部 targetHosts 执行。


## 顺序

```text
创建任务
→ 发布条件预检
→ 资料包检查（来源详情应已抓全）
→ 下载决策（大小/seeders/磁盘/HR/目标站）
   ├─ downloading
   ├─ deferred（种子少/太大/不确定）
   └─ skipped
→ 下载完成
→ 下载后复检（目标站查重/登录/HR/磁盘）
→ 上传目标站
→ 回查
→ 辅种
→ 落账（queue=published、published 历史、catalog=published）
→ HR（源站 + 目标站两条线）
→ 清理测试内容
→ 完成
```

资料准备在下载前完成；下载只负责把资源拉到 qB。  
只有来源完全没给 MediaInfo 且目标站硬性要求本地生成时，才需要下载后补，属于例外。

## PublishTask 状态

```text
created
precheck
preparing_package
package_ready
evaluate_download
deferred
downloading
source_ready
publish_recheck
uploading
verifying
hr
done
needs_review
skipped
failed
paused
cancelled
```

## 记录

- 结构/顺序：本文件 + `states.js` 的允许流转。
- 任务实例：`tasks` 表。
- 状态变化：`task_events` 表。
- 决策原因：`DECISIONS.md`。
- 当前进度：`HANDOFF.md`。

数据库不存流程图副本，只存当前状态和历史事件。
