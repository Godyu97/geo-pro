# GeoPro 代码索引

知道用户动作或异常但不清楚源码时选一行。先看模块内 `AGENTS.md`，文件相对模块目录，按符号直接定位。
只查页面用[功能地图](../feature-map/README.md)，只查领域归属用[代码地图](code-map.md#domains)。

## 主链路

| 用户操作或异常 | 模块 | 入口文件与符号 |
| --- | --- | --- |
| 登录、回跳、退出后仍有旧页面 | `src/lib/auth` | `session.ts` 的 `getSessionState`，回跳查 `return-to.ts` |
| 建档、旧版本、冻结或恢复 | `src/features/brands` | `commands.ts` 的 `executeBrandCommand`，读取查 `api.ts` 的 `readBrandResponse` |
| 组内可读、无法下载或跨组管理员 | `src/features/team-access` | `brand-scope.ts` 的 `authorizeBrandActor`、`authorizeBrandViewer` |
| 冻结范围、确认登记、运行不可重试 | `src/features/monitoring` | `commands.ts` 的 `acceptMonitoringRun` → `execution.ts` 的 `executeMonitoringRun`、`reconcileMonitoringCost` |
| 原文不见、引用未知、概览分母变动 | `src/features/evidence` | `commands.ts` 的 `ingestAdoptedObservation`、`readObservation`，概览查 `overview-commands.ts` |
| 从证据找建议、确认任务、查完成依据 | `src/features/optimization` | `action-drafts.ts` 的 `confirmActionDraft`，去重查 `rules.ts` 的 `dedupeKey` |
| 确认 Brief、审核、出包或核验发布 | `src/features/content` | `actions.ts` → `commands.ts` 的 `approveContent`、`exportConfirm`、`verifyPublication` |
| 复测窗口、历史快照、样本或摘要导出 | `src/features/reports` | `saved-retest.ts`、`snapshot-membership.ts`、`summary-export.ts` |
| 干预生效、未到检查点或降级探索 | `src/features/formal-retest` | `commands.ts` 的 `recordFormalCheckpoint`，日期和资格查 `rules.ts` |

## 相邻领域

路径相对仓库根目录。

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

沿符号查直接调用方。优先用 LSP 查引用或限定目录和文件类型，先看定义与调用位置。例：

```bash
rg -n -g '*.ts' 'ingestAdoptedObservation\(' src/features/{monitoring,evidence}
```

按[产品映射](../product-map.json)查需求、直接依赖、规格和验收位置。将 ID 换成目标值，用返回的文件名和 ID 取对应章节。

```bash
jq '.features[] | select(.requirement=="R-M0-05") | {spec_file,spec,task_file,task,dependencies,acceptance:[.acceptance[].id]}' docs/product-map.json
```

[产品合同](../README.md)决定预期，入口、授权和实际回读证明现状。实现链变动只同步对应模块 README 的相关行。
