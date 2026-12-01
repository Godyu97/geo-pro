# Issue #191 管理员按用户和 group 管理全部品牌与查看用户业务数据

2026-12-02。[Issue #191](https://github.com/Godyu97/geo-pro/issues/191) · [自助入口与品牌建档](../specs/M0.md#s-m0-01) · [团队品牌权限与职责分离](../specs/M1.md#s-m1-08)

## 交付

- **跨组管理员操作审计表与双方言迁移**：在 `src/lib/db/group-schema.ts` 与 `src/lib/db/group-schema.sqlite.ts` 新增 `admin_brand_audit` 表（含 `actor_id`、`target_brand_id`、`target_group_id`、`target_user_id`、`action`、`cross_group`、`summary`、`occurred_at` 及索引 `admin_brand_audit_brand_time_idx`、`admin_brand_audit_actor_time_idx`），生成 PostgreSQL 迁移 `drizzle/0105_lame_ink.sql` 与 SQLite 迁移 `drizzle/sqlite/0104_mushy_ma_gnuci.sql`，同步更新全量 DDL 并应用至开发库。
- **平台管理员只读业务数据透视**：在 `src/features/team-access/dao.ts`（`brandActorQuery` 单查询附带 `platformRole`）与 `src/features/team-access/brand-scope.ts` 新增 `authorizeBrandViewer` / `workspaceBrandViewer`，在不增加额外 SQL 查询的前提下让 `admin` 查看跨组品牌的品牌详情、事实、题集、监测运行与回答原文（`canReadOriginalAnswer`）、优化建议、竞品来源、内容计划/稿件/发布及复测报告与快照下载（`/api/reports/snapshots/[snapshotId]`），同时保持普通写接口（`authorizeBrandActor(..., "write")`）及只读成员的原文隔离不变。
- **管理控制台与接口（`/dashboard/admin`、`/dashboard/admin/brands/[id]`、`/api/admin/brands/*`）**：
  - `src/features/admin/`（`contracts.ts`、`dao.ts`、`commands.ts`、`api.ts`、`admin-page.tsx`、`admin-brand-page.tsx`、`admin-brand-forms.tsx`）：支持按用户（邮箱/称呼/ID）、group 或品牌查找全部品牌，跨组编辑品牌资料（保留原 `owner_id`、校验版本并发与 `operationId` 幂等、失效概览缓存）与归属成员授权（授予/更新、撤销含唯一负责人保护、提升为 `owner` 并写 `brand_owner_transfer`），全部跨组变更写入 `admin_brand_audit` 记录实际操作管理员、目标与动作。
  - 后台仅展示业务数据，不暴露密码、会话密钥、外部凭据或邀请令牌；对外发布、付款仍按各自授权执行；非 `admin` 账号访问管理页面或调用 `/api/admin/*` 接口均被拒绝（403 `FORBIDDEN`）。
  - 在 `AppSidebar`、`DashboardLayout`、`workspace-section.ts`、`return-to.ts`、`docs/feature-map/settings-maintenance.md` 及 `zh-CN.json` / `en.json`（`admin` 命名空间）补齐导航与双语文案；同步更新 `scripts/serve-i18n-fixture.mjs` 的报告列表匹配片段。

## 开发环境验收

使用 `./tmp/dev/accounts.json` 中的持久账号在开发库 PostgreSQL `gpro`（`http://localhost:3109` 生产构建实例及 `http://fedora.local:3000`）以本机 Chrome 与接口回读完成实测：

| 场景 | 实测结果 |
| --- | --- |
| 管理员跨组查找两个不同 group 的品牌 | 使用 `dev-admin@geopro.test`（`mhR9WdjcHvFNG8y84eS2W6thiQyQ1re4`）从侧栏「平台管理」进入 `/dashboard/admin`，分别查到甲组 `a051a970` 的品牌 A（`674a4755-73c4-4784-94d6-1d2f129bbfcd`，`GeoPro 智搜监测`）与乙组 `f84f8dd8` 的品牌 B（`16234aa9-4a5b-4c8e-9887-d1c9b5f854ae`，`GeoPro 双人复核联调`），并按用户邮箱与 group ID 精确筛选命中；接口响应不含密码、会话令牌或连接密钥。 |
| 管理员打开用户报告、监测原文与内容 | 从管理列表打开品牌 A 的 `/dashboard/monitoring/answers?brandId=674a4755-...` 与 `/dashboard/monitoring/evidence/...` 读取回答原文，打开 `/dashboard/content?brandId=674a4755-...` 读取内容列表，打开 `/dashboard/reports?brandId=674a4755-...` 并请求 `/api/reports/snapshots/9359028f-6761-4631-a65c-0f854507409d?format=json` 返回 HTTP 200。 |
| 跨组更新品牌资料并回读实际操作者 | 打开品牌 B `/dashboard/admin/brands/16234aa9-4a5b-4c8e-9887-d1c9b5f854ae` 更新品牌简介并提交，刷新页面回读到最新简介与 `admin_brand_audit` 跨组审计记录（实际操作管理员 `Dev Admin (dev-admin@geopro.test · mhR9WdjcHvFNG8y84eS2W6thiQyQ1re4)`、动作「更新品牌资料」、「跨组操作」标记）；切换中英文及 `375 / 768 / 1440` 像素视口均无横向溢出。 |
| 普通 `user` 越权拒绝 | 使用普通 `user` 账号 `dev-owner@geopro.test` 登录，侧栏不展示「平台管理」入口，直接访问 `/dashboard/admin` 展示「无权访问平台管理」且不泄露跨组品牌名称；直接请求 `GET /api/admin/brands`、`GET /api/admin/brands/16234aa9-...` 与 `POST /api/admin/brands/16234aa9-...` 均返回 HTTP 403。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 全部通过（ESLint 0 错误）。 |
| `pnpm db:ddl:check`、`pnpm check:i18n`（4442 keys）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（73/73 pages）、`python3 docs/tools/validate_docs.py` | 全部通过。 |
| `node --conditions=react-server --test tests/team-access/*.test.mjs` | 19/19 通过（含新增 `tests/team-access/admin-console.test.mjs`，覆盖 SQLite3 与 PostgreSQL 双库、迁移 0103→0104 升级与索引计划 `admin_brand_audit_brand_time_idx`）。 |
| `pnpm test:query-plans`（4/4）、`tests/layout/workspace-location.test.mjs`（3/3）、`tests/layout/workspace-landmark.test.mjs`（55/55）、`pnpm test:brands`（17/17）、`pnpm test:reports`（38/38）、`pnpm test:evidence`（50/50）、`pnpm test:content`（80/80）、`pnpm test:prompts`（11/11）、`pnpm test:brand-facts`（10/10）、`pnpm test:competitors`（23/23）、`pnpm test:optimization`（10/10） | 全部通过，零跳过。 |
| `pnpm exec playwright test tests/e2e/admin-console.spec.ts tests/e2e/group-team-access.spec.ts` | 全部通过（含中英文及 `375 / 768 / 1440` 像素视口验收）。 |

## 说明

本轮完成二期「账号与权限」模块的管理员跨组品牌管理与审计能力；`T-M0-01` / `T-M1-08` 正式阶段验收继续按二期计划由整体阶段核验跟踪。
