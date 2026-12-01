# Issue #220 组内成员按品牌写权限生成事实绑定内容草稿

2026-12-01。[Issue #220](https://github.com/Godyu97/geo-pro/issues/220) · [内容只读门禁与上下文透传](M1-216-content-readonly-brandid.md) · [优化任务与 Brief 衔接](M1-193-optimization-authorization.md)

## 交付

- **服务端写权限解析与原负责人归属**：
  - `src/features/content/fact-drafts.ts`：将 `draftContentFromBrief` 从 `BrandDao.owned(actorId, brandId)` 接入 `authorizeBrandActor(db, actorId, brandId, "write")`（经 `resolveDraftWriteOwner` 解析授权），`read_only` 返回 `FORBIDDEN`（HTTP `403`），`outsider`（及非活跃/失效授权、归档或冻结品牌）返回 `NOT_FOUND`（HTTP `404`）。
  - 在权限解析后使用品牌原 `ownerId` 读取 Brief、校验已批准事实（`usableFactVersions`）、在写事务锁 `lockOwner` 后重验写权限（防调用期间撤权或降级竞态）并绑定 `withEligibleFacts`（`stage: "review"`），写入 `content_batch`、`content_batch_unit` 与 `content_version` 时保持原 `ownerId` 归属与 `operationId` 幂等重放（`replayDraft`）。
- **非安全 HTTP 浏览器兼容操作号**：
  - `src/features/content/fact-draft-button.tsx`：将 `FactDraftButton` 的 `operationId` 生成从 `crypto.randomUUID()` 替换为 `createOperationId()`，确保开发 LAN HTTP 原点（`http://fedora.local:3000`）点击「生成草稿」不抛异常。
- **双库自动化测试**：
  - `tests/content/fact-drafts.test.mjs` 与 `tests/content/content.test.mjs`：在 SQLite3 与 PostgreSQL 双库覆盖 `member` 生成草稿并保持原 `ownerId` 归属、事实绑定、原负责人与成员回读及 `operationId` 幂等重放、`read_only` 返回 `FORBIDDEN`（403）、`outsider` 返回 `NOT_FOUND`（404）以及模型调用期间降级为 `read_only` 阻止落库。

## 开发环境验收

| 场景 | 实测结果 |
| --- | --- |
| `member` 生成事实草稿并由原负责人回读 | 使用 `./tmp/dev/accounts.json` 中的持久 `member` 账号（`dev-member@geopro.test`）登录本地开发库（`gpro`），从 `/dashboard/content?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd` 打开已确认且绑定已批准事实（`ea20528a-4ffa-4edd-a916-332cdca2c113`）的 Brief `cb7c7b49-e86b-4d53-a320-3c679adfde54`，点击「生成草稿」通过已配置的 Responses API 生成待审草稿 `/dashboard/content/versions/de265756-b8a0-43fe-88b1-27fb82ea6469`（`status: "draft"`）并跳转详情；刷新后及切换原负责人 `owner`（`dev-owner@geopro.test`）在内容列表与版本详情回读同一草稿；核对开发库 `content_version`、`content_batch` 与 `brand_fact_use`（`stage = 'review'`）均归属原负责人 `sDYB1n6v3WgZzROMny6utUNvO3E5drqV` 且同 `operationId` 重放返回 `replayed: true`。 |
| `read_only` 页面门禁与 `403` 拒绝 | 使用持久 `readonly` 账号（`dev-readonly@geopro.test`）在 `zh-CN` / `en` 与 `375px` / `1440px` 视口打开 Brief `cb7c7b49-e86b-4d53-a320-3c679adfde54`：页面不展示生成草稿按钮且无横向溢出；调用 `POST /api/content`（`action: "draft-from-facts"`）返回 HTTP `403`（`FORBIDDEN`）。 |
| `outsider` 隔离 `404` | 使用持久 `outsider` 账号（`dev-outsider@geopro.test`）打开 Brief `cb7c7b49-e86b-4d53-a320-3c679adfde54` 显示未找到页面且不泄露 Brief 标题；调用 `POST /api/content`（`action: "draft-from-facts"`）返回 HTTP `404`（`NOT_FOUND`）。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过（ESLint 0 错误、9 条既有 `tmp/` 与旧测试告警；TypeScript 无报错；Next.js 生产构建成功）。 |
| `pnpm test:content`、`node --conditions=react-server --test tests/continued-operations/issue-155-brand-access.test.mjs` | SQLite3 与 PostgreSQL 双库 `73` 项内容单测与 `3` 项品牌授权访问单测全部通过，零跳过。 |
| `pnpm test:e2e tests/e2e/content-brief.spec.ts` | `2` 项 Brief 浏览器 E2E 回归全部通过。 |
| `pnpm check:i18n`、`pnpm check:feature-map`、`python3 docs/tools/validate_docs.py` | 消息键、功能地图与文档包一致性检查全部通过。 |
