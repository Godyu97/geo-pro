# 优化任务功能与实现

[模块约定](AGENTS.md) · [专项验证](AGENTS.md#verification)

## 实现链

| 功能 | 入口与关键实现 | 读取、写入和返回 |
| --- | --- | --- |
| 优化列表和详情 | `/dashboard/optimization`、`/dashboard/optimization/[taskId]` → [api.ts](api.ts) → [commands.ts](commands.ts) | `listPrioritizedTasks` 和 `readTaskDetail` 使用获准品牌与筛选 |
| 规则诊断与去重 | `generateFromEvidence` → [rules.ts](rules.ts) → [dao.ts](dao.ts) | `dedupeKey` 组合归一范围，保存可追溯发现和任务 |
| 行动草案 | [action-drafts.ts](action-drafts.ts) 的 `draftFromEvidence`、`confirmActionDraft` | 先记录可复核草案。确认时重新核验范围，再合并或创建任务 |
| 页面核对 | `checkPages` → [公开页读取](../../lib/http/public-page-fetch.ts) | 保留可访问性、检查时间和证据。受限页面反馈合适的补证方式 |
| 状态和批量操作 | `updateTask`、`batchUpdateTasks` | 核对当前授权与任务状态，记录依据并逐项返回实际结果 |

### 排查顺序

- 任务来自哪条回答或页面时，沿任务的发现查询原始观察及判定版本。
- 合并结果异常时检查归一目标、问题簇、缺口类型和操作身份。
- 已标记完成但复测条件不足时，查实际发布生效点、可比窗口与任务保存的完成依据。

追溯　[优化任务验收](../../../docs/tasks/M0-26-optimization-tasks.md) · [行动草案](../../../docs/tasks/M0-84-action-drafts.md)
