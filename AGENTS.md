# GeoPro 工程宪章

## 项目定位与技术栈

GeoPro 是面向中国大陆品牌经营者的 AI GEO 监测与优化平台。
主用户路径是建档、采样、核查证据、交付内容、核验发布和同口径复测。

- 使用 Node 24 LTS（以 [`.node-version`](.node-version) 为准）与 [`package.json`](package.json) 固定的 pnpm。
- Web 采用 Next.js App Router、React、TypeScript strict、Tailwind CSS 和 shadcn/ui。外部输入使用 Zod。
- 数据使用 PostgreSQL 或 SQLite3、Drizzle ORM 与 Better Auth。Redis 提供可重建读缓存，业务文件使用私有 S3 兼容存储。
- 界面支持 `zh-CN` 和 `en`，默认 `zh-CN`。界面语言独立于品牌、采样语言、币种和统计时区。
- 平台账号角色为 `admin` / `user`。按 group、品牌和具体动作核权。 [产品权限合同](docs/02-产品需求文档-PRD.md)
- 阶段、授权范围和实测进度从 [产品入口](docs/README.md) 与 [交付记录](docs/tasks/delivery-progress.md) 查阅。

## 目录边界

| 目录 | 职责 |
| --- | --- |
| `src/app/` | App Router 路由、布局、Metadata、页面组合和薄 Route Handler |
| `src/features/<domain>/` | 领域用例、服务、DAO、校验和交互。优先读取目标目录就近的 `AGENTS.md` |
| `src/lib/` | 认证、数据库、模型、缓存、对象存储、HTTP 和多语言基础设施 |
| `src/components/ui/`、`src/components/layout/` | 基础 UI 和页面壳层 |
| `src/hooks/`、`src/types/` | 复用的交互 Hook 和跨目录类型 |
| `drizzle/` | 已版本化的双方言迁移、快照、日志和全量 DDL |
| `tests/`、`scripts/` | 真实数据回读、历史回归用例、验证与受控运维工具 |
| `docs/`、`openspec/`、`.agents/skills/` | 产品合同与工程参考、明确采用的规格变更、按需任务技能 |

保持模块化单体。页面默认使用 Server Components，浏览器状态和事件缩在需要交互的 Client Component。
DB、Auth 实例、服务端配置及凭据读取必须保留 `server-only`。
私有页面、API 和 Server Actions 必须单独校验服务端会话（`auth.api.getSession` 或现有封装）和资源归属。
跨领域依赖、入口与主链路从 [代码地图](docs/architecture/code-map.md) 定位。

## Commands

