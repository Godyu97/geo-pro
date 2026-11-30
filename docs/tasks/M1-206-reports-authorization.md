# Issue #206 复测对比、报告快照与下轮决策品牌授权

2026-11-30。[Issue #206](https://github.com/Godyu97/geo-pro/issues/206) · [同口径复测与报告](../specs/M0.md#s-m0-12) · [团队品牌权限](../specs/M1.md#s-m1-08)

## 交付

- **复测与快照写路径品牌授权**：`src/features/reports/commands.ts` 新增 `authorizeReportWrite`，将 `requestRetest`、`generateReport`、`reviseReport`、`saveReportDecision`、`saveSnapshotDecision` 与 `src/features/reports/saved-retest.ts` 中的 `requestSavedComparison`、`requestSavedReminder`、`generateSavedSnapshot`、`reviseSavedSnapshot` 统一接入品牌写授权；写入保持品牌原 `ownerId` 归属（`report_decision.decided_by` 记录实际操作人 `actorId`），`read_only` 返回 `403 FORBIDDEN`（同步更新 `src/lib/i18n/messages/zh-CN.json`、`src/lib/i18n/messages/en.json` 中 `reports.FORBIDDEN` 提示），`outsider`、跨品牌与撤权账号返回 `404 NOT_FOUND`。
- **决策读取、发布选项与页面权限边界**：`listBrandDecisions` 与 `readSnapshotDecisions` 接入 `authorizeBrandActor(..., "read")`，使 `owner`、`member` 与 `read_only` 均可读取同品牌下轮决策；`src/features/reports/list-page.tsx` 按 `scope.ownerId` 调用 `snapshotViews` 与同品牌发布选项（`ContentDao.listPublicationsForBrand` / `getPublication`），对 `member` 开放复测比较、D+7 提醒、生成/修订快照与保存下轮决策表单，对 `read_only` 隐藏所有写表单、按钮与快照下载链接（`GET /api/reports/snapshots/[snapshotId]` 保持拒绝下载，`POST /api/reports` 与 `POST /api/reports/snapshots/[snapshotId]/decisions` 返回 `403`）。

## 验证

| 场景 | 实测结果 |
| --- | --- |
| 开发环境 Chrome 与 HTTP | 使用 `./tmp/dev/accounts.json` 在本地开发库与服务（`http://fedora.local:3000`）实测：`member` 打开 `/dashboard/reports?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd`，回读同品牌发布选项下拉（当前开发品牌 0 条已核验发布，显示 `不关联发布`）与快照 `9359028f-6761-4631-a65c-0f854507409d`（`GET /api/reports` 与快照 JSON 下载返回 `200`），提交无核验发布 D+7 提醒与缺后窗回答对比分别返回预期校验提示 `LOOP_NOT_READY` 与 `WINDOWS_MISSING_ANSWERS`（不写入伪造结论），保存下轮决策 `continue_observation` 并刷新回读（`decidedBy` 为 `member`），切换 `en` 在 `375px` 视口无横向溢出。 |
| 开发环境权限边界 | `read_only` 访问 `/dashboard/reports?brandId=674a4755-...` 仅见报告列表与已保存决策，写表单、按钮、单选框与快照下载链接均隐藏；`GET /api/reports` 与 `GET /api/reports/snapshots/9359028f.../decisions` 返回 `200`，`GET /api/reports/snapshots/9359028f...?format=json` 返回 `404` 拒绝下载，`POST /api/reports` 与 `POST /api/reports/snapshots/9359028f.../decisions` 返回 `403 FORBIDDEN`。`outsider` 打开页面提示 `找不到该品牌或报告资源。` 且不泄露品牌/快照信息，全部读写与下载接口返回 `404 NOT_FOUND`。 |
| 双库隔离回归 | `pnpm test:reports`（38/38，含新增 `tests/reports/brand-authorization.test.mjs` 覆盖 SQLite3 与 PostgreSQL 的 `member` 发布选项读取、闭环对比、D+7 提醒、快照生成与前版修订、下轮决策、`read_only` `FORBIDDEN`、`outsider` `NOT_FOUND` 与撤权后失权）通过。 |
| 隔离浏览器 E2E | `pnpm test:e2e tests/e2e/brand-member-access.spec.ts tests/e2e/report-snapshot.spec.ts`（3/3）通过。 |
| 静态与工程门禁 | `pnpm lint`（0 错误、8 条既有无关告警）、`pnpm typecheck`、`pnpm check:i18n`（4241 键）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（71/71 页、465 路径）、`pnpm build` 与 `python3 docs/tools/validate_docs.py` 通过。 |

## 未验证与说明

本轮未改动数据库表结构或全量 DDL；开发品牌 `674a4755-73c4-4784-94d6-1d2f129bbfcd` 尚无已核验发布记录，含已核验发布的 `business_loop` 比较、快照生成与前版修订链路已在双库隔离测试 `tests/reports/brand-authorization.test.mjs` 中完整验证，开发库待内容发布核验后继续走查（见 `#190`）。
