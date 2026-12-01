# Issue #223 修复品牌事实粘贴与监测题集冻结在开发地址下的操作号生成

2026-12-01。[Issue #223](https://github.com/Godyu97/geo-pro/issues/223) · [事实与材料](M0-135-brand-facts.md) · [监测问题](M0-135-brand-questions.md)

## 交付

- **非安全 HTTP 局域网开发地址操作号替换**：将 `src/features/brand-facts/workspace.tsx`（`useDraftId`）与 `src/features/prompts/workspace.tsx`（`emptyCluster`、`loadProfessional`、`addQuestion`、粘贴行与 `freeze` 提交）中直接调用 `crypto.randomUUID()` 的浏览器端生成逻辑统一替换为 `createOperationId()`（`src/lib/operation-id.ts`），沿用 UUIDv4 格式与既有品牌授权、乐观锁及幂等边界，不修改数据库结构。
- **E2E 非安全上下文回归校验**：在 `tests/e2e/brand-facts.spec.ts` 与 `tests/e2e/brand-questions.spec.ts` 中通过 `page.addInitScript` 禁用 `crypto.randomUUID`，覆盖 Chrome 在非安全 HTTP 局域网开发地址下保存粘贴材料、切分确认事实、载入专业题集、手工/逐行加题及冻结 v1/v2 题集。

## 开发环境验收

使用 `./tmp/dev/accounts.json` 中的持久账号在 `pnpm start` 生产构建（`http://fedora.local:3000`）与本地 PostgreSQL 开发库实测（`tmp/dev/issue-223-live.mjs`）：

| 场景 | 实测结果 |
| --- | --- |
| 局域网地址事实粘贴与确认回读 | Chrome 打开 `http://fedora.local:3000/dashboard/brands/<id>/facts` 时确认 `typeof crypto.randomUUID === "undefined"`；持久普通用户 `dev-member@geopro.test` 在组内获准品牌保存材料原文（`savePaste` 返回 HTTP 200，UUIDv4 校验通过）、用候选片段创建事实草稿（`create` 返回 HTTP 200，UUIDv4 校验通过）、补齐证据提交并确认批准，刷新后仍回读同一已批准事实与版本。 |
| 局域网地址加题与题集冻结回读 | 同一账号在 `http://fedora.local:3000/dashboard/brands/<id>/questions` 手工加题并逐行粘贴题目、填写问题簇受众与意图后冻结题集（`freeze` 返回 HTTP 200，操作号、题集族 ID、问题簇 ID 与题目 ID 均为有效 UUIDv4），刷新后仍回读第 1 版冻结题集及全部题目。 |
| `read_only` 与 `outsider` 边界 | `dev-readonly@geopro.test` 在目标品牌与主联调品牌 `674a4755` 两页仅只读展示、无可用写控制，写接口 `POST /api/brands/[id]/facts` 与 `POST /api/brands/[id]/questions` 均返回 HTTP 409（`readOnly`）；`dev-outsider@geopro.test` 在浏览器打开两页显示找不到页面且 API 读取返回 HTTP 404。临时验收品牌及操作记录已清理。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 通过（ESLint 0 错误、9 条既有 `tests/continued-operations/issue-161.test.mjs` 与 `tmp/` 告警；TypeScript 无报错；Next.js 生产构建成功）。 |
| `pnpm test:brand-facts`、`pnpm test:prompts` | SQLite3 与 PostgreSQL 双库 10 项及 11 项全部通过，零跳过。 |
| `pnpm test:e2e tests/e2e/brand-facts.spec.ts tests/e2e/brand-questions.spec.ts` | 2 项全部通过（禁用 `crypto.randomUUID` 回归）。 |
| `pnpm check:i18n`、`pnpm check:feature-map`、`pnpm db:ddl:check`、`python docs/tools/validate_docs.py` | 全部通过。 |

本轮未改动数据库结构，未触发外部采样或付费调用。
