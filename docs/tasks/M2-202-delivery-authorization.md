# Issue #202 组内品牌交付签收与快照/交付包关联

2026-11-29。 [Issue #202](https://github.com/Godyu97/geo-pro/issues/202) · [S-M2-03](../specs/M2.md#s-m2-03) · [S-M1-08](../specs/M1.md#s-m1-08)

将 `/dashboard/commercial/deliveries` 接入组内品牌授权（`authorizeBrandActor` / `accessibleBrands`），支持在登记交付时可选关联同一品牌已有的报告快照（`report_snapshot`）或已导出交付包（`content_export_job`）并跳转到对应详情；获准 `member` 可登记交付，`owner` 或有写权限成员可确认签收或登记争议，`read_only` 仅可查看，跨组客户委托仍由 `#182` 单独承接。本记录不勾选 `T-M2-03`。

## 交付范围

- **数据库与迁移**：PostgreSQL（`0103_perfect_storm.sql`）与 SQLite（`0102_unusual_brood.sql`）在 `brand_delivery` 新增可选外键 `snapshot_id`（`report_snapshot.id`，`ON DELETE SET NULL`）与 `export_job_id`（`content_export_job.id`，`ON DELETE SET NULL`）及品牌/关联列索引，并同步更新全量 DDL。
- **领域与品牌授权**：`registerDeliverySchema` 支持可选 `snapshotId` / `exportJobId` 并继续拒绝收款/状态越权字段；`loadDeliveryWorkspace` 按可写与可读品牌分别加载同品牌报告快照与 `ready` 状态导出批次；`registerBrandDelivery`、`acceptBrandDelivery`、`disputeBrandDelivery` 校验 `write` 授权并原子校验同品牌归属（`read_only` 返回 403 `FORBIDDEN`，`outsider` 与跨品牌/非 `ready` 关联返回 404 `NOT_FOUND`）。
- **页面与双语**：`/dashboard/commercial/deliveries` 按所选品牌列出可选快照与已导出交付包批次，卡片展示关联摘要并跳转至 `/dashboard/reports?brandId=...#report-snapshot-...` 与 `/dashboard/content?brandId=...&op=...#batch-preflight-heading`（`read_only` 隐藏写入表单、签收/争议控件与需要下载权限的交付包链接）；同步更新 `zh-CN` / `en` 消息与 `docs/feature-map/reports-commercial.md`。

## 实测记录

| 检查 | 结果 |
| --- | --- |
| 静态、双语、DDL 与文档 | `pnpm lint`（0 错误，8 条既有告警）、`pnpm typecheck`、`pnpm build`、`pnpm check:i18n`（4238 键）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（71/71）、`pnpm db:ddl:check` 与 `python3 docs/tools/validate_docs.py` 均通过。 |
| 迁移与双库测试 | 开发 PostgreSQL 执行 `pnpm db:migrate` 成功；`node --conditions=react-server --test tests/commercial/*.test.mjs tests/team-access/*.test.mjs tests/db/*.test.mjs`（33/33，覆盖 SQLite3/PostgreSQL 迁移、DDL 对照、成员登记关联、负责人签收、`read_only` 403、`outsider` 404、跨品牌/非 `ready` 拒绝及 `brand_delivery_owner_idx` / `brand_delivery_brand_idx` 查询计划）与 `pnpm test:brands`（15/15）均通过。 |
| 隔离 Chrome E2E | `pnpm exec playwright test tests/e2e/delivery-acceptance.spec.ts`（2/2）通过，覆盖无品牌/归档/读写失败恢复、中英文 375/768/1440 布局、键盘交互，以及 `member` 登记关联快照与交付包并跳转、`owner` 刷新确认签收、`read_only` 仅只读并拒绝 403、`outsider` 404。 |
| 开发环境实测 | 在本地启动连接开发 PostgreSQL、Redis 与私有 S3 的新构建服务（`http://localhost:3116`），以持久 `member` 账号为品牌 `674a4755` 登记交付 `b2a083d1` 并关联真实报告快照 `9359028f` 与已导出交付包批次 `7e9282c7`，点击直达报告快照锚点与内容导出交付包详情（`afe01377`）；随后持久 `owner` 刷新回读并完成签收（`accepted`），验证 375px 无溢出及英文界面回读；`readonly` 可查看交付与快照详情入口、隐藏表单与下载包链接且登记/签收/争议接口均返回 403；`outsider` 无可见记录且相关写接口均返回 404。 |
| 未验证 / 阻塞项 | 跨组客户委托访问待 `#182` 单独承接；商业交付整体闭环与阶段验收继续由 `T-M2-03` 及 `#190` 跟踪。 |
