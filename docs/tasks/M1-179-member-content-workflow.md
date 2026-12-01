# Issue #179 组内成员完成编辑、审核和发布核验

2026-12-02。[Issue #179](https://github.com/Godyu97/geo-pro/issues/179) · [内容草稿与版本管理](../specs/M0.md) · [团队品牌权限与职责分离](../specs/M1.md#s-m1-08)

## 交付

- **稿件编辑与提审操作者追踪及双方言迁移**：在 `src/lib/db/content-schema.ts` 与 `src/lib/db/content-schema.sqlite.ts` 为 `content_version` 增加可空列 `author_id` 与 `submitted_by`，生成 PostgreSQL 迁移 `drizzle/0106_odd_greymalkin.sql` 与 SQLite 迁移 `drizzle/sqlite/0105_unusual_molecule_man.sql` 并同步全量 DDL（`drizzle/ddl/postgresql.sql`、`drizzle/ddl/sqlite.sql`）。在 `src/features/content/dao.ts`、`commands.ts` 与 `fact-drafts.ts` 中，生成、更新变体与提交审核分别记录实际操作人 `authorId` 与 `submittedBy`；并在 `src/features/approval-policy/enforce.ts`（`effectiveContentAuthorId`）、`dao.ts` 与 `commands.ts` 以 `submittedBy ?? authorId ?? ownerId` 作为双人审核职责分离校验的作者主体，避免同一组内编辑成员与非原始建档负责人自提自审。
- **成员审核、发布回填、核验与证据授权收口**：
  - `src/features/content/commands.ts` 接入 `resolveContentAccess` / `resolveContentApprovalAccess` 与事务锁内权限重验：单人模式允许具备品牌写权限的组内成员批准或退回版本；双人模式仅允许具备 `contentApprover` 职责且非提交/作者的成员执行批准、退回或人工证据核验；`read_only` 写操作及截图证据读取返回 `FORBIDDEN`（HTTP 403），组外或撤销成员返回 `NOT_FOUND`（HTTP 404）；`approveContent`、`rejectContent`、`submitPublication`（写入与校验 `publisherId`）、`verifyPublication` 与 `submitManualEvidence` 均落库真实 `actorId`。
  - `src/features/content/actions.ts` 补齐 `reviewVersionAction` 的全分支错误跳转与 `submitPublicationAction` 的操作人归属；`version-page.tsx` 与 `publication-page.tsx`（含 `formatContentActor` 与 `zh-CN.json` / `en.json` 新增文案）向同品牌已授权成员开放已批准版本的发布回填表单，展示最近编辑人、提交审核人、审批操作者、发布回填人与核验操作者，并为只读成员隐藏截图下载链接与写表单。

## 开发环境验收

使用 `./tmp/dev/accounts.json` 中的持久账号在开发库 PostgreSQL `gpro`（`http://fedora.local:3000`）以本机 Chrome 与接口回读完成实测：

| 场景 | 实测结果 |
| --- | --- |
| 品牌 A（单人审核）组内编辑、提审、退回与批准 | 使用 `dev-member@geopro.test` 在 `/dashboard/content/versions/487d7ffe-724c-46e0-8b08-581aed704451` 保存修改并提交审核，页面及英文视图均展示 `dev-member@geopro.test`；`dev-reviewer@geopro.test` 在 `de265756-b8a0-43fe-88b1-27fb82ea6469` 执行退回并在 `487d7ffe` 执行批准，页面回读显示 `dev-reviewer@geopro.test` 且向组内成员开放发布回填表单。 |
| 品牌 A 发布回填、核验、只读/组外边界与管理员只读查看 | `dev-member@geopro.test` 提交发布回填跳转 `/dashboard/content/publications/a3430050-1b3a-4b4c-b434-80e4b041c794` 并展示发布回填人；`dev-reviewer@geopro.test` 在页面运行公开核验并追加人工证据后状态转为 `verified_manual`，页面展示核验操作者；`dev-readonly@geopro.test` 页面隐藏提交控件、展示只读权限提示，写请求返回 HTTP 403；`dev-outsider@geopro.test` 访问页面与接口返回 HTTP 404；`dev-admin@geopro.test` 可跨组只读查看发布核验详情；中英文与 `375px` / `1440px` 视口无横向溢出。 |
| 品牌 B（双人审核）职责分离核验 | 在 `dualControl=true` 的品牌 `16234aa9-4a5b-4c8e-9887-d1c9b5f854ae` 下，发布回填人 `dev-member@geopro.test` 对 `/dashboard/content/publications/f6d54080-917b-4cf9-8a78-974144063253` 提交人工证据被拒绝（HTTP 409），具备 `contentApprover` 职责的 `dev-reviewer@geopro.test` 提交后页面更新为 `verified_manual` 并同时展示 `dev-member@geopro.test` 与 `dev-reviewer@geopro.test`。 |

## 工程检查

| 检查 | 实际结果 |
| --- | --- |
| `pnpm lint`、`pnpm typecheck`、`pnpm build` | 全部通过（ESLint 0 错误、9 条既有 `unused-vars` 告警）。 |
| `pnpm db:ddl:check`、`pnpm check:i18n`（4448 keys）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（73/73 pages）、`python docs/tools/validate_docs.py` | 全部通过。 |
| `pnpm test:content` | 全部通过（含新增双库 `tests/content/member-workflow.test.mjs`，覆盖 SQLite3 与 PostgreSQL 的单人/双人组员编辑、审核、回填、核验、人工截图下载及只读/撤销/跨品牌边界）。 |
| `node --conditions=react-server --test tests/team-access/*.test.mjs tests/brand-facts/*.test.mjs`、`node --test tests/layout/*.test.mjs`、`pnpm test:maintenance`（25/25） | 全部通过。 |
| `pnpm test:e2e tests/e2e/content-publication.spec.ts tests/e2e/approval-policy.spec.ts` | 2/2 通过。 |
