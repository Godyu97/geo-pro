# GeoPro 产品开发文档包

> 2026-12-26 四期滚动规划｜[本批 6 项与后续顺序](tasks/phase-4.md#next-queue) · [原 50 项排期](tasks/phase-4.md#issue-order)

本目录可独立复制到一个新项目。四期聚焦中国大陆中小 B2B 品牌经营者的 28 天闭环、官方与消费者两类搜索证据及本土渠道交付。产品合同保留对技术栈、组件库、任务系统、模型供应商与部署平台的选择空间。

## 需求与工程入口

本轮方向、四波排期与旧队列处置见[四期产品方向与开发计划](tasks/phase-4.md)。历史常规可用性与实测台账保留在[整站交付台账](tasks/workspace-readiness.md)、[二期计划](tasks/phase-2.md)与[三期计划](tasks/phase-3.md)。

当前产品基线共 26 项功能需求（M0 12 项、M1 8 项、M2 6 项）。从 [产品映射](product-map.json) 或 [需求追溯矩阵](06-需求追溯矩阵.md) 定位相关规格、任务、依赖和验收 ID。实际覆盖见 [交付进度](tasks/delivery-progress.md)。

工程入口和数据流见 [代码地图](architecture/code-map.md)，调用链与模块实现说明见 [代码索引](architecture/code-index.md)，联调方式见 [开发环境实测](tasks/brand-monitoring-next.md#dev-live-data)。文件产品合同见 [对象存储 PRD](oss/01-对象存储需求-PRD.md) 与 [对象存储 SPEC](oss/02-对象存储功能规格-SPEC.md)。

界面任务从 [公共多语言合同 ui-i18n-v1](04-产品功能规格-SPEC.md#interface-locales) 与 [双语言兼容矩阵](08-验收场景与样例.md#i18n-checks) 取得要求和验收口径。多语言是公共合同，26 项功能需求的计数保持按产品映射。

全站 UI 采用公共视觉合同 `ui-visual-v1`，覆盖现有和未来页面。新增或改版界面时，先读取参考图和组件复用约定，交付时按视觉验收清单走查。 [全站 UI 设计规范](ui-design/README.md) · [公共视觉合同](04-产品功能规格-SPEC.md#interface-visual-style) · [验收清单](08-验收场景与样例.md#ui-visual-checks)

产品内 AI 的权限以 PRD/SPEC 为准，不能自行批准事实、内容或外部动作；执行开发任务的 Coding Agent 从根目录 `AGENTS.md` 按任务加载治理、工作流与项目事实，两种角色分别遵守各自边界。

## 按任务读取产品合同

| 问题 | 权威入口 |
| --- | --- |
| 用户、目标和产品范围 | [Intent](00-PRODUCT-INTENT.md)、[PRD](02-产品需求文档-PRD.md) |
| 公共行为、指标或证据资格 | [公共 SPEC](04-产品功能规格-SPEC.md)、[指标与证据合同](07-指标与证据合同.md) 的相关章节 |
| GEO 检测怎样使用 LLM 与 Web Search | [产品需求](02-产品需求文档-PRD.md#geo-web-search)、[技术方案与厂商接口](references/geo-web-search.md)、[搜索资格](07-指标与证据合同.md#search-eligibility)、[验收判例](08-验收场景与样例.md#web-search-checks) |
| 具体需求及验收 | 按目标 ID 读取 [M0](specs/M0.md)、[M1](specs/M1.md) 或 [M2](specs/M2.md) 规格，对应 [M0](tasks/M0.md)、[M1](tasks/M1.md)、[M2](tasks/M2.md) 任务 |
| 实测范围与里程碑 | [验收场景与样例](08-验收场景与样例.md)、[验收计划](05-里程碑与验收计划.md) |
| 追溯选型和产品取舍 | [新旧功能评审](01-项目立项与方案审查总览.md)、[大陆 GEO 调研](03-中国大陆GEO可行性调研报告.md) |

## 优先级及完成定义

| 级别 | 用户价值 | 交付标准 |
| --- | --- | --- |
| M0 | 单品牌自助完成一次有真实证据的诊断、内容交付、发布核验和复测 | 通过一个可用真实通道完成闭环，报告标注已验证范围 |
| M1 | 团队持续经营，覆盖更多问题、入口、信源和内容更新 | 可重复运营、同口径评估、协作及线索反馈可用 |
| M2 | 代理商规模交付、授权连接与受控智能协助 | 可授权、可撤销、可对账、有成本与质量边界 |

`M0/M1/M2` 是产品交付级别，不是原型旧任务的工程阶段编号。旧 P0/P1/P2、M0–M4、A00–A10、PF01–PF07 和 8/10 周排期均不再作为执行规则。

## 文件权威性

Intent 决定方向；PRD 决定范围；SPEC/指标合同决定精确行为；任务引用这些合同；验收不得私自改变口径。如发现互相矛盾，记录具体 ID 并修正文档，不能选择最容易实现的一种解释。`product-map.json` 是全部需求、规格、任务、依赖和验收的机器可读索引，与 Markdown 一起维护。

当前产品正文及 `specs/`、`tasks/M0.md` 至 `tasks/M2.md`、`fixtures/`、`product-map.json` 是产品执行基线。`architecture/` 与 `references/` 指向工程事实与约束。当前仓库的任务执行从根 `AGENTS.md` 开始。明确采用 OpenSpec 的任务使用根 `openspec/` 对应的活动变更与主规格，并引用本产品包中的需求 ID。

[初始化任务书索引](CODEX_INIT.md)、[Phase 0 验收](tasks/phase-0.md) 与 `archive/` 用于历史追溯。原型、旧门户、旧排期及兼容入口保留其历史用途。

正式通道、内容公开核验与效果结论均由对应阶段的实测证据确认。受控证据与凭据保存在授权环境。

文档检查：`python docs/tools/validate_docs.py`（仅标准库）。它检查链接、需求映射、依赖与机器样例，不代表业务实现已通过验收。
