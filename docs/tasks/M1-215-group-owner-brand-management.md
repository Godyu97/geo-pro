# Issue #215 组内提升品牌负责人编辑、归档与冻结恢复

2026-12-01。[Issue #215](https://github.com/Godyu97/geo-pro/issues/215) · [自助入口与品牌建档](../specs/M0.md#s-m0-01) · [团队品牌权限与职责分离](../specs/M1.md#s-m1-08)

## 交付

- **组内 `owner` 品牌管理授权与事务重验**：在 `src/features/team-access/brand-scope.ts` 抽取 `resolveBrandRole` 并新增 `authorizeBrandOwner(db, actorId, brandId, { allowFrozen })`，使组内通过团队授权提升为 `owner` 的成员（同时保持原品牌 `owner_id` 不变）具备对非冻结品牌与冻结恢复期的管理资格，非 `owner`（`member`、`read_only`、`outsider`、撤权/过期/停用组成员）统一拒绝。
- **品牌命令与读写入口接入**：
  - `src/features/brands/commands.ts`（`executeBrandCommand`）对已有品牌操作接入 `authorizeBrandOwner`，在获取 `BrandDao.lockOwner(brandOwnerId)` 行锁后重验权限；所有状态变更、草稿（`brand_draft`）、幂等操作记录（`brand_operation`）、活跃额度上限检查及概览缓存失效（`invalidateEvidenceOverview`）均保持品牌原 `owner_id` 归属。
  - `src/features/brands/service.ts`（`readDeletionPreview`、`readDeletionRecovery`）接入 `authorizeBrandOwner`，按原 `owner_id` 读取删除影响与冻结恢复状态。
  - `src/features/brands/dao.ts` 新增 `archivedForActor` 与 `frozenForActor`，并在 `src/features/brands/pages.tsx`（`/dashboard/brands` 与 `/dashboard/brands/[id]`）接入组内 `owner` 的已归档与已冻结品牌列表展示及安全读取。
  - 同步更新 `scripts/serve-i18n-fixture.mjs` 的读取/写入故障注入匹配片段。

## 开发环境验收

使用 `./tmp/dev/accounts.json` 中的持久账号在 `http://fedora.local:3000`（PostgreSQL `gpro`）以 Chromium 浏览器及接口回读完成实测：

| 场景 | 实测结果 |
| --- | --- |
| 组内提升 `owner` 建档授权、编辑与刷新回读 | 在专用验收品牌 `999e0ccf-0a9c-4fc5-aca1-8db02286a369`（原 `owner_id` 为 `reviewer` `e3u3CpBzmOBvP2RbEL00A8CtaN6yH1sE`）通过 `/dashboard/settings/team` 授予并提升 `member`（`dev-member@geopro.test`）为 `owner`；以 `member` 登录打开 `/dashboard/brands` 进入品牌详情并保存新版资料（`entity_version` 升至 `5`），刷新后回读成功，数据库 `brand.owner_id` 仍为原创建者。 |
| 归档与恢复闭环 | 组内提升 `owner` 在 `/dashboard/brands/[id]` 点击「归档品牌」，刷新确认为「已归档」，在 `/dashboard/brands` 的「已归档品牌」列表打开该品牌并点击「恢复品牌」，刷新回读恢复为「活跃」。 |
| 删除预览、冻结与恢复闭环 | 组内提升 `owner` 打开 `/dashboard/brands/[id]/delete` 查看影响（`zh-CN` / `en` 无横向溢出）并点击「确认删除并冻结访问」；在 `/dashboard/brands` 的「已冻结品牌」列表进入 `/recovery`，完成「退出以重新登录」后点击「恢复品牌访问」并重新打开 `/dashboard/brands/[id]`，数据库确认 `status = 'active'`、`frozen_at IS NULL` 且 `owner_id` 不变。 |
| `member`、`read_only` 与 `outsider` 越权拒绝 | 使用持久 `reviewer`（品牌 A `member`）、`readonly`（品牌 A `read_only`）与 `outsider` 访问 `674a4755-73c4-4784-94d6-1d2f129bbfcd`（`GeoPro 智搜监测`）：`member` 与 `read_only` 详情页无编辑/归档/删除按钮，直达 `/delete` 与 `/recovery` 返回 404，`POST /api/brands`（`archive`、`freeze`）返回 `404`；`outsider` 访问详情、`/delete`、`/recovery` 与写接口均返回 `404` 且不泄露品牌名称。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm test:brands` | 17 项全部通过（含新增 `tests/brands/group-owner-management.test.mjs`，覆盖 SQLite3 与 PostgreSQL 双库、查询计划索引 `brand_member_grant_user_idx`、缓存失效、冻结重试与撤权/离队边界）。 |
| `node --conditions=react-server --test tests/team-access/*.test.mjs tests/layout/workspace-landmark.test.mjs` | 通过，零跳过。 |
| `pnpm verify:brands` | SQLite3 与 PostgreSQL 隔离 HTTP 集成全部通过。 |
| `pnpm test:e2e tests/e2e/brand-deletion.spec.ts tests/e2e/brand-detail.spec.ts tests/e2e/group-team-access.spec.ts` | 3 项浏览器端到端回归全部通过。 |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 全部通过（ESLint 0 错误、9 条既有 `tests/` 与 `tmp/` 告警）。 |
| `pnpm check:i18n`、`pnpm test:i18n`、`pnpm check:feature-map`、`pnpm db:ddl:check`、`python3 docs/tools/validate_docs.py` | 全部通过。 |

## 说明

本轮未改动数据库表结构或全量 DDL；不勾选 `T-M1-08`，阶段整体验收仍由 `#190` 跟踪。
