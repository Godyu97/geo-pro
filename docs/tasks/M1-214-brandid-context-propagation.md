# Issue #214 修复品牌、监测与内容相邻入口间的 brandId 上下文透传断点

2026-11-30。[Issue #214](https://github.com/Godyu97/geo-pro/issues/214) · [品牌事实](M0-135-brand-facts.md) · [监测问题](M0-135-brand-questions.md) · [白标分享](M0-135-whitelabel-shares.md)

## 交付

- **相邻模块链接补齐 `?brandId=...` 透传**：
  - `src/features/brand-facts/page.tsx`：`/dashboard/brands/[id]/facts` 的「资料原件」入口透传 `?brandId=...` 到 `/dashboard/content/sources`。
  - `src/features/prompts/page.tsx`：`/dashboard/brands/[id]/questions` 的「采样计划」入口透传 `?brandId=...` 到 `/dashboard/monitoring/plans`。
  - `src/features/evidence/overview-page.tsx`：`/dashboard/monitoring/overview?brandId=...` 的「采样计划」「质量提醒」「采集助手」「采样协议」在显式传入 `brandId` 时透传 `?brandId=...`（未带 `brandId` 时保持既有默认路径）。
  - `src/features/monitoring/detail-page.tsx`：`/dashboard/monitoring/runs/[runId]` 的「采样协议」入口透传 `?brandId=${result.brandId}` 到 `/dashboard/monitoring/protocols`。
  - `src/features/assisted-capture/capture-page.tsx`：`/dashboard/monitoring/capture?brandId=...` 的「采样计划」「采样协议」入口透传 `?brandId=...`。
  - `src/features/reports/list-page.tsx`：`/dashboard/reports?brandId=...` 的「白标分享」「跨源事件」「爬虫访问」在显式传入 `brandId` 时透传 `?brandId=...`（未带 `brandId` 时保持既有默认路径）。
- **白标分享 `?brandId=` 安全校验与授权作用域解析**：
  - `src/features/commercial/share-commands.ts`：新增 `loadShareWorkspaceForBrand`，按 `brandIdSchema` 与 `authorizeBrandActor(..., "read" / "write")` 解析单品牌授权并过滤 `shares`、`brands`、`writableBrandIds`、`brandNames` 与 `snapshots`，无权、非法或冻结品牌返回 `null`。
  - `src/features/commercial/shares-page.tsx` 与 `src/features/commercial/shares-panel.tsx`：解析并校验 `searchParams.brandId`（数组或非法 UUID 及无权品牌调用 `notFound()`，不回退泄露其他品牌），展示选中品牌名称并在返回报告/重载/表单跳转中保持 `?brandId=...`。同步更新 `scripts/serve-i18n-fixture.mjs` 适配夹具注入点与 `tests/commercial/shares.test.mjs` 单元测试。

## 开发环境验收

| 场景 | 实测结果 |
| --- | --- |
| 多品牌持久账号非默认品牌跨模块点击 | 使用 `./tmp/dev/accounts.json` 中同时可访问两个品牌的持久账号 `member`（`dev-member@geopro.test`，默认品牌为 `GeoPro 双人复核联调` `16234aa9`，非默认协作品牌为 `GeoPro 智搜监测` `674a4755`），在 `http://fedora.local:3000` 打开非默认品牌上述 6 个源页面并点击对应相邻入口（运行详情使用品牌 `674a4755` 的已保存运行 `7f74ee06`）：`facts -> sources`、`questions -> plans`、`overview -> plans / alerts / capture / protocols`、`runs/[runId] -> protocols`、`capture -> plans / protocols`、`reports -> shares / connector-events / crawler-visits`，目标页 URL 均保持 `brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd` 且显示 `GeoPro 智搜监测`，无一静默回落到 `GeoPro 双人复核联调`。白标分享页在 `zh-CN` / `en` 下 `375px` 与 `1440px` 视口均无横向溢出。 |
| 只读、组外与非法 `brandId` 拒绝边界 | 持久 `readonly`（`dev-readonly@geopro.test`）访问 `/dashboard/reports/shares?brandId=674a4755-...` 仅显示 `GeoPro 智搜监测` 只读视图且无写表单；持久 `outsider`（`dev-outsider@geopro.test`）带 `brandId=674a4755-...` 访问 8 个目标页均被拒绝且不泄露品牌名称；带入非 UUID、不存在 UUID 或重复 `brandId` 访问 `/dashboard/reports/shares` 均渲染工作台 `404` 页面且不回退泄露任意品牌数据。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过（ESLint 0 错误、9 条既有 `tmp/` 与旧测试告警；TypeScript 无报错；Next.js 构建成功）。 |
| `node --conditions=react-server --test tests/commercial/shares.test.mjs`、`pnpm test:i18n`、`pnpm test:reports` | 3 项白标分享（SQLite3 与 PostgreSQL）、7 项多语言基础单测、38 项报告单测全部通过，零跳过。 |
| `pnpm test:e2e tests/e2e/white-label-shares.spec.ts tests/e2e/assisted-capture.spec.ts tests/e2e/sampling-protocols.spec.ts tests/e2e/connector-events.spec.ts tests/e2e/crawler-visits.spec.ts` | 5 项浏览器 E2E 回归全部通过。 |
| `pnpm check:i18n`、`pnpm check:feature-map`、`python3 docs/tools/validate_docs.py` | 4261 键匹配、71/71 页面功能地图（466 路径）与文档包一致性检查全部通过。 |

## 说明

本轮未改动数据库表结构，未触发外部调用；`docs/` 与代码增量范围严格限定在 #214 目标路径与直接关联测试/夹具。
