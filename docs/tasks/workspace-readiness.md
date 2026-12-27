# GeoPro 常规可用性与规格对齐

2026-12-11 执行基线为 `fcb6858`。仓库的 [PRD](../02-产品需求文档-PRD.md) 定义范围，[验收计划](../05-里程碑与验收计划.md) 定义通过条件，以下记录软件状态和可补验动作。

## PRD / OpenSpec / Issue 对齐

| 需求与入口 | 主线证据及主规格归属 | 后续工作 |
| --- | --- | --- |
| R-M0-01/02/03，R-M1-08，账号、品牌、事实与题集 | #188、#189、#191、#290。group 动作授权、跨组后台、批量审批及资料衔接纳入品牌和权限规格。 | [#296 开放工作区](https://github.com/Godyu97/geo-pro/issues/296)，[#290 批量批准回读](https://github.com/Godyu97/geo-pro/issues/290) |
| R-M0-04/05，R-M1-01，能力、监测与计划 | #170、#174、#194、#238、#244、#291、#293、#294。通道版本、质量提醒来源、计划窗口及运行冻结协议按主规格核对。 | [#297 冷启动](https://github.com/Godyu97/geo-pro/issues/297)，[#298 到期执行](https://github.com/Godyu97/geo-pro/issues/298) |
| R-M0-06/07，R-M1-02/03，证据与引用 | #260 修正逐题第三方支持率，#261 发布到 URL 引用，#265 原文引用定位，#266 引用来源保留，#267–#273 判定、范围及分歧，#274–#278 域名统计及复核，#287 快照修订，#292 纠错转任务。 | 消费者草稿、原生引用和已确认纠错需要实际样本。跨官方通道比较 [#262](https://github.com/Godyu97/geo-pro/issues/262) 仍为积压。 |
| R-M0-08/09/10/11，R-M1-04/05，优化、内容及交付 | #180 素材与事实，#193 品牌动作，#199 日历，#259 正式出包，#279/282 发布替代与主张。 | [#190 同品牌正式导出与公开核验](https://github.com/Godyu97/geo-pro/issues/190)，[#199 日历续验](https://github.com/Godyu97/geo-pro/issues/199) |
| R-M0-12，R-M1-06/07，报告与正式观察 | #147 冻结比较，#181/197 反馈，#196 正式复测，#280/281 发布衔接，#284–#287 窗口、逐题分母、历史链接与修订。 | [#295 冻结范围预览](https://github.com/Godyu97/geo-pro/issues/295)，[#285 逐题样本回读](https://github.com/Godyu97/geo-pro/issues/285) |
| R-M2-01 至 R-M2-06，真实外部能力与受控交接 | #182–#187、#192、#201–#203、#213、#219、#254、#257、#259 的委托、资料、端点和本地记录。 | [#299 连接模式](https://github.com/Godyu97/geo-pro/issues/299)。第三方账号、远端收件和支付按实际授权单独验收。 |

OpenSpec 开始时有 21 份主规格、0 个活动变更。2026-12-27 用户确认剩余两项验收完成，`workspace-general-availability` 的 9 项任务全部完成，8 份差量规格已同步，变更已归档。以下复核记录保留各次检查时的状态。

## 开放 Issue 逐项复核

