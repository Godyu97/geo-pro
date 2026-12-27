# GeoPro 代码地图

跨域问题查[领域归属](#domains)或[主链路](#flow)。已知动作可直接查[符号](code-index.md)，已知路由查[对应行](../feature-map/README.md)。

## Entrypoints

| 用户入口 | 跨目录定位 |
| --- | --- |
| `/`、`/login`、`/account-access` | 官网和账号入口在 App Router 的公开路由组。首页按服务端会话分流，登录和账号恢复从账号领域进入 Better Auth |
| `/dashboard` | 工作台布局核验会话。首页按当前品牌读取证据概览，导航跨监测、优化、内容到报告 |
| `/dashboard/admin`、`/dashboard/maintenance` | 前者使用平台管理员的跨组管理和审计，后者使用独立维护权限。两入口有不同身份和动作范围 |
| `/api/*`、页面内 Server Actions | App Router 把外部请求交给领域入口。入口独立核验来源、会话、目标资源与动作 |
| `/api/health` | 存活状态。开发依赖连通由预检入口核对 |

<a id="domains"></a>
## 领域归属

下表目录相对于 `src/features/`，会话和来源归 `src/lib/auth/`。
共用界面查 `src/components/ui/` 和 `src/components/layout/`。复用 Hook 放 `src/hooks/`，跨域类型放 `src/types/`，领域类型就近保留。
双方言迁移、快照、日志与全量 DDL 在 `drizzle/`，见[配置路径](../references/data-platform.md#database-setup)。

| 概念 | 主要目录 | 决策边界 |
| --- | --- | --- |
| 品牌与资料 | `brands/`、`brand-facts/`、`prompts/` | 建档和生命周期归品牌，事实资格与已冻结题目由各自领域维护 |
| 身份、组与品牌动作 | `account/`、`team-access/`、`admin/`、`maintenance/` | 会话定位操作者，品牌作用域决定普通权限，跨组管理和维护各有独立入口 |
| 采样计划、运行、额度 | `sampling-plans/`、`monitoring/`、`capabilities/`、`quotas/` | 计划确定边界，运行登记冻结范围与尝试，通道资格和成本独立核验 |
| 回答、引用、证据概览 | `evidence/`、`competitors/`、`assisted-capture/` | 保存观察、原文、语义判定与派生读模型，采样轨道分别统计 |
| 优化与内容交付 | `optimization/`、`content/`、`asset-reuse/` | 从证据提出行动，内容审批和交付绑定版本，回填与公开核验各留证据 |
| 报告、复测与反馈 | `reports/`、`formal-retest/`、`business-feedback/` | 报告冻结实际范围，正式观察控制窗口、干预与可比性，反馈单列归因 |
| 文件、分享与外部动作 | `stored-objects/`、`data-exports/`、`commercial/`、`external-connections/`、`data-connections/`、`assistant/` | 所属领域确认权限与状态，适配器处理存储、对外读取、连接和费用 |

## 依赖方向与红线

- App Router → 领域用例及 DAO → 数据库、缓存、存储和外部端口。跨域读复用所有者的范围校验与查询，状态变更归写入域。
- Auth 装配是窄例外，创建账号与更新称呼会回调账号和团队领域。操作者与数据归属人分开，查看、下载、审批、维护各验所需权限。
- 持久化状态派生读模型，提交后失效。对象字节在私有存储，权限与业务元数据在数据库。下载入口重新核权。
- 模型、公开页与授权连接走各自端口，费用预留、回执、人工确认及失败状态由用例维护。

<a id="flow"></a>
## 主链路数据流

1. **建档与冻结范围**　当前账号识别操作者和品牌空间。有效事实、实体版本和冻结题集形成监测输入。
2. **登记与执行**　通道能力、轨道、地区、联网条件及预算决定可执行范围。运行保存槽位、尝试和实际费用状态，官方回执和人工记录各自进入证据。
3. **存证与诊断**　原文与分析记录保持可追溯。证据概览按业务 scope 聚合并支持下钻。确认后的行动草案进入任务，已有确定性诊断使用自身的生成契约。
4. **交付与验证**　Brief、稿件、审批指纹与交付包绑定版本。用户回填发布，核验记录给出证据等级和生效点。
5. **比较与报告**　复测使用已确立的生效点和同口径窗口。正式观察管理干预、检查点及资格，报告冻结成员和当时结论供回读或授权分享。

[指标与证据合同](../07-指标与证据合同.md) · [数据平台参考](../references/data-platform.md) · [Web 与服务边界](../references/web-and-service-boundaries.md)
