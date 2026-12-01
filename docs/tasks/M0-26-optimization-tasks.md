# M0-26 证据诊断、页面检查与行动任务

Issue [#26](https://github.com/Godyu97/geo-pro/issues/26)｜2026-11-20｜对应 R-M0-08 / S-M0-08 / T-M0-08。AC-M0-08-1/2/3 已用纯函数与 SQLite 集成验证；越权拒绝已覆盖。本环境未配置 `DATABASE_URL` 时 PostgreSQL 用例跳过。内容批次与发布核验留给 #27–#29；真实通道开通留给 #31。

## 范围与关键决定

- 新增 `optimization-tasks`：六类 Finding、任务去重、优先序、最多 5 URL 只读页面检查。
- Schema：`optimization_finding` / `optimization_task` / `optimization_task_evidence` / `page_check_record`（双方言迁移与全量 DDL）。
- 缺席仅输出观察与待验证假设；同品牌+簇+目标页+缺口合并证据；页面指令只读标记，不宣称收录。
- 工作台：`/dashboard/optimization`、详情页；证据详情可生成任务；概览回接最多 3 条优先任务。

## 修改入口

- `src/lib/db/optimization-schema(.sqlite).ts`、drizzle 迁移与 DDL
- `src/features/optimization/*`、`src/app/(dashboard)/dashboard/optimization/`、`src/app/api/optimization/`
- 证据概览回接与详情生成入口；i18n：`optimization`；专项测试：`pnpm test:optimization`

## 实际验证

| 命令 | 结果 |
| --- | --- |
| `pnpm test:optimization` | 通过（sqlite + 纯函数 AC-M0-08-1/2/3；postgresql 因无 DATABASE_URL 跳过） |
| `pnpm test:evidence` | 通过（回归） |
| `pnpm check:i18n` | 通过 |
| `pnpm typecheck` | 通过 |
| `pnpm lint` | 通过 |
| `pnpm db:ddl:check` | 通过 |
| `pnpm build` | 通过 |

隔离验收使用合成样本与 fixture 页面，不代表真实客户站或试点投递结果。

## 2026-12-01 从任务复核同品牌原回答

[Issue #230](https://github.com/Godyu97/geo-pro/issues/230) · 二期证据下钻。在基线 `4742575`，开发 Chrome 从品牌 `674a4755` 的监测概览打开任务 `39ffad8c`，「发现与依据」只有已保存的摘要。

- 有权查看原文的成员可在发现摘要下打开「查看回答原文」。服务端用一条查询核对关联证据与任务的品牌和负责人。只读成员仍可查看摘要。仅关联页面、证据已清除或归属不匹配的发现保留摘要。原文详情继续校验当前会话和品牌授权。
- 在开发 PostgreSQL 和 Chrome 上，预置 `member` 经监测概览、优化任务列表及任务 `39ffad8c`，用 Tab 聚焦并按 Enter 打开证据 `a9bc8b10`。刷新后将页面原文与证据接口回读逐字核对，确认归属 `674a4755`。中英文界面在 375、768、1440 像素均可操作且无页面横向溢出。
- 预置 `readonly` 可查看任务摘要，原文入口不显示。`outsider` 无法查看任务和原文。基线和本轮版本的越权直访均显示资源不可用且无私有内容，流式页面返回 HTTP 200，相应 API 返回 404。
- `pnpm env:check`、`pnpm lint`（0 错误、9 条既有告警）、`pnpm typecheck`、`pnpm build`、`pnpm check:i18n`、`pnpm test:i18n` 和 `python docs/tools/validate_docs.py` 通过。`pnpm test:optimization`（10 项）、`pnpm test:evidence`（50 项）和 `pnpm db:ddl:check` 通过，覆盖 SQLite 与隔离 PostgreSQL。隔离 Chrome 的 `tests/e2e/optimization-entry.spec.ts` 通过。
- 双库隔离样本各测 1 条和 32 条关联发现。发现读取在改动前后均只执行 1 条 SELECT。SQLite 使用任务关联的品牌索引和发现、原文的主键索引。PostgreSQL 在小样本更新统计后对 32 行采用哈希连接，执行计划耗时 `0.118 ms`。本次读取已有证据，未触发新采样或费用。
