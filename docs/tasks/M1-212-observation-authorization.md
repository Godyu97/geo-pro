# Issue #212 探索观察与演示空间组内品牌授权

2026-11-30。[Issue #212](https://github.com/Godyu97/geo-pro/issues/212) · [真实通道能力台账与双轨采样范围](../specs/M0.md#s-m0-04) · [团队品牌权限与职责分离](../specs/M1.md#s-m1-08)

## 交付

- **探索观察与演示空间品牌授权及事务加锁重验**：新增服务端公共授权辅助模块 `src/features/monitoring/observation-access.ts`（`listAccessibleObservationBrands`、`authorizeObservationRead`、`lockObservationWrite`），将 `src/features/monitoring/exploration-commands.ts` 与 `src/features/monitoring/demo-commands.ts` 的品牌列表、读取与记录写入接入 `authorizeBrandActor` / `TeamAccessDao.accessibleBrands` 与事务内 `BrandDao.lockOwner` 并发负责人转移重验。写入保持品牌原 `ownerId` 归属；`member` 可查看并记录观察，`read_only` 仅可查看并在写入时返回 `FORBIDDEN`（HTTP `403`），`outsider` 与撤权、过期、停用组成员或冻结品牌返回 `NOT_FOUND`（HTTP `404`）。`exploration-dao.ts` 与 `demo-dao.ts` 保持原隔离索引查询与按 `(owner_id, brand_id, operation_id)` 判重。新增 `/api/monitoring/demo` 路由入口（`src/app/api/monitoring/demo/route.ts`）与既有 `/api/monitoring/demo-observations` 共享同一契约。
- **页面上下文、只读界面与非安全上下文操作号**：更新 `src/features/monitoring/explorations-page.tsx`、`src/features/monitoring/explorations-panel.tsx` 与 `src/features/monitoring/demo-page.tsx`，接通 `workspaceBrand` 与选中品牌权限判定，支持从 `/dashboard/monitoring/overview?brandId=...` 带 `brandId` 进入探索观察与演示空间并返回同一品牌概览；`read_only` 展示只读授权提示并隐藏填写表单；`outsider` 展示无权提示且不泄露任何品牌名称或观察内容。同步将 `explorations-panel.tsx` 与 `demo-panel.tsx` 的浏览器操作号生成从 `crypto.randomUUID()` 替换为 `createOperationId()`（兼容纯 HTTP `http://fedora.local:3000` 非安全上下文），补齐 `src/lib/i18n/messages/zh-CN.json` 与 `src/lib/i18n/messages/en.json` 的 `readOnly` 文案，并更新 `scripts/serve-i18n-fixture.mjs` 与 `docs/feature-map/monitoring-optimization.md`。

## 开发环境验收

| 场景 | 实测结果 |
| --- | --- |
| `member` 从概览进入、保存并由 `owner` 回读 | 使用 `./tmp/dev/accounts.json` 中持久 `member`（`dev-member@geopro.test`）登录 `http://fedora.local:3000`，从 `/dashboard/monitoring/overview?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd`（`GeoPro 智搜监测`）分别点击「查看诊断实验」与「打开演示空间」进入探索观察与演示空间，各保存 1 条记录并刷新回读；持久 `owner`（`dev-owner@geopro.test`）打开对应页面均回读到相同记录。PostgreSQL 回读 `exploration_observation`（`34c01b80-6563-4b26-8551-20ace6605a21`，`excluded_from_natural = 1`，`exclusion_reason = custom_pipeline`）与 `demo_observation`（`65213a15-4c3e-4de4-a090-76140b4fb4ef`，`is_demo = 1`）的 `owner_id` 均为品牌原负责人 `sDYB1n6v3WgZzROMny6utUNvO3E5drqV`；自然样本 `answer_observation`（6）、`monitoring_slot`（6）、`quota_reservation`（8）、`report_snapshot`（1）与 `report_retest`（1）计数均未变化，零外部模型或采样调用。 |
| `read_only` 只读查看与 `403` | 使用持久 `readonly`（`dev-readonly@geopro.test`）从 `/dashboard/monitoring/overview?brandId=674a4755-...` 进入两页面均可回读已保存记录且保存按钮数为 `0`；复用会话调用 `GET /api/monitoring/explorations`、`/api/monitoring/demo-observations` 与 `/api/monitoring/demo` 均返回 `200`，调用三者 `POST` 均返回 `403`。`zh-CN` / `en` 在 `375px`、`768px`、`1440px` 视口下无横向溢出。 |
| `outsider` `404` 隔离 | 使用持久 `outsider`（`dev-outsider@geopro.test`）带 `brandId=674a4755-...` 访问两页面仅见 `NOT_FOUND` 告警且不泄露品牌名或记录文本；`GET`/`POST /api/monitoring/explorations`、`/api/monitoring/demo-observations` 与 `/api/monitoring/demo` 全部返回 `404`。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm env:check` | 15 项通过（开发 PostgreSQL、Redis、私有 S3 均正常）。 |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过（ESLint 0 错误、9 条既有 `tmp/` 与旧测试告警；路由包含 `/api/monitoring/demo`、`/api/monitoring/demo-observations`、`/api/monitoring/explorations`、`/dashboard/monitoring/demo` 与 `/dashboard/monitoring/explorations`）。 |
| `pnpm test:monitoring` | 39 项通过，零跳过（SQLite3 与 PostgreSQL 双库覆盖探索观察与演示空间 `member` 归属原负责人、`read_only` `FORBIDDEN`、`outsider` 与撤权/过期/冻结/归档 `NOT_FOUND` 及查询计划索引验证）。 |
| `pnpm test:e2e tests/e2e/observation-authorization.spec.ts tests/e2e/demo-observations.spec.ts tests/e2e/workspace-visual-audit.spec.ts` | 6 项通过（隔离 PostgreSQL 与本机 Chrome，覆盖 `member` 从概览进入保存、`owner` 回读、`read_only` 隐藏写入与 `403`、`outsider` `404`、重放重试恢复及全站 71 路由双语三视口）。 |
| `pnpm check:i18n`、`pnpm test:i18n`、`pnpm check:feature-map`、`node --test tests/layout/*.test.mjs`、`python3 docs/tools/validate_docs.py` | 4261 键匹配、7 项语言单测、71/71 页面功能地图（466 路径）、32 项布局单测与文档一致性检查全部通过。 |

## 说明

本轮未改动数据库表结构或全量 DDL；不勾选 `T-M0-04` 或 `T-M1-08`，后续真实通道与全链路闭环继续由 `#190` 跟踪。
