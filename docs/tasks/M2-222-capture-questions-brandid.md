# Issue #222 修复采集助手缺冻结题集跳转监测问题时的 brandId 上下文丢失

2026-12-01。[Issue #222](https://github.com/Godyu97/geo-pro/issues/222) · [消费者回答入证](M2-185-assisted-capture-evidence.md) · [监测登记与业务反馈 brandId 透传](M1-217-monitoring-feedback-brandid.md)

## 交付

- **采集助手无冻结题集链接补齐 `?brandId=...`**：`src/features/assisted-capture/capture-panel.tsx` 中 `CreateSheetForm` 在当前品牌尚无冻结题集（`promptSets.length === 0`）时渲染的提示链接（`t("openQuestions")`）由 `/dashboard/brands/questions` 更新为 `/dashboard/brands/questions?brandId=${encodeURIComponent(brandId)}`；沿用 `/dashboard/brands/questions` 既有 `brandIdSchema` 校验与 `404` 隔离边界，不改动数据库结构，不触发外部采样调用。
- **布局与导航回归测试**：`tests/layout/workspace-landmark.test.mjs` 新增断言校验 `CapturePanel` 携带 `?brandId=${encodeURIComponent(brandId)}` 且不再保留裸 `/dashboard/brands/questions` 链接。

## 开发环境验收

使用 `./tmp/dev/accounts.json` 中的持久账号在 `pnpm start` 生产构建（`http://fedora.local:3000`）与本地 PostgreSQL 开发库实测（`tmp/dev/issue-222-live.mjs`）：

| 场景 | 实测结果 |
| --- | --- |
| 多品牌 `member` 从无冻结题集的非默认品牌跳转 | `dev-member@geopro.test` 默认品牌为 `16234aa9`（`GeoPro 双人复核联调`，已有冻结题集）。使用由无自有活跃品牌的 `dev-admin@geopro.test` 通过 `/api/brands` 建立、并经 `/api/settings/team/grants` 授予 `member` 权限的无冻结题集非默认品牌 `992381b8`（`GeoPro 采集问题上下文验收`），在中英文（`zh-CN` / `en`）及 `375px` / `1440px` 视口打开 `/dashboard/monitoring/capture?brandId=992381b8-...`，页面展示目标品牌且无横向溢出；点击「先冻结监测问题」/「Freeze monitoring questions」（`href="/dashboard/brands/questions?brandId=992381b8-..."`）后经入口重定向进入 `/dashboard/brands/992381b8-.../questions`，页头显示目标品牌名称而非默认品牌。测试用临时品牌及授权已在收尾阶段清理。 |
| `read_only` 与 `outsider` 边界 | `dev-readonly@geopro.test` 打开 `/dashboard/monitoring/capture?brandId=992381b8-...` 展示目标品牌名称并隐藏创建采集单表单；`dev-outsider@geopro.test` 访问该采集页不展示目标品牌，访问 `/dashboard/brands/questions?brandId=992381b8-...` 返回真实 HTTP `404`。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过（ESLint 0 错误、9 条既有 `tmp/` 与旧测试告警；TypeScript 无报错；Next.js 生产构建成功）。 |
| `tests/layout/workspace-landmark.test.mjs` | 33 项全部通过。 |
| `tests/assisted-capture/capture.test.mjs`、`pnpm test:prompts` | SQLite3 与 PostgreSQL 双库 6 项及 11 项全部通过，零跳过。 |
| `pnpm check:i18n`、`pnpm check:feature-map`、`python docs/tools/validate_docs.py` | 通过。 |

本轮未改动数据库结构，未触发外部采样或付费调用。
