# GeoPro 代码索引

根据用户正在做的事选一行。先读对应模块的 `AGENTS.md`，需要追踪实现时再打开同目录的 `README.md`。以下源码路径相对于仓库根目录，符号可直接用于文本搜索或 LSP 跳转。

[全局数据流](code-map.md) · [页面和交互寻址](../feature-map/README.md) · [产品需求 ID](../product-map.json)

## 主链路

| 用户操作或异常 | 实现说明 | 第一跳 |
| --- | --- | --- |
| 登录、回跳、退出后仍有旧页面 | `src/lib/auth/README.md` | `src/lib/auth/session.ts` 的 `getSessionState`，接着看实际入口及 `return-to.ts` |
| 建档、取旧实体版本、冻结或恢复 | `src/features/brands/README.md` | `src/features/brands/commands.ts` 的 `executeBrandCommand`，读取走 `api.ts` 的 `readBrandResponse` |
| 组内可读、无法下载或跨组管理员 | `src/features/team-access/README.md` | `src/features/team-access/brand-scope.ts` 的 `authorizeBrandActor`、`authorizeBrandViewer` |
| 冻结范围、确认登记、运行不可重试 | `src/features/monitoring/README.md` | `src/features/monitoring/commands.ts` 的 `acceptMonitoringRun`，实际执行进入 `execution.ts` |
| 原文不见、引用未知、概览分母变动 | `src/features/evidence/README.md` | `src/features/evidence/overview-commands.ts` 与 `src/features/evidence/commands.ts` 的 `readObservation` |
| 从证据找建议、确认任务、查完成依据 | `src/features/optimization/README.md` | `src/features/optimization/action-drafts.ts` 的 `confirmActionDraft` 与 `commands.ts` |
| 确认 Brief、审核、出包或核验发布 | `src/features/content/README.md` | `src/features/content/actions.ts` 和 `commands.ts`，发布引用读取另查 `publication-citations.ts` |
| 复测窗口、历史快照、样本或摘要导出 | `src/features/reports/README.md` | `src/features/reports/saved-retest.ts` 与 `snapshot-membership.ts` |
| 干预生效、未到检查点或降级探索 | `src/features/formal-retest/README.md` | `src/features/formal-retest/commands.ts` 的 `recordFormalCheckpoint`，日期和资格进入 `rules.ts` |

## 相邻领域

| 用户操作 | 定位点 |
| --- | --- |
| 核实事实版本或更新冻结问题 | `src/features/brand-facts/service.ts` 的 `executeFactCommand`、`src/features/prompts/service.ts` 的 `readPromptWorkspace` |
| 保存周期采样计划或核对告警 | `src/features/sampling-plans/commands.ts` 的 `saveSamplingPlan`、`src/features/quality-alerts/commands.ts` 的 `recordQualityAlert` |
| 导入来源原件、核对存储对象 | `src/features/asset-reuse/commands.ts` 的 `importSourceOriginals`、`src/features/stored-objects/dao.ts` 的 `loadOwnedObject` |
| 审批或同步数据连接 | `src/features/data-connections/commands.ts` 的 `approveDataConnection`、`syncDataConnection` |
| 查看受托品牌组合 | `src/features/commercial/commands.ts` 的 `listDelegationWorkspace`、`readDelegatedBrand` |
| 助理计划、确认与执行 | `src/features/assistant/commands.ts` 的 `draftWeeklyPlan`、`confirmPlanItems`、`executeConfirmedPlan` |
| 登记门店观察 | `src/features/local-presence/commands.ts` 的 `registerLocalObservation` |

## 按数据定位

| 已知对象 | 追踪顺序 |
| --- | --- |
| 品牌 ID | 当前会话 → 品牌动作授权 → 原归属人 → 活跃、冻结或历史版本 |
| 运行 ID | 运行详情 → 冻结版本与范围 → 槽位和尝试 → 原回执、费用与采用结果 |
| 回答 ID | 证据读取授权 → 原文访问资格 → 实际条件、分析版本、引用原始来源 |
| 稿件或发布 ID | 版本指纹 → 批准和交付资格 → 核验历史 → 首次生效点及有效替代关系 |
| 快照 ID | 品牌与快照权限 → 保存格式及原件 → 冻结成员和分析版本 → 摘要或历史源状态 |

## 跨模块检索

在仓库根目录执行，查到第一跳后再沿调用方检索。

```bash
rg -n 'authorizeBrandActor|authorizeBrandViewer' src/features/team-access
rg -n 'acceptMonitoringRun|executeMonitoringRun|ingestAdoptedObservation' src/features/monitoring src/features/evidence
rg -n 'approveContent|exportConfirm|verifyPublication|readPublicationCitations' src/features/content
rg -n 'previewSavedComparison|readFrozenSnapshotWindows|recordFormalCheckpoint' src/features/reports src/features/formal-retest
```

当实际行为与文档有差异，按路由回读服务端入口、作用域和业务结果。用 [产品合同](../README.md) 决定预期规则，再在相应实现说明记录可核验的当前路径。历史 OpenSpec 工件按当前规格配置定位，变更证据留在对应任务记录。