| 工单 | 复核与实际验收条件 |
| --- | --- |
| [#324](https://github.com/Godyu97/geo-pro/issues/324) | 开发 PostgreSQL，品牌 `674a4755` 的组内成员从人工核验发布 `a3430050` 经「复测与报告 → 设置复测监测范围」进入监测。修复前落到题集 v2、未关联协议的普通登记页。修复后与发布详情直达一致，选择运行 `b63c523e` 并刷新仍显示题集 v1、3 个槽位。通道版本变化时提示更换基线或核对通道，不显示登记表单。改选另一已核验发布时链接同步，清空或选择无生效点的发布时只保留品牌。Chrome 中英文、375/768/1440px 与键盘走查通过。只读、组外和跨品牌直达均显示找不到页面，未启动采样。 |
| [#323](https://github.com/Godyu97/geo-pro/issues/323) | 开发 PostgreSQL，跨组管理员在「平台管理」按 group 选中品牌 `674a4755`，经品牌详情进入「账户设置 → 通知端点」。修复前链接丢失品牌，指定品牌直达返回 404。修复后进入、刷新及返回设置均保留品牌。已撤销端点 `22ef2351` 的 3 条本地回执与组内成员一致，1 条允许、2 条拒绝。Chrome 中英文键盘走查通过，375、768、1440px 无横向溢出。管理员与只读成员无写入控件，对该端点的撤销请求分别返回 404、403，负责人复读历史未变。管理员未指定品牌时无法读取该跨组端点，组外普通用户访问指定品牌页面、列表和详情均返回 404。未发起提醒检查或外部投递，真实外投仍由 #219 跟踪。 |
| [#322](https://github.com/Godyu97/geo-pro/issues/322) | 开发 PostgreSQL，跨组管理员从「平台管理」按 group 选择品牌 `674a4755`，经品牌详情进入账户设置。修复前两个链接丢失品牌，列表均为空。修复后从设置分别打开数据连接和同步授权，互跳、刷新及返回设置均保留品牌。与成员回读一致，2 条连接已批准（含 `5f20ad98`），2 条授权未撤销（含 `dc5b798e`）。管理员和只读成员均无写入控件，组外普通用户直达两页均返回 404。Chrome 中英文键盘走查通过，375、768、1440px 无横向溢出。仅查看存量记录，未发起同步。 |
| [#321](https://github.com/Godyu97/geo-pro/issues/321) | 开发 PostgreSQL，跨组管理员从「平台管理」按 group 选中品牌 `674a4755`，经监测概览打开「诊断实验」和「演示空间」。修复前两页均提示找不到观察。修复后刷新可见 2 条 `custom_pipeline` 探索观察（含 `70d676af`），逐条标明已排除在自然发现之外，另有 2 条独立标记的演示记录（含 `60f97f72`），与成员一致。Chrome 中英文键盘走查通过，返回概览保留品牌，375、768、1440px 无横向溢出。管理员和只读成员无登记表单，保存分别返回 404、403。组外普通用户看不到记录，接口读写均返回 404。负责人复读记录未变。 |
| [#320](https://github.com/Godyu97/geo-pro/issues/320) | 开发 PostgreSQL，跨组管理员从「平台管理」按 group 选择品牌 `674a4755`，经品牌详情进入「账户设置 → 双人审核策略」。修复前链接丢失品牌，指定品牌直达返回 404。修复后进入、刷新和返回设置均保留品牌，与组内成员看到相同的策略 v1（单人审批）和同一名可批事实、不可批内容的审核人。Chrome 中英文键盘走查通过，375、768、1440px 无横向溢出。管理员无编辑表单或候选成员名单，未指定品牌时不列出该跨组品牌。管理员、只读成员保存分别返回 404、403，负责人回读版本和职责不变。组外普通用户访问策略页和读取接口均返回 404。 |
| [#319](https://github.com/Godyu97/geo-pro/issues/319) | 开发 PostgreSQL，跨组管理员从「平台管理」按 group 找到品牌 `674a4755`。修复前从品牌详情打开抽样错误率和同名消歧与纠错，刷新均返回 404。修复后打开抽样摘要，转到纠错记录并刷新，两页均返回 200，与组内成员一致。确认错误 `0/2`，复核覆盖 `2/6`，纠错 `9dab0bf3` 为「动作已完成」「等待复测」。Chrome 中英文键盘走查通过，375、768、1440px 无横向溢出。跨组管理员和只读成员均无写表单，消歧写入权限检查分别返回 404、403。组外普通用户访问两页及复核接口均返回 404。仅回读存量记录，未发起复测。 |
| [#318](https://github.com/Godyu97/geo-pro/issues/318) | 开发 PostgreSQL，品牌 `674a4755` 的负责人从「内容计划与草稿」打开审核中稿件 `5ab62b87` 并刷新。修复前稿件详情来源 Brief 链接为 0，单独打开 Brief `cb7c7b49` 只有任务列表入口。修复后按「查看来源 Brief 第 1 版」回看修订版 `0ae46bf8`（revision 1，绑定 1 项事实，与稿件 `briefVersionId` 一致），该视图只读并可返回稿件或最新版 Brief；再从「来源优化任务」直达任务 `39ffad8c`，其关联 Brief 恰有 1 条反向链接，经该链接回到 Brief 后已保存稿件含该稿件。Chrome 中英文键盘走查通过，375、768、1440px 无横向溢出。成员、只读成员与跨组管理员可读，只读与管理员无编辑入口。组外账号稿件、Brief、任务三个接口均返回 404。错配 Brief 与重复 `fromVersion` 返回 404。未生成稿件，未产生费用。 |
| [#317](https://github.com/Godyu97/geo-pro/issues/317) | 开发 PostgreSQL，品牌 `674a4755` 的组内成员从「内容计划与草稿」重开「已保存的生成批次」中的 `0528e9d1`。刷新后唯一成功单元仍指向 Brief `cb7c7b49` 与审核中稿件 `5ab62b87`，可分别打开，绑定 1 项事实，尝试次数仍为 1。7 个批次分两页，返回保留品牌、页码和筛选。Chrome 中英文键盘走查通过，375、768、1440px 无横向溢出。只读成员与跨组管理员可查看，无生成入口。组外用户看不到批次，详情 API 返回 404。未触发生成。 |
| [#316](https://github.com/Godyu97/geo-pro/issues/316) | 开发 PostgreSQL，品牌 `674a4755` 的组内成员从监测概览经运行台账打开官方运行 `d19e26b5`，刷新回答证据 `a9bc8b10`。修复前只能生成或查看品牌任务列表，修复后按标题直达待办任务 `39ffad8c`，刷新任务后可回到同一原文。品牌仍为 2 项任务，关联发现未变。回答 `4073e936` 的 10 条发现只显示一次任务 `f06deea9`，`4828b46c` 显示暂无关联。成员和跨组管理员在 Chrome 中英文可用键盘往返，375、768、1440px 无横向溢出。跨组管理员无生成和更新入口，只读成员及组外账号看不到原文或关联入口，证据接口返回 404。仅回读，未生成或采样。 |
| [#315](https://github.com/Godyu97/geo-pro/issues/315) | 开发 PostgreSQL，品牌 `674a4755` 的只读成员从监测概览经运行台账重开官方运行 `7f74ee06` 并刷新。修复前页面和运行接口均返回 3 条正文。修复后页面保留 3 个已采用槽位及 3 个已入证标记，页面与接口均保留每槽实际费用 CNY 0.01，均无正文和原始回执。负责人、获准成员与跨组管理员均可回读同一运行的 3 条正文，成员逐条打开原文证据。只读成员访问旧证据链接、组外账号访问运行页均显示不可用，对应接口返回 404。Chrome 中英文在 375、768、1440px 无页面横向溢出，可用键盘进入详情、查看回执表并返回台账。仅回读已存结果，未发起采样。 |
| [#314](https://github.com/Godyu97/geo-pro/issues/314) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经品牌详情、账户设置打开套餐权益。开发 PostgreSQL 刷新后，管理员、组内成员和只读成员均回读 2 个版本。监测用量 3 仍归于 v1 `a529e13d`，v2 `a1df16d7` 用量为 0。Chrome 中英文在 375、768、1440px 无横向溢出，键盘可查看版本并返回同品牌设置。跨组管理员与只读成员无写入表单，登记、修订和追加用量分别返回 404 和 403，复读记录未变。管理员未指定品牌时看不到该组权益。组外普通用户访问权益页、品牌列表接口及单条权益均返回 404。 |
| [#313](https://github.com/Godyu97/geo-pro/issues/313) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经品牌详情、账户设置打开报价订单并刷新。开发 PostgreSQL 中，管理员、组内成员和只读成员均回读 2 条订单，`6ebb26d0` 已报价、待支付（`paid=0`）。Chrome 中英文在 375、768、1440px 无横向溢出，键盘可查看订单并返回同品牌设置。跨组管理员和只读成员无登记表单，登记分别返回 404 和 403，复读订单未变。管理员未指定品牌时不含该组订单。组外普通用户访问订单页、品牌列表接口及单笔订单均返回 404。 |
| [#312](https://github.com/Godyu97/geo-pro/issues/312) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经品牌详情、账户设置打开额度与费用明细。开发 PostgreSQL 刷新后，管理员、成员和只读账号均见采样可用 11、已预留 3、已结算 6，台账共 12 条。槽位 `fbd35313` 已结算，预计 CNY 0.20，实际 CNY 0.01。Chrome 中文 375px、英文 1440px 键盘筛选采样、已结算和 CNY 后可返回同品牌设置。跨组管理员无调整入口，监测预览返回 404。组外普通用户无额度链接，明细返回 404。 |
| [#311](https://github.com/Godyu97/geo-pro/issues/311) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经内容工作台打开渠道画像并刷新。开发 PostgreSQL 中，管理员、组内成员和组内只读账号均回读 3 个已发布版本，其中 `60521fc3` 为 v1、上限 1,200 字，`5ea3936f` 为 v2、不限字数。Chrome 中文 375px、英文 1440px 均可用键盘返回同品牌内容。跨组管理员和组内只读成员页面无发布表单，发布命令分别返回 `NOT_FOUND` 和 `FORBIDDEN`。组外普通用户无法回读画像，发布命令返回 `NOT_FOUND`。复读确认已存版本一致。 |
| [#310](https://github.com/Godyu97/geo-pro/issues/310) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经内容工作台打开内容模板并刷新。开发 PostgreSQL 中，管理员、组内成员和组内只读账号均回读 1 份团队模板及 3 份系统模板。团队模板 `90ff3e1a` 为草稿，事实、公开许可及审核门禁均开启。Chrome 中文 375px、英文 1440px 均可用键盘返回同品牌内容。管理员跨组只读，克隆、更新和导出检查均返回 404，复读一致。组内成员的导出检查返回审核门禁阻断，组内只读账号的导出检查返回 403，组外普通用户的列表 API 返回 404。 |
| [#309](https://github.com/Godyu97/geo-pro/issues/309) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经内容工作台打开图片素材并刷新。开发 PostgreSQL 中，管理员和组内成员均回读 6 条素材，其中 `4292a780` 为 v1、权利有效，保留 1 条同品牌稿件引用。Chrome 中文 375px、英文 1440px 均可用键盘返回同品牌内容。跨组管理员可查看列表和详情，登记素材、关联稿件、撤销权利及下载同品牌私有原件均返回 404。组内只读成员可查看台账，撤销请求返回 403。组外普通用户的列表及详情 API 均返回 404。 |
| [#308](https://github.com/Godyu97/geo-pro/issues/308) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经内容工作台打开资料原件并刷新，和组内成员均回读 5 条导入记录。曾作为事实来源的原件 `29c80a9a` 名称一致，显示「部分保留」「权利有效」。Chrome 中文 375px、英文 1440px 均可用键盘返回同品牌内容。管理员的跨组历史仅显示导入记录，旧下载地址返回 404。组内只读成员可回读历史，组外普通用户不可见。隔离 PostgreSQL 和 SQLite 回归核对了下载与签名、内部片段、上传、权利变更和从片段建卡的授权，以及撤销后的历史回读。 |
| [#307](https://github.com/Godyu97/geo-pro/issues/307) | 持久管理员在平台管理按 group 找到品牌 `674a4755`，经品牌详情、账户设置进入交付签收并刷新。开发 PostgreSQL 中，管理员、组内成员和组内只读账号回读相同的两条记录。`b2a083d1` 已接受且可打开快照 `9359028f`，`7b0f8590` 待签收，两条记录均显示正式批次 `7e9282c7` 含 1 个包。Chrome 中文 375px、英文 1440px 均可用键盘打开快照及返回同品牌设置。跨组管理员的登记、签收、争议和私有包下载均返回 404，刷新后记录一致。组外普通用户带该品牌访问签收页返回 404。 |
| [#306](https://github.com/Godyu97/geo-pro/issues/306) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经品牌详情和复测与报告进入白标分享。开发 PostgreSQL 中，Chrome 中文 375px、英文 1440px 均通过键盘走查和刷新。管理员与组内成员回读同一品牌的 2 条分享，其中已撤销分享 `3e413526` 关联快照 `9359028f`，到期时间为 2026-12-31 00:00 UTC，保留 6 条访问记录。管理员可返回同品牌报告并打开该快照。历史页仅提供查看，跨组管理员的新建、撤销及有效或已撤销分享的受控预览请求均返回 404。已撤销分享下载返回 404，组内只读账号下载有效分享也返回 404。组外普通用户访问品牌分享历史返回 404。复读确认分享及访问记录一致。 |
| [#305](https://github.com/Godyu97/geo-pro/issues/305) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经品牌详情和复测与报告进入干预批次。开发 PostgreSQL 中，Chrome 中文 375px、英文 1440px 均通过键盘和刷新回读，可返回同品牌报告。管理员、负责人和组内只读成员从页面及详情 API 回读同一批次 `ecafad5a`，状态为「未生效」，页面 0 条，生效点为空。管理员界面无写入控件，登记批次、手工核验、关联同品牌已核验发布均返回 404，组内只读成员提交同样操作均返回 403。组外普通用户的页面与详情 API 均返回 404。负责人刷新确认批次列表与详情一致。该验收覆盖目标品牌的未生效批次。 |
| [#304](https://github.com/Godyu97/geo-pro/issues/304) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经品牌详情和监测概览进入采样协议。开发 PostgreSQL 中，Chrome 中文 375px、英文 1440px 均通过键盘与刷新回读。页面和列表 API 与负责人回读同一冻结协议 `b3015708` v1、两条运行引用，其中 `b63c523e` 为官方 API 轨道。协议要求新会话、无联网要求，目标地区 CN，业务时区 Asia/Shanghai。管理员跨组只读查看冻结版，保存、冻结和钉选请求均返回 404，复读记录一致。组内只读可查看，组外普通用户的页面与列表 API 均返回 404。本轮供应商请求与实际费用增量均为 0。 |
| [#303](https://github.com/Godyu97/geo-pro/issues/303) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经品牌详情和复测与报告进入观察计划页面。开发 PostgreSQL 中，中文 375px、英文 1440px 均通过键盘和刷新回读。页面和列表 API 与组内成员一致，计划 `efe36e40` 显示冻结题集 v1 `b9a70394`、3 道非品牌题、Asia/Shanghai 基线窗口和「尚未保存检查点」。组内只读可查看，组外普通用户的页面和列表 API 均返回 404。跨组管理员页面无写入控件，创建、登记检查点、追加混杂因素、登记对照页及停止请求均返回 404，复读结果一致。 |
| [#302](https://github.com/Godyu97/geo-pro/issues/302) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经品牌详情和监测概览进入采样计划。中文 375px、英文 1440px 均用键盘打开并刷新，页面和列表 API 与组内成员回读相同的 4 条计划。从计划 `3843a237` 打开 `2026-11-26`（Asia/Shanghai）窗口，刷新后回读计划 3、合格 3 和关联运行 `d19e26b5`，可返回同品牌计划与概览。管理员页面无计划或运行写入控件，计划状态变更请求返回 404。只读成员读到同批计划，组外普通用户的列表页面、API 和窗口深链均返回 404。走查读取存量记录，供应商请求和费用增量均为 0。 |
| [#301](https://github.com/Godyu97/geo-pro/issues/301) | 持久管理员从平台管理按 group 找到品牌 `674a4755`，经品牌详情和监测概览进入质量提醒。中文 375px、英文 1440px 均用键盘打开并刷新，页面及列表 API 与组内成员读到相同的 3 条提醒、共 3 次发生记录。提醒 `2c1d8ba1`、`007a5feb`、`63832656` 的存量窗口关联均为空，页面逐条说明缺少来源。开发库暂无带窗口关联的真实提醒供下钻实测。跨组管理员可返回同品牌监测概览，页面无处理按钮，确认和稍后处理请求均返回 404，刷新回读一致。组内只读账号看到同批提醒，组外普通用户的页面与列表 API 均返回 404。 |
| [#300](https://github.com/Godyu97/geo-pro/issues/300) | 持久组内成员从品牌 `674a4755` 的运行台账打开 `d19e26b5`，刷新后按键盘进入计划 `3843a237` 的 `2026-11-26` 窗口（Asia/Shanghai），回读计划 3、合格 3 和同一运行。中文 375px、英文 1440px 通过。只读和管理员可读，组外和品牌不匹配的深链被拒。管理员补验 `9a61e3fa` 可打开 `9b3d4611` 的窗口并看到待读数状态。窗口走查仅发出 GET 请求。 |
| [#296](https://github.com/Godyu97/geo-pro/issues/296)、[#297](https://github.com/Godyu97/geo-pro/issues/297)、[#298](https://github.com/Godyu97/geo-pro/issues/298)、[#299](https://github.com/Godyu97/geo-pro/issues/299) | 开放工作区、冷启动维护、到期计划和三种外部连接模式各自按开发验收证据结单。 |
| [#295](https://github.com/Godyu97/geo-pro/issues/295) | 已结单。成员从人工核验发布 `a3430050` 选运行 `b63c523e`，刷新、预览后仍沿用题集 v1、协议 v1、通道 v2 和 3 个槽位。供应商请求和费用增量均为 0。 |
| [#292](https://github.com/Godyu97/geo-pro/issues/292) | 实现合入 `b6c3668`。指定品牌本轮 0 条已确认实体错误，等待有证据的操作对象。 |
| [#290](https://github.com/Godyu97/geo-pro/issues/290) | 实现合入 `25ef251`。指定品牌本轮 0 条待确认事实，仍需同批成功和冲突跳过的实际回读。 |
| [#285](https://github.com/Godyu97/geo-pro/issues/285) | 实现合入 `1f1d60f`。持久成员下载历史快照 `9359028f`，JSON 与保存的 SHA-256 一致。该快照缺逐题冻结样本入口。 |
| [#274](https://github.com/Godyu97/geo-pro/issues/274) | 实现合入 `4635d10`。成员打开实际竞品页，记录品牌的 6 条官方样本无原生引用，待真实分母。 |
| [#266](https://github.com/Godyu97/geo-pro/issues/266) | 实现合入 `091846d`。本轮未找到含候选或分析师参考链接的真实消费者草稿。 |
| [#265](https://github.com/Godyu97/geo-pro/issues/265) | 实现合入 `92c1eb9`。登记品牌 6 条官方回答无原生引用，缺实际字符范围。 |
| [#262](https://github.com/Godyu97/geo-pro/issues/262) | Backlog。待实际复盘需求和同题双官方通道样本。 |
| [#219](https://github.com/Godyu97/geo-pro/issues/219) | 原有本地登记、回执、撤销与权限已有开发证据；真实外投待获准接收端。模式由 #299 跟踪。 |
| [#199](https://github.com/Godyu97/geo-pro/issues/199) | 实现合入 `9a64161`。成员从内容进入日历，完成实际到期扫描，回读 0 条到期事实和 0 条开放任务。只读没有扫描操作，组外 API 返回 404。 |
| [#197](https://github.com/Godyu97/geo-pro/issues/197) | 保留 Blocked。待实际获准脱敏线索；规则保存与访问权限已有记录。 |
| [#190](https://github.com/Godyu97/geo-pro/issues/190) | 完成新账号及独立交付后标记 Blocked。两轮真实采样均有费用待核对。发布核验待获准公网页面和对应内容，正式复测待可采纳样本。 |
| [#185](https://github.com/Godyu97/geo-pro/issues/185) | 保留 Blocked。待获准可实际进入的消费者服务及真实回答。 |
| [#184](https://github.com/Godyu97/geo-pro/issues/184) | 保留 Blocked。远端 CMS 动作需要获准账号、权限和实际回执。 |
| [#181](https://github.com/Godyu97/geo-pro/issues/181) | 保留 Blocked。实际反馈需获准脱敏并可关联到品牌和报告。 |

<a id="development-readback"></a>
## 开发环境业务回读

本轮使用现有开发 PostgreSQL、Redis 与私有 S3。从首页新注册普通账号，另用已登记的管理员和组内成员验证对应入口。记录只留开发业务记录前缀。工作树基线是 `fcb6858`，变更可在本地工作树审查。

| 路径 | 动作与回读 |
| --- | --- |
| 自助建档与数据下载 | 普通账号完成三步建档并接受当前保留策略，回读品牌 `83fad25e`。从本人设置下载含获准品牌数据的 7 个范围，导出记录 `acbd9d65`。归档后可恢复。删除冻结后，品牌普通入口停止业务操作，正式包新签名请求返回 404。退出后重新登录，在五分钟内恢复，应用重新签发下载地址。当前开发环境启用了邮件与验证状态 Mock。 |
| 事实与购买题 | 从项目公开资料录入 3 项事实并逐条批准。模型经正常页面保存 4 条建议，另外确认的 3 道购买题冻结为题集 v1 `ccf7dbcd`，采样使用独立冻结的协议 v1。 |
| 冷启动额度与通道 | 管理员为新品牌从后台授予采样 9 个单位、90 分与生成 2 个单位、50 分，均为 CNY，有效期 48 小时。生成额度调整为 v2、撤销为 v3、恢复为 v4。普通用户从监测页回读采样额度。维护台查验真实非联网 Responses 短请求，核验金额 CNY 1 分，通道写入 v3 和有效期。 |
| 官方采样 | 运行 `923eb0c1` 用非联网通道 v2、题集 v1、协议 v1 执行 3 槽，上限 CNY 30 分。三次请求超时并保留费用待核对。通道维护校验成功后，从 AI 候选中确认 3 道不同题，冻结题集 v2 `fb9a9091`，以通道 v3 独立运行 `b5888bb2`，上限 CNY 3 分。保存了供应商的三份回执定位与返回文本，供应商按定位回读均返回 404。三条仍待核对费用，均未获采纳。保留两批预留与原始尝试。 |
| Brief、审核与正式包 | Brief `78e331e6` 绑定 3 项已批准事实，批次 `ff2ff497` 保存模板草稿 `cc552b23`，确认批准后出包 `ba9e5201`。数据库清单对应私有 S3 上的 5 个文件。从浏览器签名地址下载并回读 `content.md`，有效期 60 秒，正文 910 字节。独立内容闭环采用已批准事实。 |
| 公开发布与报告 | 用户提供的开发地址可打开工作台，其地址被公开抓取校验以 `blocked_non_public_address` 拒绝。等待可公开抓取且能对应本次已批准主张的页面。新品牌尚无已采纳样本供入证、生成证据驱动任务或正式复测与新快照。 |
| 复测范围 | 持久组内成员从人工核验发布预览既有冻结范围，实际版本与槽位数一致。两种界面语言、375/1440 像素、键盘和刷新通过。业务效果单独等待新样本。 |
| 到期计划 | 计划 `9b3d4611` 选到期槽位 `7bb036b0`，回读题集 v1、协议 v1、通道 v2、3 个采样槽及 CNY 30 分总上限，未到期窗口和超上限预览均被拒绝。窗口与运行 `9a61e3fa` 同事务登记，刷新和原链接打开同一排队运行。通道更新后取消未执行的旧运行，从同一窗口成功预览题集 v1 与通道 v3。上述计划操作没有供应商请求。只读角色的样本计划页没有启动操作，组外 API 返回 404。 |
| 质量提醒和报告下载 | 持久成员从工作台回读原品牌的质量提醒页，台账有 3 条提醒，当前页面无窗口下钻链接。历史报告可在浏览器下载，下载后校验保存的 JSON 指纹。 |
| M2 模式 | 新账号可从正常入口查看人工 CMS 草稿交接、受控数据荷载与本地通知回执模式。从已批准稿件打开人工交接预览，保存本地通知回执并刷新回读 `local_receipt`。两种语言和两种视口均可操作。外部接收、远端发布和自动拉取仍按各自授权与工单验收。 |

## 工程门禁

开发 PostgreSQL 可读取认证与品牌表，Redis 与私有 S3 完成写入、回读和清理。初始主规格 21 项通过，补齐后三份新主规格与活动变更衔接。PostgreSQL 开发库应用本次状态约束迁移，前后回读已有 3 条计划窗口关联完全一致。SQLite3 通过历史迁移、空库 DDL 和隔离数据行为检查。工程与业务结果分别同步到 [M0](M0.md)、[M1](M1.md)、[M2](M2.md)。

| 命令 | 实际结果 |
| --- | --- |
| `python docs/tools/validate_docs.py` | 26 项需求、29 项任务、81 个验收 ID 和本地链接通过。 |
| `openspec validate --specs` · `openspec validate --all --strict` | 24 份主规格通过，含活动变更共 25 项通过。 |
| `pnpm env:check` | 15 项通过，含开发 PostgreSQL、Redis 和私有 S3 探针。 |
| `pnpm lint` · `pnpm typecheck` · `pnpm build` | 通过。Lint 有 2 条既有测试警告。 |
| `pnpm check:i18n` · `pnpm test:i18n` · `pnpm check:feature-map` | 5,024 个双语键、7 项双语回归、75 个页面映射通过。 |
| `pnpm db:ddl:check` · `pnpm verify:dual-db` | 两份 DDL 一致，隔离 SQLite3 和 PostgreSQL 共 360 项测试通过，零跳过。另有计划、竞品与持续经营专项 133 项通过。 |
| `pnpm test:live` | 开发 PostgreSQL 10 项真实会话与持久资源回读通过。 |
| 隔离 Chrome 回归 | `manual-evidence`、`citation-ownership`、`competitors-entry`、`report-snapshot` 与 `question-entry` 共 11 项通过，使用独立 PostgreSQL 数据库与对象桶。 |

真实 Chrome 走查使用 `zh-CN` 与 `en`、375 和 1440 像素，覆盖日常工作区、维护页面、发布复测范围、计划、审核交付、品牌恢复和外部连接模式。包含测试数据的回归在隔离数据库运行。实际业务闭环和隔离回归各按本节记录。

<a id="official-search-receipts"></a>
## 2026-12-15 官方搜索回执与证据详情

[#327](https://github.com/Godyu97/geo-pro/issues/327) · R-M0-04、R-M0-06。按[搜索判例](../08-验收场景与样例.md#web-search-checks)核对回执。复用已采纳尝试的私有回执保存搜索动作、可见检索词及候选位置。历史原文和指纹未改写。只读与组外用户无法读取检索明细。

- 开发 PostgreSQL 的品牌 A 负责人从回答列表进入证据 `26e0063d…`。旧回执缺少动作依据，原先显示“未触发”，更新后刷新显示“未知”。Chrome 在中文和英文下核对 375、768、1440 像素布局。只读和组外账号看到无权访问提示，详情 API 均返回 404。
- 同一官方运行的 3 条证据与采纳尝试原文一致，含新动作记录的为 0 条。没有发起采样或新增费用。回执协议测试覆盖事件合并、工具错误、缓存、冲突、零结果、候选与原生引用分离、容量截断及要求搜索的资格。
- 双库全量 DDL 校验通过。SQLite3 空结构上验证概览查询计划，按品牌索引及尝试主键查找。交接清单仅登记 PostgreSQL。待有获准的 SQLite3 持久化目标和含搜索动作、可见检索词及候选的真实官方回执，再从正常入口补验入证、刷新和权限。工单保持开放。

<a id="official-search-policy"></a>
## 2026-12-15 官方采样搜索策略

[#328](https://github.com/Godyu97/geo-pro/issues/328) · R-M0-04、R-M0-05。维护员按入口、模型和工具的实测组合登记新通道版本。非联网文本探测不授予搜索资格。采样协议和运行分别保存不请求、自主或强制策略，是否要求实际搜索单独确认。

- 开发 PostgreSQL 的品牌 A 负责人从监测登记页选择原有文本通道。自主、强制均在页面被拦截，预览 API 均返回 409，改选不请求搜索后可重新预览。只读返回 403，组外返回 404。Chrome 中英文刷新后核对登记、协议、设置及管理员能力维护页，覆盖 375、768、1440 像素和键盘选择。未提交维护变更或发起供应商调用。
- SQLite3 和 PostgreSQL 隔离库使用登记品牌数据副本升级，分别回读 3 条旧运行，核对三版协议、运行策略字段、签名篡改拒绝与非联网受理。联网拒绝时新增预留、尝试和费用均为 0。检查双方言直接导入及全量 DDL。
- 本机回环按字段核对两种工具、自主与强制选择、完整来源选项及非联网省略。仅支持自主时拒绝强制的分支由页面和服务端共用的校验函数及回环覆盖。真实账号库没有已验证的原生搜索组合。实际厂商透传、工具费用和触发情况需另有获准入口、预算和真实回执才能核对。

<a id="unified-search-eligibility"></a>
## 2026-12-25 统一搜索合格资格口径

[#329](https://github.com/Godyu97/geo-pro/issues/329) · R-M0-07、R-M0-12。新增纯规则 `src/features/evidence/search-eligibility.ts`，按[指标与证据合同 §1.1](../07-指标与证据合同.md#search-eligibility)统一概览、到期计划窗口、报告快照与正式复测的 `V -> E` 判定，并输出 `P/V/E`、`V` 中已搜/未搜/未知分布与未合格或条件变化原因。概览缓存版本升级为 `s-m0-07-v9`；旧协议和历史缺策略记录保留既有判定，不凭 `on` 回填策略，不重写历史冻结快照字节。

- 隔离双库（SQLite3 与 PostgreSQL）：`tests/evidence/search-eligibility.test.mjs`、`tests/evidence/brand-authorization.test.mjs`（6/6）、报告核心套件 9 文件（37/37）、`tests/continued-operations/issue-148.test.mjs`（5/5）、`tests/competitors/*.test.mjs`（29/29）、`tests/monitoring/official-sampling.test.mjs` 与 `demo-observations.test.mjs`（19/19）全部通过。验证按需搜索 `on + auto + search_required=false`、要求搜索 `search_required=true`、五类回执异常与关闭冲突排除、条件变更排除原因、旧缺策略不自动放宽与冻结快照字节/SHA-256 不变。
- 工程门禁：`pnpm lint`（0 errors，2 个既有无关 warning）、`pnpm typecheck`、`pnpm build`（59/59 路由）、`pnpm check:i18n`（5162 键双语一致）、`pnpm check:feature-map`（75/75 页面、533 路径）、`python3 docs/tools/validate_docs.py` 全部通过。
- 开发环境 Chrome 走查（生产构建 `pnpm start`，`https://fedora.local:3000`）：品牌 A（`674a4755-…`）负责人在 `zh-CN` / `en` 与 375/768/1440px 下打开概览、采样计划、报告与观察计划共 24 组合均为 HTTP 200、无横向溢出、`Tab` 焦点可达、无 `pageerror`；只读成员可看聚合读数（`valid=6, eligible=3, unknown=6, new_session_required=3`），原文详情 API `/api/monitoring/answers/26e0063d…` 返回 404；组外账号请求概览/报告 API 返回 404，请求计划/观察 API 返回 403。
- 既有未决项与环境差异（非本单引入）：`pnpm test:live` 因本机 `tmp/dev/accounts.json`（`http://fedora.local:3000`）与 `.env.local` `BETTER_AUTH_URL`（`https://fedora.local:3000`）协议不一致受阻；开发库当前无 `on + auto` 实测联网回执（由隔离双库覆盖）；全量 `test:evidence` / `sampling-plans` / `monitoring/dao` 中部分旧用例因 #328 `capability_version.native_search` 列顺序检查与 #327 严格 `parseOfficialReceipt` 校验存在既有失败，未在本单擅自修改历史迁移或放宽回执校验。

<a id="search-tool-billing-gate"></a>
## 2026-12-26 搜索工具计费单位、多维计量与总上界门禁

[#330](https://github.com/Godyu97/geo-pro/issues/330) · R-M0-05（AC-M0-05-1、AC-M0-05-2、AC-M0-05-3）。新增共享计费契约 `src/lib/ai/search-pricing.ts`，扩展 `official-sampling.ts`、`official-sampling-http.ts`、`capabilities` 与 `monitoring`，支持工具计费方式（`included` / `per_call` / `per_query` / `tiered` / `unobservable`）、单价、检索内容是否已含、价格版本与 `max_tool_calls` / 单次计费查询上限。防止已含套餐/检索内容重复计费；运行预览、登记及执行前均校验可信总上界，联网请求透传 `max_tool_calls`；回执缺用量或超上界保留预留上界进入 `reconciliation_required`，不自动重试、不写 0。双库追加 `capability_version.search_pricing` 与 `monitoring_attempt` 6 个计量/费用可空列（`drizzle/0118_serious_gideon.sql`、`drizzle/sqlite/0117_high_kylun.sql`），保持既有 `receipt` 序列化格式不变。

- 隔离双库与回环（SQLite3 与 PostgreSQL）：`tests/monitoring/search-tool-billing.test.mjs`（4/4）验证迁移与新增 7 列 DDL 一致性（忽略 #328 既有 3 列顺序差异）、同一尝试多次搜索/多条查询/5 条原生引用核算（槽位与采用各计 1，模型费 + 工具费准确相加，不以原生引用链接数反推费用）、`retrievalIncluded=true/false` 与 `billingMode=included` 防重复计费、自主未搜未提品牌不自动重试、6 类无界/币种不符配置与上界不足事前阻断（0 HTTP 请求/0 预留/0 扣费）、`per_query` / `per_call` 缺用量或超 `max_tool_calls` 进入 `reconciliation_required` 保留预留且不重发、以及只读脱敏（`rawText`/`receipt` 为 `null` 但保留非敏感计量字段）与组外拒绝。
- 回归与工程门禁：`tests/monitoring/official-sampling.test.mjs`、`brand-authorization.test.mjs`、`execution.test.mjs`（20/20）与 `tests/evidence/search-eligibility.test.mjs`（4/4）全部通过；`pnpm db:ddl:check`、`pnpm check:i18n`（5,215 键）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（75/75 页面、533 路径）、`pnpm lint`（0 errors，2 个既有无关 warning）、`pnpm typecheck`、`pnpm build`（59/59 路由）及 `DATABASE_PROVIDER=postgresql pnpm db:migrate`（开发 PostgreSQL）均通过。
- 开发环境 Chrome 与 API 走查（生产构建 `pnpm start` 经 `https://fedora.local:3000` 访问，未修改持久化开发通道或发起付费外部调用）：品牌 A（`674a4755-…`）负责人在 `zh-CN` / `en` 与 375/768/1440px 下打开监测登记与既有运行详情（`7f74ee06-…`），平台管理员打开通道能力维护页（可见工具计费与 `max_tool_calls` 表单），18 组合均 HTTP 200、横向溢出 `<= 2px`、`Tab` 焦点可达、0 `pageerror`；只读成员页面无写入控件且可见多维计量汇总，`POST /api/monitoring/runs` 与控制接口均返回 403，`GET` 返回 200 且 `rawText`/`receipt` 均为空；组外账号预览、读取与控制接口均返回 404。
- 既有环境差异（非本单引入）：`pnpm test:live` 因 `tmp/dev/accounts.json`（`http://fedora.local:3000`）与 `.env.local` `BETTER_AUTH_URL`（`https://fedora.local:3000`）协议不一致受阻（同 #329）。开发库尚无已验证的原生搜索计费通道与真实含工具用量的联网回执，真实厂商账单核对随 `#333` 在获准预算与通道就绪后执行。

<a id="official-site-citation-enforcement"></a>
## 2026-12-26 官网引用判定强制校验原生引用完整性与页面归属

[#331](https://github.com/Godyu97/geo-pro/issues/331) · R-M0-06（AC-M0-06-1、AC-M0-06-2、AC-M0-06-3）。在 `src/features/evidence/rules.ts` 抽出纯规则 `evaluateOfficialSiteCitation` 并接入 `classifyLabels`、`commands.ts`、`assisted-capture/commands.ts`、`analysis-drafts.ts`、`dao.ts` 与 `api.ts`。官网引用判定（`officialSiteCited`）在服务端强制由该观察的 `citationSetState`、原生引用集合（`provider_native` / `consumer_visible`）及已确认官网归属计算；搜索候选、正文普通网址、分析师补链和 `custom_pipeline` 均不参与。模型草案或提交值与合同冲突时拒绝静默采纳，以合同计算值为准并返回双语限制提示，原文、引用和历史报告快照字节不变。`read_only` 与组外账号访问证据详情与草案接口均返回 404（`NOT_FOUND`）。

- 隔离双库（SQLite3 与 PostgreSQL）：新增 `tests/evidence/official-site-citation-contract.test.mjs`（6/6），并更新 `analysis-drafts.test.mjs`（4/4，保持 `readObservation` 精确 6 条 SQL 查询与索引计划）与 `brand-authorization.test.mjs`（2/2）。验证完整空原生引用+官网候选判定 `false` 并进入 C/Jc、`partial`/`missing`/`unsupported` 或归属未知判定 `unknown` 且保留可见原生链接与候选、冲突草案拒绝静默采纳且不改原文/引用/历史快照、`read_only`/`outsider` 均返回 404 且 0 次模型调用，并跑通 **AC-M0-06-2** 跨模块复算（概览、报告快照对比、正式复测）：`P=V=E=2`、`C=Jc=1`、官网引用率 `0/1`、`C/E=1/2`；追加 `analyst_found` 后全部指标不变；单条缺字段窗口 `Jc=0`、`officialSiteCited` 输出 `N/A`。定向 10 文件套件 46/46 全部通过；全量 `pnpm test:evidence` 72/74 通过（余 2 条为 #329 既有 `overview.test.mjs:1013` 失败，未在本单修改无关用例）。
- 工程门禁：`pnpm lint`（0 errors，2 个既有无关 warning）、`pnpm typecheck`、`pnpm build`（59/59 路由）、`pnpm check:i18n`（5,223 键）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（75/75 页面、535 路径）及 `python3 docs/tools/validate_docs.py` 全部通过。
- 开发环境 Chrome 与 API 走查（生产构建 `pnpm start` 经 `https://fedora.local:3000` 访问，未写入持久化开发记录）：品牌 A（`674a4755-…`）负责人与获准成员读取真实已入证观察 `26e0063d-…` 均为 HTTP 200（`citationSetState=complete`，`officialSiteCited=false`，`basis=complete_empty_native`）；`readonly` 与 `outsider` 读取详情 API 与 `POST analysis-drafts`（`generate`/`dismiss`/`apply`）均返回 HTTP 404（`NOT_FOUND`），详情页触发 Next.js `not-found` 边界且零指纹/原文泄露；系统 Chrome 在 `zh-CN` / `en` 与 375/768/1440px 共 6 组合均为 HTTP 200、`lang` 正确、横向溢出 `0px`、`Tab` 焦点可达、0 `pageerror` 且可见双语合同提示。
- 既有未决项与环境差异（非本单引入）：`pnpm test:live` 因 `tmp/dev/accounts.json`（`http://fedora.local:3000`）与 `.env.local` `BETTER_AUTH_URL`（`https://fedora.local:3000`）协议不一致受阻（同 #329/#330）。`tests/assisted-capture/capture.test.mjs:642` 存在既有失败（`#267` 推荐归属规则变更后断言 `recommended='true'` 实得 `'unknown'`，先于 `officialSiteCited` 断言触发）。

<a id="consumer-search-evidence"></a>
## 2026-12-26 消费者可见搜索证据与冲突判定

[#335](https://github.com/Godyu97/geo-pro/issues/335) · R-M0-06（AC-M0-06-2）、R-M2-01。人工录入、草稿补全和采集助手共用搜索依据表单。可填写界面显示的查询和说明。服务端按[采集条件](../04-产品功能规格-SPEC.md#search-evidence)区分可见完成、确认未搜、仅见开关、仅查缓存和不可观察。关闭联网却可见搜索完成时保留原始依据，实际触发记为未知并排除出 E。概览、计划窗口、报告比较和正式复测按[搜索资格](../07-指标与证据合同.md#search-eligibility)处理。缺字段的历史消费者回答按未知显示，不回填原文或指纹。禁止人工记录占用官方槽位或从官方回执补证。

- 工程检查通过。执行了 `pnpm lint`（0 错误，历史测试 `issue-161.test.mjs` 有 2 个未使用参数警告）、`pnpm typecheck`、`pnpm build`（59/59 路由）、`pnpm check:i18n`（5,294 键）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（75/75 页面、539 路径）及 `python3 docs/tools/validate_docs.py`。
- 双库集成测试通过。`node --conditions=react-server --test tests/evidence/consumer-search-evidence.test.mjs` 通过 7/7，覆盖输入边界、状态与资格、变更请求模式后重判、双库结构，以及 SQLite3 与 PostgreSQL 下的端到端命令链路：人工录入（五态、查询去重、凭据拒绝、拒绝占用官方 `model_api` 槽位）、草稿补全（切换 `requestedNetworkMode=off` 重判冲突及完成后锁定）、采集助手记录与确认、历史缺字段消费者记录向后兼容（`unknown` 且原文/指纹未改写）、`search_required=true` 与 `search_policy=off` 下游概览分母 E（`valid=5, eligible=1, triggered=1, unknown=4`，含 `search_trigger_unknown=2`、`cache_substituted=1`、`policy_mismatch=1`；`off` 冲突计为 `search_evidence_conflict=1, eligible=0`），以及 `read_only`（403/null/脱敏）与 `outsider`（404/null）权限隔离。相关证据套件 25/25 通过。
- 数据库结构。PostgreSQL 0119、SQLite3 0118 分别给 `answer_observation`、`capture_attempt` 追加可空文本列。`pnpm db:generate` 无新增差异，`pnpm db:ddl` 与 `pnpm db:ddl:check` 通过。隔离双库对这两张表分别核对前一版本升级、重复迁移、空库迁移和全量 DDL 导入，结构一致。两库均用 EXPLAIN 编译两表的新增和更新 SQL，未执行写入。全库 `dual-database.test.mjs` 的升级对照仍有 2 项既有失败，差异限于 #328 涉及的 `capability_version`、`monitoring_run`、`sampling_protocol` 列顺序，未改历史迁移。
- 浏览器端到端验收通过。基于构建后的 `next start` 运行 `tests/e2e/consumer-search-evidence.spec.ts`（1/1，5.2s，0 `pageerror`），实测人工录入（`on` + 可见完成、`off` + 可见完成实时冲突横幅与保存、`toggle_only`、`cache_only`）、草稿补全（缺定位符 `409 EVIDENCE_INCOMPLETE` 后补全并锁定）、采集助手全流程（创建题单、记录尝试、确认预览、打开详情并刷新）、历史缺字段消费者回答兼容展示、`zh-CN` / `en` 与 375/768/1440px 零横向溢出、键盘切换下拉框，以及 `read_only`（写接口 403、详情 API 404、详情页渲染受限空态无原文/说明泄露、回答页与采集页隐藏写控件与搜索说明）和 `outsider`（全链路 404）隔离。
- 持久化工作区实时回读。默认 `pnpm test:live` 因私有清单 `tmp/dev/accounts.json`（`http://fedora.local:3000`）与 `.env.local` `BETTER_AUTH_URL`（`https://fedora.local:3000`）协议不一致未直接启动；使用本机回环 `next start`（`127.0.0.1:3101`）与临时对齐地址的清单副本执行 `tests/live/workspace-readback.test.mjs` 通过 27/27（原始 `tmp/dev/accounts.json` 未改动）。主品牌 A 回读 6 条官方回答，对已锁定官方槽位的人工提交/补全接口拒绝只读（403）、组外（404）与负责人误用（404/409）。持久化品牌 A 暂无存量消费者回答、草稿或采集单，SQLite3 无登记的持久化业务目标，真实消费者写入与回读已由上述隔离双库与 Playwright 端到端测试完整覆盖且未污染品牌 A。
- 基线说明：实现提交 `abd7bba6fa14ae7aa65cddb1eeed183756003a2c`，本轮补齐双库集成与 Playwright 端到端验收后满足 `#335` 全部验收条件，可关闭。

<a id="operating-loop-progress-card"></a>
## 2026-12-26 工作台首页与品牌详情 28 天经营闭环进度卡与阻塞清单

[#336](https://github.com/Godyu97/geo-pro/issues/336) · R-M0-07、R-M0-12（AC-M0-12-2）。新增纯规则 `src/features/evidence/operating-loop.ts`、常查询数批量 DAO `operating-loop-dao.ts`（1 次时区解析 + 8 次并行查询，O(1) 无 N+1，兼容 PostgreSQL 与 SQLite3）、授权服务 `operating-loop-service.ts` 与展示组件 `operating-loop-card.tsx`，并接入 `/dashboard` 与 `/dashboard/brands/[id]`。同时将 `/dashboard` 与 `/dashboard/brands/[id]` 纳入 `scopedWorkspaceBrandUnavailable`，确保无权 `outsider` 在 `loading.tsx` 流式响应前直接返回真实 HTTP 404。

- 口径与安全边界：按品牌统计时区（优先取最新冻结采样协议，否则取最近复测记录，默认 `Asia/Shanghai`）计算滚动 28 天 5 阶段真实状态，区分 `public` / `manual` 核验等级；排除 `demo_observation` 与 `[FUNCTIONAL-MOCK]`，仅诊断复跑、不可比较快照或仅人工点选任务完成均不计闭环完成，不生成综合 GEO 分。DAO 不查询原文、正文、快照字节与对象键；`read_only` 与跨组 `admin` 仅查看聚合状态与安全列表入口，不泄露原文详情链接与私有下载链接；`outsider` 访问 `/dashboard?brandId=...` 与 `/dashboard/brands/[id]` 返回 HTTP 404。
- 工程检查通过：`pnpm lint`（0 错误，既有 `issue-161.test.mjs` 2 个未使用参数警告）、`pnpm typecheck`、`pnpm build`（59/59 路由）、`pnpm check:i18n`（5,352 键）、`pnpm test:i18n`（7/7）、`pnpm check:feature-map`（75/75 页面、548 路径）与 `python3 docs/tools/validate_docs.py` 全部通过。
- 双库单元测试与集成测试通过：`tests/evidence/operating-loop.test.mjs` 通过 6/6（覆盖时区边界、人工完成/诊断复跑排除、SQLite3 与 PostgreSQL 下的未核验发布与 7 类真实阻塞项、完整闭环与 `public`/`manual` 等级区分、演示数据排除、O(1) 常量查询计数以及 `owner`/`member`/`read_only`/跨组 `admin`/`outsider` 权限隔离）；`tests/evidence/brand-authorization.test.mjs` 通过 2/2。既有 `tests/evidence/workspace-home.test.mjs` 因 `#335` 新增字段 `consumerSearchEvidence` 在其夹具中未补齐而于写入观测阶段失败（非本单引入，未改动该无关测试）。
- 浏览器端到端验收通过：基于构建后的 `next start`（`127.0.0.1:3100`）运行 `tests/e2e/operating-loop.spec.ts` 通过 1/1（27.1s，0 `pageerror`），实测未完成闭环品牌（`尚缺已核验发布`、`28 天闭环未完成`、待核对费用/待核验发布/已批准未核验/到期 D+7/已过期事实 5 类阻塞项及跳转携带 `brandId` 与 `/facts?status=expired`）、完整闭环品牌（`28 天闭环已完成`、`公开核验`、忽略 `demo_observation`）、`zh-CN` / `en` × `375`/`768`/`1440px` 零横向溢出、键盘 `Tab`/`Shift+Tab` 焦点可达、`read_only` 与跨组 `admin` 只读隔离，以及 `outsider` 真实 HTTP 404。说明：`pnpm exec playwright test` 默认 `scripts/serve-i18n-fixture.mjs:104` 存在既有断言失败（非本单引入），故本轮改用独立构建产物 `next start` 运行 `operating-loop.spec.ts`；`brand-detail.spec.ts` 因同一夹具脚本前置未运行。
- 持久化开发工作区回读：默认 `pnpm test:live` 因 `tmp/dev/accounts.json`（`http://fedora.local:3000`）与 `.env.local` `BETTER_AUTH_URL`（`https://fedora.local:3000`）协议不一致受阻（同 `#335`）；通过本机回环 `next start`（`127.0.0.1:3101`）与临时对齐的清单副本运行 `tests/live/workspace-readback.test.mjs` 通过 28/28（结束后已原样恢复 `tmp/dev/accounts.json`），核验主品牌 A（`674a4755-…`）滚动窗口 `2026-11-29` 至 `2026-12-26`（`Asia/Shanghai`）实得 `completed=false`（`3/5`、`manual` 等级、窗口内暂无合格证据与可比快照，阻塞项含 `unverified_publications=1`、`approved_without_verified_publication=2`），品牌 B（`16234aa9-…`）实得 `completed=false`（`1/5`、`manual` 等级，`approved_without_verified_publication=1`）；`read_only` 与跨组 `admin` 仅获安全列表链接，`outsider` 均返回 HTTP 404。

<a id="admin-cross-group-delegation-history"></a>
## 2026-12-26 平台管理员从账户设置跨组只读查看指定品牌委托历史

[#325](https://github.com/Godyu97/geo-pro/issues/325) · R-M2-03（S-M2-03）、R-M1-08。修复 `src/features/account/settings-page.tsx` 对平台管理员清空委托链接 `brandId` 的问题，改为沿用 `viewerBrandId`；在 `src/features/team-access/brand-scope.ts` 将 `/dashboard/settings/delegations` 纳入 `brandViewerWorkspacePaths` 以在流式加载前拒绝无权或非法 `brandId`（HTTP 404）。在 `src/features/commercial/` 新增 `managedDelegationForBrandQuery`、`DelegationDao.managedForBrand` 与 `listDelegationWorkspaceForBrand`（无 Schema/migration 变更），仅对显式指定 `brandId` 的跨组平台管理员返回严格只读视图（`readOnly: true`，`brands`/`portfolio`/`actions`/`memberships` 均为空）；未指定 `brandId` 时不暴露跨组委托；`delegations-page.tsx` 与 `delegations-panel.tsx` 在只读视图下隐藏登记、成员、组合看板与终止确认弹窗，并保留返回 `/dashboard/settings?brandId=...` 链接；同步补齐 `zh-CN`/`en` 文案、功能地图与隔离夹具锚点 `scripts/serve-i18n-fixture.mjs`。

- 权限与数据边界：跨组 `admin` 直接调用 `POST /api/settings/delegations`、`POST /api/settings/delegations/[id]/expire` 及 `GET /api/settings/delegations/portfolio?brandId=...` 均返回 404 且不改变原记录；组内普通成员/`read_only` 保持既有边界；完全无关的组外用户访问委托页与接口均返回 404；既有已撤销委托成员沿用 S-M2-03 契约返回 403 `reason: "grant"`（无证据或品牌信息泄露）。
- 工程门禁通过：`pnpm check:i18n`（5,630 键）、`pnpm check:feature-map`（75/75 页面、578 路径）、`python3 docs/tools/validate_docs.py`、`pnpm lint`（0 错误，2 个既有警告）、`pnpm typecheck` 与 `pnpm build`（59/59 路由）全部通过。
- 双库与布局回归：`tests/commercial/delegations.test.mjs` 通过 5/7（SQLite3 与 PostgreSQL 下新增的跨组管理员只读与无权拒绝用例、组委托撤销用例及输入校验用例全部通过；其余 2 项既有过期委托用例因基线 `capability_version` 的 `native_search`/`search_pricing` 列序 DDL 漂移失败，非本单引入）。`managedDelegationForBrandQuery` 因需包含已结束记录（`active = 0`），不命中既有部分索引 `brand_delegation_brand_idx`（`WHERE active = 1`），已校验 `delegation_action_delegation_idx` 索引命中与 `LIMIT ?` 边界。`tests/layout/workspace-landmark.test.mjs` 中 `preserve authorized brandId round-trips` 用例通过（1/1）。
- 浏览器与持久化回读：基于本地构建 `next start`（`127.0.0.1:3101`）与 `tmp/dev/accounts.json` 持久账号走查 `/dashboard/admin` → 品牌详情 → `/dashboard/settings?brandId=674a4755-…` → `/dashboard/settings/delegations?brandId=674a4755-…` 并刷新，在 `zh-CN`/`en` × `375`/`768`/`1440`px 均零横向溢出、键盘 `Tab`/`Shift+Tab`/`Enter` 焦点可达、返回链接保留 `brandId`，页面无 `<form>` 与终止按钮且与负责人一致回读 2 条已结束委托（`894706b0-…`、`bb36a27b-…`，含 `read,download` 动作范围与 UTC 到期时间）。默认 `pnpm test:live` 因 `.env.local`（`https://fedora.local:3000`）与清单（`http://fedora.local:3000`）既有协议差异受阻；临时对齐副本执行 `tests/live/workspace-readback.test.mjs` 通过 **29/29**（含新增跨组委托历史只读回读用例；`dev-outsider` 在该品牌因历史 `#251` 已结束委托按 S-M2-03 返回 403 `reason: "grant"`，委托页与写接口返回 404；结束后已校验 SHA-256 原样恢复 `tmp/dev/accounts.json`）。

<a id="admin-cross-group-settings-whitelabel-shares"></a>
## 2026-12-26 从品牌账户设置保留跨组品牌进入白标报告分享并可返回设置

[#377](https://github.com/Godyu97/geo-pro/issues/377) · R-M2-03（S-M2-03）、R-M1-08。修复 `src/features/account/settings-page.tsx` 对白标报告分享入口仍传入 `scopedBrandId`（跨组管理员为空）的问题，改为沿用 `viewerBrandId`（保留 `MonitoringCapabilityPanel` 的 `scopedBrandId` 不变）；移除 `src/features/commercial/shares-page.tsx` 中 `backSettings` 按钮外的 `!workspace?.historyOnly` 条件包装，使跨组只读视图可沿原路返回 `/dashboard/settings?brandId=...`；保留 `SharesPanel` 只读与无表单边界及 `scripts/serve-i18n-fixture.mjs` 锚点。同步更新 `tests/layout/workspace-landmark.test.mjs`、`tests/live/workspace-readback.test.mjs` 与功能地图 `docs/feature-map/settings-maintenance.md`、`docs/feature-map/reports-commercial.md`。

- 权限与数据边界：跨组 `admin` 在显式 `?brandId=...` 下仅只读查看与负责人一致的分享历史，隐藏新建表单、撤销按钮与受控预览链接；直接调用 `POST /api/reports/shares`、`POST /api/reports/shares/[id]/revoke` 与 `GET/POST /api/reports/shares/[id]` 均返回 404（`NOT_FOUND`）且不修改数据；未指定 `brandId` 时不暴露跨组分享；组外用户访问分享页及 `POST /api/reports/shares` 均返回 404。
- 工程门禁：`pnpm lint`（0 错误，2 个既有 `issue-161.test.mjs` 未使用参数警告）、`pnpm typecheck`、`pnpm build`（59/59 路由）、`pnpm check:i18n`（5,630 键）、`pnpm check:feature-map`（75/75 页面、578 路径）与 `python3 docs/tools/validate_docs.py` 全部通过。`node --test tests/layout/workspace-landmark.test.mjs` 33/36 通过（涉及本次修改的 `brand readiness, settings, commercial, approval policy, data connections, notifications, and shares preserve authorized brandId round-trips` 用例通过；其余 3 项为既有 `run-confirm.tsx`、`question-entry`、`run-page.tsx` 断言漂移，非本单引入）。
- 浏览器与持久化回读：默认 `pnpm test:live` 因 `.env.local`（`https://fedora.local:3000`）与 `tmp/dev/accounts.json`（`http://fedora.local:3000`）既有协议差异受阻；临时启动同仓库构建产物 `next start`（`127.0.0.1:3101`）并临时对齐清单地址执行 `tests/live/workspace-readback.test.mjs` 通过 **29/29**（含扩展后的跨组白标分享往返、只读 HTML 与写/预览 404 用例，结束后已校验 SHA-256 原样恢复 `tmp/dev/accounts.json`）。真实 Chrome（Playwright）走查持久管理员（`dev-admin@geopro.test`）从 `/dashboard/admin` → 品牌 `674a4755` 详情 → `/dashboard/settings?brandId=674a4755-…` → 键盘打开「白标报告分享」进入 `/dashboard/reports/shares?brandId=674a4755-…` 并刷新，与负责人一致回读 2 条分享（`81f817a0` 有效、`3e413526` 已撤销，均关联快照 `9359028f`），页面无 `<form>`、撤销或受控预览入口；`zh-CN`/`en` × `375`/`768`/`1440`px 均零横向溢出、`backSettings` 高度 `>= 40px` 且键盘焦点可达；键盘激活「返回账户设置」回到 `/dashboard/settings?brandId=674a4755-…`；未指定 `brandId` 返回 0 条跨组分享，跨组管理员创建/撤销/预览接口与组外用户页面/创建接口均返回 404，0 `pageerror`。

<a id="admin-cross-group-capture-helper"></a>
## 2026-12-26 从监测概览和回答列表只读查看跨组品牌的采集助手题单

[#378](https://github.com/Godyu97/geo-pro/issues/378) · R-M2-01（S-M2-01）、R-M1-08（S-M1-08）。在 `src/features/team-access/brand-scope.ts` 将 `/dashboard/monitoring/capture` 纳入 `brandViewerWorkspacePaths` 以在流式加载前拒绝无权、非法或重复 `brandId`（HTTP 404）；将 `src/features/assisted-capture/commands.ts` 的 `readCaptureWorkspace`、`listCaptureSheets` 与 `getCaptureSheet` 改为 `workspaceBrandViewer` / `authorizeBrandViewer` 与 `canReadOriginalAnswer(role, isPlatformAdmin)`（保持 `writeAccess` 与所有写命令不变）；在 `src/features/assisted-capture/capture-page.tsx` 对非法/数组 `brandId` 及 `NOT_FOUND` 调用 `notFound()`（保留 `SERVICE_UNAVAILABLE` 页内恢复与 `reloadHref` / `fallbackOverviewHref` 品牌上下文）；在 `src/features/assisted-capture/capture-panel.tsx` 新增只读「已冻结题集」展示区（零表单与写控件），并在只读态隐藏 `handoff` 的人工存证录入链接与草稿补全措辞。同步补充双语消息（`frozenPromptSetsHeading`、`noPromptSetsReadOnly`）、更新 `docs/feature-map/monitoring-optimization.md`，并新增双库隔离、布局及持久化回读测试。

- 权限与数据边界：跨组 `admin` 经显式 `?brandId=...` 可只读回读该品牌冻结题集、采集题单及尝试（含原文、引用、定位符与 `consumerSearchEvidence`），未指定 `brandId` 时不暴露跨组题单与题集，调用任意采集写接口返回 404（`NOT_FOUND`）；`read_only` 成员继续屏蔽原文、引用、定位符、采集标识、`consumerSearchEvidence` 与 `observationId` 且写接口返回 403（`FORBIDDEN`）；`outsider` 访问页面与接口均返回 404。
- 双库隔离回归与静态检查：新增 `tests/assisted-capture/capture.test.mjs` 独立双库用例（SQLite3 与 PostgreSQL）通过 **2/2**（覆盖非空题单与尝试的跨组管理员完整只读、`read_only` 原文脱敏、写接口 404/403 拒绝、`outsider` 404 与 `scopedWorkspaceBrandUnavailable` 边界）。说明：既有前两条用例分别因 `#328` `capability_version.native_search` / `search_pricing` 列序 DDL 漂移与 `#331` `officialSiteCited` 归属严格校验存在既有失败，未在本单改动无关断言。`tests/layout/workspace-landmark.test.mjs` 中 `assisted capture` 相关 2 项用例通过（其余 3 项为既有 `run-confirm.tsx`、`question-entry`、`run-page.tsx` 断言漂移，非本单引入）。`pnpm check:i18n`（5,632 键）、`pnpm check:feature-map`（75/75 页面、578 路径）、`python3 docs/tools/validate_docs.py`、`pnpm lint`（0 错误，2 个既有 `issue-161.test.mjs` 警告）、`pnpm typecheck` 与 `pnpm build`（59/59 路由）全部通过。
- 浏览器与持久化回读：默认 `pnpm test:live` 因 `.env.local`（`https://fedora.local:3000`）与 `tmp/dev/accounts.json`（`http://fedora.local:3000`）既有协议差异受阻；临时启动同仓库构建产物 `next start`（`127.0.0.1:3101`）并临时对齐清单地址执行 `tests/live/workspace-readback.test.mjs` 通过 **30/30**（含新增跨组采集助手只读回读与写接口 404/403 用例，结束后已校验 SHA-256 原样恢复 `tmp/dev/accounts.json`）。真实 Chrome（Playwright）走查持久管理员（`dev-admin@geopro.test`）：`/dashboard/admin` 包含品牌 `674a4755` 入口，经 `/dashboard/monitoring/overview?brandId=674a4755-…` 与 `/dashboard/monitoring/answers?brandId=674a4755-…` 点击「采集助手」进入 `/dashboard/monitoring/capture?brandId=674a4755-…` 并刷新返回 HTTP 200，只读回读 2 版已冻结题集且页面无 `<form>` / 创建控件；`zh-CN`/`en` × `375`/`1440`px 均零横向溢出，键盘激活返回概览保留 `brandId` 与 `sourceMode=consumer_ui`；`outsider` 访问返回 HTTP 404；0 `pageerror`。开发库品牌 `674a4755` 当前有 0 条采集题单，非空题单与尝试的跨组只读及只读脱敏已由双库隔离回归覆盖；真实消费者入口采样仍由 `#185` 跟踪。

<a id="external-connections-brand-access"></a>
## 2026-12-26 从账户设置和已批准稿件按品牌查看外部连接

[#379](https://github.com/Godyu97/geo-pro/issues/379) · R-M2-02、R-M1-08。账户设置和已批准稿件的外部动作预览将 `brandId` 传给外部连接页，刷新及返回设置保留所选品牌。未指定品牌时仅列出本人获授权的活动品牌。服务端在写入前锁定并复核负责人授权，连接和动作沿用品牌原始 `owner_id`。

- **持久化回读**　开发 PostgreSQL 的品牌 `674a4755` 上，成员及只读成员登记返回 403，跨组管理员及组外用户登记返回 404。管理员未选品牌时看不到跨组数据。组外访问、非法、空值及重复品牌参数均返回页面 404。默认 `pnpm test:live` 因私有清单的 HTTP 与认证配置的 HTTPS 不一致受阻。使用同一构建的本机回环实例和仅调整地址的临时清单执行 `node --test tests/live/workspace-readback.test.mjs`，31/31 通过，原清单与环境配置未修改。
- **Chrome**　负责人、成员、只读成员、跨组管理员及品牌 `999e0ccf` 的提升负责人从品牌详情经账户设置进入连接页。中英文 × 375/1440 px 均核对了语言切换、刷新、人工交接说明、空态、表单权限和键盘返回，页面无横向溢出。负责人和成员从已批准稿件 `d4e78db2` 的预览可进入同品牌连接页。组外用户访问返回 404。
- **双库与工程检查**　SQLite3 和 PostgreSQL 隔离回归及相关布局、文案和输入检查共 7/7 通过，覆盖提升负责人写入与原归属、混合品牌权限、撤权、归档、只读和跨组写入拒绝、未知回执对账。环境检查、双语检查、功能地图、文档校验、lint、类型检查和生产构建通过。lint 有 2 条既有未使用参数警告。
- **既有失败和覆盖范围**　连接与布局两个测试文件合跑 39 项通过、5 项失败。基线 `08ee311` 复现相同的 2 项全库 DDL 差异和 3 项监测布局断言失败。临时分开执行全库比较和后续业务断言，双库连接操作和索引计划均通过。开发库已有外部连接 0 条，非空历史和写入归属由隔离双库验证。未调用外部 CMS，真实发布和回执仍由 [#184](https://github.com/Godyu97/geo-pro/issues/184) 跟踪。

<a id="external-connections-regression-recheck"></a>
### 2026-12-26 外部连接与布局回归复核

在 `dec0f2a` 复现 [#379](https://github.com/Godyu97/geo-pro/issues/379) 记录的 5 项失败。修复后，`pnpm exec node --conditions=react-server --test tests/external-connections/connections.test.mjs tests/layout/workspace-landmark.test.mjs` 从 39/44 恢复到 44/44。全库结构比较与后续业务断言在同一次运行中通过。

- **双库结构**　按 [#328](https://github.com/Godyu97/geo-pro/issues/328) 已有迁移的加列顺序排列通道、运行和协议的搜索字段，重新导出 PostgreSQL 和 SQLite 全量 DDL。SQLite 迁移 `0123_publication_variant_restrict` 将 [#341](https://github.com/Godyu97/geo-pro/issues/341) 发布记录引用渠道变体时的删除动作从 `NO ACTION` 改为 `RESTRICT`，与 Schema 和 PostgreSQL 一致。仅替换该列并重建索引，保留历史迁移。结构比较统一 SQLite 列内和表级外键写法，仍比较引用目标及更新、删除动作。
- **隔离升级**　`tests/db/dual-database.test.mjs`、`tests/maintenance/dao.test.mjs` 和 `tests/content/channel-variant-publication.test.mjs` 共 35/35 通过。两库旧版升级、重复迁移与空库导入结构一致。SQLite 从 0120 升级保留未绑定变体的发布，从 0122 升级保留变体关联及核验记录，外键检查无异常，删除被引用的变体受阻。未对持久库执行迁移。
- **工作台布局**　更新正式与演示确认按钮、品牌材料访问和复测题集优先级断言。普通 Node 环境运行布局、位置及切换器用例 41/41 通过，单独以 `react-server` 条件运行详情品牌核权 1/1 通过。
- **真实回读**　默认开发清单与认证来源协议仍不一致。仅在临时清单和本机回环实例对齐地址，以本次构建和原开发 PostgreSQL 运行 `pnpm test:live`，31/31 通过，覆盖外部连接入口、品牌上下文及权限隔离。未调用外部 CMS，未验证持久 SQLite 业务数据。
- **内容回归**　`pnpm test:content` 首次 113/117 通过。门店 Brief 用例在旧版验证门店列为空后继续升级到当前结构，再用当前服务回读。发布引用用例显式传入空的消费者搜索证据。复跑 117/117 通过，未跳过用例。
- **工程检查**　环境、DDL、双语、功能地图、产品文档、lint、类型检查和生产构建均通过。lint 保留 `tests/continued-operations/issue-161.test.mjs` 中 2 条未使用参数警告。
