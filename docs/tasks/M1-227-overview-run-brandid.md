# Issue #227 补齐监测概览空态入口与运行确认前往账户设置的 brandId 上下文透传

2026-12-01。[Issue #227](https://github.com/Godyu97/geo-pro/issues/227) · [品牌上下文透传](M1-214-brandid-context-propagation.md) · [账户设置品牌额度](M1-218-settings-brand-quotas.md)

## 交付

- **概览空态「启动监测」保持品牌**：`readEvidenceOverview`（`src/features/evidence/overview-commands.ts`）生成空态 `start_monitoring` 下一步动作时改为 `/dashboard/monitoring/new?brandId=${encodeURIComponent(scope.brandId)}`；概览缓存规则版本 `overviewRuleVersion` 由 `s-m0-07-v4` 升至 `s-m0-07-v5`（`src/features/evidence/overview-cache.ts`），避免 60 秒内复用不带 `brandId` 的旧缓存动作。
- **运行确认「通道与额度设置」保持品牌**：`RunConfirmPage`（`src/features/capabilities/run-page.tsx`）设置入口改为 `/dashboard/settings${brandQuery}#monitoring-capabilities`；`brandQuery` 仅在已授权品牌（`registration.kind === "ready"`）时生成，未授权或非法 `brandId` 不透传。
- 沿用 `/dashboard/monitoring/new`、`/dashboard/settings` 既有 `workspaceBrand` / `authorizeBrandActor` 校验；未修改数据库结构，未触发供应商采样调用。

## 开发环境验收

使用 `./tmp/dev/accounts.json` 中的持久账号在 `pnpm start` 生产构建（`http://fedora.local:3000`）与本地 PostgreSQL 开发库实测（`tmp/dev/issue-227-live.mjs`），目标品牌为尚无回答的品牌 B `GeoPro 双人复核联调`：

| 场景 | 实测结果 |
| --- | --- |
| 多品牌 `reviewer`（品牌 B 为 `member`，B 不是默认品牌） | 打开 `/dashboard/monitoring/overview?brandId=<B>` 显示品牌 B 名称，「启动监测」`href` 为 `/dashboard/monitoring/new?brandId=<B>`，点击后运行确认页显示品牌 B 且不显示品牌 A；「通道与额度设置」`href` 为 `/dashboard/settings?brandId=<B>#monitoring-capabilities`，点击后额度区显示品牌 B、页面内 10 条带 `brandId` 的链接均指向品牌 B；浏览器返回后仍停在 `/dashboard/monitoring/new?brandId=<B>`。 |
| 多品牌 `member`（品牌 A `member`、品牌 B `owner`） | 同一流程通过；该账号的默认品牌是品牌 B。 |
| `outsider` 带无权或非法 `brandId` | 概览显示「找不到该证据，或不属于你的品牌。」；运行确认与账户设置不显示品牌 A/B 名称，页面链接中不出现品牌 B 的 ID（HTTP 200 页内拒绝状态，与既有行为一致）。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过。 |
| `pnpm test:evidence` | 50 项通过（含 SQLite3 / PostgreSQL 双库授权品牌空态 `start_monitoring` 链接断言）。 |
| `tests/layout/workspace-landmark.test.mjs` | 通过（新增概览空态与运行确认设置入口 `brandId` 断言）。 |
