# 正式观察功能与检查点实现

[模块约定](AGENTS.md) · [专项验证](AGENTS.md#verification)

## 实现链

| 功能 | 入口与关键实现 | 读取、写入和返回 |
| --- | --- | --- |
| 观察与范围 | `/dashboard/reports/observations` → [api.ts](api.ts) 或 [actions.ts](actions.ts) → [commands.ts](commands.ts) | 校验品牌动作，读取冻结题集与历史观察，保存计划和当前业务日期 |
| 干预页核验 | `/dashboard/reports/interventions` → [intervention-commands.ts](intervention-commands.ts) | 按同品牌的指定页面记录资格，全部合格后取最晚的有效生效点 |
| 检查点评定 | `recordFormalCheckpoint` → [rules.ts](rules.ts) → [dao.ts](dao.ts) | 先核当前业务日、计划和到期，再读实际槽位与判定，追加相应评定 |
| 基线限制和混杂因素 | [commands.ts](commands.ts) 基线上下文、`appendFormalConfounder` 和 `registerFormalControl` | 记录真实生效干预及限制，保留已有评估的当时口径 |
| 停止和报告交接 | `stopFormalObservation` → [报告模块](../reports/README.md) | 停止观察保留历史，报告从实际窗口和已保存状态回读 |

### 排查顺序

- 看不到正式结果时先查 t0、业务时区、是否已到完整日，再查基线冲突及每项可判断覆盖。
- 观察状态与干预批次状态不同步时，分别核对指定页面结果、实际最晚时间和已保存计划的输入。
- 重评同一检查点时查新追加的评定及历史记录，验证展示的是预期版本。

追溯　[检查点指标门槛](../../../docs/tasks/M1-148-checkpoint-metric-gate.md) · [正式观察授权](../../../docs/tasks/M1-196-formal-retest-authorization.md) · [业务日检查点](../../../docs/tasks/M1-283-checkpoint-business-date.md)
