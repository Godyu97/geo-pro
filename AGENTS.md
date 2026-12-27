# GeoPro 工程约定

中国大陆品牌 AI GEO 平台。建档 → 采样 → 核查证据 → 交付内容 → 核验发布 → 同口径复测。
Node 24 LTS（[版本](.node-version)）、[固定 pnpm 与脚本](package.json)，[本地开发](README.md#local-development)。
模块化单体。Next.js App Router、React、TypeScript strict、Tailwind、shadcn/ui。外部输入用 Zod。
`src/app` 组合服务端页面和薄路由，交互局部用 Client Component。`src/features` 管用例和 DAO，`src/lib` 管基础设施。
Drizzle 保持 PostgreSQL / SQLite3 语义一致。Redis 只存可重建读缓存，文件用私有 S3。

## 执行边界

- 保护已有文件和未提交改动。提交、推送、发布、部署、生产及破坏性操作、外部调用和费用须明确授权。
- 不擅自推进其他阶段、恢复已删需求或改合同迁就实现。禁止以 `push` 代替迁移或改写历史迁移。
- 不为过门禁改无关代码、放宽类型、校验或 lint。新增依赖、全局状态、服务、队列、锁或 Worker 先证必要性。
  [构建脚本授权](pnpm-workspace.yaml)保持最小。
- DB、Auth、服务配置和凭据限 `server-only`。凭据禁止硬编码、用 `NEXT_PUBLIC_*` 公开或在日志和输出泄露。
  文档只写配置名与占位符，不写内网地址和生产连接信息。连接串、内部堆栈不得下发。
- 私有页面、API、Server Actions 各自用 Better Auth `getAuth().api.getSession` 或封装验会话。
  再核对 group、品牌归属和动作权限。平台角色仅 `admin` / `user`。客户端、Cookie 存在、输入 ID 和布局鉴权均不能替代核权。
- 默认 `zh-CN`，支持 `en`。界面语言独立于品牌、采样语言、币种和统计时区。
- 禁止虚构账号、品牌、证据、业务结果或验证。产品不加测试旁路，自动化放 `tests/` 或 `scripts/`。

## 按需定位

已知目标直读就近 `AGENTS.md`，缺实现链才查同目录 README 对应行。复杂任务只沿直接依赖扩展。
限定目录用 `rg`、符号或 LSP 局部读。禁止无目的全仓扫描、预读全部文档或技能。未变不重读。
大 JSON 按 ID 取字段，日志先查错误摘要，`git diff --stat` 后只取相关片段。
压缩后先恢复目标、约束、已证事实、进度、修改文件和待验项，只补缺口。

- 按未知项选 [页面与 API](docs/feature-map/README.md)、[动作与符号](docs/architecture/code-index.md)
  或[跨域数据流](docs/architecture/code-map.md)。
- 按章查 [数据平台](docs/references/data-platform.md)、[Web、双语与外部调用](docs/references/web-and-service-boundaries.md)
  或[维护授权](docs/architecture/maintenance-access.md)。
- 需求按 [产品入口](docs/README.md) 和 [映射](docs/product-map.json) 查目标及直接依赖。
  仅追溯时读历史。冲突记来源和影响，以现行合同为准。
- `.agents/skills/<名称>/SKILL.md` 按需选用。Schema 或迁移用 `database-change`，
  调研或界面设计用 `product-design`，GitHub 工单用 `issue-delivery`。
- 仅明确采用 OpenSpec 时查[配置](openspec/config.yaml)，用 `openspec list --json` 核对根和活动变更，只取相关规格与技能。

## 验证与交付

- 代码或配置改动在根目录必跑 `pnpm lint`、`pnpm typecheck`、`pnpm build`。
- 按改动叠加模块 Verification 和 [verify-delivery](.agents/skills/verify-delivery/SKILL.md) 门禁，
  含文档、页面、双语、双库、真实回读及获准发布。
- 账号、业务和服务测试只用 `tmp/dev/README.md`、`tmp/dev/accounts.json` 登记的持久化开发资源，正常入口回读，脱敏留证。
- 交付说明改动、取舍、命令与实际覆盖，分列工程和业务验收、失败、受阻、未验及下一步。阶段任务同步 `docs/tasks/`。
