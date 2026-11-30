# Issue #211 组内品牌审核策略授权查看与配置

2026-11-30。[Issue #211](https://github.com/Godyu97/geo-pro/issues/211) · [团队品牌权限与职责分离](../specs/M1.md#s-m1-08)

## 交付

- **组内品牌授权列表与保存**：将 `src/features/approval-policy/commands.ts`、`src/features/approval-policy/dao.ts`、`src/features/approval-policy/contracts.ts` 与 `src/features/approval-policy/api.ts` 接入 `authorizeBrandActor` / `TeamAccessDao.accessibleBrands` 与 `eligibleMembersForBrands` 批量成员查询。同品牌有效 `owner`（含组内提升负责人）可查看并保存 `dualControl` 与本品牌同组有效成员职责（`BrandDao.lockOwner` 加锁并重验权限），非本品牌同组有效成员（含外组账号、已撤权/过期/停用组成员及同组其他品牌无本品牌授权成员）一律返回 `NOT_FOUND`（404）且不泄露跨组账号信息；组内 `member` 与 `read_only` 可只读查看策略与职责并在提交写请求时返回 `FORBIDDEN`（403）；`outsider` 与冻结/归档品牌返回 `NOT_FOUND`（404）。`decideApproval` 同步复用 `openApprovalScope`，历史审批记录保持不变。
- **策略页 `?brandId=` 上下文、只读视图与团队入口**：为 `src/features/approval-policy/approval-policy-page.tsx` 与 `src/features/approval-policy/approval-policy-panel.tsx` 接入 `?brandId=...` 校验与 `notFound()` 边界，并在 `src/features/team-access/team-panel.tsx` 的同组品牌卡片增加「双人审核策略」直达链接。`owner` 界面改为从同组有效成员下拉框选择审核人（过滤只读账号）并支持更新已有成员职责且保留保存提示；`member` 与 `read_only` 展示只读策略与职责并隐藏所有写控件。同步补齐 `src/lib/i18n/messages/zh-CN.json` 与 `src/lib/i18n/messages/en.json` 双语文案。

## 开发环境验收

| 场景 | 实测结果 |
| --- | --- |
| `owner` 入口、成员选择保存与回读 | 使用 `./tmp/dev/accounts.json` 中持久 `owner` 登录 `http://fedora.local:3000`，从 `/dashboard/settings` 与 `/dashboard/settings/team` 进入 `/dashboard/settings/approval-policy?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd`（`GeoPro 智搜监测`），确认下拉框仅列同组有效可审成员且不含 `outsider` / `readonly`，为 `reviewer`（`dev-reviewer@geopro.test`）保存 `factApprover` 职责（`version: 1`，`dualControl: false` 保持品牌 A 单人默认路径）并刷新回读；PostgreSQL `approval_policy`（`updated_by = sDYB1n6v3WgZzROMny6utUNvO3E5drqV`）与 `brand_approval_duty` 一致。`owner` 提交 `outsider` 职责返回 `404`。 |
| `member` 与 `read_only` 只读回读及 `403` | 使用持久 `member` 从 `/dashboard/settings/team?groupId=a051a970-6be4-42e4-bd49-30c24fc251b2` 进入品牌 A 策略页，使用持久 `readonly` 打开 `/dashboard/settings/approval-policy`（及品牌 A/B 上下文），两者均回读到同一策略版本与 `reviewer` 职责且保存按钮与成员选择器数为 `0`；复用会话提交 `POST /api/settings/approval-policy` 均返回 `403`。持久 `reviewer` 读取品牌 B（`16234aa9-4a5b-4c8e-9887-d1c9b5f854ae`）返回 `canManage: false`、`members: []`，写请求返回 `403`。 |
| `outsider` `404` 与双语视口 | 使用持久 `outsider` 访问 `/dashboard/settings/approval-policy?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd` 展示「找不到这个页面」且无品牌名与成员信息泄露，访问默认页不出现品牌 A/B 或成员邮箱；`GET`/`POST /api/settings/approval-policy` 均返回 `404`。`zh-CN` / `en` 在 `375px`、`768px`、`1440px` 视口无横向溢出。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm env:check` | 15 项通过（开发 PostgreSQL、Redis、私有 S3 均正常）。 |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过（ESLint 0 错误、9 条既有 `tmp/` 与旧测试告警）。 |
| `node --conditions=react-server --test tests/team-access/*.test.mjs` | 16 项通过（SQLite3 与 PostgreSQL 双库覆盖提升负责人、只读/运营 `FORBIDDEN`、外组/撤权/过期/停用组员/同组跨品牌成员 `NOT_FOUND`、冻结/归档拦截及查询计划索引检查）。 |
| `pnpm test:brand-facts`、`pnpm test:content`、`pnpm test:asset-reuse` | 分别 10 项、69 项、15 项全部通过，零跳过。 |
| `pnpm test:e2e tests/e2e/approval-policy.spec.ts`、`tests/e2e/group-team-access.spec.ts`、`tests/e2e/workspace-visual-audit.spec.ts` | 全部通过（覆盖提升负责人保存与回读、`member`/`read_only` 只读与 403、`outsider` 404 隔离、全站 71 路由双语三视口及读取失败键盘恢复）。 |
| `pnpm check:i18n`、`pnpm test:i18n`、`pnpm check:feature-map`、`python3 docs/tools/validate_docs.py` | 4259 键匹配、7 项语言单测、71/71 页面功能地图与文档一致性检查全部通过。 |

## 说明

本轮未改动数据库表结构或全量 DDL；不勾选 `T-M1-08`，后续团队与职责分离整体验收继续由 `#190` 跟踪。
