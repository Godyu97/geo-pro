# Issue #207 图片素材台账与内容模板品牌授权

2026-11-30。[Issue #207](https://github.com/Godyu97/geo-pro/issues/207) · [资料、素材与模板资产复用](../specs/M1.md#s-m1-04) · [团队品牌权限与职责分离](../specs/M1.md#s-m1-08)

## 交付

- **统一品牌授权边界与接口**：新增 `src/features/asset-reuse/brand-access.ts`（`authorizeAssetRead`、`authorizeAssetWrite`、`withLockedAssetWrite`），将 `src/features/asset-reuse/image-asset-commands.ts`（列表、详情、登记、版本关联、撤销、到期）与 `src/features/asset-reuse/template-commands.ts`（列表、合规克隆、导出门禁校验、团队模板更新）接入品牌授权与加锁重验。写入保持品牌原 `ownerId` 归属以衔接内容版本的失效图片替换与交付包防复用闭环；`read_only` 对写入与导出检查返回 `403 FORBIDDEN`，`outsider`、跨品牌及撤权成员返回 `404 NOT_FOUND`；同步在 `src/features/asset-reuse/image-asset-api.ts` 与 `src/app/api/content/assets/route.ts` 补齐 `GET /api/content/assets?brandId=...` 列表读取端点。
- **`workspaceBrand` 上下文与只读页面隐藏**：`src/features/asset-reuse/image-assets-page.tsx` 与 `src/features/asset-reuse/templates-page.tsx` 改用 `workspaceBrand` 解析访问上下文，使未携带 `brandId` 的组内成员也能打开默认获准品牌，携带未授权 `brandId` 时返回无权提示且不回退或泄露他组品牌；`read_only` 隐藏登记素材、引用登记、撤销/到期确认弹窗、模板克隆表单与导出检查表单（同步补齐 `src/lib/i18n/messages/zh-CN.json` 与 `en.json` 的只读说明文案与 `template-actions.ts` 的 `FORBIDDEN` 反馈）。

## 验证

| 场景 | 实测结果 |
| --- | --- |
| 开发环境 Chrome 与 HTTP | 使用 `./tmp/dev/accounts.json` 在本地开发库与服务（`http://fedora.local:3000`）实测：`member` 从 `/dashboard/content?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd` 进入 `/dashboard/content/assets?brandId=...` 回读既有图片素材并登记 `geopro-member-207-1796033818338.png`（ID 尾号 `d28ca2ea`，归属原品牌负责人）及关联内容版本 `31751381-73e6-441c-9796-40479b8205eb` 后刷新回读一致；进入 `/dashboard/content/templates?brandId=...` 从系统只读模板克隆 `组内成员克隆模板-207-1796033818338`（ID 尾号 `57b0ea73`）后刷新回读并执行导出门禁检查（返回 `approval_gate` 阻断提示）；`owner` 在两页均回读到同一素材与克隆模板；中英文及 `375px` / `1440px` 视口无横向溢出。 |
| 开发环境权限边界 | `read_only` 从 `/dashboard/content?brandId=674a4755-...` 进入素材与模板页及不带 `brandId` 的默认页均仅见只读列表与说明，页面表单数为 `0`；`GET /api/content/assets`、`GET /api/content/assets/[id]`、`GET /api/content/templates` 返回 `200`；`POST /api/content/assets`、`/uses`、`/revoke` 与 `/api/content/templates/[id]/clone`、`/export-check`、`POST /api/content/templates/[id]` 均返回 `403 FORBIDDEN`。`outsider` 访问页面仅见无权提示（无品牌或资产文本泄露，表单数为 `0`），全套读写接口均返回 `404 NOT_FOUND`。 |
| 双库隔离回归 | `pnpm test:asset-reuse`（15/15，含新增 `tests/asset-reuse/brand-authorization.test.mjs` 覆盖 SQLite3 与 PostgreSQL 的 `member` 登记/关联/撤销与到期、`content_delivery_package.do_not_reuse` 联动、系统模板门禁克隆/更新/导出检查、`read_only` `FORBIDDEN`、`outsider` `NOT_FOUND` 与撤权立即失权）及 `pnpm test:content`、`pnpm test:continued-operations`（86/86）通过。 |
| 隔离浏览器 E2E | `pnpm test:e2e tests/e2e/image-assets.spec.ts tests/e2e/content-templates.spec.ts`（2/2）通过。 |
| 静态与工程门禁 | `pnpm env:check`（15/15）、`pnpm lint`（0 错误，8 条既有无关告警）、`pnpm typecheck`、`pnpm check:i18n`（4243 键）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（71/71 页、465 路径）、`pnpm build` 与 `python3 docs/tools/validate_docs.py` 均通过。 |

## 说明

本轮未改动数据库表结构或全量 DDL；开发环境为完成内容模板克隆验收，已在开发库写入 3 条标准只读系统模板（`is_system = 1`，ID 尾号 `1101`–`1103`）。本记录不勾选 `T-M1-04` 或 `T-M1-08`，二期全链路串联继续由 `#190` 跟踪。
