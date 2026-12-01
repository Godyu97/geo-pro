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

## 2026-12-01 从优化任务打开已有内容 Brief

[Issue #241](https://github.com/Godyu97/geo-pro/issues/241) · 二期内容交付路径。基线 `76e1b59` 上，品牌 `674a4755` 的任务 `39ffad8c` 只提供「从此任务创建内容 Brief」。从内容列表打开 `cb7c7b49` 后，接口回读已保存的任务关联及缺失的主页面。

- 任务详情按已授权任务的负责人、品牌和 ID 查找 Brief，从最新同品牌版本取标题并链接到已有详情。可读用户均可点击，详情按既有权限决定是否能编辑，读取失败时提示重新加载页面。
- 开发 Chrome 用持久负责人从优化任务列表进入 `39ffad8c`，按标题用键盘打开 `cb7c7b49`，刷新后定位到待填写的主页面字段。鉴权接口回读品牌、任务和版本均与既有记录一致。中英文各在 375、768、1440 像素验证，无页面横向溢出。持久 `member` 可查看和编辑，`readonly` 可查看且未显示编辑入口，`outsider` 无法查看两处内容且接口返回 HTTP 404。
- SQLite 和隔离 PostgreSQL 核对任务、品牌及负责人过滤、按最新版本显示标题、无版本旧记录的回退，以及 1 条和 2 条匹配均只执行一条 SELECT。双方言可使用既有的负责人或品牌索引及 Brief 版本索引。开发 PostgreSQL 对 5 行 Brief 的自然计划选择顺序扫描，本次执行耗时 0.076 毫秒。
- 环境预检 15 项通过。Lint、typecheck、生产构建、多语言消息与基础测试、双库 DDL 一致性及文档检查通过。内容专项 78 项、优化专项 10 项及隔离 Chrome 3 项通过。Lint 有 9 条既有告警。
- 本次走查读取已有记录，无新增采样或费用。正式交付仍待确认实际主页面后补填并确认 Brief，再为正式交付稿完成审批。
