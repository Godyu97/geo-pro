# 三期开发计划：生产化运营与自动化深化

2026-12-02 首批规划时，二期 13 个模块的首版路径与组内/跨组品牌授权基线均已完成软件交付。当时有 6 项工单（#190、#181、#185、#197、#199、#219）等待真实外部条件或获准样本完成正式验收。[二期计划](phase-2.md) · [交付进度](delivery-progress.md)

三期首批按既有产品和指标口径规划生产化运营与跨模块自动化，先收尾二期的 #250、#251 及原后置的 #178、#184、#186、#187，再推进 #252–#257。下方保留立项时的队列。[PRD](../02-产品需求文档-PRD.md) · [指标与证据合同](../07-指标与证据合同.md)

<a id="geo-evidence-round-1"></a>
## 2026-12-02 GEO 引用与回答核验规划

本轮以 `main@d52776e` 为基线。开发环境已留存从真实官方回答生成任务与稿件的记录，分轨下钻、快照导出和复测生效点校验也已交付。OpenSpec 有 21 份现行规格，变更目录仅有归档。建单前核对 GitHub 全部 256 个 Issue，其中 248 个关闭、8 个开放。三期首批 #252–#257 和 #258 已关闭。#259 承接正式包签收，原队列中另有 7 项受阻，包括等待真实 CMS 回执的 #184。正式品牌闭环继续由 #190 跟踪，后窗、消费者样本、脱敏线索和外部授权按各自工单核验。[首版走查](phase-2-190-walkthrough.md) · [#184](https://github.com/Godyu97/geo-pro/issues/184) · [#258](https://github.com/Godyu97/geo-pro/issues/258) · [#259](https://github.com/Godyu97/geo-pro/issues/259)

