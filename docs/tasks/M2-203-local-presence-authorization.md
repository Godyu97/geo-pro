# Issue #203 门店、本地观察与图文核对品牌授权

2026-11-29。[Issue #203](https://github.com/Godyu97/geo-pro/issues/203) · [行业、本地场景与多模态内容扩展](../specs/M2.md#s-m2-06) · [团队品牌权限](../specs/M1.md#s-m1-08)

## 交付

- **共享品牌授权与范围查询**：新增 `src/features/local-presence/brand-access.ts`，并在 `store-dao.ts` / `store-commands.ts` / `store-api.ts`、`dao.ts` / `commands.ts` / `api.ts`、`media-dao.ts` / `media-commands.ts` / `media-api.ts` 接入 `authorizeBrandActor`、`authorizePlatformAdmin`、`brandDutyAllows` 与 `lockLocalPresenceWrite`。获准 `owner` 与组内 `member` 可为授权品牌登记并回读门店服务范围、门店核对、本地观察与图文/口播核对（按品牌 `ownerId` 落库与批量读取）；`read_only` 与仅具平台管理员身份账号仅可查看，写入返回 HTTP `403 FORBIDDEN`；`outsider` 与撤权账号返回 `404 NOT_FOUND`。
- **入口上下文与流式 404 拦截**：`/dashboard/brands/[id]` 详情页为相关入口（`stores`、`local-observations`、`industry-packs`）及 `media-reviews` 透传 `?brandId=`；`/dashboard/brands/stores`、`/dashboard/brands/local-observations` 与 `/dashboard/content/media-reviews` 支持按 `?brandId=` 过滤与跨页保留，隐藏只读与管理员账号的写入表单；`src/app/(dashboard)/layout.tsx` 接入 `localPresenceBrandUnavailable`，在流式渲染前拦截非法或无权 `brandId` 并返回 HTTP `404`。
- **既有限制保持不变**：本地观察采样城市留空时仍保持 `unknown` 且 `ranked = false`、`claimedLocalUsers = false`；门店核对仍按门店 `serviceArea` 隔离；不提前实现 `#186`/`#187` 深化校验。

## 验证

| 场景 | 实测结果 |
| --- | --- |
| 开发环境 Chrome 与 HTTP | 使用 `./tmp/dev/accounts.json` 持久化账号实测：`member` 从 `/dashboard/brands/674a4755...` 进入 `/dashboard/brands/stores?brandId=...`、`/dashboard/brands/local-observations?brandId=...` 与 `/dashboard/content/media-reviews?brandId=...`，分别为品牌尾号 `129bbfcd` 保存门店（尾号 `2de56717`）与本店范围核对（尾号 `947577e`）、目标城市「杭州」且采样城市留空的本地观察（尾号 `f6d7173`，显示未知且未排名）以及图文核对（尾号 `c2d6cbb4`，标记为不一致阻断），刷新及重进均成功回读；英文 `375px` 视口无横向溢出。 |
| 开发环境权限边界 | `read_only` 与 `admin` 访问上述 3 个带 `brandId` 页面均返回 HTTP 200 且隐藏门店登记、门店核对、本地观察与图文核对写入表单；分别调用 `POST /api/brands/stores`、`POST /api/brands/stores/[id]/uses`、`POST /api/brands/local-observations` 与 `POST /api/content/media-reviews` 均返回 HTTP 403 `FORBIDDEN`。`outsider` 访问 3 个带 `brandId` 页面、列表/单条 GET 接口及上述 4 个 POST 接口均返回 HTTP 404。 |
| 双库隔离回归 | `node --conditions=react-server --test tests/local-presence/*.test.mjs tests/layout/workspace-landmark.test.mjs` 48/48 通过（含新增 `tests/local-presence/brand-authorization.test.mjs` 覆盖 SQLite3 与 PostgreSQL 的 `member`、`read_only`、`admin`、`outsider`、跨所有者多品牌批量读取及撤权即时失效）。 |
| 隔离浏览器 E2E | `pnpm exec playwright test tests/e2e/brand-stores.spec.ts tests/e2e/local-observations.spec.ts tests/e2e/media-reviews.spec.ts` 3/3 通过，覆盖双语、`375/768/1440` 视口、`member` 从品牌详情跳转保存并回读、`read_only` 隐藏写入表单及 403、`outsider` 带 `brandId` 返回 404 及读取失败恢复。 |
| 静态与工程门禁 | `pnpm env:check`（15/15）、`pnpm lint`（0 错误、8 条既有无关脚本告警）、`pnpm typecheck`、`pnpm check:i18n`（4238 键）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（71/71 页、465 路径）、`pnpm test:pages`（6/6）、`pnpm test:query-plans`（4/4）与 `pnpm build` 全部通过。 |

## 未验证与说明

本单未改动数据库表结构或全量 DDL；`#186`（媒体核对联动）与 `#187`（门店专属简报）按二期计划继续后置，待整体走查与对应工单承接；`T-M2-06` 仍按阶段门禁待 `#190` 与后续模块核验后再勾选。
