# #279 按规范化 URL 匹配前版发布

2026-12-07 · R-M0-11 / S-M0-11 / T-M0-11。 [Issue #279](https://github.com/Godyu97/geo-pro/issues/279) · [发布规格](../specs/M0.md#s-m0-11) · [生效时间合同](../07-指标与证据合同.md)

稿件详情的发布回填用证据 URL 规则筛选同一目标账号的建议。已知跟踪参数和锚点可不同，业务参数继续参与匹配。页面取同品牌最近最多 30 条已核验且尚未被替代的记录，仍可粘贴合资格前版的记录 ID。服务端复查归属、账号、规范化 URL、首次核验时间及替代状态。新版首次核验成功时，事务以刚通过资格检查的前版原 URL 和未替代条件写入关系，原始 URL、旧版审批、核验回执及各版首次生效时间保留。

| 验收入口 | 实测结果 |
| --- | --- |
| 开发工作台 · 持久成员 | 从发布详情 `a3430050` 进入稿件 `487d7ffe` 的发布回填，品牌 `674a4755`。在 `zh-CN` 和 `en` 中，增加 UTM 与锚点仍显示原记录候选，改变业务参数后显示空态。恢复等价 URL 后候选重新出现，刷新仍可回读。发布 API 返回原 URL、账号、`manual` 等级及首次生效时间 `2026-12-01T18:10:33.999Z`。 |
| SQLite3 / PostgreSQL · 公开核验 | 旧 `/guide?sku=1&utm_source=x#intro` 与新 `/guide?sku=1` 可建立双向关系。旧版与新版的首次生效点分别为 `2026-11-20T12:00:00.000Z` 和 `2026-11-20T13:00:00.000Z`。SQLite3 `b05e4cdb` → `5bf4a028`，PostgreSQL `f186e5ca` → `008cf497`。 |
| SQLite3 / PostgreSQL · 边界与并发 | `sku=2`、不同路径、不同账号、不同品牌、未核验或已被替代的前版均拒绝。两条并发后继只有一条生效，失败写入回滚。重放登记返回同一记录，再次核验保留首次生效时间及旧版原审批和核验回执。人工截图核验也能完成等价 URL 的替代，并保留私有证据。 |
| SQLite3 / PostgreSQL · Chrome | `zh-CN` 和 `en` 在 375、768、1440 像素下均回读候选与空态。键盘提交等价 URL，受限检查保持待替代，人工核验后双向链接和原始 URL 均可回读。SQLite3 `8897a0ba` → `4e34cf5a`，PostgreSQL `fca88c9a` → `e9a28c6f`。 |

- `pnpm env:check` 15 项通过。发布专项 21 项、内容回归 90 项、证据回归 61 项通过，零跳过。浏览器命令 `pnpm exec playwright test tests/e2e/content-publication.spec.ts` 在双方言各通过 1 项。首次 PostgreSQL 浏览器试跑遇到页面切换时的隐藏表单，限定可见控件后重跑通过。
- 隔离库发布数从 1 增至 1,201，候选仍为 1 次查询且最多 30 条。1,201 条时双方言均按 `content_publication_owner_idx` 取候选，前版点读和条件更新均用主键。单次候选查询本地实测 SQLite3 约 0.55 ms、PostgreSQL 约 1.01 ms。
- `pnpm lint`、`pnpm typecheck`、`pnpm build`、`pnpm check:i18n`、`pnpm test:i18n`、`python docs/tools/validate_docs.py` 和 `git diff --check` 通过。Lint 保留 11 条既有警告，0 个错误。

本单使用存量开发记录和隔离核验输入。真实外页发布和观察窗口仍由 T-M0-11 / T-M0-12 的试点验收覆盖。