| 行业一手资料 | 对本轮排期的影响 |
| --- | --- |
| Bing Webmaster Tools 按具体 URL 展示被引活动，Peec 的 URLs 报告可按问题或模型拆解。 [Bing](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/) · [Peec](https://help.peec.ai/article/where-can-i-export-my-data-and-can-i-get-full-urls) | 在运营刚核验的那一页提供反查入口，只计本站已采回答中明确出现的原生引用。页面命中可以回到原文，无法据此推断引擎全量曝光。 |
| 阿里云百炼的 DashScope 文档分别定义返回搜索来源与在回答中标注引用的参数。 [百炼联网搜索](https://help.aliyun.com/zh/model-studio/web-search) | 复用已有原生、候选、人工补链分类。公开文档说明接口语义，实际能力以各通道的冻结版本与回执为准。 |
| Ahrefs 允许为同一组自定义问题选择助手、地区和采样频率。 [Brand Radar 自定义问题](https://help.ahrefs.com/en/articles/13192745-how-to-set-up-custom-prompts-to-track-brand-visibility-in-ai-assistants) | 复盘可以先比较已采原文，核对模型与条件差异。等品牌确实要解释一对真实回答时，再排同题对照。 |
| Google 对 AI Overviews 与 AI Mode 沿用常规搜索要求，建议结构化数据与可见正文一致。 [Google Search Central](https://developers.google.com/search/docs/appearance/ai-features) | RAG 内容沿用事实绑定、首段直答和来源可查的编辑建议。本轮暂缓专用 Schema 打分、采集新引擎和推算收录概率。 |

| 工单与排期 | 用户可完成的动作 | 与已交付工单的分界 |
| --- | --- | --- |
| P0 · `status:ready` · [#260](https://github.com/Godyu97/geo-pro/issues/260) | 在竞品与来源页核对到底有多少条合格回答获得第三方支持 | #149 保存逐链接复核，现有统计函数对链接行求比率。本单从合格回答出发，补完整空集、Js/E 与题等权。 |
| P1 · `status:ready` · [#261](https://github.com/Godyu97/geo-pro/issues/261) | 在已核验发布详情查到该 URL 生效窗口内的原生引用回答 | #173 盘点问题簇的内容页，#256 由簇或通道下钻，#258 校验复测窗口。本单由单个已核验 URL 精确反查原文。 |
| P2 · `status:backlog` · [#262](https://github.com/Godyu97/geo-pro/issues/262) | 并排核对同一冻结题在两个官方通道的原文 | #142、#170、#256 提供列表和单通道筛选。本单需要两条可溯源的回答，以及品牌实际提出的跨通道复盘需求。 |

用现有 P0 统计函数核算了一个隔离样例。同一题三条合格回答分别有三条支持链接、一条非支持链接和完整空引用，函数输出 3/4，逐回答应为 1/3。P1 开发验收将记录从发布详情到命中原文的实际操作数（目标 ≤2），并验证无命中时能区分是否有可观察样本。P2 用一组真实配对回读两条原文和采样条件。三单创建后已回读正文、标签和开放状态。真实用户的使用频率及效果仍待观察。[PRD §5.1 与逐项算例](../02-产品需求文档-PRD.md#geo-evidence-round-1)

<a id="geo-evidence-auto-25"></a>
## GEO 证据与复测的 25 个可自动验收工单

2026-12-02 对照 `main@d52776e`、上轮 PRD 和 GitHub 全部 259 个既有工单，按用户从读取回答到核对报告的路径新增 25 单。4 个 P0 优先纠正会影响分母、引用归类、复测到期日或历史可比性的问题。19 个 P1 补齐日常核对路径，2 个 P2 分别处理引文片段定位和同通道重复采样分歧。25 单的直接前置均已交付，各单可从该基线独立实现。[PRD §5.1](../02-产品需求文档-PRD.md#geo-evidence-round-1)

| 用户动作 | 验收算例 | 对应工单 |
| --- | --- | --- |
| 确认官方回答提供了哪些引用，再核对针对本品牌的推荐判定 | 两段正文中仅一段提供引用字段时保留可见链接并披露缺项。一条回答分别推荐甲、否定乙时两品牌得到各自的判定。 | [#263 分段完整性 · P0](https://github.com/Godyu97/geo-pro/issues/263) · [#264 原始 URL 片段](https://github.com/Godyu97/geo-pro/issues/264) · [#265 引文定位 · P2](https://github.com/Godyu97/geo-pro/issues/265) · [#266 草稿引用类别 · P0](https://github.com/Godyu97/geo-pro/issues/266) · [#267 推荐归属](https://github.com/Godyu97/geo-pro/issues/267) · [#268 历史品牌别名](https://github.com/Godyu97/geo-pro/issues/268) |
| 从指标找到指定回答，核对模型、地区和重复采样的差异 | 两版同文题只返回选定版本。目标地区相同而实际地区不同的三条回答中，指定实际地区仅命中一条。 | [#269 模型实报](https://github.com/Godyu97/geo-pro/issues/269) · [#270 逐题下钻](https://github.com/Godyu97/geo-pro/issues/270) · [#271 引用状态筛选](https://github.com/Godyu97/geo-pro/issues/271) · [#272 实际地区](https://github.com/Godyu97/geo-pro/issues/272) · [#273 同通道分歧 · P2](https://github.com/Godyu97/geo-pro/issues/273) |
| 在竞品页辨认覆盖缺口，沿引用回到原回答或研究 Brief | 同域两页覆盖两答，搜索候选不增加被引页数。在 201 条来源中能翻到最后一条并按 ID 回读。 | [#274 域名覆盖单位](https://github.com/Godyu97/geo-pro/issues/274) · [#275 来源分页](https://github.com/Godyu97/geo-pro/issues/275) · [#276 来源直达原文](https://github.com/Godyu97/geo-pro/issues/276) · [#277 只提竞品的回答](https://github.com/Godyu97/geo-pro/issues/277) · [#278 Brief 的原始来源](https://github.com/Godyu97/geo-pro/issues/278) |
| 复用发布核验记录，识别页面替代版本、干预生效日与遗漏主张 | 两个指定页面分别在 09:00 和 11:00 生效，批次在两者均核验后取 11:00。一版发布的两条批准主张只命中一条时能定位另一条。 | [#279 页面替代版本](https://github.com/Godyu97/geo-pro/issues/279) · [#280 复测日期预填](https://github.com/Godyu97/geo-pro/issues/280) · [#281 干预页生效依据](https://github.com/Godyu97/geo-pro/issues/281) · [#282 核验遗漏主张](https://github.com/Godyu97/geo-pro/issues/282) |
| 提交前核对复测窗口，在历史报告中追溯逐题分母和修订依据 | 推进测试时钟验证 D+7、D+14、D+28 边界。给旧窗口补入一条回答后修订标签，子版只使用父版成员，父版哈希保持一致。 | [#283 检查点到期 · P0](https://github.com/Godyu97/geo-pro/issues/283) · [#284 窗口预检](https://github.com/Godyu97/geo-pro/issues/284) · [#285 快照逐题证据](https://github.com/Godyu97/geo-pro/issues/285) · [#286 历史深链接](https://github.com/Godyu97/geo-pro/issues/286) · [#287 冻结修订样本 · P0](https://github.com/Godyu97/geo-pro/issues/287) |

**自动验收约定**。Agent 使用私有 `tmp/dev/` 登记的授权开发账号和真实业务记录，从正常入口操作、刷新并回读结果。自动回读用 `pnpm test:live`。每单列出实际记录、角色、入口和预期值，涉及界面的动作使用同一开发实例实际核对。现有数据缺少对应状态时列明未覆盖项。涉及正式效果、付费或外部发布，按该动作的实际前置与证据判断。

**建单时的自动核对**。已逐单从 GitHub 回读标题、正文、标签及开放状态，25 单均为 `status:ready`。干净的 `main` 检出中，开发环境 15 项预检通过。调度器预演显示开放 36 单、可执行 28 单，本批 25 单全部命中可执行集合，首选 #263。7 个历史受阻项与 1 个待排期项由调度器排除。已有官方采样和回答列表回归 14/14 通过，新增功能的验收结果由各自实现工单记录。

## 首批立项队列（历史快照）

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
- 首批受阻工单（#190、#181、#185、#197、#199、#219）在获得对应真实公开 URL、获准脱敏线索、可用消费者入口或外部通知接收端后续验。#184 的真实 CMS 回执按该工单单独续验。

## #256 证据下钻验收记录

2026-12-02，开发库持久 `member` 在品牌 `674a4755` 的证据概览与竞品来源页，用键盘打开按问题簇、通道和轨道筛选的回答列表。官方通道 v2 和问题簇 `2aba93f5` 各返回 6 条回答，打开原文 `26e0063d` 并刷新后，返回保留原筛选和该条回答的位置。一键清除重置列表筛选并保留品牌、地区、联网和时间范围。中英文在 375、768、1440 像素实测通过，持久 `outsider` 直达带该品牌 ID 的回答列表返回 HTTP 404。

竞品份额与第三方来源统计按所选轨道读取。该品牌的消费者轨为 0 条，含消费者样本的分轨行为由 SQLite 和 PostgreSQL 隔离回归覆盖。官方通道沿用冻结版本，只有 `channelId` 且有多个版本时，先选择具体版本。memory 与 Redis 的隔离回归覆盖通道缓存命中、范围隔离和修订失效。

开发 PostgreSQL 查询计划实测覆盖 14 条引用、8 条提及和 6 条按通道读取的观察。引用与提及分别为计数加读取两条 SQL，通道观察为一条 SQL。实际小表使用顺序扫描，最新分析版本使用 `answer_analysis_version_uidx`。隔离回归验证双方言的通道筛选查询计划。

环境检查 15 项通过。lint 为 0 错误、9 条既有告警。typecheck、build、双语检查、功能地图和产品文档检查通过。竞品隔离回归 23 项、相关 Chrome 回归 7 项分批通过。

此前 `pnpm test:evidence` 在 `tests/evidence/sampling-conditions.test.mjs:195` 的 SQL 次数断言（原期望 8 条，实测 9 条）因 `#182`（`55748bc`）在 `authorizeBrandViewer` 中新增非直属成员的委托授权回退查询 `delegatedBrandAccess`（owner 6 条 + outsider 3 条 = 9 条）而失败。已核定并更新该测试查询预算为 9 条，复跑 `pnpm test:evidence` 全部 50 项通过（SQLite / PostgreSQL 均通过），`pnpm test:competitors` 23 项通过，`pnpm lint`、`pnpm typecheck`、`pnpm build`、`pnpm check:i18n`、`pnpm check:feature-map` 与 `python3 docs/tools/validate_docs.py` 全部通过。

## #254 委托组合看板验收记录

2026-12-02，开发 PostgreSQL 与本机 Chrome。持久 `owner` 从账户设置进入品牌委托，在既有品牌 `674a4755…` 登记委托 `bb36a27b…`。原 Group 的委托保留撤销历史，本轮通过正常登记入口使用受托组织 `aecc014e…`，由同一个持久 `outsider` 回读。

- 看板支持生效中、7 天内到期、已到期、已撤销，可与动作范围叠加筛选。三条既有撤销历史，加上本轮两条委托后共显示 5 条。生效中与下载交集为 1 条，生效中与写入交集为 0 条。品牌 `16234aa9…` 的负责人 `member` 登记短时委托 `ea5e02a3…`，受托账号在 7 天内到期与写入交集中看到 1 条，实际到期后在已到期与写入交集中回读 1 条。该品牌仍无运行和快照，页面显示相应空态。
- 品牌 `674a4755…` 显示真实运行 `7f74ee06…` 的已完成状态和快照 `9359028f…` 的 UTC 时间 `2026-11-27T07:22:59.000Z`。用键盘打开监测概览、内容和报告，均带该品牌的 `brandId`。中英文各在 375、768、1440 像素通过检查，切换、刷新和从快捷入口返回保留筛选。
- `owner` 在管理区用键盘确认撤销，刷新后确认委托已结束。`outsider` 随即回读，已撤销和自然到期卡片均隐藏私密名称、证据、业务摘要和快捷入口。撤销后的排队动作为 `stopped`，品牌 API 返回 404，两条委托的品牌读取均返回 403。隔离 Chrome 另验证直接向既有 Group 委托的摘要、筛选与撤销。
- 看板读状态与摘要使用同一条 SQL，工作区 DAO 仍为三条查询，受托查询沿用 200 行上限。单品牌到双品牌的隔离回归验证查询数相同，SQLite3 与 PostgreSQL 计划验证运行和快照的既有索引路径。开发 PostgreSQL 实测受托查询返回 4 行，耗时 0.388 ms，运行和快照各对一个可见品牌执行一次小表顺序扫描。
- `pnpm env:check` 15 项通过，lint 为 0 错误、9 条既有告警。typecheck、build、双语、DDL 一致性、功能地图和文档检查通过。委托及相关权限回归 39 项、报告 42 项、监测 46 项、查询计划 4 项、隔离 Chrome 2 项通过。

## #287 标签纠错快照验收记录

2026-12-03。复测报告的「标签纠错后生成后继快照」沿用父版前后窗成员。新快照在 JSON 保存 `window_observation_ids`，包括各指标未纳入的样本。无清单的 `report-v4` 先从三项指标的已纳入和排除明细定位，再按父版证据目录中的编号批量补齐窗归属。缺少完整依据时，页面说明原因并跳到现有同口径对比表单。 [#287](https://github.com/Godyu97/geo-pro/issues/287)

- SQLite3 隔离父版 `cd017b13` → 子版 `8da6dee0`，PostgreSQL 隔离父版 `b4210a1b` → 子版 `ec5b633c`。两库前后窗各保留 4 个成员。迟到回答在子版 JSON 中出现 0 次，纠错后的分析版本为 2，原未知官网引用样本可进入该指标分母。`predecessorId` 正确，父版 JSON、HTML 字节与 SHA-256 一致。并发提交及随后重放同一个 `operationId` 均回读同一子版。
- 两库均清除前窗一条原排除样本。父版和后继版回读均披露一条来源缺失，后继版三项指标的不可用计数均为前窗 1、后窗 0。旧版有完整依据时成功恢复成员，缺少无法定位的成员时返回 `SNAPSHOT_MEMBERSHIP_UNAVAILABLE`。隔离回归验证历史恢复只执行一条按已冻结编号查窗归属的 SQL，SQLite 使用观察主键索引，PostgreSQL 使用 `answer_observation_owner_idx` 并返回 2 行。
- 持久 `member` 从 `/dashboard/reports?brandId=…` 以中英文回读品牌 `674a4755` 的快照 `9359028f`、修订表单和下载 JSON。修复前后开发快照的 JSON SHA-256 均为 `feb95889180cab6666b68de3072d102b51bd25f3125009bace7aa6c6cb20ac82`。开发库走查为只读，修订、清除和重放在隔离环境完成。
- 隔离 Chrome 从正常页面生成父版 `abded789`、补录回答并修订为 `0be7ff92`。两份成员清单相同，迟到回答出现 0 次。`zh-CN` / `en` 在 375、768、1440 像素验收修订入口、历史快照说明和重发比较入口，并验证键盘操作。
- `pnpm env:check` 15 项、指定双库回归 10 项、`pnpm test:reports` 42 项、指定 Playwright 回归 2 项均通过。`pnpm lint` 为 0 错误、11 条既有告警，`pnpm typecheck`、`pnpm build`、`pnpm check:i18n`、`pnpm test:i18n`、`pnpm check:feature-map`、`pnpm db:ddl:check` 与文档校验均通过。

## #290 品牌事实筛选与批量批准

2026-12-10，持久 `member` 从品牌 `674a4755` 详情进入事实与材料页。开发 PostgreSQL 回读 3 条已批准，待确认、草稿、已过期和已撤销均为 0 条。已批准、产品定位和事实标题关键词的组合命中 1 条（版本 `7674376c`，revision 3）。刷新和切换界面语言保留筛选，清空后恢复 3 条。中英文在 375、768、1440 像素均通过布局和键盘走查。同一持久账号在登记的双人复核品牌打开 1 条既有待确认事实的批量预览，在两种语言和同样宽度核对后取消。 [#290](https://github.com/Godyu97/geo-pro/issues/290)

持久 `read_only` 可浏览目标品牌，批量写请求返回既有 HTTP 409 `readOnly`。在登记的双人复核品牌可看到一条待确认记录，页面隐藏批量控件。持久 `outsider` 打开目标页面显示找不到页面，事实接口读写均返回 HTTP 404。

批量批准按当前列表页显式选择，在事务内对原品牌归属持锁并重验写权限。操作回执按账号与操作 ID 去重，冲突替代和缺证分别返回逐项原因。双人审核下，缺少作者信息的历史版本转到单条复核。SQLite3、PostgreSQL 的隔离事实回归覆盖筛选、混合结果、并发重试、缺证和冲突拒绝。隔离 Chrome 核对预览、取消、提交、缺证回执和键盘焦点。开发库的写入验收待同一目标品牌有至少两条获准且无冲突的待确认事实和一条需人工决定替代的候选后，从正常入口同批提交并刷新回读。

## #291 监测运行台账验收

2026-12-10，持久 `member` 从品牌 `674a4755` 的详情、监测概览和运行确认页进入运行台账。开发 PostgreSQL 回读 2 条运行。已完成、官方 API 和既有通道的组合命中 2 条。运行 `7f74ee06` 显示冻结题集 v1、成功 3、失败 0、待对账 0、等待或进行中 0、已取消 0，费用状态为已记录实际费用。详情返回、刷新和切换语言均保留品牌及筛选。中英文在 375、768、1440 像素完成键盘和布局走查。 [#291](https://github.com/Godyu97/geo-pro/issues/291)

持久 `admin` 跨组及 `read_only` 同品牌均以只读方式回读 2 条运行。持久 `outsider`、非法及不存在的品牌参数均收到 HTTP 404。品牌 `16234aa9` 回读真实空态，下一步进入同品牌的运行确认。台账验收使用已有运行，读取过程中没有发起采样。

真实品牌的失败或待对账筛选回读 0 条。已有的隔离执行回归在 SQLite3 与 PostgreSQL 均验证组合筛选命中 1 条待对账运行，该运行显示 3 个成功槽位、1 个待对账槽位和已知、未知两类费用状态，台账数据查询固定为 3 条。每页至多 20 条，开发品牌的记录量覆盖首页及越页返回，尚无第 2 页的真实记录。SQLite3 计划使用品牌运行索引、槽位品牌与运行索引及尝试运行索引，PostgreSQL 在开发小表上选择顺序扫描，关闭顺序扫描的会话内核对了对应索引路径。

## #292 实体纠错转优化任务

2026-12-10，实体抽样复核和同名消歧与纠错工作区接入转优化任务操作。转换在事务行锁后重验品牌写权限，保留原归属人。任务沿用优化工作区，保存回答观察、分析版本、可适用的事实版本及修正方向。操作回执支持重放，已关联的开放任务可复用。待核实的纠错进入补证任务，已有有效事实支持的人工确认错误才进入事实错误任务。 [#292](https://github.com/Godyu97/geo-pro/issues/292)

开发 PostgreSQL 中，持久 `member` 在品牌 `674a4755` 的两个入口回读 2 条未确认错误的复核、0 条同名消歧和 1 条动作已完成且待复测的纠错（`9dab0bf3`）。中英文在 375、768、1440 像素走查通过，键盘切换语言并刷新后保持语言。重复提交不符合条件的复核和纠错均返回 HTTP 400，回读仍为原先的 2 个任务。把两条来源提交至成员有写权的另一品牌均返回 404。同品牌 `read_only` 页面隐藏操作且写接口返回 403，`outsider` 的页面和写接口均返回 404。

`pnpm test:live` 10 项和转化资格单测 2 项通过。SQLite3、PostgreSQL 各规划 10 条相关 SQL，双方言 DDL 一致性通过。SQLite3 的持久业务写入待登记真实验收目标。品牌 `674a4755` 保存获准的真实确认错误、有效消歧或待处理纠错后，从对应入口创建任务，刷新回读任务链接与来源，提交同一操作 ID 和新操作 ID 核对开放任务复用与原品牌归属。
