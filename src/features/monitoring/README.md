# 监测功能与运行实现

[模块约定](AGENTS.md) · [专项验证](AGENTS.md#verification)

## 实现链

| 功能 | 入口与关键实现 | 读取、写入和返回 |
| --- | --- | --- |
| 选择登记范围 | `/dashboard/monitoring/new` → [run-page.tsx](../capabilities/run-page.tsx) → [service.ts](service.ts) 的 `readRegistration` | 读取当前品牌、冻结题集、冻结采样协议、计划和通道，呈现需补齐条件 |
| 预览与确认 | `/api/monitoring/runs` → [api.ts](api.ts) → [commands.ts](commands.ts) | `previewMonitoringRun` 预览范围，`acceptMonitoringRun` 复核权限、版本、额度和操作 ID，并随运行保存所选协议引用 |
| 官方执行 | `/api/monitoring/runs/[runId]` → [execution.ts](execution.ts) → [official-port.ts](official-port.ts) | 先提交尝试和预留，再发真实请求，保存回执或待核对状态 |
| 协议与账务 | [protocol-commands.ts](protocol-commands.ts)、[failure-contract.ts](failure-contract.ts) | 冻结协议版本。核账查 [execution.ts](execution.ts) 的 `reconcileMonitoringCost`，提示按尝试状态给出 |
| 结果入证 | [证据命令](../evidence/commands.ts) 的 `ingestAdoptedObservation` | 按已采纳尝试写入唯一证据，并保留实际联网和引用字段 |

### 排查顺序

- 预览可用但不能执行时核对当前时间、版本、能力、价格、可用额度及服务端授权。
- 进度停止或请求重试时先看现有尝试、租约、预算上界和已有回执，再确定下一步。
- 回答缺失时分别核对采纳和入证。官网引用和联网要求回到原回执证据核对。

追溯　[官方执行验收](../../../docs/tasks/M0-131-official-run-execution.md) · [失败与费用合同](../../../docs/tasks/M0-167-run-failure-cost.md)
