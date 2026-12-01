# Agent 分工

最后更新：2026-12-02

## Level 1 主控

主会话负责：确认需求、拆任务、合并、全量检查、部署、回滚、最终判断。  
子智能体不能直接发版、不能清站点/cookie/账号。

## Level 2 部门

| 角色 | agent ID | 职责 |
|---|---|---|
| 需求官 | `requirements-officer` | 四要素、缺口、验收，不写代码 |
| 前端统筹 | `frontend-lead` | 页面/组件/交互方案，只读 |
| 后端统筹 | `backend-lead` | 接口/数据/调度/发布方案，只读 |
| 架构反方 | `architecture-critic` | 只挑方案错误、假设和风险，必须给证据 |
| 质量审查 | `quality-reviewer` | diff、回归、边界、测试缺口，只审不改 |
| 安全审查 | `security-auditor` | 登录、密钥、cookie、SSRF、注入、上传，只读 |

## Level 3 执行

| 角色 | agent ID | 职责 |
|---|---|---|
| 前端实现 | `frontend-implementer` | 只改指定前端文件，跑构建/检查 |
| 后端实现 | `backend-implementer` | 只改指定后端文件，跑相关检查 |
| 测试作者 | `test-author` | 只补 `checks/` 和夹具，不改业务代码 |

模型分配见 `pta/docs/MODEL-MATRIX.md`。

暂不常驻、按任务卡临时增加：设计师、响应式验收、数据库、发布运维、接口契约、性能。

## 硬规则

- 一个子智能体只做一个任务，任务卡写清输入、输出、可改文件、验收命令、停止条件。
- 读代码用 `explore` 或对应 lead；写代码用 implementer。
- 写代码串行：当前一次只开一个 implementer；主控先建 worktree，子智能体在指定 worktree 干活，同一文件只能一个人改。
- 所有 agent 禁止读 `data/**`、`setting.env`、`cookies*.json`、`.secret`、日志；实现层 shell 只允许构建、检查和 git 只读。
- 敏感数据隔离靠 worktree/独立用户，不能只靠 read 黑名单；shell 白名单是第二道门。
- 执行层不自己批准自己；审查由另一角色做。
- 合并、发版、回滚只放主控。
- 每个角色开始先读 `AGENTS.md`、`HANDOFF.md`、`pta/docs/PRODUCT-NORTH-STAR.md`。