从仓库根目录运行。包脚本以 [`package.json`](package.json) 为准，开发环境接入见 [README](README.md#local-development)。

### 安装、启动与基础门禁

```bash
pnpm install --frozen-lockfile
pnpm env:check
pnpm dev
```

- 先显式配置开发数据库、Redis、S3 与认证。缺少或过期的 Schema 按 [数据库变更技能](.agents/skills/database-change/SKILL.md) 迁移到明确目标。
- 代码或配置改动执行以下三个命令。

```bash
pnpm lint
pnpm typecheck
pnpm build
```

- `pnpm build` 验证生产构建，可独立于开发服务运行。
- `pnpm start` 在构建后启动生产模式，并校验运行配置。对外发布须有对应授权。
- 只有需要模型实测时执行 `pnpm env:check --probe-ai`，先核对服务范围和费用。

### 测试和按变更触发的检查

| 变更或范围 | 入口 |
| --- | --- |
| 真实账号与品牌回读 | `pnpm test:live` |
| 单一真实数据测试文件 | `pnpm exec node --test tests/live/workspace-readback.test.mjs` |
| 双语消息与参数 | `pnpm check:i18n` |
| 双语及浏览器用户行为 | 使用 `tmp/dev/` 登记的账号打开模块正常入口，操作并回读 |
| 路由、模块目录和重要弹窗 | 更新对应功能地图行，执行 `pnpm check:feature-map` |
| 产品文档变更或核验 | `python docs/tools/validate_docs.py` |
| Schema 或 migration | 审核并生成双方言产物，执行 `pnpm db:ddl:check` |
| 运行中的开发实例认证 | `pnpm test:live` 的真实会话、只读和组外用例 |
| 双库结构和数据兼容 | `pnpm db:ddl:check`，数据行为在获准的真实数据目标分别核实 |

所有涉及账号、业务记录或服务的测试使用 `tmp/dev/README.md` 与 `tmp/dev/accounts.json` 说明的持久化开发资源。
模块命令从目标 `AGENTS.md` 的 Verification 选用。核对测试覆盖和已授权的目标，缺少真实数据时报告实际未覆盖范围。
登录、权限、记录回读和浏览器走查的操作边界见 [交付验证技能](.agents/skills/verify-delivery/SKILL.md)。

### 规格工作区

```bash
openspec list --json
openspec validate --specs
```

从仓库根目录确认实际根和活动变更。CLI 和生成技能入口按团队工具配置核对。
活动工件和验收证据按已确认的 OpenSpec 工作流关联。归档前回读适用检查结果。

## Things to Avoid

### 授权和改动范围

- 禁止未经明确授权 commit、push、发布、部署或执行破坏性操作。保护用户已有文件与未提交改动。
- 禁止静默改动生产数据，用 `push` 替代迁移，或绕过审核生成与替换历史迁移。
- 禁止擅自推进计划中的其他阶段任务、按历史资料恢复已删除需求，或修改产品合同来迁就实现。
- 禁止以通过门禁为理由改无关代码、放宽 TypeScript strict、删去有效输入校验或禁用有效 lint 规则。
- 未验证必要性前，禁止扩展依赖、全局状态、微服务、队列、锁或 Worker。保留 [pnpm 构建脚本授权](pnpm-workspace.yaml) 的最小范围。

### 数据、安全和结果

- 禁止在源码硬编码或在输出及测试日志泄露真实凭据。治理文档只记录配置名和占位符，禁止写入密钥、Token、内网 IP 或生产连接信息。
- 禁止使用 `NEXT_PUBLIC_*` 载入秘密，或把连接串、会话凭据、服务配置和内部堆栈交给浏览器。
- 禁止用客户端状态、Cookie 存在性、请求传入 ID 或布局鉴权代替服务端会话和动作授权。
- 禁止在产品代码增加测试页、试点页、临时调试路由或产品不需要的旁路。自动化回读放在 `tests/` 或 `scripts/`。
- 禁止为开发测试捏造账号、品牌、证据或业务结果。已有历史用例用于追溯相应契约和证据。
- 禁止伪造监测、趋势、客户评价、排名、提升比例或已执行验证。工程检查与业务验收分别登记。
- 禁止以缺少真实邮件网关阻塞开发和联调。开发邮件与严格隔离的边界见 [认证模块](src/lib/auth/AGENTS.md)。

### 上下文边界

- 禁止任务启动时递归预读 `.agents/`、`docs/`或 `openspec/`。
- 禁止把未验证实现、目标、交付状态和历史快照当成当前合同。
- 禁止在多处维护同一条现行规则。保留规范正文与任务触发路由。

## 按任务加载

开始时只需本文件和用户当前任务。根据改动位置显式读取目标模块的就近约定。
跨领域改动再读取受影响调用方。任务压缩后恢复目标、已确认约束、进度和待验证项。

| 任务触发条件 | 下一处 |
| --- | --- |
| 找用户入口、跨模块依赖或主数据流 | [代码地图](docs/architecture/code-map.md) |
| 找入口到权限、用例、DAO 和结果的实现链 | [代码索引](docs/architecture/code-index.md)，再打开目标模块的实现说明 |
| 找目标页面、弹窗、交互组件或 API | [功能地图](docs/feature-map/README.md) 中对应域的分表 |
| 账号会话、品牌归属和职责 | [Auth](src/lib/auth/AGENTS.md)、[品牌](src/features/brands/AGENTS.md) 或 [团队访问](src/features/team-access/AGENTS.md) |
| 监测执行、费用或证据下钻 | [监测](src/features/monitoring/AGENTS.md) 或 [证据](src/features/evidence/AGENTS.md) |
| 诊断、审核、导出、发布核验 | [优化](src/features/optimization/AGENTS.md) 或 [内容](src/features/content/AGENTS.md) |
| 快照、正式观察、干预和复测 | [报告](src/features/reports/AGENTS.md) 或 [正式复测](src/features/formal-retest/AGENTS.md) |
| DAO、索引、Redis、S3 或隔离服务 | [数据平台参考](docs/references/data-platform.md) 的对应章节 |
| Web 安全、多语言、模型接入或公开页抓取 | [Web 与服务参考](docs/references/web-and-service-boundaries.md) 的对应章节 |
| 维护身份、服务端授权命令 | [维护身份与受控授权](docs/architecture/maintenance-access.md) |
| 需求调研、产品取舍或界面设计图 | [产品调研与设计技能](.agents/skills/product-design/SKILL.md) |
| 页面视觉改版 | [全站 UI 合同](docs/ui-design/README.md) 与目标域验收 |
| GitHub Issue、队列或状态流转 | [Issue 交付技能](.agents/skills/issue-delivery/SKILL.md) |
| Schema 生成、迁移与全量 DDL | [数据库变更技能](.agents/skills/database-change/SKILL.md) |
| 实测、验证或已获授权的发布 | [交付验证技能](.agents/skills/verify-delivery/SKILL.md) |
| 产品需求、指标口径和阶段验收 | [产品入口](docs/README.md) 与 [需求追溯](docs/product-map.json)，按目标 ID 下钻 |
| 已明确采用 OpenSpec 的变更 | [OpenSpec 配置](openspec/config.yaml) → 所选活动变更与适用主规格 |

[产品合同](docs/README.md) 定义业务要求，仓库配置、代码和执行结果证明当前实现。
有实质冲突时记下来源及受影响范围，按已确认的授权和安全边界继续独立工作。
历史初始化、归档和其他待办仅在任务具体需要时加载。

读 `docs/product-map.json` 时只定位目标需求和直接依赖。阶段状态查对应记录，适用的证据口径继续从实际需求与验收条目取得。

## Definition of Done (DoD)

### 实现与边界

- [ ] 用户可观察的目标、变更范围和直接依赖已核对，现有调用与历史数据的兼容行为有依据。
- [ ] 涉及资源动作时已核对服务端会话、用户或品牌范围、失败反馈及必要的重试边界。
- [ ] 涉及页面时已核对双语消息、布局、状态和键盘操作，并更新适用功能地图。
- [ ] 涉及 Schema、DAO 或缓存时，已按变更核对两库路径、SQL/索引、事务、失效及 DDL。

### 验证与交付

- [ ] 实际运行适用检查，记录命令、结果、失败、未配置与环境受阻项。
- [ ] 没有运行的检查有明确状态。对于双库、双语或真实通道，记录实际覆盖的环境与范围。
- [ ] 数据依赖型测试和业务验收使用私有交接说明中的真实持久化资源，从正常入口操作并保存脱敏回读证据。
- [ ] 外部调用、发布、费用及正式观察按实际授权和证据登记，缺少前置时标明受影响范围。
- [ ] 文档的路径、任务路由、测试命令与权威正文一致，历史记录和未提交工作得到保护。
- [ ] 交付说明包含完成内容、改动与取舍、验证结果、限制和下一步。阶段任务同步其 `docs/tasks/` 记录。
