# #259 交付签收的正式交付包关联

2026-12-10。 [Issue #259](https://github.com/Godyu97/geo-pro/issues/259) · [S-M2-03](../specs/M2.md#s-m2-03) · [S-M0-10](../specs/M0.md#s-m0-10)

在同品牌账户设置进入交付签收时，候选列表和登记写入均核查已完成批次的实际出包记录。批次须至少有一份包，每项结果都须对应同品牌、同归属的正式包。审阅、混合、空结果、缺失及跨品牌批次均被排除。登记在写入语句内校验关联。签收登记可以追溯当时已生成的正式包，原包详情仍显示过期包的「勿再使用」状态。

## 实测

| 检查 | 结果 |
| --- | --- |
| 开发 PostgreSQL · 持久 `member` · 品牌 `674a4755…` | 在账户设置 → 交付签收复现原下拉同时列出两类批次。修复后选择正式批次 `7e9282c7…`，登记待签收 `7b0f8590…`，刷新后从记录打开原批次和包 `afe01377…`。下载返回 HTTP 200，详情可见「勿再使用」。 |
| 非发布用审阅批次 | `b937f5fc…` 从中英文候选中移除。用同一成员会话向 `POST /api/commercial/deliveries` 提交其关联，返回 404 `NOT_FOUND`，刷新后签收记录集合一致。 |
| 界面与持久数据 | 中英文候选、站内切换后刷新、键盘焦点和 375 px 布局走查通过。`pnpm env:check` 15 项通过，`pnpm test:live` 10 项通过，含持久负责人、只读和组外回读。 |
| 隔离回归 | `node --conditions=react-server --test tests/commercial/deliveries.test.mjs tests/asset-reuse/brand-authorization.test.mjs` 5 项通过，覆盖 PostgreSQL / SQLite 的候选与登记边界及原授权流转。在隔离 PostgreSQL 运行 `pnpm exec playwright test tests/e2e/delivery-acceptance.spec.ts`，2 项通过。 |
| 工程门禁 | `pnpm lint`（0 错误，11 条既有告警）、`pnpm typecheck`、`pnpm build`、`pnpm check:i18n`、`pnpm test:i18n`、`pnpm check:feature-map`、`pnpm db:ddl:check` 与 `python3 docs/tools/validate_docs.py` 通过。 |

开发 PostgreSQL 的候选查询以一条 SQL 返回品牌内 4 个合格批次。现场执行计划对导出批次使用现有归属与品牌索引，该次查询执行约 0.21 ms。

真实持久数据走查使用开发 PostgreSQL。SQLite 覆盖来自隔离回归。本轮验收截至待签收登记及原包回读。
