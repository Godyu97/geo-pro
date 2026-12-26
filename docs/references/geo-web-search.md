# GEO 检测中的 LLM 与 Web Search

> 2026-12-14 · 技术方案与接口复核。依据[《大模型搜索调研》](https://share.gemini.google/EhDVi1VcAzrS)、厂商公开文档和仓库实现整理。本文没有新增通道、执行付费采样或改变交付状态。

**检测对象是指定入口对原题给出的回答。** 大语言模型（LLM）生成回答，Web Search 检索候选资料，Fetch 读取指定网页。目标服务可以让模型自主调用搜索，也可以在服务端编排检索后生成回答。GeoPro 要测联网回答，须取得这个入口自己的搜索证据。

**做监测不必另购通用搜索 API。** 官方采样需要目标服务的模型权限、所选原生工具的使用权限和费用上限。消费者人工存证使用真实产品入口。独立研究若选用另一项检索服务，需另核对权限和计费。给其他模型加上同一个搜索工具，无法据此复现目标产品。

[用户要核实什么](../02-产品需求文档-PRD.md#geo-web-search) · [来源与触发判定](../04-产品功能规格-SPEC.md#search-evidence) · [指标分母](../07-指标与证据合同.md#search-eligibility) · [验收判例](../08-验收场景与样例.md#web-search-checks)

## 1. 用一道题选择调用路径

以[验收题](../08-验收场景与样例.md)“支持离线巡检的设备管理产品怎么选？”为例。原题发出前，品牌名、官网、竞品名单和事实库留在 GeoPro。回答锁定后才用这些资料核对实体和主张。

若观察官方 API，每个采样范围选定一种方案。这里用支持相应字段的 [OpenAI Responses](https://developers.openai.com/api/docs/guides/tools-web-search) 举例，其他端点要查[厂商差异](#provider-checks)。`tool_choice` 控制供应商如何调用工具，`search_required` 是 GeoPro 用于统计的条件，不随题目发给模型。

| 希望测量的条件 | 发给目标服务的搜索设置 | GeoPro 事前冻结的要求 |
| --- | --- | --- |
| 不请求搜索 | 选择可关闭搜索的入口，不提供搜索工具 | `off`，`search_required=false`。只说明该配置下怎样回答 |
| 自主决定是否搜索 | 提供 `web_search`，`tool_choice=auto` | `on`，`search_required=false`。衡量允许搜索时的整体表现 |
| 自主决定且确实搜过 | 同上，请求本身不变 | `on`，`search_required=true`。只统计有实际搜索证据的回答，同时报告覆盖 |
| 指定必须搜索 | 只提供 `web_search` 并设置 `tool_choice=required`，或显式指定该工具 | `on`，`search_required=true`。仍须查回执，和自主触发的样本分开 |

若观察消费者产品，在该网页或 App 的指定模式开新会话发原题，保存原话、模式、时间、可见搜索过程和引用。若研究内容缺口，从已被引用的页面出发，必要时另搜公开资料，对照其中的离线功能说明与品牌已确认事实。研究可以使用任一轨道的证据，不向待测模型回填材料。

```mermaid
flowchart TD
  Q[冻结问题与采样条件] --> A[官方 API]
  A --> M[目标服务生成回答]
  M -->|按策略调用| W[目标服务的原生搜索]
  W -->|返回检索材料| M
  M --> O[官方原文与回执]
  Q --> U[消费者网页或 App]
  U --> V[可见回答与人工存证]
  O --> E[按轨道锁定原文和证据]
  V --> E
  E --> J[规则判定或分析模型草案与复核]
  J --> R[分轨指标与同口径复测]
  E -->|已引用页面| F[受控读取与页面复核]
  S[独立搜索] -->|候选页面| F
  F -->|仅原生引用页的支持性复核| R
  F --> B[来源研究与内容建议]
```

**谁执行工具决定观察对象。** 供应商托管的搜索由目标服务完成，GeoPro 接收整次回执。若模型只返回函数名和参数，尚无执行证据。GeoPro 即使照单调用同厂搜索、把结果作为工具消息回传再生成，测到的也是应用编排的 `custom_pipeline`。自行预搜、重排后拼入提示词的检索增强生成（RAG）实验同样单列。正式采样失败时不能自动切换到这两种路径。

**判定与采样是两次独立操作。** 用规则或分析模型对照原文和冻结实体版本，分别定位提及、推荐的证据片段。官网引用由原生引用与已确认归属决定。即使用同一型号的 LLM，分析时也只能给出待确认草案，无权补写原文、调用轨迹或引用。重新分析复用原回答，形成新分析版本，不触发新采样。生成内容再走事实确认、审核与发布核验。

<a id="current-state"></a>
## 2. 仓库现状与需要补齐的能力

下表来自源码静态核对，路径相对于 `src/`。右列是后续实现与实测目标，不能据此在能力台账标为已验证。

| 环节与源码定位 | 当前行为 | 后续核验或补齐 |
| --- | --- | --- |
| 采样入口 `features/monitoring/official-port.ts`、`features/capabilities/official-probe.ts` | 专用 `GEO_OFFICIAL_SAMPLING_*` 绑定产品入口、模型、价格和通道资格。维护页短请求仅验证文本。原生搜索由维护员按实测组合另行登记，新版本不继承旧工具资格 | 把文本连通、支持工具、实际触发、引用完整度和可核算费用逐项验证。通用 `OPENAI_*` 连接和非联网探测均不足以开通联网 |
| 请求 `lib/ai/official-sampling-http.ts` | 每个已登记尝试最多发一次 Responses 请求。[#328](../tasks/workspace-readiness.md#official-search-policy) 按冻结通道版本和策略选择工具名、`tool_choice` 和来源参数。非联网请求省略三者 | 核对实际端点透传与工具费用上限 |
| 解析 `lib/ai/official-sampling.ts` | [#327](../tasks/workspace-readiness.md#official-search-receipts) 按动作 ID 合并事件，校验动作、终态、工具错误、来源、访问方式和回执冲突。现有入口未声明关闭保证，单凭 `off` 无法确认未搜 | 核对具体入口的关闭保证、动作记录完整性及工具配置 |
| 入证 `features/evidence/rules.ts`、`features/evidence/commands.ts`、`features/assisted-capture/commands.ts` | 按已采纳尝试回读动作、可见查询和候选，分别保留 `provider_native` 与 `search_candidate`。缺少动作依据的旧回执按未知展示。[#335](../tasks/workspace-readiness.md#consumer-search-evidence) 支持人工录入、补全草稿和采集助手确认时记录消费者界面可见的搜索状态、查询和说明。关闭联网却观察到搜索完成时记为未知并排除出 E。官方 API 回执不能补证消费者回答 | 续验含动作的真实官方回执，以及接入可访问消费者入口后的真实消费者搜索证据 |
| 判定 `features/evidence/rules.ts`、`features/evidence/analysis-drafts.ts`、`features/evidence/commands.ts`、`lib/ai/responses.ts` | 通用模型接收回答文本和别名，仅产出提及与推荐待确认草案；[#331](../tasks/workspace-readiness.md#official-site-citation-enforcement) 强制官网引用判定在服务端按 `citationSetState`、原生引用（`provider_native`/`consumer_visible`）及已确认官网归属计算，拒绝静默采纳冲突模型/提交值并给出双语限制提示；`read_only` 与组外访问证据详情及草案接口均返回 404 | 在有获准的真实原生引用及含动作回执后，从正常页面补验线上官网引用判定 |
| 费用 `lib/ai/search-pricing.ts`、`lib/ai/official-sampling.ts`、`lib/ai/official-sampling-http.ts` | [#330](../tasks/workspace-readiness.md#search-tool-billing-gate) 支持工具计费方式、单价、检索内容是否已含、价格版本与 `max_tool_calls` / 查询上限；分离槽位/采用、请求、可见查询、工具计费单位与原生引用。缺可信总上界事前阻止，回执缺用量或超上界保留预留进入 `reconciliation_required` | 在获准的官方原生联网组合上实测厂商真实工具用量回执与账单对账 |
| 资格 `features/evidence/search-eligibility.ts`、`features/evidence/metrics.ts`、`features/formal-retest/rules.ts`、`features/sampling-plans/due-window.ts`、`features/reports/snapshot-comparisons.ts` | [#329](../tasks/workspace-readiness.md#unified-search-eligibility) 抽取统一纯规则并接入概览、计划窗口、报告快照和正式复测。按[同一资格表](../07-指标与证据合同.md#search-eligibility)输出 P/V/E、V 中已搜/未搜/未知分布与未合格或条件变化原因。旧协议和历史缺策略记录保留既有判定，不重算冻结快照 | 在有获准的按需/强制官方搜索真实回执后，从正常页面补验线上样本分布与报告对比 |

[历史核验 #31](../tasks/M0-31-official-channel-verification.md)记录了 `deepseek-flash` 非联网采样，另一次请求 `on` 收到 HTTP 200 但没有搜索调用项，实际触发为未知。[站内执行 #131](../tasks/M0-131-official-run-execution.md)和[入证 #133](../tasks/M0-133-official-evidence.md)覆盖的是请求关闭的样本。公开文档提示应先核对实际服务商、转发方式、模型和工具名。仅靠历史记录不能确定这次未观察到搜索的原因。

<a id="provider-checks"></a>
## 3. 按实际端点核对搜索能力

以下是公开接口的差异，核对日期为 2026-12-14。优先复用项目的 Responses 采样端口。其他协议列作语义对照，未经适配、授权和实际回执验证都不进入可执行清单。厂商目录、模型别名和兼容协议只能帮助筛选候选。

### 与当前端口直接相关的组合

| 接口与一手文档 | 请求端如何区分 | 回执与接入决定 |
| --- | --- | --- |
| DeepSeek [Responses 支持表](https://api-docs.deepseek.com/zh-cn/guides/responses_api/)与[对话联网工具](https://api-docs.deepseek.com/zh-cn/guides/web_tools/) | 官方文档中 `deepseek-flash` 忽略通用 `web_search`，对话联网使用 `deepseek_web_search`，与 `web_search` 互斥。该扩展将 `tool_choice=required` 按自动处理。通用 `web_search` 另见 `deepseek-v4-pro` | 先核实实际端点是否透传扩展。按 `web_search_call.kind`、`action.type` 和终态区分文字搜索、搜图、读链接与页内查找。候选取 `action.sources`，原生引用取 `url_citation`。不能靠换模型沿用同一通道版本 |
| [阿里云百炼联网搜索](https://help.aliyun.com/zh/model-studio/web-search) | Responses 用 `tools` 中的 `web_search`。DashScope 和兼容 Chat Completions 有 `enable_search`，不能把其 `search_options` 原样搬到 Responses | 在支持的协议和策略下，`enable_source` 返回搜索来源，`enable_citation` 才涉及回答角标。用一份来源清单无法证明哪些条目被引用 |
| [火山方舟联网搜索](https://console.volcengine.com/ark/region%3Acn-beijing/docs/web-search) | Responses 的联网内容插件与豆包搜索 Custom 版要区分。后者须显式指定 `sources=["doubao"]` | 核对执行动作、`usage.tool_usage.web_search`、来源明细及回答注解。请求里的 `sources` 用于选择搜索服务，回答引用取自响应注解 |
| OpenAI [Web search](https://developers.openai.com/api/docs/guides/tools-web-search) 与 [Responses 参数](https://developers.openai.com/api/reference/resources/responses/methods/create) | 提供 `web_search`，自动选择允许不搜。强制时须限定为搜索工具，多个工具下单凭 `required` 无法指定是哪一个。`external_web_access=false` 只查缓存或索引 | `web_search_call` 要区分搜索、开页和页内查找。需要完整检索来源时在 `include` 申请 `web_search_call.action.sources`。原生引用仍取回答注解，展示时保留醒目、可点击的行内出处 |

**优先核对现有的 `deepseek-flash` 入口。** 先确认实际服务商、模型路由、专用工具支持及回执保留范围。若只支持按需搜索，仍可事前约定只统计已搜回答，但必须展示未触发和未知造成的覆盖缺口。若业务要求每次都强制调用，则该组合不满足要求。其他候选须独立确认范围、版本和预算。

### 其他候选与研究工具

| 一手文档 | 可复用的判断 |
| --- | --- |
| [智谱联网搜索](https://docs.bigmodel.cn/cn/guide/tools/web-search)、[百度千帆搜索产品](https://cloud.baidu.com/doc/qianfan/s/Smw4rd0ts) | 分清独立检索结果与带模型回答的工具或问答服务。分别核对生成端点和引用映射，不能用搜索排序当推荐排序 |
| Kimi [官方工具](https://platform.kimi.com/docs/guide/use-official-tools)与[搜索和抓取](https://platform.kimi.com/docs/guide/best-practices-for-web-search) | Formula 示例需应用执行函数并回传。Basic、Pro 与 Fetch 可用于研究。若评估服务端自动执行的产品，另取该端点的协议和回执 |
| [Claude Messages 搜索](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool) | 核对版本化工具、`max_uses`、服务端调用及结果块中的错误。按正文的 `web_search_result_location` 标注识别引用，不能把所有结果块都算入 |
| Gemini [GenerateContent 溯源字段](https://aistudio.google.com/docs/google-search?generate-content=true)与[Google Search 使用限制](https://aistudio.google.com/docs/terms#grounding-with-google-search) | `groundingMetadata` 中 `webSearchQueries` 仅为可见查询，`groundingChunks` 为来源，`groundingSupports` 关联片段。公开条款限制分析、存储、自动收集链接及据此抓取。缺少覆盖 GEO 用途的适用授权时，不接入监测、建库或研究抓取 |
| Perplexity [Agent API](https://docs.perplexity.ai/docs/agent-api/tools/web-search)、[Sonar 迁移说明](https://docs.perplexity.ai/docs/agent-api/migrate-from-sonar/overview)与[Search API](https://docs.perplexity.ai/docs/search/quickstart) | 新评估区分 Agent 的生成回答与独立 Search 的排序结果。旧 Sonar 请求可能被转换为 Agent 请求，不能仅按旧名称延续同一比较序列 |
| Grok [Web Search](https://docs.grok.com/developers/tools/web-search) 与 [X Search](https://docs.grok.com/developers/tools/x-search) | 网页检索与社交平台检索的搜索范围不同。冻结实际工具组合，不能以 X 检索代替网页搜索 |

<a id="receipt-design"></a>
## 4. 从请求到可复查的证据

沿用 [S-M0-04](../specs/M0.md#s-m0-04) 至 [S-M0-07](../specs/M0.md#s-m0-07) 的对象。服务端适配器处理厂商差异，运行模块负责授权和费用，证据模块负责原文与来源关系。采样、研究和回读分别校验会话、品牌与动作权限。凭据仅在服务端使用，通道维护者不能据此读取客户原文。下表列业务信息，不规定新增表或公共 API。

| 发生时点 | 留下的信息 | 如何核对 |
| --- | --- | --- |
| 通道验证与冻结 | 实际服务与产品入口、协议、模型、模式、工具名及版本、可选策略、查询和引用的可见程度、价格版本及验证时间 | 核对账户权限、部署地区、存证与展示限制。位置参数只代表目标偏好。无法透传时不暗改题目或使用代理伪装观测地区 |
| 登记与执行 | 品牌、题集及问题版本、通道版本、协议、会话、语言、地区、时窗、重复序号、槽位和尝试标识 | 保持新会话隔离，不回传上一题的检索材料。固定实际支持的生成设置，不能假设统一低温度就能复现回答 |
| 接收回执 | 响应定位、回执模型或缺失原因、请求终态、每次可见动作的标识、类型、状态、查询词及可见来源、用量和耗时 | 逐项校验，同一动作的多条流事件只算一次。一次动作可含多条查询。无权保留或未返回的字段注明原因，不保存隐藏推理和凭据 |
| 锁定回答 | 采纳的尝试、原问题和回答、指纹、时间、实际条件、搜索证据定位与引用完整性 | 按输出顺序还原最终回答，排除工具材料和推理块。原文、费用是否可结算、搜索是否发生、引用是否完整各自判定 |
| 关联出处并复核 | 来源类别、原始 URL、规范化页面键、标题、原生编号、文本片段与位置、归属和支持性 | 校验引用与文本段、来源索引和字符单位的对应关系。位置不可靠时保留可验证链接并标明定位缺失。保留多处锚点，按来源类别与页面去重 |

**从 Responses 回执提取三类证据。** 项目兼容的 `geo_sampling.*` 是扩展字段，须验证提供方及语义。字段冲突时记录矛盾并待核查。

1. 逐项查看 `output[]` 中的 `web_search_call`。文字网页搜索要求 `action.type=search`、状态为 `completed`、无相应工具错误，且来源与访问模式符合协议。按[触发判定](../04-产品功能规格-SPEC.md#search-evidence)将回执的 `triggered / not_triggered / unknown` 映射为 `true / false / unknown`。
2. 从动作的 `queries` 和 `sources` 读取可见检索词与候选，保留动作关联。已验证的 `geo_sampling.search_results` 也只提供候选。缺失查询不能用原题代填，缺失候选不能推断零结果。
3. 对照每段 `message.content[]` 里 `output_text` 的 `annotations[]`，按 `url_citation` 或已验证的等价原生字段定位引用。若官网只在候选里，回答只标注了行业媒体，原生引用只记该媒体。品牌是否被推荐还要看回答的原话。

**引用完整性只检查原生集合。** 只有通道能完整观察且本次各段齐全时，空数组才支持“未引用”。可见一部分、字段缺失、接口不支持分别记 `partial`、`missing`、`unsupported`。解析失败或存储截断导致链接丢失时降级，不能用候选填满。引用集合不完整仍可保留可核实的阳性链接，计数按[指标合同 §2–3](../07-指标与证据合同.md)处理。

**页面研究只新增核查证据。** 独立 Search 根据查询返回候选，Fetch 读取选定 URL。保留查询来源、时间、顺序、原链接和摘要或正文的区别。只在[允许的公开读取范围](web-and-service-boundaries.md#external-adapters)复核跳转和落地页，保留业务参数，不凭根域名或一次跳转判断品牌归属。网页与模型回答均按不可信文本处理。需要复用研究材料时，按授权、品牌、用途与有效期隔离，不能跨租户复用私有查询或把缓存当新采样。

## 5. 费用控制与验证顺序

一题一次回答可触发多次工具调用，一次调用可能拆为多个查询。**槽位数、请求数、可见查询数、计费单位数和引用数分别记录。** 例如 [OpenAI 价格说明](https://developers.openai.com/api/docs/pricing)区分调用费和搜索内容 token，[DeepSeek 计费说明](https://api-docs.deepseek.com/zh-cn/guides/search/)区分服务端工具与直接调用 Search、Fetch，[Google 计量说明](https://aistudio.google.com/docs/google-search#counting-billed-search-queries)指出返回的查询可能少于计费查询。不能用链接数反推费用。

1. **先核对单个组合。** 明确费率版本、币种、单次请求的调用限制、检索内容和输入输出上限。按供应商账单项求和，已包含在输入或套餐中的部分不重复加价。模型输出上限不能单独约束工具费。例如 [Responses 的 `max_tool_calls`](https://developers.openai.com/api/reference/resources/responses/methods/create) 限制所有内置工具的总调用次数，未必限制计费查询数。缺可信总上界时阻止自动执行。
2. **再验证一次完整链路。** 仅在获准范围内，按所选原生搜索策略取证。若入口支持关闭搜索，可用同一冻结原题另做不请求搜索的对照。通过正常入口核对预览、预留、实际动作、原文、来源、指标和账单。受理状态或费用不明时保留上界并进入 `reconciliation_required`。依[运行规格](../specs/M0.md#s-m0-05)处理重试。供应商成本、客户额度、独立研究与分析费用分列。
3. **按证据扩展。** 先让一个已授权的官方组合满足[验收判例](../08-验收场景与样例.md#web-search-checks)，消费者入口单独走人工存证。需要研究更多来源时再评估独立搜索与抓取。沿用现有槽位、尝试、预算与恢复机制，按实测吞吐和限流决定是否调整调度。厂商数量、固定套餐价、跨租户缓存和新增队列均不作为本次前置。
