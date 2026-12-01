# Issue #182 受托团队进入客户品牌，撤销委托后停止访问

2026-12-02。[Issue #182](https://github.com/Godyu97/geo-pro/issues/182) · [代理商交付与商业权益](../specs/M2.md#s-m2-03) · [AC-M2-03-1](../specs/M2.md#s-m2-03)

## 交付

- **品牌委托动作范围与双方言 Schema/迁移**：在 `src/lib/db/delegation-schema.ts` 与 `src/lib/db/delegation-schema.sqlite.ts` 为 `brand_delegation` 增加 `allowed_actions`（默认 `'read'`，支持 `'read'`、`'read,download'`、`'read,write'`、`'read,write,download'` 约束）及活跃品牌索引 `brand_delegation_brand_idx`，生成 PostgreSQL 迁移 `drizzle/0107_tricky_guardsmen.sql` 与 SQLite 迁移 `drizzle/sqlite/0106_blue_rage.sql`，同步更新全量 DDL（`drizzle/ddl/postgresql.sql`、`drizzle/ddl/sqlite.sql`）并迁移开发库。
- **委托与 group 鉴权联动及动作边界收口**：
  - `src/features/commercial/contracts.ts`、`dao.ts` 与 `commands.ts` 支持将品牌委托登记到另一个 `team_group`（`team_group_member` 有效成员）或既有 `agency_membership` 组织，禁止将品牌委托给自身所属 group，并按 `allowedActions` 校验与返回委托动作范围；`listDelegationWorkspace` 保持 3 条受控查询且不泄露私有品牌名称。
  - `src/features/team-access/dao.ts`（`delegatedBrandQuery` / `delegatedBrandAccess`、`accessibleBrandQuery` / `accessibleBrands`、`lockBrandActor`）与 `src/features/team-access/brand-scope.ts`（`authorizeBrandActor`、`authorizeBrandViewer`、`workspaceBrand`）统一接入有效未过期 `brand_delegation`：受托成员按授权动作进入客户指定品牌并隔离未委托品牌，外部委托绝不授予 `owner` 管理权（`authorizeBrandOwner` 拒绝）；当委托被撤销（`active = 0`）、自然到期或成员移出受托 group 时，重新访问、下载与未执行动作立即被拒绝；`src/features/asset-reuse/commands.ts`（`listImportedOriginals`）同步按 `authorizeBrandActor(..., "download")` 判定下载能力。
  - `src/features/commercial/delegations-page.tsx`、`delegations-panel.tsx`、`src/features/brands/pages.tsx` 与 `zh-CN.json` / `en.json` 补齐所属 Group ID 展示、动作范围勾选与徽章、受托组合看板直达 `/dashboard/brands/[id]` 入口及受托访问徽章。

## 开发环境验收

使用 `./tmp/dev/accounts.json` 中的持久账号在开发库 PostgreSQL `gpro`（`http://fedora.local:3000`）以本机 Chrome 与接口回读完成实测（脚本记录于 gitignored 的 `tmp/dev/issue-182-live.mjs`）：

| 场景 | 实测结果 |
| --- | --- |
| 客户品牌委托给另一个 group 的成员 | `dev-owner@geopro.test` 在 `/dashboard/settings/delegations` 将品牌 A `674a4755-73c4-4784-94d6-1d2f129bbfcd`（`GeoPro 智搜监测`）委托给 `dev-outsider@geopro.test` 的个人 group `7580db5f-1610-41b4-92e3-bc85c8337c0d`（委托 `894706b0-9fff-4fd2-822e-84b39611e577`，允许动作 `read,download`，排队动作 `c7067d25-5a13-4a98-b9ec-93f1b4e00ec3`）。 |
| 进入品牌、动作限制与他品牌隔离 | `dev-outsider@geopro.test` 在中英文 `375px` / `1440px` 视口从委托看板进入 `/dashboard/brands/674a4755-73c4-4784-94d6-1d2f129bbfcd` 与 `/dashboard/brands`，回读品牌信息、`产品定位与核心用途` 事实、报告页并成功下载报告快照 `9359028f-6761-4631-a65c-0f854507409d`（HTTP 200）与资料原件 `555f7c81-56fd-4ec0-b489-b11511de221c`（HTTP 200）；未授权的写请求 `POST /api/commercial/deliveries` 被拒绝（HTTP 403）；另一个品牌 `16234aa9-4a5b-4c8e-9887-d1c9b5f854ae` 在列表、详情页（`找不到这个页面` / `Page not found`）与 `/api/brands`（HTTP 404）始终不可见。 |
| 撤销委托后停止访问、下载与排队动作 | `dev-owner@geopro.test` 在 `/dashboard/settings/delegations` 使委托到期后，`dev-outsider@geopro.test` 重新访问 `/dashboard/brands/674a4755-73c4-4784-94d6-1d2f129bbfcd` 返回不存在、品牌列表移除品牌 A、`/api/brands` 与报告快照及原件下载均返回 HTTP 404、委托读取返回 HTTP 403，执行原排队动作 `c7067d25-5a13-4a98-b9ec-93f1b4e00ec3` 返回 `stopped`（`reason: "grant"`）。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 全部通过（ESLint 0 错误、9 条既有 `unused-vars` 告警）。 |
| `pnpm db:ddl:check`、`pnpm check:i18n`（4460 keys）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（73/73 pages）、`python3 docs/tools/validate_docs.py` | 全部通过。 |
| `node --conditions=react-server --test tests/commercial/delegations.test.mjs` | 5/5 通过，覆盖 SQLite3 与 PostgreSQL 的 group 委托、动作范围、撤销停权、DDL 结构一致与索引查询计划。 |
| `node --conditions=react-server --test tests/team-access/*.test.mjs tests/continued-operations/issue-155-brand-access.test.mjs` | 22/22 通过。 |
| `pnpm test:query-plans && pnpm test:asset-reuse && pnpm test:brands && pnpm test:reports && node --test tests/layout/*.test.mjs` | 全部通过（含 `tests/reports/*.test.mjs` 38/38、`tests/layout/*.test.mjs` 39/39）。 |
| `pnpm exec playwright test tests/e2e/brand-delegations.spec.ts` | 2/2 通过。 |
| `pnpm exec playwright test tests/e2e/group-team-access.spec.ts tests/e2e/brand-member-access.spec.ts tests/e2e/brand-detail.spec.ts tests/e2e/admin-console.spec.ts` | 4/4 通过。 |
