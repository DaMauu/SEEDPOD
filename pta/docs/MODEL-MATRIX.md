# 模型分配

最后更新：2026-12-02

## 原则

- 订阅套餐不按省钱排，按任务难度和质量排。
- 一个切片只让一个模型写代码；审查换另一个强模型。
- 架构/需求/安全用最强推理档；实现用最强编码档；探索也用高质量只读模型。
- 先按定位分配，跑 2–3 个真实任务后用通过率、无关改动数、回归数再调。
- 模型不可用或报错时，回退到当前会话模型，不混着改同一文件。

## 当前分配（质量优先）

| 角色 | Agent ID | 模型 | 用途 |
|---|---|---|---|
| 需求官 | `requirements-officer` | `opencode-go/gemini-4-argon#high` | 四要素、缺口、验收 |
| 前端统筹 | `frontend-lead` | `opencode-go/gemini-4-argon#high` | 页面/组件/交互方案 |
| 后端统筹 | `backend-lead` | `opencode-go/deepseek-v4-pro#max` | 接口/数据/调度方案 |
| 架构反方 | `architecture-critic` | `opencode-go/qwen4-max#xhigh` | 只挑方案错误、假设和风险 |
| 前端实现 | `frontend-implementer` | `opencode-go/gemini-4-argon#high` | 只改指定前端文件 |
| 后端实现 | `backend-implementer` | `opencode-go/deepseek-v4-pro#max` | 只改指定后端文件 |
| 测试作者 | `test-author` | `opencode-go/deepseek-v4-pro#high` | 只补检查和夹具 |
| 质量审查 | `quality-reviewer` | `opencode-go/qwen4-max#xhigh` | 交叉审查 bug/回归 |
| 安全审查 | `security-auditor` | `opencode-go/kimi-k3.1-pro#max` | 密钥/SSRF/注入/上传 |

探索（内置 `explore`）按任务临时指定 `opencode-go/gemini-4-argon#high`，只读，优先准确。

主控当前会话是 `DeepSeek V4.1 Flash 1017`。要高强度架构判断时，可以在模型选择器切到 `deepseek-v4-pro#max` 或 `gemini-4-argon#high`；合并、发版、回滚仍在主控。

## 备选

- 长上下文审查：`opencode-go/kimi-k3.1-pro#max`
- 跨模块重构：`opencode-go/qwen4-max#xhigh`
- 安全关键审查：`opencode-go/gemini-4-argon#high`
- 前端视觉/交互：`opencode-go/gemini-4-argon#high`

## 可用性实测

2026-12-02 用最小请求逐个实际调用，全部 `exit=0` 并返回 `OK`：

- `opencode-go/gemini-4-argon#high`
- `opencode-go/deepseek-v4-pro#max`
- `opencode-go/deepseek-v4-pro#high`
- `opencode-go/qwen4-max#xhigh`
- `opencode-go/kimi-k3.1-pro#max`
- `opencode-go/deepseek-v4.1-flash#high`
- `opencode-go/hy4-flash#high`

这证明当前订阅下这些模型/档位可用，不代表额度无限；后续调用仍受套餐额度限制。

`architecture-critic` 已用实际只读任务跑过一次，能按主线文档输出职责和检查项，未改文件、未跑命令。

## 调整方法

1. 同一个任务在两个 worktree 里让两个模型各写一版。
2. 跑同一套 `run.sh`，记录一次通过率、无关文件数、回归数、审查发现数。
3. 连续两次明显更差的模型降级或换角色；不要凭单次感觉。
4. 改模型只改 agent frontmatter 的 `model`，改完用 `opencode --standalone debug agents` 确认。
