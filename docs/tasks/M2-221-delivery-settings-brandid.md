# Issue #221 商业交付签收 brandId 过滤与设置页跨页上下文透传

2026-12-01。[Issue #221](https://github.com/Godyu97/geo-pro/issues/221) · [组内品牌交付签收](M2-202-delivery-authorization.md) · [组内品牌报价订单与套餐权益](M2-213-commercial-orders-entitlements-authorization.md)

## 交付

- **品牌监测就绪面板补齐 `?brandId=...`**：`src/features/monitoring/brand-readiness.tsx` 中的 `readinessStepHref`（`request-quota`、`verify-channel`、`choose-channel`）及底部「打开监测能力」「打开试点额度」链接均透传 `?brandId=...` 到 `/dashboard/settings`；同步更新 `tests/e2e/brand-onboarding.spec.ts` 断言模式。
- **交付签收单品牌作用域与 404 边界**：
  - `src/features/commercial/delivery-commands.ts`：抽离 `buildDeliveryWorkspace` 并新增 `loadDeliveryWorkspaceForBrand`，按 `brandIdSchema` 与 `authorizeBrandActor(..., "read" / "write")` 过滤交付列表、可写品牌、可选报告快照、可选内容导出包与品牌名称映射。
  - `src/features/commercial/deliveries-page.tsx` 与 `src/features/commercial/deliveries-panel.tsx`：校验 `searchParams.brandId`（数组、非法 UUID 或无权调用 `notFound()`），展示选中品牌名称，表单预选该 `brandId`，并在 401 登录回跳、重载与返回设置链接保留 `?brandId=...`；同步更新 `scripts/serve-i18n-fixture.mjs`。
  - `src/features/team-access/brand-scope.ts` 与 `src/app/(dashboard)/layout.tsx`：新增 `scopedWorkspaceBrandUnavailable`，在布局层流式输出 `loading.tsx` 前拦截非法、重复或无权 `brandId`，使 `/dashboard/commercial/deliveries`、`/dashboard/commercial/orders`、`/dashboard/commercial/entitlements`、`/dashboard/settings/approval-policy` 与 `/dashboard/reports/shares` 返回真实 HTTP `404`。
- **账户设置与子页双向透传**：
  - `src/features/account/settings-page.tsx`：对可选 `?brandId=...` 执行 `brandIdSchema` 与 `authorizeBrandActor(..., "read")` 校验后，向 `MonitoringCapabilityPanel`（`src/features/capabilities/settings-panel.tsx`）以及审批策略、数据连接、同步授权、通知端点、报价订单、交付签收、套餐权益、白标分享子入口透传 `?brandId=...`；非法、重复或无权 `brandId` 不向任何子入口透传，也不泄露其他品牌数据；不改动团队访问、外部连接（#184）与代理委托（#182）。
  - `src/features/commercial/orders-page.tsx`、`src/features/commercial/entitlements-page.tsx`、`src/features/approval-policy/approval-policy-page.tsx`、`src/features/data-connections/preview-page.tsx`、`src/features/data-connections/revocation-page.tsx` 与 `src/features/commercial/shares-page.tsx`（含双语 `shares.backSettings` 文案）：返回 `/dashboard/settings` 链接均保留 `?brandId=...`，并在数据连接与同步授权页头展示选中品牌名称。

## 开发环境验收

使用 `./tmp/dev/accounts.json` 中的持久账号在 `pnpm start` 生产构建（`http://fedora.local:3000`）与本地 PostgreSQL 开发库实测（`tmp/dev/issue-221-live.mjs`）：

| 场景 | 实测结果 |
| --- | --- |
| 多品牌 `member` 跨页往返 | `dev-member@geopro.test`（默认品牌 `16234aa9`，非默认协作品牌 `674a4755` `GeoPro 智搜监测`）从 `/dashboard/brands/674a4755-...` 点击「打开试点额度」进入 `/dashboard/settings?brandId=674a4755-...#pilot-quotas` 显示 `GeoPro 智搜监测`（不回落到 `GeoPro 双人复核联调`）；依次进入 `/dashboard/commercial/deliveries`（表单预选 `674a4755` 且仅含 `GeoPro 智搜监测`）、`/dashboard/commercial/orders`、`/dashboard/commercial/entitlements`、`/dashboard/settings/approval-policy`、`/dashboard/settings/data-connections`、`/dashboard/settings/sync-authorizations` 与 `/dashboard/reports/shares` 并返回 `/dashboard/settings`，全程保持同一 `brandId` 与品牌名称。英文界面 `375px` 与 `1440px` 视口无横向溢出。 |
| `read_only` 只读边界 | `dev-readonly@geopro.test` 打开 `/dashboard/commercial/deliveries?brandId=674a4755-...` 显示 `GeoPro 智搜监测` 与只读提示、隐藏登记表单，返回设置链接保留同一 `brandId`。 |
| `outsider` 拒绝与 404 | `dev-outsider@geopro.test` 带组外、非 UUID 或重复 `brandId` 访问 `/dashboard/settings` 维持 HTTP `200`、额度区显示 `品牌不可用。` 且所有子入口链接不携带 `brandId=` 也不泄露品牌名；访问 `/dashboard/commercial/deliveries`（组外、非 UUID、重复）及订单、权益、审批策略、数据连接、同步授权、白标分享均返回真实 HTTP `404`。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过（ESLint 0 错误、9 条既有 `tmp/` 与旧测试告警；TypeScript 无报错；Next.js 生产构建成功）。 |
| `tests/commercial/deliveries.test.mjs`、`tests/layout/workspace-landmark.test.mjs` | 双库（SQLite3 与 PostgreSQL）3 项交付测试（含 `loadDeliveryWorkspaceForBrand` 与 `scopedWorkspaceBrandUnavailable`）及布局透传测试全部通过，零跳过。 |
| `pnpm test:e2e`（`delivery-acceptance`、`quote-orders`、`white-label-shares`、`approval-policy`、`package-entitlements`、`data-connections`、`sync-authorizations`） | 全部通过；`brand-onboarding.spec.ts` 在含已种子化开发通道的本地库因环境前置差异未匹配无通道文案，正则更新已对应该行为。 |
| `pnpm check:i18n`、`pnpm test:i18n`、`pnpm check:feature-map`、`python docs/tools/validate_docs.py` | 4266 条双语消息键与参数一致，7 项多语言单测通过，71/71 页面功能地图（468 路径）与文档包检查通过。 |

本轮未改动数据库结构，未触发付费外部调用。
