# 回答证据功能与统计实现

[模块约定](AGENTS.md) · [专项验证](AGENTS.md#verification)

## 实现链

| 功能 | 入口与关键实现 | 读取、写入和返回 |
| --- | --- | --- |
| 官方回执入证 | [commands.ts](commands.ts) 的 `ingestAdoptedObservation` → [dao.ts](dao.ts) | 从已采纳槽位读取实际尝试，保存原文和来源信息。重试复用已有身份 |
| 人工录入或补证 | `submitManualEvidence`、`completeManualEvidence` | 保存来源、实际观察条件和初始判定。后续修订单独追加 |
| 原文与列表 | [api.ts](api.ts)、[overview-api.ts](overview-api.ts) → `readObservation`、`readEvidenceAnswerList` | 先按品牌与可见级别核验，再限制原文、摘要与筛选投影 |
| 概览与分母 | [overview-commands.ts](overview-commands.ts) → [metrics.ts](metrics.ts) | 在同 scope 聚合槽位、回答和判定。逐题提供可判断分母及覆盖 |
| 缓存与引用修订 | [overview-cache.ts](overview-cache.ts)、`updateCitationOwnership` | 按所属品牌和业务范围读取缓存，确认归属后失效相关概览 |

官方原生引用的定位范围保存在采样尝试回执中。详情核对采纳尝试与入证原文，在同一去重 URL 下显示各个可用片段。选中片段后可通过「返回引用」或 Escape 回到原按钮。引用与正文的对应范围仅用于导航，支持关系沿用独立判定。

### 排查顺序

- 概览与回答列表数不同，先比较轨道、通道版本、地区、时间和已采纳槽位，再核对各指标可判断集合。
- 显示完整空引用与未知引用时，检查实际回执完整性和原生来源。候选链接保留各自来源。
- 原文打不开时，核对会话、品牌、原文动作、删除状态和历史 ID，区分来源缺失与权限拒绝。

合同　[回答证据 SPEC](../../../docs/specs/M0.md#s-m0-06) · [证据概览 SPEC](../../../docs/specs/M0.md#s-m0-07)

追溯　[缓存验收](../../../docs/tasks/M0-35-evidence-overview-cache.md)
