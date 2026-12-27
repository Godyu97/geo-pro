# 内容交付功能与实现

[模块约定](AGENTS.md) · [专项验证](AGENTS.md#verification)

## 实现链

| 功能 | 入口与关键实现 | 读取、写入和返回 |
| --- | --- | --- |
| 读取计划和版本 | `/dashboard/content`、`/api/content` → [api.ts](api.ts) → [commands.ts](commands.ts) | `listBriefs` 按授权品牌批量读取计划和最新 Brief 版本，呈现缺项 |
| Brief 确认和批次 | [actions.ts](actions.ts) → `confirmBrief`、`generateBatch` | 先核对已批准事实和目标范围，再将每篇稿件写为待审版本 |
| 批准及撤回 | `submitReview`、`approveContent`、`updateVariant` | 按职责核验实际作者和当前指纹，内容变更触发对应历史处理 |
| 预检、出包和取件 | `exportPreflight`、`exportConfirm`、`readDeliveryPackage` | 逐项呈现资格，确认选中的合格版本并写私有对象，下载时重新核权 |
| 发布与核验历史 | `submitPublication`、`verifyPublication`、`submitManualEvidence` | 保存回填和核验记录，区分申报时间、首次生效点与人工证据等级 |
| 发布引用回查 | [publication-citations.ts](publication-citations.ts) | 以已核验 URL 和版本窗口读取真实回答的原生引用，按授权进入证据详情 |

### 排查顺序

- 生成阻塞从实际 Brief 版本、缺项、可用事实和单元读取原因。预检失败时核对当前批准及资产。
- 导出成功后仍须以发布及核验记录判断公开状态。旧版与替代版核对各自生效点。
- 内容列表可见但文件无法取得时，核对下载权限、对象状态、品牌状态和预检或指纹差异。

追溯　[审核与导出验收](../../../docs/tasks/M0-28-content-approval-export.md)
