# Issue #204 监测运行预览、控制与配额用量品牌授权

2026-11-29。[Issue #204](https://github.com/Godyu97/geo-pro/issues/204) · [监测运行登记与执行](../specs/M0.md#s-m0-05) · [团队品牌权限](../specs/M1.md#s-m1-08)

## 交付

- **监测范围预览与运行登记授权**：`src/features/monitoring/service.ts`（`readRegistration`）与 `src/features/monitoring/commands.ts`（`previewMonitoringRun`、`acceptMonitoringRun`）接入 `authorizeBrandActor` 与 `workspaceBrand`。获准 `member` 可按选中品牌或工作区默认品牌预览并登记运行，运行记录保持品牌原 `ownerId` 归属并在原品牌额度与预算上限下原子预占；`read_only` 仅可查看，写入返回 HTTP `403 FORBIDDEN`；`outsider` 与撤权账号返回 `404 NOT_FOUND`。
- **运行详情回读与控制授权**：`src/features/monitoring/execution.ts`（`ownedRun`、`executeMonitoringRun`、`claimOfficialSlot`、`writeOfficialResult`）、`src/features/functional-mock/apply-run.ts` 与 `src/features/monitoring/api.ts`（`loadSamplingFacts`）接入统一运行写授权；`src/features/monitoring/service.ts`（`readOwnedRun`）与 `src/features/monitoring/detail-page.tsx` 按 `result.ownerId` 回读冻结品牌版本与 `observationBySlot` 已入证状态。`read_only` 隐藏执行、暂停、继续、取消、重算分析、费用对账与入证写入控件且写接口返回 `403`；`outsider` 返回 `404`。
- **配额用量 `brandId` 上下文**：`src/features/quotas/dao.ts`（`brandSummary`）、`src/features/monitoring/activity.ts`（`readOwnerUsage`）与 `src/features/monitoring/usage-page.tsx` 支持 `?brandId=` 过滤、多授权品牌切换与只读隐藏调整入口；`/dashboard/brands/[id]` 就绪区与 `/dashboard/monitoring/new` 补齐带 `brandId` 的用量明细入口。

## 验证

| 场景 | 实测结果 |
| --- | --- |
| 开发环境 Chrome 与 HTTP | 使用 `./tmp/dev/accounts.json` 在本地开发库实测：`member` 打开 `/dashboard/brands/674a4755...` 跳转 `/dashboard/monitoring/new?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd` 完成一次范围预览（`官方 Responses 开发通道` 版本 2、上界 `10` 分、`CNY 0.10`）；打开已有运行 `7f74ee06-fa2f-4ae8-8b1c-dbe1b3980f43` 正确回读 `GeoPro 智搜监测 · 版本 1` 与 3 个已入证槽位（`查看证据`），幂等调用 `pause` 返回 `200 replayed: true`（零费用）；打开 `/dashboard/settings/usage?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd` 回读该品牌 `CNY` 配额与流水（`en` / `375px` 无横向溢出）。 |
| 开发环境权限边界 | `read_only` 访问上述 3 个页面均只读展示（隐藏预览/登记/运行控制/入证按钮，显示 `已入证` 状态），`POST /api/monitoring/runs`（`preview`）及 `POST /api/monitoring/runs/7f74ee06...`（`pause`、`continue`、`cancel`、`execute`、`redo-analysis`、`reconcile`）全部返回 HTTP `403 FORBIDDEN`，`GET` 返回 `200`。`outsider` 访问 `/dashboard/monitoring/new?brandId=...` 提示无权且不泄露品牌名称，访问运行详情、用量页及读写 API 均按无权拦截并返回 `404` / 边界不可见。 |
| 双库隔离回归 | `pnpm test:monitoring`（39/39，含新增 `tests/monitoring/brand-authorization.test.mjs` 覆盖 SQLite3 与 PostgreSQL 的 `member`、`read_only`、`outsider`、预算上限不绕过、未知费用对账、取消释放预占与撤权失效）与 `pnpm test:quotas`（3/3）通过。 |
| 隔离浏览器 E2E | `pnpm test:e2e tests/e2e/monitoring-new.spec.ts tests/e2e/settings-usage.spec.ts` 2/2 通过。 |
| 静态与工程门禁 | `pnpm env:check`（15/15）、`pnpm lint`（0 错误、8 条既有无关告警）、`pnpm typecheck`、`pnpm check:i18n`（4241 键）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（71/71 页、465 路径）、`pnpm build` 与 `python docs/tools/validate_docs.py` 通过。 |

## 未验证与说明

本轮未改动数据库表结构或全量 DDL；验收中未新建或触发真实付费官方采样（沿用既有已入证运行 `7f74ee06` 与范围预览验证）。证据保存、分析修订与 AI 判定草案权限见 `#205`。
