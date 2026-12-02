# 三期开发计划：生产化运营与自动化深化

2026-12-02 规划。二期 13 个模块的首版路径与组内/跨组品牌授权基线均已完成软件交付（详见 [二期计划](phase-2.md) 与 [交付进度](delivery-progress.md)）；其余 6 项 `status:blocked` 工单（#190、#181、#185、#197、#199、#219）仅等待真实外部条件或获准样本数据完成正式验收。

三期在不修改既有 [PRD](../02-产品需求文档-PRD.md) 与 [指标与证据合同](../07-指标与证据合同.md) 口径的前提下，聚焦**生产化运营与跨模块自动化深化**：先收尾二期剩余两项可执行工单（#250、#251）及原后置的 4 项扩展工单（#178、#184、#186、#187），再推进三期首批 6 项运营与效率深化需求（#252–#257）。

## 执行队列

### 一、二期收尾与转正的扩展项（均已 `status:ready` / `status:in-progress`）

| 优先级 | Issue | 主题 | 关联需求 |
| --- | --- | --- | --- |
| P1 | [#250](https://github.com/Godyu97/geo-pro/issues/250) | 正式观察计划列表展示已冻结题集版本信息并关联题集页面 | R-M1-06、R-M1-08 |
| P1 | [#251](https://github.com/Godyu97/geo-pro/issues/251) | 完善品牌委托组合看板品牌名称展示及组内提升负责人委托管理 | R-M2-03、R-M1-08 |
| P2 | [#178](https://github.com/Godyu97/geo-pro/issues/178) | 让渠道变体沿用主稿的审核权限与事实校验 | R-M1-05、R-M1-08 |
| P2 | [#184](https://github.com/Godyu97/geo-pro/issues/184) | 从已批准稿件预览一次外部草稿或发布动作 | R-M2-02 |
| P2 | [#186](https://github.com/Godyu97/geo-pro/issues/186) | 图文核对失败时提示用户修正后交付 | R-M2-06 |
| P2 | [#187](https://github.com/Godyu97/geo-pro/issues/187) | 为本地内容简报选择门店并回读服务范围 | R-M2-06 |

### 二、三期首批新需求（均已 `status:ready`）

| 优先级 | Issue | 主题 | 用户结果 | 关联需求 |
| --- | --- | --- | --- | --- |
| P1 | [#252](https://github.com/Godyu97/geo-pro/issues/252) | 持续监测计划支持到期检查并一键带参进入监测运行登记 | 按 `Asia/Shanghai` 识别到期计划并预填题集/通道进入费用预览与确认 | R-M1-01、R-M0-05 |
| P1 | [#253](https://github.com/Godyu97/geo-pro/issues/253) | 复测报告快照支持导出可分享的对比摘要 Markdown/HTML 与打印视图 | 从不可变快照导出保留口径与免责声明的客户汇报摘要 | R-M0-12、R-M1-06、R-M2-03 |
| P1 | [#254](https://github.com/Godyu97/geo-pro/issues/254) | 代理商委托组合看板支持多品牌状态总览与按状态/到期筛选 | 多客户代理商按状态筛选委托并查看有效品牌的最新运行与报告摘要 | R-M2-03、R-M1-08 |
| P1 | [#255](https://github.com/Godyu97/geo-pro/issues/255) | 优化任务列表支持多维筛选、返回保留筛选与批量状态推进 | 落实 PRD §3 列表筛选、返回保留上下文与逐项汇报的批量状态更新 | R-M0-08、R-M1-08 |
| P1 | [#256](https://github.com/Godyu97/geo-pro/issues/256) | 证据概览与竞品来源分析支持按问题簇与渠道下钻并保留筛选返回 | 从概览/竞品来源一键下钻到对应回答并保持双轨分离与返回上下文 | R-M0-07、R-M1-02 |
| P2 | [#257](https://github.com/Godyu97/geo-pro/issues/257) | 经营助理周计划支持基于真实优化任务、提醒与到期维护自动汇编待确认草案 | 从真实待办汇总待确认周计划草案，不伪造任务、不自动执行外部动作 | R-M2-05 |

## 验收与约束

- 沿用开发环境持久化账号（`./tmp/dev/`）与真实开发服务（PostgreSQL、Redis、私有 S3）进行端到端业务验收；禁止伪造监测记录、线索、费用或外部回执。
- 所有改动均须保持 SQLite3 / PostgreSQL 双库兼容、`zh-CN` / `en` 双语兼容与 `authorizeBrandActor` / `authorizeBrandViewer` 品牌权限边界。
- 6 项外部条件受阻工单（#190、#181、#185、#197、#199、#219）在获得对应真实公开 URL、获准脱敏线索、可用消费者入口或外部通知接收端后随时解阻结单。

## #256 证据下钻验收记录

2026-12-02，开发库持久 `member` 在品牌 `674a4755` 的证据概览与竞品来源页，用键盘打开按问题簇、通道和轨道筛选的回答列表。官方通道 v2 和问题簇 `2aba93f5` 各返回 6 条回答，打开原文 `26e0063d` 并刷新后，返回保留原筛选和该条回答的位置。一键清除重置列表筛选并保留品牌、地区、联网和时间范围。中英文在 375、768、1440 像素实测通过，持久 `outsider` 直达带该品牌 ID 的回答列表返回 HTTP 404。

竞品份额与第三方来源统计按所选轨道读取。该品牌的消费者轨为 0 条，含消费者样本的分轨行为由 SQLite 和 PostgreSQL 隔离回归覆盖。官方通道沿用冻结版本，只有 `channelId` 且有多个版本时，先选择具体版本。memory 与 Redis 的隔离回归覆盖通道缓存命中、范围隔离和修订失效。

开发 PostgreSQL 查询计划实测覆盖 14 条引用、8 条提及和 6 条按通道读取的观察。引用与提及分别为计数加读取两条 SQL，通道观察为一条 SQL。实际小表使用顺序扫描，最新分析版本使用 `answer_analysis_version_uidx`。隔离回归验证双方言的通道筛选查询计划。

环境检查 15 项通过。lint 为 0 错误、9 条既有告警。typecheck、build、双语检查、功能地图和产品文档检查通过。竞品隔离回归 23 项、相关 Chrome 回归 7 项分批通过。

此前 `pnpm test:evidence` 在 `tests/evidence/sampling-conditions.test.mjs:195` 的 SQL 次数断言（原期望 8 条，实测 9 条）因 `#182`（`55748bc`）在 `authorizeBrandViewer` 中新增非直属成员的委托授权回退查询 `delegatedBrandAccess`（owner 6 条 + outsider 3 条 = 9 条）而失败。已核定并更新该测试查询预算为 9 条，复跑 `pnpm test:evidence` 全部 50 项通过（SQLite / PostgreSQL 均通过），`pnpm test:competitors` 23 项通过，`pnpm lint`、`pnpm typecheck`、`pnpm build`、`pnpm check:i18n`、`pnpm check:feature-map` 与 `python3 docs/tools/validate_docs.py` 全部通过。
