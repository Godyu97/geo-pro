# M0-27 问题驱动内容计划与小批次草稿

Issue [#27](https://github.com/Godyu97/geo-pro/issues/27)｜2026-11-20｜对应 R-M0-09 / S-M0-09 / T-M0-09。AC-M0-09-1/2/3 已用纯函数与 SQLite 集成验证；越权拒绝与幂等 replay 已覆盖。本环境未配置 `DATABASE_URL` 时 PostgreSQL 用例跳过。审核导出与发布核验留给 #28/#29；真实生成能力留给后续通道验证。

## 范围与关键决定

- 新增 `content-drafts`：ContentPlan / Brief(+Version) / Batch(+Unit) / ContentVersion（始终 draft）。
- Schema 双方言迁移与全量 DDL；purge 清理新表。
- Brief gaps 门禁；三类隔离模板填充；`fixtures.failBriefIds` / `pauseAfter` 供验收。
- 接线 `withEligibleFacts(stage=review)` 与 `applyQuotaLedger(kind=generation)`；无 grant 时 `unknown_pending`。
- 工作台：`/dashboard/content`、Brief/批次详情；模块导航与 zh-CN/en。

## 修改入口

- `src/lib/db/content-schema(.sqlite).ts`、drizzle `0016_*` / sqlite `0015_*`、DDL
- `src/features/content/*`、`src/app/(dashboard)/dashboard/content/`、`src/app/api/content/`
- `src/features/brands/purge-dao.ts`、`module-links`、i18n；专项测试：`pnpm test:content`

## 实际验证

| 命令 | 结果 |
| --- | --- |
| `pnpm test:content` | 通过（sqlite + 纯函数 AC-M0-09-1/2/3；postgresql 因无 DATABASE_URL 跳过） |
| `pnpm check:i18n` | 通过 |
| `pnpm typecheck` | 通过 |
| `pnpm lint` | 通过 |
| `pnpm db:ddl:check` | 通过 |
| `pnpm build` | 通过 |

隔离验收使用合成 Brief/事实与 fixture 失败/暂停，不代表真实模型质量或试点投递结果。

## 二期从 Brief 重开已保存稿件

[Issue #242](https://github.com/Godyu97/geo-pro/issues/242) 对应 S-M0-09 / S-M0-10。Brief 详情按标题链接到同一品牌和同一 Brief 的稿件，列表显示创建时间和稿件保存时绑定的 Brief 修订版。修订号与当前载入的 Brief 比较后显示当前或历史。每页 20 条，按创建时间和 ID 倒序，沿用现有品牌读权限和稿件详情鉴权。

开发 Chrome 使用预置负责人从品牌 `674a4755…` 的任务 `39ffad8c…` 打开并刷新 Brief `cb7c7b49…`，键盘选中标题进入稿件 `31751381…`。刷新详情后的鉴权回读确认稿件、品牌和原 Brief 版本 `0ae46bf8…` 保持一致。也核对了 `5ab62b87…` 的链接和原版本。该 Brief 的六篇同名稿件用创建时间区分，均绑定当前第 1 版。中英文各核对 375、768、1440 像素的布局、键盘焦点和导航。成员可重开，只读成员仍为只读，组外账号的 Brief 和稿件 API 均返回 404。全程使用已有稿件，无发起生成或费用。截图及日志保存在 gitignored 的 `tmp/dev/issue-242-*`。

PostgreSQL 开发库对 6 条链接执行 1 次 SELECT，实测计划在小表上使用顺序扫描与排序，执行时间 0.028 ms。SQLite 和 PostgreSQL 的隔离用例覆盖历史绑定、范围过滤、21 条跨页记录及每页固定 1 次 SELECT，并核对 `content_version_brief_idx` 的查询路径。隔离浏览器在同一个 Brief 看到旧稿绑定第 1 版、新稿绑定第 2 版，并可按标题打开原稿。

本轮通过 `pnpm env:check`、`pnpm typecheck`、`pnpm build`、`pnpm check:i18n`、`pnpm test:i18n`（7 项）、`pnpm test:content`（78 项，零跳过）、Brief 与批次浏览器回归（3 项）、`pnpm check:feature-map` 和 `python docs/tools/validate_docs.py`。`pnpm lint` 退出码为 0，报告 9 条未修改文件中的既有警告。
