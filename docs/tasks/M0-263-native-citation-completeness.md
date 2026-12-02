# #263 官方回答原生引用完整性

2026-12-03 验收。覆盖 [S-M0-04](../specs/M0.md#s-m0-04)、[S-M0-06](../specs/M0.md#s-m0-06) 和[引用指标 C](../07-指标与证据合同.md)。[Issue #263](https://github.com/Godyu97/geo-pro/issues/263)

官方采样适配器沿用组成原回答的正文分段，逐段核对 `message/output_text.annotations`。冻结通道能力、供应商回执和字段可见性共同限制完整性。全部正文段明确为空数组时可判完整空集。一段提供原生 URL、另一段缺字段时保留 URL 并标为 `partial`。缺字段且无可见 URL 时标为 `missing`。冻结能力为 `unsupported` 时保存该状态。旧式单段或顶层回答仍可使用供应商显式原生引用列表。多段回答的缺字段继续作为缺项。工具输出和搜索候选仅供来源核对。 [Responses API 输出结构](https://developers.openai.com/api/reference/resources/responses/methods/create)

## 验收证据

| 检查 | 实测结果 |
| --- | --- |
| 缺字段复现 | 两段正文只在第一段明确提供空数组。基线输出 `complete`、0 条链接，修复后保存为 `missing`、0 条链接。 |
| 官方采样与证据写入回归 | 两个目标测试文件共 14 项通过，0 跳过。SQLite3 和回环 PostgreSQL 隔离库均回读了分段回执。部分能力收到 1 条原生 URL 时，证据保留该条并排除在 C 外。原有 10 题 × 2 次执行合同在每个后端均为 22 次回环请求，已采纳尝试记录费用合计 132 CNY 最小单位。 |
| 开发环境持久成员 | 使用本次构建和现有成员账号，从回答列表打开已有官方证据（脱敏定位 `e5800487265d`）。中文及英文详情刷新后均显示完整空引用。已保存回执状态为 `complete`，回执和界面的原生链接数均为 0。 |
| 环境与工程门禁 | `pnpm env:check` 15 项通过。`pnpm lint` 通过，0 错误、11 条既有告警。`pnpm typecheck`、`pnpm build` 和 `python docs/tools/validate_docs.py` 均通过。 |

开发环境验收读取存量证据。分段边界使用固定时钟和本机回环回执覆盖，本次没有发起付费采样或重判历史回执。
