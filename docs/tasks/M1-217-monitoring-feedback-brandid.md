# Issue #217 修复监测登记与业务反馈跨页导航的 brandId 上下文透传断点

2026-12-01。[Issue #217](https://github.com/Godyu97/geo-pro/issues/217) · [brandId 上下文透传](M1-214-brandid-context-propagation.md) · [品牌授权访问](M1-155-brand-access.md)

## 交付

- **监测登记返回链接**：`src/features/capabilities/run-page.tsx` 中 `/dashboard/monitoring/new` 的「返回监测」（含不可用态回退按钮）与「采样协议」在品牌就绪时透传 `?brandId=...`；不可用态仅在 `brandId` 格式合法时透传，重复 `brandId` 参数不再取首个值。
- **问题集入口校验并消费 `brandId`**：
  - `src/features/prompts/service.ts`：`readQuestionEntry` 接收可选 `requestedBrandId`，按 `brandIdSchema` 与 `authorizeBrandActor(..., "read")` 校验，非法格式、空值或无权品牌返回 `not-found`，不回退默认品牌；未带参数保持既有默认品牌解析。
  - 新增 `questionEntryBrandUnavailable`，并在 `src/app/(dashboard)/layout.tsx` 中于 `loading.tsx` 流式输出前拦截，使非法、重复或无权 `brandId` 返回真实 HTTP `404`（沿用 #200 起的布局预检模式）。
  - `src/features/prompts/entry-page.tsx`：消费 `?brandId=...` 跳转到 `/dashboard/brands/[id]/questions`，重试链接保留同一 `brandId`。
- **业务反馈返回链接**：`/dashboard/reports/connector-events`（`event-page.tsx`）、`/dashboard/reports/crawler-visits`（`crawler-page.tsx`）的「返回报告」与白标受控预览 `/dashboard/reports/shares/[id]`（`share-preview-page.tsx`）的「返回分享」「返回报告」透传同品牌 `?brandId=...`。
- 测试：新增 `tests/prompts/question-entry.test.mjs`（SQLite3 / PostgreSQL 双库），`tests/layout/workspace-landmark.test.mjs` 增加返回链接断言，`scripts/serve-i18n-fixture.mjs` 同步新函数签名。

## 开发环境验收

使用 `./tmp/dev/accounts.json` 中的持久账号，在本地开发库与 `pnpm start` 生产构建（`http://fedora.local:3000`）上实测，脚本与输出见 gitignored 的 `tmp/dev/issue-217-live.mjs` / `tmp/dev/issue-217-live.log`。

| 场景 | 实测结果 |
| --- | --- |
| 多品牌 `member` 监测登记返回 | `dev-member@geopro.test`（默认品牌 `16234aa9-...`）打开非默认品牌 `/dashboard/monitoring/new?brandId=674a4755-...`，点击「返回监测」「采样协议」分别到达 `/dashboard/monitoring/overview?brandId=674a4755-...` 与 `/dashboard/monitoring/protocols?brandId=674a4755-...`，页面显示 `GeoPro 智搜监测`。 |
| 业务反馈与白标预览返回 | 同一账号从 `/dashboard/reports/connector-events?brandId=674a4755-...`、`/dashboard/reports/crawler-visits?brandId=674a4755-...` 点击「返回报告」均到达 `/dashboard/reports?brandId=674a4755-...`，报告总览展示品牌 A 快照 `9359028f-...`（不带参数时默认展示品牌 B）；报告总览本身不显示品牌名称文本。持久 `owner` 经 `/dashboard/reports/shares` 表单登记白标分享 `81f817a0-...` 后，`member` 打开 `/dashboard/reports/shares/81f817a0-...` 点击「返回分享」到达 `/dashboard/reports/shares?brandId=674a4755-...`（显示品牌名称），「返回报告」到达 `/dashboard/reports?brandId=674a4755-...`。 |
| 问题集入口 | `member` 访问 `/dashboard/brands/questions?brandId=674a4755-...` 跳转到 `/dashboard/brands/674a4755-.../questions` 并显示品牌名称；带不存在 UUID 返回 HTTP `404`。 |
| `outsider` 拒绝 | `dev-outsider@geopro.test` 带品牌 A、非 UUID 或重复 `brandId` 访问 `/dashboard/brands/questions` 均返回 HTTP `404`，不泄露默认品牌数据。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过（ESLint 0 错误、9 条既有 `tmp/` 与旧测试告警；TypeScript 无报错；生产构建成功）。 |
| `pnpm test:prompts` | SQLite3 与 PostgreSQL 双库 11 项通过，零跳过。 |
| `node --test tests/layout/workspace-landmark.test.mjs`、`pnpm test:i18n` | 31 项与 7 项通过。 |
| `pnpm check:i18n`、`pnpm check:feature-map` | 4263 条消息键一致；71/71 页面、468 路径通过。 |

未执行：中英文 `375px` 视口逐页走查（本次仅改链接 href 与服务端校验，无布局或文案变更）。
