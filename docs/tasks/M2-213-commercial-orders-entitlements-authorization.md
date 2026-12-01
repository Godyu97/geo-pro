# Issue #213 组内品牌报价订单与套餐权益授权

2026-12-01。 [Issue #213](https://github.com/Godyu97/geo-pro/issues/213) · [S-M2-03](../specs/M2.md#s-m2-03) · [S-M1-08](../specs/M1.md#s-m1-08)

将 `/dashboard/commercial/orders`、`/dashboard/commercial/entitlements` 及其接口 `/api/commercial/orders`、`/api/commercial/entitlements` 接入组内品牌授权（`authorizeBrandActor` / `accessibleBrands`）与 `?brandId=...` 上下文；写入保持品牌原 `ownerId` 归属，`member` 可为同组活跃品牌登记待支付/草稿订单、登记或修订套餐权益版本并追加用量，`read_only` 仅可查看并隐藏/拒绝写入（403），`outsider` 不可访问（404）；跨组客户委托仍由 `#182` 单独承接，本记录不勾选 `T-M2-03`。

## 交付范围

- **数据库索引与迁移**：在 `service_order` 新增 `service_order_brand_idx`（`brand_id, created_at, id`）、在 `service_entitlement` 新增 `service_entitlement_brand_idx`（`brand_id, created_at, id`），生成 PostgreSQL（`0104_simple_callisto.sql`）与 SQLite（`0103_sleepy_purple_man.sql`）迁移并同步更新全量 DDL。
- **领域授权与 `?brandId=...` 接口**：`order-commands.ts`、`order-dao.ts` 与 `entitlement-commands.ts`、`entitlement-dao.ts` 接入 `authorizeBrandActor` / `accessibleBrands` 与 `archivedOwnedBrandIds`，新增 `loadOrderWorkspaceForBrand`、`loadEntitlementWorkspaceForBrand` 与按品牌/ID 读取校验；`orders-api.ts` 与 `entitlements-api.ts` 支持 `GET ?brandId=...`，写操作保持 `owner_id` 为品牌原负责人，对 `read_only` 返回 `403 FORBIDDEN`，对 `outsider`、撤销授权及冻结/归档品牌写操作返回 `404 NOT_FOUND`；延续无真实支付连接仅记录草稿/待支付及修订不回写旧版用量的约束。
- **页面与双语**：`/dashboard/commercial/orders` 与 `/dashboard/commercial/entitlements` 支持 `?brandId=...` 解析、无效/无权返回 `notFound()`、默认选中对应品牌、按可读品牌展示品牌名称；`read_only` 展示只读提示并隐藏订单登记、权益登记/修订/用量表单；同步更新 `zh-CN` / `en` 消息与 [功能地图：复测报告与商业交付](../feature-map/reports-commercial.md)。

## 实测记录

| 检查 | 结果 |
| --- | --- |
| 静态、双语、DDL 与文档 | `pnpm lint`（0 错误，9 条既有告警）、`pnpm typecheck`、`pnpm build`、`pnpm check:i18n`（4263 键）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（71/71）、`pnpm db:ddl:check` 与 `python3 docs/tools/validate_docs.py` 均通过。 |
| 迁移与双库测试 | 开发 PostgreSQL 执行 `pnpm db:migrate` 成功；`node --conditions=react-server --test tests/commercial/*.test.mjs tests/team-access/*.test.mjs tests/db/*.test.mjs`（35/35，覆盖 SQLite3/PostgreSQL 迁移、DDL 对照、`member`/`owner`/`read_only`/`outsider` 与撤销授权隔离、`owner_id` 保留及 `service_order_brand_idx`/`service_entitlement_brand_idx` 查询计划）与 `pnpm test:brands`（15/15）均通过。 |
| 隔离 Chrome E2E | `pnpm exec playwright test tests/e2e/quote-orders.spec.ts tests/e2e/package-entitlements.spec.ts tests/e2e/delivery-acceptance.spec.ts`（6/6）通过，覆盖 `member` 带 `?brandId=...` 登记订单/权益/用量与修订版本、`owner` 回读、`read_only` 只读与 403 拒绝、`outsider` 页面不可访问与接口 404。 |
| 开发环境实测 | 在本地启动连接开发 PostgreSQL、Redis 与私有 S3 的新构建服务（`http://fedora.local:3000`），使用持久化账号实测：`member`（`dev-member@geopro.test`）从 `/dashboard/settings` 进入报价订单与套餐权益并带 `?brandId=674a4755-...` 登记待支付订单 `6ebb26d0`（`2400 CNY`）、登记试用权益 v1 `a529e13d`、追加监测用量 `3` 并修订至 v2 `a1df16d7`，库中 `owner_id` 保持为 `sDYB1n6v`（`dev-owner@geopro.test`）；`owner` 在英文与 375px 视口回读全部记录且无横向溢出；`readonly`（`dev-readonly@geopro.test`）仅可查看并隐藏写入表单且写接口均返回 403；`outsider`（`dev-outsider@geopro.test`）访问 `?brandId=...` 展示未找到页且读写接口均返回 404。 |
| 未验证 / 阻塞项 | 跨组客户委托访问继续由 `#182` 承接，商业权益与付费网关对接继续由 `T-M2-03` 及 `#190` 跟踪。 |
