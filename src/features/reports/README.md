# 报告功能与快照实现

[模块约定](AGENTS.md) · [代码索引](../../../docs/architecture/code-index.md) · [指标合同](../../../docs/07-指标与证据合同.md)

## 用户路径

用户从已核验发布选择比较窗口，预览可读证据及不满足的条件，创建可回读快照，再查看当时的样本、决定、文件或获准分享。

## 实现链

| 功能 | 入口与关键实现 | 读取、写入和返回 |
| --- | --- | --- |
| 窗口预览与请求 | `/dashboard/reports` → [actions.ts](actions.ts) → [saved-retest.ts](saved-retest.ts) | `previewSavedComparison` 读取已有记录不写入。提交比较重新核对业务条件 |
| 日期建议和采样定位 | [window-observations.ts](window-observations.ts) | 由生效点和业务时区计算完整日，再带品牌与冻结范围查询 |
| 生成、修订、文件 | [commands.ts](commands.ts) 的 `generateReport`、`reviseReport` → [snapshot.ts](snapshot.ts) | 保存比较、成员与文档指纹。修订保留原版并形成后继版本 |
| 历史原文与样本 | [snapshot-membership.ts](snapshot-membership.ts)、[snapshot-samples.ts](snapshot-samples.ts) | 从冻结目录恢复可确定的成员和分析版本，来源缺失或无法定位单独反馈 |
| 摘要、决定及下载 | [api.ts](api.ts)、[summary-export.ts](summary-export.ts) | 对当前请求重新核权，分别交付原件、摘要和留痕的决策 |

### 排查顺序

- 比较结果变动时核对先后窗的实际成员与分析版本，再查 per-metric 共同集合和证据等级。
- 发生来源清除时核对保存的文档指纹和列表的来源投影。新结果由新快照承载。
- 下载失败时查当前用户权限、快照归属、保存的对象状态或实际分享状态。

`pnpm test:live` 验证已登记品牌的真实快照列表。文件、历史下钻和分享按实际记录单独回读。
