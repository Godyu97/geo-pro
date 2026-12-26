# 四期产品方向与开发计划

> [12 月 26 日滚动排期](#next-queue) · [12 月 25 日原 50 项开发顺序](#issue-order) · [原 15 项待验收工作](#old-queue-review)

四期优先帮助中国大陆中小 B2B 品牌经营者在 28 天内完成一次有证据、可复测的内容改进。先让经营者知道哪些回答能计入结果、一次采样最多花多少钱，再让他们从原回答找到要改的页面，核验发布并比较变化。

<a id="next-queue"></a>
## 2026-12-26 滚动排期

**先让经营者判断这次改动有没有足够证据可以复盘。** 趋势图会重复使用每个窗口的题数和分母，多品牌看板会复制单品牌的完成判定。先修正这两处基础读数，再扩展展示。沿用[产品意图第 5 节](../00-PRODUCT-INTENT.md)的 28 天闭环指标，下降或持平也可完成复测。

本轮核对 [main@2f357e8](https://github.com/Godyu97/geo-pro/commit/2f357e8a8ae774d633880315569d90a8a29cdfb4)、51 张开放单、325 张已关闭单的索引及相关回执。原首批 15 项已有 14 项以 completed 关闭，剩余 [#340](https://github.com/Godyu97/geo-pro/issues/340) 待真实原生引用。另有 [#377](https://github.com/Godyu97/geo-pro/issues/377)、[#378](https://github.com/Godyu97/geo-pro/issues/378)、[#379](https://github.com/Godyu97/geo-pro/issues/379) 三项跨组入口修正已关闭，单独计数。排期前没有可派发工单。

### 当前可开工的 6 项

保留原 50 项编号和相对顺序，放行第 16 项，新增 5 项 P0 修正和 2 项 P1 储备。下表是串行派发顺序。前置列只列开发所需的已完成工单。真实通道和真实闭环分别验收。

| 顺位 | 用户要解决的问题 | 直接前置 | 验收时核对 |
| --- | --- | --- | --- |
| 1 | [#344 三个候选官方入口如何判断实际搜索与用量](https://github.com/Godyu97/geo-pro/issues/344) | #329、#330 | 对 DeepSeek、百炼、火山方舟逐组合核对官方文档及请求、回执、引用、费用。复用已有工具计量，无法保证策略与上界时拦截。真实验证归 #333。 |
| 2 | [#380 同一通道下哪些回答能放在一起看](https://github.com/Godyu97/geo-pro/issues/380) | #170、#329 | 同为联网开启，自主搜索与要求实际搜索仍分开。概览、覆盖、逐题和回答下钻沿用所选条件，切换后缓存不串用。 |
| 3 | [#381 计划里还有哪些题没有答案](https://github.com/Godyu97/geo-pro/issues/381) | #138、#143、#329 | 三题中只有两题可判断时覆盖为 2/3，缺失题保留 N/A。两题推荐分别为 1/2、3/3 时主值为 75.0%，池化为 4/5。 |
| 4 | [#382 什么时候能核销 D+7](https://github.com/Godyu97/geo-pro/issues/382) | #147、#339 | 三项都不足 3 道共同可判断题时可留存不可比报告，待办继续显示缺项。只核销发布、轨道、范围与完整窗口匹配且可比的待办。 |
| 5 | [#383 28 天卡片能否追到同一次改进](https://github.com/Godyu97/geo-pro/issues/383) | #336、#342 | 由快照反查发布、内容动作与合格证据。新稿的发布不能与另一篇旧稿的复测拼成一次完成。 |
| 6 | [#384 客户收到的报告如何证明核验方式](https://github.com/Godyu97/geo-pro/issues/384) | #253、#287、#337 | 人工与公开核验分开，摘要、下载及分析修订保留原等级与首次核验时间。旧版缺项标明未知，原文件字节不变。 |

按[指标与证据合同](../07-指标与证据合同.md)核对[概览](../specs/M0.md#s-m0-07)和[复测](../specs/M0.md#s-m0-12)。表内数字为验收算例。软件检查、持久数据回读和整条经营路径各自留证，不能用单项结单数推算真实闭环率。

### 下一批与转入条件

| 放行顺序 | 放行前核对 | 经营者可完成的动作 |
| --- | --- | --- |
| [#345](https://github.com/Godyu97/geo-pro/issues/345) → [#346](https://github.com/Godyu97/geo-pro/issues/346) → [#347](https://github.com/Godyu97/geo-pro/issues/347) | #345 增加 #380、#381 两项前置。三单原前置 #329 已关闭。 | 按品牌时区看分段趋势，从异常窗口筛选回答，分别核对自然发现、比较题和品牌事实题。 |
| [#348](https://github.com/Godyu97/geo-pro/issues/348) → [#349](https://github.com/Godyu97/geo-pro/issues/349) | #330、#334、#335 已关闭。核对补采与原槽位的关联，以及私有截图的授权、冻结和清除路径。 | 仅预览可安全补采的失败槽位，待核对费用继续预留。消费者端可保存脱敏截图，原存证定位仍可用。 |
| [#385](https://github.com/Godyu97/geo-pro/issues/385) → [#386](https://github.com/Godyu97/geo-pro/issues/386) | #295、#339 与 #147、#284、#329 分别已关闭。 | 从 D+7 待办选择匹配轨道与时区的基线，在提交前看每项指标缺哪一窗、哪一道题。预检不写入、不收费。 |

上述 7 项保留在 Backlog。复核本批结果后按可执行顺序放行，单项缺外部样本时只暂停该项及实际依赖它的工作。之后回到[原表](#issue-order)第 22 项，#350 需 #346，#353 需先单独放行编号较小的 #332，#354 等 #340，#370 增加 #383。派发脚本按状态、优先级、里程碑、编号排序，缺少前置的工单不加 Ready。

### 与开发并行的实测

- **官方搜索和归属**　[#327](https://github.com/Godyu97/geo-pro/issues/327) 的动作判定已在主线，仍缺获准的 SQLite3 持久目标及真实回执。[#333](https://github.com/Godyu97/geo-pro/issues/333) 按实际组合复核软件前置并取得通道和费用授权后实测。若得到符合各单要求的原生引用，可续验 #265、#274。#340 另需获准的知乎机构号与同平台其他账号的引用对照。现有记录中的搜索候选不能代替原生引用。
- **同一品牌的完整路径**　[#190](https://github.com/Godyu97/geo-pro/issues/190) 等供应商费用核对、与批准主张一致的获准公网页面以及可采纳的同口径前后窗。核对运行、回答、内容、发布和可比快照的关联，非空冻结分母另供 #285 续验。人工核验仍保留人工等级。
- **其余阻塞**　按[原续验表](#old-queue-review)核对消费者存证、事实、维护、脱敏线索及外部授权。未取得证据前均保持开放。商业扩展仍按[需求信号](#metrics-and-pivots)评估。

<a id="status-audit"></a>
## 1. 2026-12-25 初排时的产品基线

初排基于 `main@3825caf`，按用户路径核对了关键源码、22 张开放工单及其评论、308 张已关闭工单的索引和相关交付记录。下表保留当时的判断，后续变化见[滚动排期](#next-queue)。

| 用户问题 | 已有依据 | 尚缺什么 |
| --- | --- | --- |
| 能否自己建档并交付内容？ | [整站交付台账](workspace-readiness.md)记录了普通用户建档、保存事实和题集、审核模板稿、生成私有正式包与导出本人数据。 | 端到端验收仍缺费用对账、获准公开页和可比后窗。单项通过不能证明整条路径已跑通。 |
| 能否判断监测结果是否可信？ | [#328](https://github.com/Godyu97/geo-pro/issues/328) 已支持按通道冻结搜索策略。`src/lib/ai/native-search.ts` 与 [#327](https://github.com/Godyu97/geo-pro/issues/327) 记录了搜索动作识别。 | 概览、计划、报告和复测的合格口径不一致。搜索费用上界与官网引用判定仍需补齐，真实官方引用也待核查。 |
| 能否从回答直接采取行动？ | `src/features/monitoring/detail-page.tsx` 支持逐槽入证。已有回答、任务、Brief 和稿件详情。 | 批量入证、来源归属、版本差异、品牌上下文和渠道单独核验仍有缺口。 |
| 改完页面后，如何知道值得继续？ | `src/features/reports/list-page.tsx` 展示 D+7 待办，[三期记录](phase-3.md)保留了正式观察和历史快照的进展。 | 需从待办进入同范围复测，按检查点冻结结果，再根据可比性、样本限制和线索反馈选择下一步。 |

<a id="product-decisions"></a>
## 2. 用户与范围取舍

第一批面向有可核验材料、能维护官网或公众号、知乎机构号等自有页面的品牌负责人和市场运营。第二批面向服务 3–20 个品牌的代理商项目经理，共用品牌授权、证据、审批与报告。客户规模是选定的目标范围，实际需求仍需验证。

- 优先解决重复入证、手工核对时间、跨品牌跳转和复测断点。官方 API 与消费者界面分开记录，候选来源不能充当原回答的引用。
- 本轮暂缓在线支付直连、重型 CRM/BI 自动同步和海外小众引擎。保留订单与权益登记、受控导入和人工交接。
- 继续排除批量洗稿、站群铺稿、自动视频矩阵、绕过登录限制的采集、免审核发布、综合 GEO 分和无证据的增长归因。完整边界见 [产品意图](../00-PRODUCT-INTENT.md)和 [PRD](../02-产品需求文档-PRD.md)。

<a id="metrics-and-pivots"></a>
## 3. 怎么判断方向有效

沿用[产品意图第 5 节](../00-PRODUCT-INTENT.md)的 **28 天闭环品牌占比**。品牌首页展示本品牌在哪一步停下，代理商看板只汇总获准品牌。按[指标与证据合同](../07-指标与证据合同.md)区分公开核验与人工核验，复测沿用事先确定的范围。同步观察从证据到任务、从内容动作到可比复测的耗时，以及每次闭环的实际成本。本轮未测量这些指标，也不预设改善幅度。

| 观察到的情况 | 调整方式 |
| --- | --- |
| [#330](https://github.com/Godyu97/geo-pro/issues/330) 完成后，[#333](https://github.com/Godyu97/geo-pro/issues/333) 获准实测仍无法回读原生搜索动作或引用 | 按[候选组合](../references/geo-web-search.md#provider-checks)评估下一个获准官方入口，优先支持消费者端人工或辅助存证，未知状态单列。 |
| 真实品牌主要卡在缺少事实依据或无法批准首稿 | 暂停第四批商业扩展，优先改进资料抽取、补证引导和模板初稿。 |
| 至少 3 个真实品牌连续完成闭环，并提出有账号授权的 CMS 或外部通知需求 | 提高 [#184](https://github.com/Godyu97/geo-pro/issues/184)、[#219](https://github.com/Godyu97/geo-pro/issues/219) 的集成优先级。各单已有的验收和授权条件保持不变。 |

<a id="wave-plan"></a>
## 4. 四批开发目标和验收

| 顺位 | 经营者能完成的动作 | 如何验收 |
| --- | --- | --- |
| 01–15 | 从采样预览到核验与复测，优先统一搜索口径、费用和引用依据 | 同一范围在四处得到相同分母，费用上界不明时阻止执行。已采纳槽位可批量入证，用户从同品牌稿件核对主张和发布时间，沿 D+7 待办进入同范围复测。 |
| 16–30 | 判断趋势变化来自样本条件还是品牌表现 | 分别核对 DeepSeek、百炼和火山方舟的候选适配。更换条件时趋势分段，原生引用、搜索候选与研究假设分开。费用未核清的尝试不重复扣费，历史重判不改冻结快照。 |
| 31–42 | 按渠道交付内容，持续检查页面变化并完成正式观察 | 复核页面变更与维护任务的关联，按 D+7、D+14、D+28 逐窗检查门槛与混杂因素。用户能够追溯快照差异，把线索或纠错结果带回题集。 |
| 43–50 | 团队集中审核，代理商按委托范围交付和对账 | 过期授权不能继续访问。签收、成本和分享审计可追溯。对新增账号台账、截图和搜索证据逐项核对本人导出、冻结、恢复与到期清除。 |

每单按仓库 [AGENTS.md](https://github.com/Godyu97/geo-pro/blob/main/AGENTS.md) 和[交付验证技能](https://github.com/Godyu97/geo-pro/blob/main/.agents/skills/verify-delivery/SKILL.md)选用检查。数据变更核对双方言与幂等性，页面改动核对中英文、375/768/1440px 和键盘操作。用获准的持久数据从正常入口操作、刷新并回读，分别记录软件检查与真实验收。每个入口独立校验会话、品牌和动作。新数据在开放使用前须满足既有隐私与清除要求，第 50 项负责跨模块复核。

脚本按进行中状态、优先级、里程碑、工单号排序。首批 15 项已用脚本核对顺序。后续 35 项按表中顺位核准前置条件后再转为可执行。若脚本排序会让后项提前，只放行当前可执行的连续部分。脚本不会按标题自动解锁后续任务。

<a id="old-queue-review"></a>
## 5. 旧单处置和待验收条件

22 张原开放工单中，7 张继续开发，分别排在 01、02、03、11、15、25、42。其余 15 张保留原阻塞状态，按以下条件续验。没有发现已经失效、重复、被替代或满足全部结单条件的工单，本轮归档 0 张。

| 待验收工单 | 继续验收的条件 |
| --- | --- |
| [#333](https://github.com/Godyu97/geo-pro/issues/333) | 核对 [#327](https://github.com/Godyu97/geo-pro/issues/327)、[#328](https://github.com/Godyu97/geo-pro/issues/328)、[#330](https://github.com/Godyu97/geo-pro/issues/330) 的软件前置，取得目标通道与费用授权，核实原生联网动作、引用和用量。 |
| [#327](https://github.com/Godyu97/geo-pro/issues/327)、[#265](https://github.com/Godyu97/geo-pro/issues/265)、[#274](https://github.com/Godyu97/geo-pro/issues/274) | [#327](https://github.com/Godyu97/geo-pro/issues/327) 需获准 SQLite3 目标及含搜索动作的真实回执。[#265](https://github.com/Godyu97/geo-pro/issues/265)、[#274](https://github.com/Godyu97/geo-pro/issues/274) 需真实官方原生引用，分别核对原文位置与域名覆盖。 |
| [#185](https://github.com/Godyu97/geo-pro/issues/185)、[#266](https://github.com/Godyu97/geo-pro/issues/266) | 已验证消费者入口、真实回答，以及含候选页或分析师链接的草稿。 |
| [#190](https://github.com/Godyu97/geo-pro/issues/190)、[#285](https://github.com/Godyu97/geo-pro/issues/285) | 前者需费用对账、获准公开页及同口径后窗，后者需含非空逐题冻结分母的真实快照。 |
| [#290](https://github.com/Godyu97/geo-pro/issues/290)、[#292](https://github.com/Godyu97/geo-pro/issues/292)、[#199](https://github.com/Godyu97/geo-pro/issues/199) | 分别获取两条无冲突事实与一条冲突候选、已确认实体错误或纠错记录、真实开放的内容维护任务。 |
| [#181](https://github.com/Godyu97/geo-pro/issues/181)、[#197](https://github.com/Godyu97/geo-pro/issues/197) | 获取获准的脱敏线索，分别验证跨窗口反馈和成员导入、建议回读。 |
| [#184](https://github.com/Godyu97/geo-pro/issues/184)、[#219](https://github.com/Godyu97/geo-pro/issues/219) | 分别取得 CMS 动作和外部通知的授权，核对远端回执。 |

<a id="issue-order"></a>

## GitHub 开发顺序

下表保留 2026-12-25 的初始编号、直接前置与状态。执行顺序结合[滚动排期](#next-queue)，实时状态及新增依赖以 GitHub 工单为准。

| 顺位 | 开发需求 | 优先级 | 直接前置 | 初始状态 |
| --- | --- | --- | --- | --- |
| 01 | [#329](https://github.com/Godyu97/geo-pro/issues/329) 统一概览、计划窗口、报告快照与正式复测的搜索合格资格口径 | P0 | — | 可开工 |
| 02 | [#330](https://github.com/Godyu97/geo-pro/issues/330) 在运行预览与费用核算中支持搜索工具计费单位与总上界门禁 | P0 | — | 可开工 |
| 03 | [#331](https://github.com/Godyu97/geo-pro/issues/331) 采纳 AI 分析草案的官网引用判定时强制校验原生引用完整性与页面归属 | P0 | — | 可开工 |
| 04 | [#334](https://github.com/Godyu97/geo-pro/issues/334) 监测运行详情支持一键批量入证全部已采纳槽位并逐槽汇报结果 | P0 | — | 可开工 |
| 05 | [#335](https://github.com/Godyu97/geo-pro/issues/335) 消费者人工存证与采集助手支持记录可见搜索触发证据与冲突判定 | P0 | — | 可开工 |
| 06 | [#336](https://github.com/Godyu97/geo-pro/issues/336) 工作台首页与品牌详情展示 28 天经营闭环进度卡与阻塞项清单 | P0 | — | 可开工 |
| 07 | [#337](https://github.com/Godyu97/geo-pro/issues/337) 发布回填与人工核验改用品牌时区本地时间选择器并附批准主张核对清单 | P0 | — | 可开工 |
| 08 | [#338](https://github.com/Godyu97/geo-pro/issues/338) 内容稿件详情支持版本差异对比与提审前失效事实及未绑定主张校验 | P0 | — | 可开工 |
| 09 | [#339](https://github.com/Godyu97/geo-pro/issues/339) 复测与报告页的 D+7 站内待办支持一键进入同范围复测与核销状态回显 | P0 | — | 可开工 |
| 10 | [#340](https://github.com/Godyu97/geo-pro/issues/340) 品牌档案新增自有公开页面与官方账号归属台账并联动引用归属建议 | P0 | — | 可开工 |
| 11 | [#326](https://github.com/Godyu97/geo-pro/issues/326) 从回答证据或稿件详情经侧栏切换模块时保留当前品牌 | P0 | — | 可开工 |
| 12 | [#341](https://github.com/Godyu97/geo-pro/issues/341) 渠道变体支持对照主稿差异并独立回填渠道发布 URL 与核验 | P0 | — | 可开工 |
| 13 | [#342](https://github.com/Godyu97/geo-pro/issues/342) 优化任务详情支持关联已核验发布或官网改动依据并一键发起同范围复测 | P1 | — | 可开工 |
| 14 | [#343](https://github.com/Godyu97/geo-pro/issues/343) 内容计划日历补齐计划交付、实际公开核验与复测到期三轨时间线视图 | P1 | — | 可开工 |
| 15 | [#325](https://github.com/Godyu97/geo-pro/issues/325) 平台管理员从账户设置只读查看跨组品牌的委托历史 | P1 | — | 可开工 |
| 16 | [#344](https://github.com/Godyu97/geo-pro/issues/344) 扩展官方原生搜索适配器支持 DeepSeek、阿里云百炼与火山方舟工具回执及用量抽取 | P0 | [#329](https://github.com/Godyu97/geo-pro/issues/329)、[#330](https://github.com/Godyu97/geo-pro/issues/330) | 储备 |
| 17 | [#345](https://github.com/Godyu97/geo-pro/issues/345) 证据概览新增按品牌时区聚合的多窗口趋势图与条件变更分段 | P0 | [#329](https://github.com/Godyu97/geo-pro/issues/329) | 储备 |
| 18 | [#346](https://github.com/Godyu97/geo-pro/issues/346) 回答证据列表支持按搜索触发状态、合格资格与分析版本筛选 | P0 | [#329](https://github.com/Godyu97/geo-pro/issues/329) | 储备 |
| 19 | [#347](https://github.com/Godyu97/geo-pro/issues/347) 证据概览增设比较题与品牌事实题独立切页报表并与自然发现主指标物理隔离 | P1 | [#329](https://github.com/Godyu97/geo-pro/issues/329) | 储备 |
| 20 | [#348](https://github.com/Godyu97/geo-pro/issues/348) 终态部分失败运行支持仅重采失败槽位的关联修复运行预览与待核对尝试明细展开 | P1 | [#330](https://github.com/Godyu97/geo-pro/issues/330)、[#334](https://github.com/Godyu97/geo-pro/issues/334) | 储备 |
| 21 | [#349](https://github.com/Godyu97/geo-pro/issues/349) 消费者人工存证支持直接上传脱敏截图至私有对象存储并在证据详情受权回读 | P1 | [#335](https://github.com/Godyu97/geo-pro/issues/335) | 储备 |
| 22 | [#350](https://github.com/Godyu97/geo-pro/issues/350) 支持对旧规则或旧实体版本的已存回答发起零采样费用的批量规则重判并回读差异 | P1 | [#331](https://github.com/Godyu97/geo-pro/issues/331)、[#346](https://github.com/Godyu97/geo-pro/issues/346) | 储备 |
| 23 | [#351](https://github.com/Godyu97/geo-pro/issues/351) 升级公开页面检查工作台：移除正式页测试占位项、补齐检查历史台账与一键转优化任务 | P1 | — | 储备 |
| 24 | [#352](https://github.com/Godyu97/geo-pro/issues/352) 统一运行、优化任务、Brief、批次与发布详情页的侧栏及全局品牌切换器上下文 | P1 | [#326](https://github.com/Godyu97/geo-pro/issues/326) | 储备 |
| 25 | [#332](https://github.com/Godyu97/geo-pro/issues/332) 信源研究 Brief 区分原回答已引来源与独立候选页并标注全文核验限制 | P1 | [#329](https://github.com/Godyu97/geo-pro/issues/329)、[#331](https://github.com/Godyu97/geo-pro/issues/331) | 储备 |
| 26 | [#353](https://github.com/Godyu97/geo-pro/issues/353) 竞品缺席回答按购买问题簇聚合缺口并支持一键带入竞品来源发起研究 Brief 或优化任务 | P1 | [#332](https://github.com/Godyu97/geo-pro/issues/332) | 储备 |
| 27 | [#354](https://github.com/Godyu97/geo-pro/issues/354) 引用归属台账支持按域名与账号规则批量复核同类待确认原生引用并保留历史快照不变 | P1 | [#340](https://github.com/Godyu97/geo-pro/issues/340) | 储备 |
| 28 | [#355](https://github.com/Godyu97/geo-pro/issues/355) 通道能力台账增加 30 天验证临期预警、受影响活跃计划影响面提示与快捷复验入口 | P1 | — | 储备 |
| 29 | [#356](https://github.com/Godyu97/geo-pro/issues/356) 采集助手与人工题单支持一键复制标准新会话采集清单并展示品牌级采集耗时与返工率对照 | P1 | [#335](https://github.com/Godyu97/geo-pro/issues/335) | 储备 |
| 30 | [#357](https://github.com/Godyu97/geo-pro/issues/357) 品牌事实工作台支持按复核临期与缺证状态筛选并聚合展示受影响的 Brief、稿件与线上发布 | P1 | — | 储备 |
| 31 | [#358](https://github.com/Godyu97/geo-pro/issues/358) 预置可克隆的中国大陆主流渠道画像模板并在交付包中增加可编辑文档导出与富文本复制预览 | P1 | — | 储备 |
| 32 | [#359](https://github.com/Godyu97/geo-pro/issues/359) 小批次内容与 AI 事实草稿生成前预览剩余额度及单篇费用上界并展示稿件主张到事实映射 | P1 | — | 储备 |
| 33 | [#360](https://github.com/Godyu97/geo-pro/issues/360) 购买问题簇支持从内容覆盖矩阵就地补齐主页面与承接动作并明确单题删除与停用边界 | P1 | — | 储备 |
| 34 | [#361](https://github.com/Godyu97/geo-pro/issues/361) 已核验发布详情支持线上漂移与下架定期复核并自动关联去重内容维护任务 | P1 | [#337](https://github.com/Godyu97/geo-pro/issues/337)、[#343](https://github.com/Godyu97/geo-pro/issues/343) | 储备 |
| 35 | [#362](https://github.com/Godyu97/geo-pro/issues/362) 图片素材台账支持按用途、权利状态与到期临近筛选并在 Brief 编辑页按关键词检索资料原件片段 | P1 | — | 储备 |
| 36 | [#363](https://github.com/Godyu97/geo-pro/issues/363) 持续采样计划展示周期预算预测、待核对费用占用与超预算或通道过期暂停槽位预览 | P1 | [#330](https://github.com/Godyu97/geo-pro/issues/330)、[#355](https://github.com/Godyu97/geo-pro/issues/355) | 储备 |
| 37 | [#364](https://github.com/Godyu97/geo-pro/issues/364) 质量异常提醒支持标记已解决与恢复备注、按状态与类型筛选并纳入通道验证过期告警 | P1 | [#355](https://github.com/Godyu97/geo-pro/issues/355)、[#363](https://github.com/Godyu97/geo-pro/issues/363) | 储备 |
| 38 | [#365](https://github.com/Godyu97/geo-pro/issues/365) 正式观察计划支持将已到期 D+7/D+14/D+28 检查点含混杂因素与门禁结论一键冻结为不可变报告快照 | P1 | [#329](https://github.com/Godyu97/geo-pro/issues/329) | 储备 |
| 39 | [#366](https://github.com/Godyu97/geo-pro/issues/366) 报告快照支持按轨道与等级筛选、对照前驱与后继修订版差异及从下轮决策直达创建任务或采样 | P1 | [#339](https://github.com/Godyu97/geo-pro/issues/339)、[#365](https://github.com/Godyu97/geo-pro/issues/365) | 储备 |
| 40 | [#367](https://github.com/Godyu97/geo-pro/issues/367) 业务线索台账支持按主来源与有效性筛选并将已采纳的下轮问题建议一键加入监测题集草稿 | P1 | — | 储备 |
| 41 | [#368](https://github.com/Godyu97/geo-pro/issues/368) 实体准确性工作区支持基于已批准事实生成品牌核验题候选并关联同题复测回答核销纠错效果 | P1 | [#347](https://github.com/Godyu97/geo-pro/issues/347) | 储备 |
| 42 | [#262](https://github.com/Godyu97/geo-pro/issues/262) 并排核对同一冻结题在两个官方通道的原回答 | P2 | [#329](https://github.com/Godyu97/geo-pro/issues/329) | 储备 |
| 43 | [#369](https://github.com/Godyu97/geo-pro/issues/369) 团队待审聚合收件箱：集中展示当前用户有审核职责的待确认事实、待审稿件与待复核人工发布 | P1 | [#338](https://github.com/Godyu97/geo-pro/issues/338)、[#357](https://github.com/Godyu97/geo-pro/issues/357) | 储备 |
| 44 | [#370](https://github.com/Godyu97/geo-pro/issues/370) 代理商委托组合看板展示各受托品牌 28 天闭环阶段、阻塞摘要与临期委托续约提醒 | P1 | [#336](https://github.com/Godyu97/geo-pro/issues/336)、[#325](https://github.com/Godyu97/geo-pro/issues/325) | 储备 |
| 45 | [#371](https://github.com/Godyu97/geo-pro/issues/371) 商业交付与账单对账联动：在客户交付签收与服务权益页关联已核验报告快照与供应商成本明细 | P1 | [#365](https://github.com/Godyu97/geo-pro/issues/365) | 储备 |
| 46 | [#372](https://github.com/Godyu97/geo-pro/issues/372) 白标报告分享支持按受控分享链接查看访问审计筛选并支持管理活跃与已过期分享 | P2 | [#365](https://github.com/Godyu97/geo-pro/issues/365) | 储备 |
| 47 | [#373](https://github.com/Godyu97/geo-pro/issues/373) 经营助理周计划自动汇编纳入到期复测待办、临期复核事实与趋势告警并在执行前复检权限与预算 | P2 | [#336](https://github.com/Godyu97/geo-pro/issues/336)、[#364](https://github.com/Godyu97/geo-pro/issues/364) | 储备 |
| 48 | [#374](https://github.com/Godyu97/geo-pro/issues/374) 本地门店与多模态交付联动：门店营业与服务范围变更自动标阻关联简报与图文核对并展示目标与实际地区分层 | P2 | [#349](https://github.com/Godyu97/geo-pro/issues/349) | 储备 |
| 49 | [#375](https://github.com/Godyu97/geo-pro/issues/375) 平台管理后台增加跨组品牌的待核对费用、临期额度与跨组操作审计筛选视图 | P2 | [#325](https://github.com/Godyu97/geo-pro/issues/325) | 储备 |
| 50 | [#376](https://github.com/Godyu97/geo-pro/issues/376) 本人数据导出与品牌删除影响预览补齐自有账号台账、消费者存证截图及新搜索证据切片 | P2 | [#340](https://github.com/Godyu97/geo-pro/issues/340)、[#349](https://github.com/Godyu97/geo-pro/issues/349) | 储备 |
