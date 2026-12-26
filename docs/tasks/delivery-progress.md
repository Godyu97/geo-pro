# 需求交付进度

**2026-12-26 [#344 大陆官方原生搜索适配器与工具回执](https://github.com/Godyu97/geo-pro/issues/344)。** 已核对 DeepSeek（`api-docs.deepseek.com`）、火山方舟豆包搜索（`console.volcengine.com`）与阿里云百炼 Responses（`help.aliyun.com`）公开文档（核对日期 2026-12-26）。`nativeSearchSchema` 新增可选 `sources` 参数并禁止 `deepseek_web_search` 开启 `forced`/`includeSources`/`sources`；`official-sampling-http.ts` 按冻结配置透传 `tools[].sources` 且不发送非 Responses 字段；`official-sampling.ts` 按 `web_search_call.kind` 识别文字网页搜索并排除搜图、开页与页内查找，接入 `usage.server_tool_use`、`usage.tool_usage_details`、`usage.x_tools.web_search.count` 与顶层 `tool_usage.web_search.num_requests`（不重复计费，冲突或无总量的额外工具调用进入待核对，`x_tools` 不单独判定 `triggered`）；`search-eligibility.ts` 将 `searchToolSources` 纳入条件差异比较。维护台 `/dashboard/maintenance/capabilities` 增加 `sources` 输入、`deepseek_web_search` 仅自主策略说明与只读展示。

本地回环契约测试 `tests/monitoring/provider-search-adapters.test.mjs`（6 项）及 `pnpm test:monitoring`（63 项）、`tests/evidence/search-eligibility.test.mjs`（4 项）、`pnpm lint`（0 错误、2 条既有告警）、`pnpm typecheck`、`pnpm check:i18n`（5639 键）、`pnpm check:feature-map`（75/75 页）、`python docs/tools/validate_docs.py` 与 `pnpm build` 均通过。SQLite3/PostgreSQL 隔离生产服务实测：维护员登记方舟 `sources=["doubao"]` 与 DeepSeek 仅自主组合并刷新回读，品牌负责人选择 DeepSeek 强制搜索被页面与 `POST /api/monitoring/runs` 双重拦截（HTTP 409 `FORCE_UNSUPPORTED`，外部请求与扣费均为 0），换参生成新版本不影响旧运行与快照口径。持久化开发库回环实例只读走查 `zh-CN`/`en` 375/768/1440px 对比度、无横向溢出、键盘 Tab 与非维护身份 HTTP 403 拒绝。`tests/capabilities/dao.test.mjs` 与 `scripts/verify-capabilities.mjs` 存在既有未变更失败，`pnpm test:live` 受既有交接协议地址与 `.env.local` 不一致影响。本单仅交付软件适配，未向真实厂商发请求或提升候选通道为已验证；真实通道实测、原生引用样本与账单对账由 #333 跟踪。

**2026-12-26 [四期滚动规划](phase-4.md#next-queue)。** 在 `main@2f357e8` 核对首批 15 项，其中 14 项已关闭、#340 待真实原生引用。复用 #344，新建 #380–#386，未关闭或重开旧单。GitHub 开放 58 张，其中 Ready 6 张、Backlog 36 张、Blocked 16 张。

已回读全部开放工单。四期仍开放的 43 项共列 59 条直接依赖，41 条前置已完成，其余 18 条已在 GitHub 的 15 张工单登记并回读，无环。按派发脚本排序为 #344 → #380 → #381 → #382 → #383 → #384，六项直接前置均已完成。`python3 scripts/run-issue-loop.py --dry-run --skip-preflight` 首项从补货变为开发 #344。`python docs/tools/validate_docs.py` 和 `git diff --check` 通过。仅调整规划与工单，未启动开发循环、外部采样或业务验收。

**2026-12-26 [#340 自有公开页与账号台账](https://github.com/Godyu97/geo-pro/issues/340) 待补真实原生引用验收。** 在开发 PostgreSQL 的品牌详情，负责人用档案已有项目页登记归属，刷新回读后由获准成员撤销。实体版本及 1 份报告快照的 JSON、HTML 字节保持不变。共享平台根域名登记返回 400，只读成员与跨组管理员可读、写入返回 403，组外账号读写返回 404。Chrome 验证中英文 375、768、1440px 布局和键盘操作。开发交接地址与代理协议不一致，使用同一开发实例的回环地址，工作区回读 28 项通过。

双方言迁移、重复升级、新表与全量 DDL 对照、隔离开发数据副本的台账读写与清除通过。生效台账按品牌一次读取，SQLite 使用品牌状态索引，PostgreSQL 使用生效目标唯一索引。全库结构对照仍报 `capability_version`、`monitoring_run`、`sampling_protocol` 的既有差异，已在 `e365af5` 复现。登记品牌的 6 条回答仅含 14 条搜索候选，均未给出归属建议。待取得真实知乎机构号及同平台多账号的原生引用后，补验一键确认、其他账号保持未知及概览与逐题 Jo 重算。

**2026-12-25 四期排期同步。** 基于 `main@3825caf` 核对 22 张开放工单，复用 7 张，新建 #334–#376 共 43 张，另保留 15 张待验收工单，无过期单需归档。已从 GitHub 回读[50 项开发顺序](phase-4.md#issue-order)的标题、正文、标签及 39 条直接依赖。派发脚本试运行首项为 #329，首批 15 项排序与计划一致，后续 35 项保留在 Backlog。本次只核对规划与队列，未执行功能开发或业务验收。

**2026-12-11 常规可用性推进。** 核对主线与全部开放 Issue 后，8 项进入继续验收，#295–#299 按实际软件范围结单。新账号完成建档、事实与题集、模板稿审核、私有 S3 正式包、本人数据下载和品牌冻结恢复。计划登记在开发 PostgreSQL 实际回读。#190 已记录供应商费用待核对及获准公网页面两项前置。[对齐诊断、门禁与续验记录](workspace-readiness.md)

**2026-11-26 二期评审后。** 当前需求、13 个模块的首版成果、工单顺序和验收方式见[二期计划](phase-2.md)。#188 已交付个人/团队 group 与品牌动作授权基线，#189 已打通普通用户从首页注册/登录建档、保存事实、确认题集并进入监测范围与费用预览的路径（移除开发环境邮箱白名单、试点凭证与预览额度阻塞）；#190 将继续串联其余模块。以下软件与验证记录保留当时的日期和口径。

2026-12-10，官方原生引用支持从证据详情定位正文片段并返回对应引用。SQLite3 和 PostgreSQL 隔离回环核对两段中文及 emoji、原文、指纹和 URL 去重，Chrome 在中英文验证实际选区、键盘返回、旧回执回退及权限拒绝。持久成员从回答列表打开既有官方证据 `e580048726`（脱敏定位），双语刷新后原文与指纹一致，原生引用为空，只读和组外会话的详情 API 均返回 404。登记开发品牌的 6 条官方回答均无原生引用，待可访问的真实原生引用记录补验后结单。见 [#265 官方引用定位](https://github.com/Godyu97/geo-pro/issues/265)。

2026-12-10，交付签收已按实际出包结果限制关联。开发环境中，持久成员从账户设置选择正式批次 `7e9282c7…`，登记待签收 `7b0f8590…` 并刷新打开原包。审阅批次 `b937f5fc…` 从候选移除，直接提交返回 404 且无新增记录。见 [#259 正式交付包关联](M2-259-formal-delivery-packages.md)。

2026-11-24。按源码入口、迁移、既有验证记录和 GitHub Issue 核对。阶段勾选以 [M0](M0.md)、[M1](M1.md)、[M2](M2.md) 为准。M0 的 T-M0-07 和 T-M0-08 已勾选，各阶段真实门禁均待核验。

2026-11-25 补齐行业题包、探索观察、审批策略、团队访问和维护能力的页首操作或读取恢复。全站路由清单及双语浏览器证据见 [#135 视觉验收](M0-135-site-visual-acceptance.md)。

2026-11-26，经营助理已交付结算后保存并回读复盘的入口，双方言迁移和中英文隔离走查证据见 [#169 周计划复盘](M2-169-weekly-plan-review.md)。

## 二期规划核对（2026-11-26）

GitHub 已更新 #177–#187、新建 #188–#191。回读工单正文和标签后，15 项开放，8 项可开工、3 项等待 #188、4 项后置。循环 dry-run 首项为 #188。13 个模块的实测进度由 [#190](https://github.com/Godyu97/geo-pro/issues/190) 跟踪。

[#190 开发工作台走查](phase-2-190-walkthrough.md)记录已有真实运行到内容草稿的回读、自助建档后的内容交付、本人导出、私有原件及品牌恢复。持久品牌 `674a4755` 已完成一轮官方采样（实际费用 CNY 0.03），并把 3 条原文保存为证据；其中证据 `a9bc8b10` 已生成任务 `39ffad8c`、已确认 Brief `cb7c7b49` 和待审模板稿 `31751381`。公开核验和同口径报告仍待续验。

2026-11-27，开发工作台已实测从私有原件片段创建待确认事实，刷新后回读原文和已有页码，负责人确认后可在内容 Brief 中选择。隔离双库回读正式包，核对原件和私有原文留在工作台。见 [#180 验收记录](phase-2-180-source-fact.md)。同日交付 [#183 快照白标分享](M2-183-snapshot-shares.md)：`/dashboard/reports/shares` 从真实报告快照创建分享并沿用品牌授权，开发库生成快照并实测只读查看者预览、越权拒绝与撤销后原入口失效。同日交付 [#185 消费者回答入证](M2-185-assisted-capture-evidence.md) 软件闭环：采集助手支持从冻结题集选题、核对回答/引用/定位并确认写入 `consumer_ui` 证据，再下钻至回答列表与原文详情（含 `member`/`read_only`/`outsider` 隔离实测）；因开发库尚无已验证 `consumer_ui` 通道，真实消费者入口采样回读待通道核验后补测。同日交付 [#193 优化任务与行动草案品牌授权](M1-193-optimization-authorization.md)：将优化任务、页面检查与行动草案统一接入品牌授权，开发库实测 `member` 从证据生成/合并任务、更新状态并跳转 Brief 入口，`read_only` 隐藏并拒绝写入，`outsider` 返回 404。同日交付 [#194 采样计划与质量提醒品牌授权](M1-194-sampling-alert-authorization.md)：为 `/dashboard/monitoring/plans` 与 `/dashboard/monitoring/alerts` 接入品牌授权与 `brandId` 上下文，开发库实测 `member` 读写计划、生成冻结题集人工题单并确认提醒，`read_only` 只读并拒绝写入，`outsider` 不可访问。

本轮 `pnpm env:check` 15 项通过，开发 PostgreSQL、Redis 和私有 S3 探针通过。文档检查、loop 35 项回归、提示词生成检查、typecheck 和 build 通过；lint 为 0 错误、2 条既有测试告警。此次核对覆盖规划、队列及开发环境，新的权限模型与业务闭环待实施验收。

2026-11-27，获准组内成员已从报告总览打开同一品牌的观察计划和干预批次，保存并刷新回读一个待核验批次。开发环境核对只读访问、写入拒绝和组外 404。见 [#196 正式观察与干预批次授权](M1-196-formal-retest-authorization.md)。

2026-11-27，获准组内成员从品牌详情打开抽样复核和纠错工作区，使用已保存的官方回答追加并回读一条复核。只读成员可回读看板，写入返回 403，组外成员访问页面和接口返回 404。见 [#198 实体复核和纠错授权](M1-198-entity-accuracy-authorization.md)。

2026-11-27，内容日历已按品牌授权开放读取、到期扫描与渠道状态保存。开发环境已走查两个入口及角色边界，扫描返回 0 条到期事实。获准品牌尚无发布记录，真实开放任务回读待补验。见 [#199 内容日历与维护任务授权](M1-199-content-calendar-authorization.md)。

2026-11-27，经营助理周计划、逐项确认/结算/复盘与策略模板已按品牌授权接入（支持 `brandId` 上下文与所属组默认品牌）。开发环境已实测 `member` 回读已批准事实并保存单次观察模板，只读与管理员隐藏写入并拒绝写接口（403），`outsider` 带 `brandId` 访问页面和接口返回 404。见 [#200 经营助理与策略模板授权](M2-200-assistant-authorization.md)。

2026-11-29，数据连接、同步授权、跨源事件和爬虫访问已接入品牌授权。组内获准成员从连接页配置同名授权，同步脱敏事件后在跨源事件及线索台账回读同一来源。开发环境复核只读写入返回 403、组外访问返回 404。见 [#201 数据连接与同步授权](M2-201-data-connection-authorization.md)。

2026-11-29，商业交付签收 `/dashboard/commercial/deliveries` 已接入组内品牌授权，支持登记时可选关联同品牌报告快照或已导出交付包并跳转详情。开发环境已实测 `member` 登记并跳转关联详情、`owner` 回读并完成签收、`readonly` 只读且写入返回 403、`outsider` 返回 404。见 [#202 组内品牌交付签收](M2-202-delivery-authorization.md)。

2026-11-29，门店服务范围、本地观察与图文/口播核对已接入组内品牌授权并从 `/dashboard/brands/[id]` 透传 `brandId` 上下文。开发环境已实测 `member` 从品牌详情进入三个页面分别保存并回读、`read_only` 与 `admin` 只读查看且写入返回 403、`outsider` 带 `brandId` 页面与接口返回 404。见 [#203 门店、本地观察与图文核对品牌授权](M2-203-local-presence-authorization.md)。

2026-12-02，门店登记页已接通门店专属简报。开发环境已实测从门店创建并重开简报，回读所属门店与范围，并确认另一门店的服务范围会触发修正提示且不会写入。见 [#187 门店专属简报](M2-187-store-briefs.md)。

2026-12-02，稿件版本可关联同品牌的图文或口播核对。失败记录阻止正式出包并指向事实版本。开发环境使用持久化账号实测失败阻断、旧预检确认被拒、替换图片并重新核对后正式出包及私有 S3 下载。见 [#186 图文与口播核对联动正式出包](M2-186-media-review-export.md)。

2026-11-29，监测范围预览与运行登记、运行详情回读与控制（执行、暂停、继续、取消、重算分析、费用对账）以及配额用量明细已接入品牌授权与 `brandId` 上下文。开发环境已实测 `member` 在品牌 `674a4755` 完成范围预览、打开已有运行 `7f74ee06` 回读冻结合同与已入证槽位并查看配额用量；`read_only` 仅可读且写接口返回 403，`outsider` 不可访问。见 [#204 监测运行预览、控制与配额用量品牌授权](M1-204-monitoring-authorization.md)。

2026-11-30，官方回执入证、消费者人工存证与草稿补全、参考链接追加、人工分析修订及 AI 判定草案已接入品牌写授权，写入保持品牌原 `ownerId` 归属并按原归属失效概览缓存。开发环境已实测 `member` 打开运行 `7f74ee06` 与证据 `26e0063d` 验证幂等入证、追加分析修订并刷新回读以及 AI 草案生成/放弃；`read_only` 不可读取原文详情且写接口返回 403，`outsider` 返回 404。见 [#205 回答入证、判定修订与 AI 判定草案品牌授权](M1-205-evidence-authorization.md)。

2026-11-30，复测页面 `/dashboard/reports` 的同品牌发布选项读取、同口径复测对比、D+7 提醒登记、报告快照生成与前版修订及下轮决策读写已接入品牌授权，写入保持品牌原 `ownerId` 归属并在 `report_decision.decided_by` 记录实际操作人。开发环境已实测 `member` 在品牌 `674a4755` 回读发布选项与既有快照、校验提醒/缺后窗对比并保存回读下轮决策；`read_only` 隐藏写表单与下载链接、写接口返回 `403` 且快照下载拒绝，`outsider` 返回 `404`。见 [#206 复测对比、报告快照与下轮决策品牌授权](M1-206-reports-authorization.md)。

2026-12-02，经营闭环复测使用同品牌发布记录的核验生效时间，按表单时区校验前窗结束与后窗开始。持久 `member` 从品牌 `674a4755` 的人工核验发布 `a3430050` 打开报告；发布于上海时间 12 月 2 日 02:10:33.999 生效，11 月 26 日、27 日各有 3 条既有官方回答。提交这两个单日窗口时收到后窗早于生效点的提示，刷新并回读确认没有新增复测。双方言隔离回归另验证前窗过晚、边界相等及直接请求使用已保存生效点。本轮只使用已有样本。见 [#258 复测窗口校验](https://github.com/Godyu97/geo-pro/issues/258)。

2026-11-30，图片素材台账 `/dashboard/content/assets` 与内容模板 `/dashboard/content/templates` 的读写与导出门禁校验已接入品牌授权与 `workspaceBrand` 上下文，写入保持品牌原 `ownerId` 归属以衔接交付包换图闭环，并补齐 `GET /api/content/assets` 列表读取端点。开发环境已实测 `member` 从 `/dashboard/content?brandId=674a4755` 进入两页分别登记图片素材、关联草稿版本并克隆系统只读模板后刷新回读，以及 `owner` 共享回读；`read_only` 隐藏所有写控件且写接口返回 `403`，`outsider` 返回 `404`。见 [#207 图片素材台账与内容模板品牌授权](M1-207-asset-reuse-authorization.md)。

2026-11-30，获准组内运营成员已从内容工作台上传同品牌私有资料原件，重开导入历史下载并核对上传字节和指纹。只读与组外账号的上传和原件字节请求均被拒绝，负责人撤销后旧地址的再次下载失败且历史可回读。见 [#208 同品牌资料原件授权](M1-208-source-originals-authorization.md)。

2026-11-30，获准组内运营成员已从开发品牌 `674a4755` 的监测准备区保存并冻结协议 `b3015708` v1，刷新协议页和返回品牌详情均回读四项采样条件。只读账号可查看冻结版本，组外账号无法访问。见 [#209 组内品牌采样协议](M1-209-sampling-protocol-authorization.md)。

2026-11-30，渠道画像 `/dashboard/content/channel-profiles` 已接入 `workspaceBrand` 与品牌动作授权，写入保持品牌原 `ownerId` 归属并在事务加锁后重验权限。开发环境已实测 `member` 从 `/dashboard/content?brandId=674a4755` 进入发布 `issue210_1796046434400` v1/v2 后刷新回读并由 `owner` 共享回读；`read_only` 仅可查看且拒绝发布（`FORBIDDEN`），`outsider` 返回无权提示且重放发布返回 `NOT_FOUND`。见 [#210 渠道画像品牌授权](M1-210-channel-profiles-authorization.md)。

2026-11-30，双人审核策略 `/dashboard/settings/approval-policy` 及 `/api/settings/approval-policy` 已接入组内品牌授权与 `?brandId=...` 上下文，并在 `/dashboard/settings/team` 增加同组品牌入口。同品牌有效 `owner`（含组内提升负责人）可从同组有效成员中选择并保存职责，拒绝授予非本品牌同组有效成员；`member` 与 `read_only` 可只读查看策略及职责并拒绝写请求（`403`），`outsider` 不可访问或写入（`404`）。开发环境已用持久账号完成操作、刷新回读与权限边界实测。见 [#211 双人审核策略授权](M1-211-approval-policy-authorization.md)。

2026-11-30，探索观察（`/dashboard/monitoring/explorations`、`/api/monitoring/explorations`）与演示空间（`/dashboard/monitoring/demo`、`/api/monitoring/demo-observations`、`/api/monitoring/demo`）已接入 `authorizeBrandActor` / `workspaceBrand` 与事务加锁重验，并将浏览器操作号替换为非安全 HTTP 兼容的 `createOperationId()`。开发环境已实测持久 `member` 从 `/dashboard/monitoring/overview?brandId=674a4755` 分别进入探索观察与演示空间保存记录并由 `owner` 回读，写入保持品牌原 `ownerId` 归属且不写自然样本或报告；`read_only` 仅可查看并拒绝写入（`403`），`outsider` 返回 `404`。见 [#212 探索观察与演示空间授权](M1-212-observation-authorization.md)。

2026-11-30，品牌事实（`/dashboard/brands/[id]/facts`）、监测问题（`/dashboard/brands/[id]/questions`）、证据概览（`/dashboard/monitoring/overview?brandId=...`）、运行详情（`/dashboard/monitoring/runs/[runId]`）、采集助手（`/dashboard/monitoring/capture?brandId=...`）与复测报告（`/dashboard/reports?brandId=...`）相邻入口已补齐 `?brandId=...` 透传，并在 `/dashboard/reports/shares` 接入 `brandId` 校验与 `loadShareWorkspaceForBrand` 单品牌授权解析。开发环境已用持久多品牌账号 `member` 实测选中非默认品牌点击全部相邻入口均保持同一 `brandId` 与品牌名称，`readonly` 仅可查看白标分享，`outsider` 及非法/无权 `brandId` 均拒绝访问且不泄露其他品牌数据。见 [#214 brandId 上下文透传修复](M1-214-brandid-context-propagation.md)。

2026-12-01，商业报价订单 `/dashboard/commercial/orders` 与套餐权益 `/dashboard/commercial/entitlements`（及 `/api/commercial/orders`、`/api/commercial/entitlements`）已接入组内品牌授权与 `?brandId=...` 上下文，写入保持品牌原 `ownerId` 归属。开发环境已实测持久 `member` 从 `/dashboard/settings` 进入并带 `?brandId=674a4755` 分别登记报价订单、套餐权益 v1/v2 与用量并由 `owner` 回读，`readonly` 仅可查看并隐藏/拒绝写入（`403`），`outsider` 不可访问或读写（`404`）。见 [#213 组内品牌报价订单与套餐权益](M2-213-commercial-orders-entitlements-authorization.md)。

2026-12-01，组内通过团队授权提升为 `owner` 的品牌负责人（非品牌原始创建者）已接入 `/dashboard/brands` 归档/冻结列表、`/dashboard/brands/[id]`、`/dashboard/brands/[id]/delete`、`/dashboard/brands/[id]/recovery` 与 `/api/brands`（`executeBrandCommand`、`readDeletionPreview`、`readDeletionRecovery`），在事务行锁后重验权限并保持原 `owner_id` 归属。开发环境已实测提升后的 `owner` 完成编辑回读、归档与恢复、删除影响预览与冻结并在重新登录后从 `/recovery` 恢复重开，`member`、`read_only` 与 `outsider` 均被拒绝执行管理写操作（`404`）。见 [#215 组内提升负责人品牌管理](M1-215-group-owner-brand-management.md)。

2026-12-01，内容列表（`/dashboard/content`）、Brief 详情（`/dashboard/content/briefs/[briefId]`）与批次详情（`/dashboard/content/batches/[batchId]`）已按品牌权限区分 `read_only` 与读写角色，并在 Brief/批次返回内容列表链接补齐 `?brandId=...` 透传。开发环境已实测持久 `readonly` 账号在中英文 `375px` / `1440px` 视口仅查看内容与状态且无写表单/控制按钮，写接口拒绝（`404`）；持久多品牌 `member` 从非默认品牌打开 Brief 与批次并返回列表均保留同一 `brandId`；`outsider` 隔离拒绝（`404`）。见 [#216 内容列表、Brief 与批次只读门禁与上下文透传](M1-216-content-readonly-brandid.md)。

2026-12-01，监测登记 `/dashboard/monitoring/new` 的返回监测与采样协议链接、连接器事件与爬虫访问的返回报告链接及白标受控预览 `/dashboard/reports/shares/[id]` 的返回链接已透传同品牌 `?brandId=...`；`/dashboard/brands/questions` 校验并消费 `?brandId=...`，非法、重复或无权品牌在流式输出前返回 HTTP `404`。开发环境已实测持久多品牌 `member` 从非默认品牌逐一点击返回链接均保留同一 `brandId`，`outsider` 带品牌 A、非法或重复 `brandId` 访问问题集入口返回 `404`。见 [#217 监测登记与业务反馈 brandId 透传](M1-217-monitoring-feedback-brandid.md)。

2026-12-01，账户设置的试点额度按工作区品牌读授权展示，往返用量明细保留同一 `brandId`。开发环境已实测无自建品牌的 `read_only` 账号回读两个授权品牌的采样和生成额度，`member` 可读取指定授权品牌，`outsider` 无法读取组外额度。见 [#218 账户设置的组内品牌额度](M1-218-settings-brand-quotas.md)。

2026-12-01，`draftContentFromBrief`（`POST /api/content` `action: "draft-from-facts"`）已接入 `authorizeBrandActor` 品牌写授权与事务重验，写入保持原负责人 `ownerId` 归属、事实绑定（`withEligibleFacts`）与 `operationId` 幂等重放，并将浏览器端 `FactDraftButton` 操作号切换为 `createOperationId()`。开发环境已实测持久 `member` 从 `/dashboard/content?brandId=674a4755` 打开已确认 Brief `cb7c7b49` 生成待审草稿并由 `owner` 共享回读，`read_only` 页面不展示生成按钮且写接口返回 `403`，`outsider` 返回 `404`。见 [#220 组内成员按品牌写权限生成事实绑定内容草稿](M1-220-member-fact-drafts.md)。

2026-12-01，补齐品牌就绪面板（`BrandMonitoringReadiness`）跳转 `/dashboard/settings?brandId=...`、商业交付签收 `/dashboard/commercial/deliveries` 单品牌 `brandId` 过滤/表单预选/404 门禁，以及 `/dashboard/settings` 校验可选 `brandId` 读权限后向商业、审批策略、数据连接、同步授权、通知端点与白标分享子页双向透传 `?brandId=...`，并在布局预检中对非法、重复或无权 `brandId` 返回真实 HTTP `404`。开发环境已实测持久多品牌 `member` 从非默认品牌就绪面板往返全部 7 个子页保持同一 `brandId` 与品牌名称，`readonly` 仅只读查看，`outsider` 在设置页不获透传且直达子页返回 `404`。见 [#221 商业交付签收 brandId 过滤与设置页跨页上下文透传](M2-221-delivery-settings-brandid.md)。

2026-12-01，修复采集助手 `CapturePanel` 在当前品牌尚无冻结题集提示处跳转到 `/dashboard/brands/questions` 缺少 `?brandId=...` 的上下文丢失断点，沿用 `/dashboard/brands/questions` 既有 `brandId` 校验与 `404` 隔离规则。开发环境已实测持久多品牌 `member` 打开无冻结题集的非默认品牌 `/dashboard/monitoring/capture?brandId=...`（`zh-CN` / `en` 及 `375px` / `1440px` 视口）并点击「先冻结监测问题」/「Freeze monitoring questions」后直达 `/dashboard/brands/[id]/questions` 且不回落默认品牌，同时复核 `read_only` 只读与 `outsider` `404` 边界。见 [#222 修复采集助手缺冻结题集跳转监测问题时的 brandId 上下文丢失](M2-222-capture-questions-brandid.md)。

2026-12-01，将品牌事实工作台 `src/features/brand-facts/workspace.tsx`（`useDraftId`）与监测问题工作台 `src/features/prompts/workspace.tsx`（`emptyCluster`、`loadProfessional`、`addQuestion`、粘贴行与 `freeze` 提交）中直接调用 `crypto.randomUUID()` 的浏览器端 UUID 生成替换为 `createOperationId()`（`src/lib/operation-id.ts`），并在 `tests/e2e/brand-facts.spec.ts` 与 `tests/e2e/brand-questions.spec.ts` 补齐禁用 `crypto.randomUUID` 的非安全上下文回归。开发环境已在 `http://fedora.local:3000` 实测持久普通用户完成材料粘贴、事实确认、加题与题集冻结及刷新回读，并复核 `read_only` 只读拒绝（HTTP 409 `readOnly`）与 `outsider` 隔离（HTTP 404）。见 [#223 修复品牌事实粘贴与监测题集冻结在开发地址下的操作号生成](M0-223-facts-questions-operation-id.md)。

2026-12-01，将通道能力台账编辑器 `src/features/capabilities/editor.tsx`（`CapabilityEditor`）提交通道登记/核验表单时直接调用的 `crypto.randomUUID()` 替换为 `createOperationId()`（`src/lib/operation-id.ts`），并在 `scripts/verify-capabilities.mjs` 补充禁用 `crypto.randomUUID` 的候选通道提交与回读回归。开发环境已在 `http://fedora.local:3000` 实测持久 `admin` 账号（`dev-admin@geopro.test`）提交候选通道（`candidate`）成功并刷新回读，普通 `user`（`dev-owner@geopro.test`）访问页面被拒绝且写接口返回 HTTP 403（`FORBIDDEN`），已有通道记录保持不变。见 [#225 修复通道能力台账登记表单在开发地址下的操作号生成](M0-225-capabilities-operation-id.md)。

2026-12-01，补齐监测概览空态「启动监测」（`readEvidenceOverview` 的 `start_monitoring`）与运行确认页「通道与额度设置」入口的 `?brandId=...` 透传，并将概览缓存规则版本升至 `s-m0-07-v5`；沿用既有 `workspaceBrand` / `authorizeBrandActor` 校验。开发环境已实测多品牌 `reviewer` / `member` 从无回答的品牌 B 概览进入监测确认再进入账户设置均保持同一品牌，`outsider` 带无权或非法 `brandId` 不泄露品牌信息。见 [#227 监测概览空态与运行确认设置入口品牌上下文](M1-227-overview-run-brandid.md)。

2026-12-01，工作台侧栏的「内容草稿」和「复测与报告」从当前 URL 传递唯一有效的 `brandId`，目标页沿用服务端品牌授权。开发 Chrome 使用持久 `member` 账号，从非默认品牌 `674a4755` 的详情进入监测概览，在中英文及 375/768/1440 像素视口点击侧栏、刷新并回读已有 Brief `cb7c7b49`，报告的监测登记链接也指向 `674a4755`。持久 `outsider` 沿同一侧栏路径访问时，两页均给出资源不可用提示且未展示品牌数据。此走查只读取已有内容和报告，未发起采样或产生费用。持续监测、公开核验和同口径复测继续按二期走查记录验收。见 [#229 工作台侧栏品牌上下文](https://github.com/Godyu97/geo-pro/issues/229)。

2026-12-01，修复从 `/dashboard/brands/[id]/questions` 打开已冻结题集后点击「确认监测运行」进入 `/dashboard/monitoring/new` 时未保留选定冻结版本的问题：`PromptSetsPage` 在选中冻结版本时透传 `&promptSetId=...`，`readRegistration` 与 `RegistrationForm` 仅在同一品牌下匹配该冻结版本时预选该版本，无法在当前品牌核对的显式版本（含跨品牌、空值或非法值）提示重新选择且禁止用另一版提交范围预览。开发 Chrome 使用持久 `member` 从品牌 `674a4755` 打开第 1 版 `b9a70394` 并经「确认监测运行」进入登记页，刷新后无需重新选题直接范围预览返回 HTTP 200（第 1 版、3 题）；同时验证跨品牌/非法 `promptSetId` 阻断、手动重选恢复、`outsider` 隔离与英文告警文案（验收止于预览，未登记运行或发起采样）。见 [#231 从已选冻结题集进入监测确认时保留同一版本](https://github.com/Godyu97/geo-pro/issues/231)。

2026-12-01，将 `/dashboard/content?brandId=...`「小批次生成」区域的确认 Brief 选择从预填最多 5 个 UUID 文本框改为按标题展示并勾选的 `BatchBriefPicker`（默认仅选中第 1 份，主动加选上限 5 份），并在 `generateBatchAction` 取消静默截断、补齐 0 份/超限/命令错误重定向提示，沿用现有写权限、已确认事实与额度校验。开发 Chrome 使用持久 `member` 打开品牌 `674a4755` 的内容列表，取消默认选中后仅按标题勾选 `cb7c7b49`（「如何确认品牌引用是否来自公开网页」）并生成模板稿，刷新批次详情 `0528e9d1` 回读恰好 1 个成功单元并打开关联待审稿件 `5ab62b87`（`draft`），同时核对 `read_only` 隐藏表单与中英文 375/768/1440 视口无溢出。见 [#232 从内容列表按标题选择一份 Brief 生成待审稿](https://github.com/Godyu97/geo-pro/issues/232)。

2026-12-01，将工作台侧栏 `AppSidebar` 的品牌上下文解析抽离为 `resolveSidebarBrandId` / `sidebarEntryHref`（`src/components/layout/sidebar-brand.ts`），同时识别当前 URL 的 `?brandId=…`（仅单个合法 UUID）及 `/dashboard/brands/[id]`（含 `/facts`、`/questions` 等品牌路径页）中的有效品牌 ID，并将其透传至侧栏全部 9 个接收品牌上下文的入口（`monitoring`、`prompts`、`citations`、`competitors`、`optimization`、`content`、`reports`、`assistant`、`settings`），同时保持 `overview`、`brands` 与 `maintenance` 不附带 `brandId`。开发环境 Chrome 使用持久多品牌 `member` 账号（`dev-member@geopro.test`）在中英文下打开非默认品牌 `674a4755`（`GeoPro 智搜监测`）详情页及 `/facts` 页，依次点击全部 9 个侧栏入口均保持该品牌而不回落默认品牌 `16234aa9`；持久 `outsider`（`dev-outsider@geopro.test`）带非法或无权 `brandId` 访问时，非法 ID 不被侧栏透传且无权请求在各目标页被拒绝且不泄露品牌名称。见 [#233 工作台侧栏全部分品牌模块及品牌详情内页保留当前品牌](https://github.com/Godyu97/geo-pro/issues/233)。

2026-12-01，在 `ContentPublicationPage`（`src/features/content/publication-page.tsx`）成功读取发布记录后，为「返回内容列表」链接补齐 `?brandId=${encodeURIComponent(publication.brandId)}`（与 `brief-page.tsx`、`batch-page.tsx`、`version-page.tsx` 与 `calendar-page.tsx` 一致），并在 `tests/layout/workspace-landmark.test.mjs` 与 `tests/e2e/content-publication.spec.ts` 补齐断言。开发环境 Chrome 使用持久多品牌 `reviewer`（`dev-reviewer@geopro.test`，默认品牌为 `999e0ccf`）在中英文下从非默认双人复核品牌 `16234aa9` 的版本 `94d5e420` 进入发布记录 `f6d54080` 并点击「返回内容列表」/「Back to content」，跳转到 `/dashboard/content?brandId=16234aa9-4a5b-4c8e-9887-d1c9b5f854ae` 并回读同一品牌列表而不回落默认品牌；同时复核品牌 `owner`（`dev-member@geopro.test`）正常返回及 `read_only` / `outsider` 继续被隔离拒绝。见 [#234 从发布核验详情返回内容列表时保留当前品牌](https://github.com/Godyu97/geo-pro/issues/234)。

2026-12-01，在 `FormalObservationsPage`（`src/features/formal-retest/observations-page.tsx`）通过 `PromptDao` 加载当前品牌已冻结题集版本，配合 `ObservationCreateFields`（`src/features/formal-retest/observation-create-fields.tsx`）将原手工填写 `frozenSetId` 的文本框改为按冻结版本、地区/语言与已确认非品牌主指标题数选择的下拉控件（同步填充 `frozenNonBrandCount`；无冻结题集时引导前往 `/dashboard/brands/[id]/questions`），并在 `createFormalObservation`（`src/features/formal-retest/commands.ts`）校验所选 `frozenSetId` 归属当前品牌且保留既有 `prompt_set.id` 与 `formalSavedSlotsQuery` 关联语义。开发环境 Chrome 使用持久 `member` 从 `/dashboard/reports?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd` 进入观察计划页，从中英文下拉中直接选择已冻结题集 v1（`b9a70394-0813-4821-9ac5-1252d773ee38`，自动联动 3 题）并填写生效日 `2026-12-01` 保存，刷新后回读观察 `efe36e40-5aa9-4fb0-b304-11e754b62f80`（同一 `frozenSetId` 及 `2026-11-17` 至 `2026-12-01` `Asia/Shanghai` 基线窗口）；同时复核跨品牌 `frozenSetId`（`37a9853c`）返回 HTTP 400、`read_only` 只读查看且写接口返回 403、`outsider` 返回 404。见 [#235 在正式观察计划表单按品牌冻结题集选择而非手填 ID](https://github.com/Godyu97/geo-pro/issues/235)。

2026-12-01，在 `ImageAssetsPage`（`src/features/asset-reuse/image-assets-page.tsx`）通过 `listImageAssetContentVersions` / `listBrandContentVersions`（`image-asset-commands.ts`、`image-asset-dao.ts`）按品牌作用域加载当前已授权品牌的内容稿件版本列表（标题、目标渠道与状态），将 `AssetCard` 中手工输入 36 位 `contentVersionId` UUID 的文本框改为按品牌稿件选择的选择控件，并在无可用稿件时引导前往 `/dashboard/content?brandId=…`；沿用 `registerImageAssetUse` 写权限、跨品牌隔离与只读/撤销隐藏表单边界，补齐中英文文案、`tests/asset-reuse/` 双方言索引计划与授权测试及 `tests/e2e/image-assets.spec.ts` 端到端断言。开发环境 Chrome 使用持久 `member`（`dev-member@geopro.test`）从 `/dashboard/content?brandId=674a4755-73c4-4784-94d6-1d2f129bbfcd` 进入图片素材页，对已有素材 `456d12d5`（`geopro-member-207-1796033818338.png`）在中英文与 375px 视口核对下拉仅包含当前品牌 7 篇稿件（不含跨品牌 `94d5e420`），按标题选择「GeoPro 图片交付使用权说明（开发验收） · primary_page · 已批准」（`c1b4b21f-a483-45cb-8bb5-4117c0d23f2b`）提交关联并在刷新后于「内容版本引用」回读，跨品牌引用写接口返回 404，`read_only` 不显示关联表单，`outsider` 拒绝且零泄露。见 [#236 在图片素材台账关联稿件时按当前品牌稿件列表选择而非手填 ID](https://github.com/Godyu97/geo-pro/issues/236)。

2026-12-01，从优化任务创建 Brief 时将主页面占位值 `n/a` 按缺页处理，保留品牌、任务和问题簇关联。旧 Brief 回读时提示「缺少主页面」，可从页首聚焦补填字段。缺页的 Brief 无法确认，也不会进入批次候选。开发 Chrome 使用持久品牌负责人从任务 `39ffad8c…` 进入品牌 `674a4755…` 的新建表单，并刷新回读已有 Brief `cb7c7b49…`。中英文和 375、768、1440 像素均通过。直接确认返回 HTTP 422 `EVIDENCE_REQUIRED` / `primaryPageMissing`，历史稿件 `5ab62b87…` 可重新打开。补填真实格式的 URL 和待发布页面计划后保存、回读并确认，已在隔离回归覆盖。本轮验收止于 Brief。见 [#239 从优化任务确认 Brief 前识别缺失的主页面](https://github.com/Godyu97/geo-pro/issues/239)。

2026-12-01，稿件的单篇和批量正式包预检按生成时绑定的 Brief 版本识别空值及 `n/a`，并提供同品牌来源 Brief 主页面字段的入口。确认导出时重新校验，补填并确认后的 Brief 供新稿使用。开发 Chrome 以持久负责人打开品牌 `674a4755…` 的稿件 `31751381…`，运行并刷新正式预检，在中英文和 375、768、1440 像素下用键盘直达 Brief `cb7c7b49…` 的空字段。两篇历史稿件仍引用版本 `0ae46bf8…`。审阅包 `f226fc6d…` 下载回读标记 `nonPublishable=true`，无权账号无法打开稿件或 Brief。隔离 SQLite 和 PostgreSQL 验证旧预检无法绕过门禁，且补填后生成的新稿绑定新版。主页面查询从 1 个到 20 个稿件 ID 均为一次，查询计划使用 Brief 版本索引。正式交付待确认实际承接页和渠道标识规则并完成审批。见 [#240 正式包预检提示缺少主页面](https://github.com/Godyu97/geo-pro/issues/240)。

2026-12-02，交付平台管理员跨组管理后台（`/dashboard/admin`、`/dashboard/admin/brands/[id]`、`/api/admin/brands/*`）与跨组审计表 `admin_brand_audit`（PG `0105` / SQLite `0104`），支持按用户或 group 查找全部品牌、跨组编辑品牌资料与归属成员并记录实际管理员、目标与动作；并在 `authorizeBrandViewer` / `workspaceBrandViewer` 统一接入平台管理员对监测原文、内容与报告快照的跨组只读透视（不暴露密码与会话密钥，不授予未经授权的写或外部发布权限）。开发环境 Chrome 使用持久 `admin` 账号（`dev-admin@geopro.test`）查到两个不同 group 的品牌（`674a4755` 与 `16234aa9`），打开品牌 A 监测原文、内容与报告快照并更新品牌 B 资料后刷新回读实际操作管理员审计记录；普通 `user` 访问管理页面与接口均被拒绝（403）。见 [#191 管理员跨组品牌管理](M1-191-admin-brand-console.md)。

2026-12-02，补齐内容稿件编辑/提审实际操作者追踪（`content_version.author_id`、`submitted_by`，PG `0106` / SQLite `0105`），将 `/dashboard/content/versions/[versionId]`、`/dashboard/content/publications/[publicationId]` 及其命令/接口接入品牌动作与双人审核授权（单人按写权限开放审核与回填，双人按提交/作者主体与 `contentApprover` 职责分离校验；`read_only` 隐藏截图下载并拒绝写请求，组外/撤销成员返回 404），并在详情页展示最近编辑人、提交审核人、审批操作者、发布回填人与核验操作者。开发环境已用持久 `member`、`reviewer`、`readonly`、`outsider` 与 `admin` 在单人品牌 `674a4755` 与双人品牌 `16234aa9` 实测全部读写与隔离路径。见 [#179 组内成员完成编辑、审核和发布核验](M1-179-member-content-workflow.md)。

2026-12-02，为 `brand_delegation` 增加动作范围 `allowed_actions` 与品牌活跃索引（PG `0107` / SQLite `0106`），并将有效未过期委托（含 `team_group_member` 与既有 `agency_membership`）接入统一品牌鉴权（`TeamAccessDao`、`authorizeBrandActor`、`authorizeBrandViewer`、`workspaceBrand`）及 `/dashboard/settings/delegations`、`/dashboard/brands`、`/dashboard/brands/[id]` 界面。受托 group 成员可按指定动作进入客户品牌、回读授权数据并下载获准快照/原件，外部委托绝不授予 `owner` 管理权且不暴露未委托品牌；撤销、自然到期或移出受托 group 后，页面重访、下载及排队动作立即被拒绝。开发环境已在 `http://fedora.local:3000` 用持久 `owner` 与 `outsider` 完成委托登记、跨组进入、下载、写拒绝、未委托品牌隔离及撤销后全面停权实测。见 [#182 受托团队进入客户品牌，撤销委托后停止访问](M2-182-delegation-brand-access.md)。

2026-12-02，品牌委托页接续账户设置的 `brandId` 并预选有效负责人可管理的品牌。开发环境在品牌 `16234aa9…` 实测组内提升负责人登记与撤销，受托人可在有效期内按品牌名称进入，撤销后名称、入口和访问权限一并消失。见 [#251 品牌委托工作台](M2-251-delegation-workspace.md)。

2026-12-07，监测概览逐题表可按实际冻结题集版本打开同范围的回答清单。开发环境持久成员已回读指定版本的两条原文证据，返回及刷新保持题目和结果集合。只读账号仅获得摘要。见 [#270 冻结题回答下钻](M0-270-frozen-question-answers.md)。

2026-12-08，已核验发布详情可按生效窗口和通道版本查找引用相同 URL 的已保存回答。开发环境持久成员已回读两条人工核验发布的双语无样本空态，正向命中由隔离数据验收。见 [#261 发布页引用回查](M1-261-publication-citation-answers.md)。

2026-12-07，AI 回答列表可组合目标地区和实际采样地区。开发环境持久成员以目标 CN 筛得 6 条实际地区未知的官方回答，刷新及详情返回保留结果。选择实际 SG 得到空态，具体地区的命中与隔离边界已通过双方言回归。见 [#272 实际采样地区筛选](M0-272-observed-region-filter.md)。

2026-12-08，品牌工作台的报告快照可按指标、题目和前后窗打开冻结分母，回读原回答及保存时引用的分析版本。开发环境持久成员已核对快照 `9359028f` 的双语空态与访问边界。该快照两窗样本均以采样口径缺失被排除，正向下钻待具备真实逐题分母的开发快照。见 [#285 冻结样本回读](M0-285-frozen-snapshot-samples.md)。

2026-12-08，竞品与来源的「被引域名」仅统计当前品牌与轨道下的原生引用（`provider_native` / `consumer_visible`），分别按规范化 URL 去重为页面数、按 `observationId` 去重为覆盖回答数，超 200 条范围截断时隐藏域名小计并保留搜索候选与人工补链明细。开发环境持久成员在中英文回读品牌 `674a4755`（API 轨 14 条均为搜索候选，消费者轨 0 条）显示空原生域名行，双库隔离回归与双语 Chrome 走查已验证 2 页、2 答及 200/201 边界；待开发库具备获准的非空原生引用后补做正向回读。见 [#274 被引域名页面与回答计数](M1-274-cited-domain-counts.md)。

2026-12-09，引用来源超过 200 条仍可按页浏览并按 ID 复核，域名与链接复核汇总对超出完整统计上限的范围显示提示。开发环境持久成员已回读 14 条存量及指定引用，SQLite3/PostgreSQL 已遍历 201 条并覆盖撤销与末条复核。见 [#275 引用来源分页与单条复核](M1-275-citation-pagination.md)。

2026-12-09，报告页同口径对比表单按当前品牌统计时区与已核验发布的 `effectiveAt` 提供可编辑的 14 天基线 `[D0-14, D0)` 与 D+7 后窗 `[D0+1, D0+8)` 建议及 `#todos-heading` 待办入口，标明人工/公开核验等级并保留自定义日期与提交校验。开发环境持久成员已在 `674a4755` 回读发布 `a3430050` 的 `2026-11-18`～`2026-12-10` 本地日期及改填/刷新行为，双库隔离回归与双语 Chrome 走查已覆盖跨午夜边界。见 [#280 发布窗口预填](M1-280-publication-window-suggestion.md)。

2026-12-11，监测概览逐题表可打开同通道重复采样详情，查看已采纳槽位的推荐三态、分歧和获准原文。开发环境持久成员已回读双语样本不足提示，新增采样和费用均为 0。四槽分歧及原文下钻已通过隔离双库和浏览器验收。见 [#273 同通道推荐分歧](M1-273-recommendation-disagreement.md)。

2026-12-11，获准成员可在监测登记时选择同品牌冻结采样协议，预览并核对范围与费用后，随运行保存所选版本。开发环境持久成员从品牌 `674a4755` 的监测台账登记运行 `b63c523e`，在中英文界面刷新后回读协议 `b3015708` v1。重复确认共用同一运行、协议引用和 3 个预留槽位。供应商请求和实际费用增量均为 0。只读成员可回读详情，组外账号无法读取品牌登记表单或运行详情，两者的写请求均被拒绝。见 [#294 登记复测用监测时固定采样协议](https://github.com/Godyu97/geo-pro/issues/294)。

## 已有软件与剩余验证

| 需求 | 已有软件 | 待核验或继续开发 |
| --- | --- | --- |
| T-M0-01 账号与品牌 | 双语入口、登录与找回、单负责人建档、草稿恢复、版本、导出、归档、冻结恢复及到期清除。建档保存已接受的保留策略版本，新版本不改写旧记录，见 [保留策略](M0-122-retention-policy.md)。品牌详情页首可进入监测下一步，读取失败可重新载入，见 [品牌详情](M0-135-brand-detail.md)。删除影响页首可确认冻结，恢复页只显示不透明标识和截止时间，读取失败可重新载入，见 [品牌删除与恢复](M0-135-brand-deletion.md)。建立品牌页首可开始填写或继续草稿，已有活跃品牌时查看该品牌，读取失败可重新载入，见 [建立品牌](M0-135-brand-intake.md)。开发库另有获准账号的真实资料入口，见 [B04](B04-brand-onboarding.md)、[B06](B06-brand-deletion.md)、[B07](B07-brand-purge.md)、[B17](B17-account-email-recovery.md)、[开发建档](M0-130-dev-brand-intake.md) | 正式品牌准入 |
| T-M0-02/03 品牌事实与题集 | 来源、补证、事实版本与审批、问题簇、题集冻结及 Responses API 题目候选。事实与材料页首按空态、待确认与已有事实给出对应操作并支持读取恢复。批准冲突新版前列出仍引用旧版的稿件、渠道变体和发布；不勾选撤销时旧版与稿件保持原状且不建维护任务，勾选后沿用同一条开放维护任务，见 [替代版本](M0-166-fact-replacement.md)。监测问题页首按空态、已有草稿与已冻结版本给出对应操作并支持读取恢复。侧栏问题入口在没有活跃品牌或资料收集关闭时留在当前页给出下一步，已有活跃品牌时进入该品牌的监测问题，读取失败可重新载入，见 [事实](T-M0-02-brand-facts.md)、[事实与材料](M0-135-brand-facts.md)、[题集](T-M0-03-prompt-sets.md)、[监测问题](M0-135-brand-questions.md) 与 [问题入口](M0-135-question-entry.md) | 使用获准真实品牌的公开或获准资料验证建档到冻结路径 |
| T-M0-04/05 通道与执行 | 能力台账、范围确认、冻结采样协议、槽位/预算/费用核对、隔离执行和真实官方 HTTP 适配器。工作台可对官方轨道发起执行：调用前写入尝试和额度上限，回执与费用状态随尝试保存。运行预览、接受和控制失败会说明能否重试，以及是否可能已经产生供应商费用；未知费用保持待核对，不写成 0，见 [运行失败费用](M0-167-run-failure-cost.md)。开发库已用 3 道冻结自然发现题跑通一轮并核对已知费用。见 [台账](B09-channel-capabilities.md)、[执行](M0-12-run-execution.md)、[官方适配器](M0-36-official-sampling-adapter.md) 与 [官方执行](M0-131-official-run-execution.md)。开发库另有一条非联网官方 API verified 版本，见 [M0-31](M0-31-official-channel-verification.md)。演示观察有独立表和双语页面，真实概览与报告快照不读取，见 [演示观察](M0-121-demo-observations.md)。演示空间可从页首查看当前品牌记录、填写或恢复读取，见 [演示空间验收](M0-135-demo-observations.md)。采样协议可从页首填写草稿、查看协议版本或恢复读取，见 [采样协议验收](M0-135-sampling-protocols.md)。额度与费用明细可从页首按额度状态返回设置、调整范围或查看流水，并支持筛选分页与读取恢复，见 [额度明细验收](M0-135-settings-usage.md)。运行确认可从页首按品牌与题集状态前往建档、确认题目或跳至运行登记，支持通道预检、范围预览、排队登记与读取恢复，见 [运行确认验收](M0-135-monitoring-new.md) | 消费者人工入口、联网触发和正式通道核验。正式通道核验仍由 #31 跟踪 |
| T-M0-06/07/08 证据、概览与诊断 | 人工存证、原文与独立判定、AI 判定草案、同口径题等权概览、Redis 缓存、优化任务和公开页面检查。开发库已把 #131 的 3 条官方回执入成唯一原文，运行详情和回答列表下钻到同一证据，并分开记录请求联网与实际触发。工作台 `/dashboard` 读取当前品牌的官方 API 默认范围。概览下钻可以保持同一轨道、目标地区、请求联网和采集时间，并在同一范围展示计划覆盖、自有页引用和最近有效采集。回答列表可按关键词、问题簇和三态判定收窄，返回详情后保留这些条件，概览指标不随列表关键词改变，见 [列表筛选](M0-142-answer-list-filters.md)。同一范围的逐题表同时列出提及、推荐、官网引用和自有页引用的分子分母，分母为 0 显示 N/A，未知单独计数，见 [逐题明细](M0-143-evidence-per-question.md)。回答列表可以录入消费者人工存证，缺项保存为草稿，详情页补全后进入消费者概览；已完成原文不可覆盖，同一回答的引用按规范化 URL 去重，见 [人工存证录入](M0-150-manual-evidence.md)。详情页可以把搜索候选或分析师找到的页面单独留下，并显示来源类别；它们不改变引用集合和官网引用判定，也不进入自有页引用或第三方支持分子。回执中的明确搜索结果记为搜索候选，回答正文里的 URL 不会自动入库，见 [核对链接](M0-168-reference-links.md)。证据详情可确认或修订原生引用的归属和页面状态，保存后概览与逐题表按新归属计算自有页引用率；只读成员仍可看聚合概览，但读不到引用 URL，历史报告快照字节不变，见 [引用归属](M0-176-citation-ownership.md)。见 [回答证据](M0-24-answer-evidence.md)、[概览](M0-25-evidence-overview.md)、[范围下钻](M0-137-evidence-scope.md)、[覆盖与自有页](M0-138-evidence-coverage.md)、[任务](M0-26-optimization-tasks.md)、[官方入证](M0-133-official-evidence.md) 与 [工作台总览](M0-136-workspace-home.md) | 获准消费者通道的真实走查，以及 T-M0-06 的正式阶段验收 |
| T-M0-09–12 内容与复测 | Brief、事实绑定的 Responses API 草稿、审核与包、人工发布回填、公开核验和同口径复测快照。快照同时写入窗口内已知费用、待核对条数和未记录工时，见 [复测费用](M0-139-report-cost.md)。提及、推荐和官网引用在同一快照内各自按已保存的分析版本比较，见 [三项复测比较](M0-147-report-metric-comparisons.md)。源观察清除后，历史快照在列表和读取元信息中标明不可复核，已保存 JSON 与 HTML 字节不变，见 [来源缺失](M0-153-snapshot-source-missing.md)。报告页按已保存结论显示观察改善、观察下降、无变化或无法判断，并与执行成果、站点访问和业务反馈分开，见 [观察分层](M0-162-report-observation-layers.md)。负责人可对仍可读取的比较保存下轮决策，同一动作重复提交不新增，改选保留上一行，已保存结论和文件字节不变，见 [下轮决策](M0-163-report-decision.md)。Brief 详情在页首给出补齐或确认，读取失败可重新载入，见 [内容 Brief](M0-135-content-brief.md)。批次页首按状态给出下一步，读取失败可重新载入，见 [内容批次](M0-135-content-batch.md)。稿件详情在页首给出提交审核、批准或运行预检，读取失败可重新载入，见 [稿件版本](M0-135-content-version.md)。内容列表可以一次勾选多篇稿件做导出预检，逐篇显示阻塞原因，并要求明确勾选合格子集后才生成交付包，见 [批量导出预检](M0-151-batch-export-preflight.md)。发布回填在页首运行公开核验或提交人工证据，读取失败可重新载入，见 [发布回填](M0-135-content-publication.md)。报告页首下载仍有效的当前 JSON，读取失败可重新载入，见 [报告快照](M0-135-report-snapshot.md)。见 [草稿](M0-27-content-drafts.md)、[发布核验](M0-29-publication-verify.md)、[复测](M0-30-report-retest.md) | 获准试点的实际交付与发布、前后观察窗口 |
| M0/M1 文件存储 | `stored_object` 元数据与 S3 私有字节、指纹回读、重鉴权下载、失权与清除。已覆盖交付包、报告、导出、附件、核验截图和资料原件。已配置上限的品牌会拒绝超出已用字节的新资料原件，见 [品牌容量](M0-123-brand-storage-limit.md) | 正式环境的存储、备份演练。 [对象存储](../oss/02-对象存储功能规格-SPEC.md) |
| T-M1-01/02/03 持续监测、竞品与实体 | 计划、版本及预算暂停，质量告警与发生记录、竞品/来源下钻、人工实体复核、消歧和纠错记录。抽样页会列出本品牌已保存的品牌核验题回答，并与有效、过期或撤销事实比对；过期和缺证据不能直接记成确认错误，见 [核验主张](M1-156-brand-fact-claims.md)。一个到期窗口可以登记到既有官方运行，预算和通道失效只暂停对应未来槽，覆盖不足不写成趋势，见 [到期窗口](M1-134-due-windows.md)。计划页的人工题单在生成时校验并固化本品牌冻结题集版本（拒绝跨品牌或未冻结题目），重开时按原版本、顺序和原文回读，缺少可验证版本的旧题单保留编号并标明无法核对，见 [人工题单](M1-141-manual-sheet.md) 与 [冻结版本重开](M1-172-frozen-manual-sheet.md)。草稿计划可在生效前保存趋势阈值，未填按 10 个百分点；已写下的提醒不因后一版改阈值而改写，见 [趋势阈值](M1-165-trend-threshold.md)。计划页可进入站内提醒，覆盖不足可键盘确认并回读，绑定读数的提醒展示触发计划、窗口 ID、时区、保存的 P/E/可判断样本数并可直达对应计划窗口与仅关联的获准运行（无关联旧提醒标明缺失），见 [质量提醒页](M0-135-quality-alerts.md) 与 [提醒打开采样窗口与运行](M1-174-alert-window-drilldown.md)。回答列表可进入竞品与来源，重复记录仍是每品牌一次，受限引用不写成正向支持，页面有效、可读且归属明确时可记录可判断非支持并在来源区展示第三方支持率（未知、仅 URL 与旧未知行不进分母），并按题号等权与池化双口径展示竞品份额、零提及题保持 N/A，有序推荐同时给出上榜率、首位率与条件平均位置且无序保持不排名，见 [竞品与来源页](M0-135-competitors.md)、[题等权份额](M1-145-competitor-equal-share.md)、[有序推荐指标](M1-146-competitor-ordered-rates.md)、[第三方支持率](M1-149-citation-support-rate.md)、[支持主张与机会转任务](M1-160-research-brief-handoff.md)、[实体复核与纠错](M0-135-entity-accuracy.md)、[M1](M1.md)、[竞品与来源](T-M1-02-competitor-sources.md) | 第二个完整可比窗口、真实实体样本和分析质量基准 |
| T-M1-04/05 资产与内容维护 | 私有资料原件、素材权利和撤销待办、受控模板、逐变体审核与事实影响维护日历。渠道画像按版本发布，新变体钉住已发布版本，超长导出被拒绝，见 [渠道画像](M1-126-channel-profiles.md)。渠道画像页可从页首填写或查看已发布版本，提交保留错误输入并在读取失败后回到同一品牌，见 [渠道画像验收](M0-135-channel-profiles.md)。资料导入会保存可识别片段、页码或缺失，并标出与已批准事实版本的未批准冲突，见 [资料片段](M1-140-source-fragments.md)。资料原件可从页首开始导入或查看本批结果，读取失败可重新载入同一批次，见 [资料原件](M0-135-source-originals.md)。图片素材可从页首登记或查看已有记录，撤销前确认影响，撤销后可回读引用和待办，见 [图片素材](M0-135-image-assets.md)。内容模板可从页首浏览，门禁拒绝保留表单，读取失败可重新载入，见 [内容模板](M0-135-content-templates.md)。内容日历在页首打开尚未核验的发布，受阻渠道单独标出，读取失败可重新载入，见 [内容日历](M0-135-content-calendar.md)。事实撤销、到期检查、线上改写和页面撤下合并为同一条开放维护任务，日历可按渠道保存已核验或受阻，见 [维护任务](M1-157-content-maintenance.md)。渠道变体在页首按正文差异、单独批准或可导出给出下一步，读取失败可重新载入，见 [渠道变体](M0-135-channel-variants.md) | 真实资料走查。T-M1-04 与 T-M1-05 仍不勾选 |
| T-M1-06/07/08 观察、反馈与团队 | 正式计划、基线和检查点记录、干预批次页面核验、模型/营销/价格混杂因素可追加且不改检查点与门槛、脱敏线索导入及来源去重、资格规则、成员授权与双人审核。开启双人审核后，稿件批准、事实确认和人工核验会拒绝提交人自批并记录拒绝原因，另一名具备对应职责的成员可以完成审核，见 [双人审核执行](M1-154-dual-approval.md)。运营成员可以打开已授权品牌的概览和内容，切换到未授权品牌或导出对方品牌会被拒绝且不泄露名称；撤销或到期后，尚未执行的恢复、监测和下载会在开始前停止。隔离浏览器已用两名成员在中英文下互换 `brandId`，概览、内容和报告都不出现对方品牌名称，见 [成员授权接入](M1-155-brand-access.md)。负责人可把有效成员提升为负责人并留下审计，见 [负责人转移](M1-128-owner-transfer.md)。负责人可以创建不含品牌名的成员邀请，到期后重发，接受时才写入成员授权，见 [成员邀请](M1-129-team-invitations.md)。观察还没有检查点时可以登记对照页，标签固定为观察，已有检查点后再登记被拒绝，见 [对照页](M1-125-control-pages.md)。观察计划在页首保存观察或记录尚未到期的检查点，到期按本品牌与匹配题集已保存槽位和三项判定门槛决定正式或探索，保留槽位编号、引用 `C/E` / `Jc/C` 与排除原因且不改写已有检查点，低于门槛时查看排除题，读取失败可重新载入，见 [观察计划](M0-135-observation-plan.md) 与 [检查点分指标门禁](M1-148-checkpoint-metric-gate.md)。进行中或已有检查点的观察可以保存非空停止原因，状态变为已停止；已写入检查点和槽位编号仍可查看，未写入的检查点只显示已停止和原因，空原因被拒绝，另一账号读不到原因和槽位，见 [提前停止观察](M1-164-stop-observation.md)。监测问题可载入 40+10 专业题集，主指标只计非品牌核心题；观察计划按品牌时区检查生效日前 14 个完整日，窗口内已核验干预会阻止正式结论，见 [专业题集与基线](M1-158-professional-baseline.md)。干预批次在页首提供登记或查看操作，隔离走查核对三页核验的最大时间及读取恢复，见 [干预批次](M0-135-intervention-batches.md)。脱敏线索可从页首进入导入，读取失败可重新载入，见 [脱敏线索](M0-135-business-leads.md)。脱敏 CSV 先预览去重、主分类升级和拒绝行，确认后才写入；新报告快照写入业务反馈层，历史文件缺少该层时仍按原字节读取，见 [业务反馈层](M1-159-business-feedback-snapshot.md)。台账支持按冻结规则保存单条线索的判定与跟进版本，报告汇总可直接回到快照当时版本，见 [线索反馈](M1-181-lead-feedback.md)。线索有效性可从页首设置规则或查看版本，隔离走查已核对判定版本、缺分母的 N/A 和爬虫访问，见 [线索有效性](M0-135-lead-quality.md)。下轮问题建议可从页首填写汇总或审核草稿，见 [下轮问题建议](M0-135-lead-suggestions.md)。爬虫访问可从页首登记或恢复读取，访问核验状态和回答引用数分别显示，见 [爬虫访问](M0-135-crawler-visits.md) | 自然观察窗口、授权反馈及团队走查。T-M1-06 与 T-M1-08 仍不勾选 |
| T-M2-01–06 授权扩展 | 已有受控采集预览、草稿和通知授权、代理委托、登记订单及签收、白标报告、连接器预览和撤销、经营助理草案、门店/行业题包与图文核验。每周行动在页首按无品牌、空草案和已有草案给出下一步，确认后可执行且预算不变，读取失败可重新载入，见 [每周行动](M0-135-assistant-plans.md)。策略模板在页首按无品牌、空模板和已有模板给出建档、填写或查看入口，一次成功仍只保存为单次观察且不保证收益，读取失败可重新载入，见 [策略模板](M0-135-strategy-templates.md)。本地观察在页首按无品牌、空观察和已有观察给出建档、填写或查看入口。采样位置留空时显示未知并保持未排名，读取失败可重新载入，见 [本地观察](M0-135-local-observations.md)。门店服务范围在页首按无品牌、空门店和已有门店给出建档、填写或查看入口。两家门店的服务范围分别保存，核对不能写入另一家门店的范围，读取失败可重新载入，见 [门店服务范围](M0-135-brand-stores.md)。 图文与口播核对在页首提供建档、打开事实、填写或查看入口。错误价格核对显示事实版本及阻断原因，读取失败可重载同一品牌，见 [图文与口播核对](M0-135-media-reviews.md)。采集助手在页首按活跃品牌与题单状态给出建档、冻结或查看题单入口，并支持 `handoff`/`partial`/`preview`/退回人工流转与读取恢复，见 [采集助手](M0-135-monitoring-capture.md)。数据连接可从页首登记或查看待批准预览，见 [数据连接预览](M0-135-data-connections.md)。已批准连接在来源名称与未撤销同步授权一致时，可用受控荷载推进游标；同一事件的 CSV 与连接器只计 1 条咨询并保留两个来源，重放同一或已处理历史游标不覆盖当前游标与覆盖状态、异载荷返回冲突、并发新批按当前前置状态推进，缺历史回执连接展示不可核对边界且仍可从当前游标继续；撤销后下一次增量拉取记为停止且历史仍可查，见 [增量同步](M2-161-connection-sync.md) 与 [游标重放保护](M2-175-cursor-replay-guard.md)。同步授权在页首提供登记及授权历史入口，撤销前显示拉取和历史保留的影响，见 [同步授权](M0-135-sync-authorizations.md)。通知端点在页首登记或查看投递历史，撤销前说明影响，见 [通知端点](M0-135-notification-endpoints.md)。外部连接在页首提供登记、能力和历史入口，撤销前说明影响，见 [外部连接](M0-135-external-connections.md)。品牌委托在页首登记、管理、查看历史或打开组合看板，到期前说明访问、队列和历史影响，见 [品牌委托](M0-135-brand-delegations.md)。报价订单在页首开始登记或查看本人历史，订单分别显示待支付或草稿，见 [报价订单](M0-135-quote-orders.md)。交付签收在页首处理待签收交付或查看历史，确认及争议可键盘操作，见 [交付签收](M0-135-delivery-acceptance.md)。套餐权益可从页首登记或查看版本，试用与报价分别显示，既有用量保留在原版本，见 [套餐权益](M0-135-package-entitlements.md)。白标分享在页首提供登记和历史入口，预览保留轨道、样本量和结论等级，到期禁用预览，撤销保留访问记录，见 [白标分享](M0-135-whitelabel-shares.md)。跨源事件在页首开始导入或恢复读取，隔离走查核对去重、来源和冲突，见 [跨源事件](M0-135-connector-events.md)。策略模板把一次成功记成单次观察，保证收益的句子不入库，见 [策略模板](M2-127-strategy-templates.md)、[M2](M2.md) 和 [本期变更记录](issue-backlog-2026-11-23.md) | 各连接的真实授权、跨品牌走查、真实行业场景和阶段验收。T-M2-05 仍不勾选 |

基础工程已覆盖双方言迁移与全量 DDL、认证、维护授权、双语言和隔离浏览器流程。旧版本的实际执行证据见 [Phase 0](phase-0.md)、[双库验证](M0-38-dual-database-verification.md) 与 [浏览器流程](M0-39-browser-e2e.md)。功能 mock 的品牌、监测及报告单独记录在各自的功能 mock 任务记录中。

## 2026-11-23 队列快照（历史）

2026-11-23 复核前有 18 个开放 Issue。全部已补充 Agent 验收步骤，另重开此前记录隔离软件交付的 M1/M2 阶段验收，现为 20 个开放 Issue。13 项可独立推进，7 项仍有具体前置。正式开发试点由 Agent 自行操作开发数据库、获准账号和服务执行。

- [#31 通道核验](https://github.com/Godyu97/geo-pro/issues/31) 已记录非联网官方 API 的 10 题 × 2 轮、单价和台账版本。消费者人工入口与站内执行仍有前置。 [#21 品牌试点](https://github.com/Godyu97/geo-pro/issues/21) 等待 #130 的受控开发入口。 [#32 M0 正式试点](https://github.com/Godyu97/geo-pro/issues/32) 依赖品牌准入、真实双轨采样与站内入证。
- [#57 M1 阶段验收](https://github.com/Godyu97/geo-pro/issues/57) 和 [#70 M2 阶段验收](https://github.com/Godyu97/geo-pro/issues/70) 已重开，按前一阶段结果和对应软件、数据或通道前置顺序执行。
- 使用 [品牌管理与 AI 品牌监测计划](brand-monitoring-next.md)、[运行手册](../operations/m0-runbook.md) 和 [试点模板](../operations/m0-pilot-templates.md) 记录实际通道、走查与发布证据。

## 上一轮环境与规划验证

- `pnpm env:check --probe-ai` 通过。现有开发 PostgreSQL 的认证与品牌表可读，Redis 和 S3 对象探针完成写入、回读及清理，Responses API 可达。另以临时 SQLite 文件验证了 SQLite 预检。
- 缺数据库、Redis 或 S3 端点时启动检查分别拒绝。`pnpm dev` 在临时源码副本验证，`pnpm start` 使用独立回环端口，两者均返回预期存活响应。
- `pnpm lint`、`pnpm typecheck`、`pnpm build`、`pnpm db:ddl:check`、`pnpm test:storage`、`pnpm verify:dual-db` 与文档检查通过。lint 有一条竞品测试中既有的未使用变量告警。对象清除与采样条件的历史迁移测试已固定到各自正确的升级起点。
- `python3 scripts/run-issue-loop.py --dry-run` 验证了 17 个开放 Issue 中 11 个可开发、6 个待依赖或待试点，首选 #130。真实品牌建档、官方通道采样及正式试点证据随各 Issue 记录。

## 本轮 Agent 实测记录

- `pnpm env:check --probe-ai` 15 项通过。开发 PostgreSQL 读取、Redis 与 S3 写读清理、通用 Responses API 冒烟通过。正式采样配置只读访问模型目录返回 HTTP 200，单价表中 1 个模型与目录匹配。开发库中符合该配置且未过期的已验证 API 通道为 0，已验证的非隔离消费者入口为 0。
- `pnpm verify:auth` 在开发 PostgreSQL 验证注册、会话、本人写入、越权拒绝，并清理测试账号。在同一开发 PostgreSQL 实例的临时隔离库执行 `pnpm test:e2e tests/e2e/m0-flow.spec.ts`，合成品牌的 M0 双语主流程与越权回归通过。`pnpm verify:brands`、`pnpm verify:capabilities` 在双方言隔离库通过，`pnpm test:continued-operations` 67 项通过。
- 串行循环 `--dry-run` 通过，20 个开放 Issue 中 13 项可执行，队列首选 #31。正式双轨样本、获准试点发布和真实复测窗口仍按对应 Issue 留证。

## 2026-11-24 界面冒烟复核

- 在回环开发站用临时账号实际注册、退出、提交错误密码并重新登录。修复登录与注册页签在刷新和浏览器前进、后退时的状态丢失，并协调主动退出与后台会话检查的跳转。账号邮件专项在双方言隔离库使用回环邮件接收器，覆盖双语找回、验证、重置与重新登录。
- 工作台总览与侧栏统一指向模块页面，保留当前导航标记。复测与报告入口默认读取当前账号的活跃品牌。品牌历史详情保留一个返回当前版本的入口。
- 隔离 PostgreSQL 的 Chrome 界面走查 45 项通过，含监测、内容、报告、设置、商业、品牌资源等关联入口，竞品集合版本切换、门店表单刷新与切换语言、策略模板保存，以及中英文在 375、768、1440 像素下的侧栏键盘操作。使用临时账号和合成资料。真实采样、发布、连接器授权和阶段门禁继续按各阶段的验收条件核验。
- 浏览器回归使用临时 PostgreSQL 和回环对象存储，`pnpm test:e2e` 共有 76 项。全量运行 70 项通过，6 项品牌建档用例仍断言旧版通道文案。改为检查实际空态入口后，`pnpm test:e2e --last-failed` 的 6 项全部通过。临时账号、数据库和对象已清理。
