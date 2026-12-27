---
scope: GeoPro 的双库 DAO、迁移产物、Redis 读缓存与私有对象存储
applies_to:
  - src/lib/db/
  - src/lib/cache/
  - src/lib/storage/
  - src/features/
  - drizzle/
last_verified: 2026-12-09
---

# 数据平台参考

| 改动 | 首读章节 |
| --- | --- |
| 本地服务、启动或诊断 | [开发服务](#development-services) |
| 新查询、资源隔离或事务 | [DAO 与双方言](#dual-database) |
| 列表、汇总、慢查询或索引 | [查询与索引](#query-design) |
| Redis、缓存投影或写后失效 | [缓存合同](#cache-contract) |
| Schema、迁移、空库部署或恢复 | [迁移与全量 DDL](#database-setup) |
| 附件、下载、导出或对象清除 | [私有对象存储](#object-storage) |

按表中锚点取目标小节。仅需回归判例时再查相邻样板。业务值、生命周期和可见性按[产品合同](../README.md)与模块约定。

<a id="development-services"></a>
## 开发服务

- 进程环境或 gitignored 的 `.env.local` 显式指向已选的数据库、Redis、S3 兼容存储和认证服务。占位配置由根 `.env.example` 提供。
- PostgreSQL 是默认后端类型，连接必须配置 `DATABASE_URL`。SQLite 显式选 `DATABASE_PROVIDER=sqlite` 并配置 `SQLITE_PATH`，读该文件。
- 常规应用配置 `REDIS_URL`。进程内缓存使用显式的 `GEO_CACHE_DRIVER=memory`，供隔离验证。
- 对象存储使用 `S3_ENDPOINT`、`S3_REGION`、`S3_BUCKET`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY`。浏览器预签名另见 [存储配置](#object-storage)。
- 会话来源和密钥配置见 [认证与来源](web-and-service-boundaries.md#auth-boundaries)。AI 探针只在需要确认模型连通时启用。

| 命令 | 作用和边界 |
| --- | --- |
| `pnpm dev`、`pnpm start` | 启动前核对所需配置。生产启动读取生产模式的 Next.js 配置 |
| `pnpm env:check` | 读取所选库的认证与品牌表，写读并清理 Redis 临时键和 S3 探针对象 |
| `pnpm env:check --probe-ai` | 在常规预检之外发起通用 Responses API 冒烟请求。核对获准服务和费用后执行 |
| `pnpm test:live` | 从 `tmp/dev/` 所述的持久化开发账号和品牌，在已启动的应用执行真实回读 |

配置语义核对 `scripts/check-dev-env.mjs` 与各服务配置解析器。预检报告可用性和预期修复线索，日志保持脱敏。

同一个开发实例持续用于真实业务测试与验收。结构导入按空库验证。涉及恢复、清除或升级演练时，使用为该操作明确获准的目标与真实数据副本。目标故障按所选后端定位，应用保留原连接目标和数据。

<a id="dual-database"></a>
## DAO 与双方言

### 权威输入

- DAO 只收校验过的值和服务端授权范围。按用户、归属人或品牌过滤，包括外部 ID 查询。跨品牌关联核对两端归属。
- 业务查询、聚合和事务归 feature。`src/lib/db/` 适配驱动与值转换，保持 ID、版本、状态、排序和错误语义一致。
- 按用例选择表、约束或结构化快照，优先复用满足业务隔离的结构。

### 方言兼容

- 各方言维护自己的 Schema、迁移日志和 DDL 产物。新 Schema 要进入实际使用的双方言迁移配置。
- 审查日期与时间偏移、整数最小金额单位、布尔和 unknown、JSON、排序与空值。查询投影按同一合同转译。
- 审查唯一约束、外键、批量参数上限、冲突写入及锁竞争。SQLite 连接需实际启用外键，验证插入及删除的约束结果。
- SQLite 使用 Node 24 内置驱动和 Drizzle proxy。运行请求要求目标文件存在，常规文件连接的 busy timeout 为 3 秒。
- Better Auth 使用官方 Drizzle Adapter。生成端和运行时分别验证 provider、Schema 与会话撤销链。

### 事务与重试

- 用例负责事务范围，参与本次原子写入的 DAO 共享事务连接。
- 将版本校验、幂等登记及依赖它们的业务写入放在同一提交边界。处理锁竞争、重复键及回滚后可见状态。
- 对已提交结果或未知结果先回读，再决定是否重试。重试保留操作归属、输入指纹以及已成功部分。
- 有外部费用、对象存储或网络调用时，用对应领域的预留、完成回执与补偿合同确定事务顺序。
- 结构与行为证据分开核对，见[证据范围](#database-evidence)。

**样板**　用 `src/lib/db/connection.ts` 理解查询与事务边界，用 `src/lib/db/sqlite.ts` 查 SQLite 驱动行为。历史迁移对照见 `tests/db/dual-database.test.mjs`，现行真实回读见 `tests/live/workspace-readback.test.mjs`。

### 兼容层的验证样板

| 相同的业务输入 | 分别核对的持久状态 |
| --- | --- |
| 含 Unicode、空值或未知条件的旧记录 | 读取、排序和导出与该业务版本一致 |
| 另一个品牌提交有效对象 ID | 查询始终限定在已授权的作用域 |
| 读取旧迁移创建的行 | 升级保留归属、原版本及可回读的引用 |
| 重复提交同一操作与修改过的输入 | 已记录结果、冲突结果和数据条数各符合合同 |
| 写事务出现唯一冲突或锁竞争 | 实际提交或回滚可回读，重试保留业务边界 |
| 列表末页和同排序键的数据 | 两种后端返回稳定顺序，游标续页覆盖实际边界 |

用现有 DAO 专项落证。例如品牌保留与清除分别挂接版本和查询计划，支持恢复和证据概览分别覆盖其缓存失败边界。

[品牌双库记录](../tasks/B04-brand-onboarding.md) · [维护双库记录](../tasks/B08-maintenance-access.md)

<a id="query-design"></a>
## 查询与索引

### 批量读取和写入

1. 标出每个调用方实际读取的键、关联、排序和聚合。优先用 JOIN、集合查询、`IN` 批读或分组聚合后映射结果，避免逐项追加 SQL。
2. 只投影当前页面或用例需要的字段。列表设分页上限与稳定排序，大列表按需要使用游标。
3. 过滤、分页和可下推的聚合交给数据库。相互独立且无法合并的查询可以有界并发，评估连接池和 SQLite 写锁。
4. 批量写入按双方言的参数和语句大小限制分块。明确冲突键、部分失败状态和可重试范围。
5. 绑定查询参数，动态字段、排序列和方向用白名单。审查真实过滤和关联上的 `EXPLAIN` 或 SQLite `EXPLAIN QUERY PLAN`。

### 表和索引审查

- 新表说明归属、版本、保留与删除期限、主要查询路径以及现有结构无法承接的原因。
- 精简表数时保护不可变原文、独立状态、唯一性、权限隔离、幂等和版本追溯。认证表保留生成形态。
- 对必要的主键、唯一规则、关联和查询路径审查索引。复合索引按实际过滤与排序选择列顺序。
- 比较覆盖查询、排序和写入代价。小表的合理扫描可保留，重复和低收益索引须有用例依据。
- JSON 适合低频扩展或不可变快照。经常过滤、关联或约束的值保留可有效查询的结构。

### 查询验证记录

- 给出代表性规模、SQL 次数、执行计划和耗时，比较列表规模增大后的查询次数，对照 SQLite 与 PostgreSQL。
- 明确查询的实际索引、分页或批处理界限与部分失败语义。样本规模与延迟使用获准环境的实际数据。
- 查询计划用所选后端与实际授权范围核对。旧查询计划用例可用于定位需要重点检查的路径。

<a id="cache-contract"></a>
## 缓存合同

### 权限、命名与有效性

- 缓存入口是 `src/lib/cache/store.ts`。证据概览及支持定位使用该入口，权威结果由数据库及已保存原文决定。
- 读取缓存前验证资源权限，撤销权限或删除资源后旧投影也须被拒绝。按实际权限边界确定用户、品牌、对象版本和查询范围。
- 指标 key 纳入完整统计 scope 与适用规则版本。业务证据键保留业务 scope，已渲染的展示内容按 [locale 隔离](web-and-service-boundaries.md#locale-cache)。
- 约定 miss、缓存空值、序列化格式、TTL 单位与过期行为。缓存投影只包含用例所需字段，证据、预算、幂等和审批记录持久化。
- 支持定位先从数据库核验运维权限与对象存在性，再读取脱敏投影。投影与当前记录不符时丢弃。

### 更新与故障

- 数据库提交后失效受影响的键或切换版本键。事实、内容、分析版本修订和清除均要查找涉及的派生读模型。
- 失效失败记录并按当前用例绕过、重试或用 TTL 限制陈旧窗口。对调用方保留实际提交结果。
- 可重建读模型在 Redis 未配置或暂不可用时按用例回源并记录故障。运行时仍以 Redis 为配置驱动。
- memory 仅在显式选择时使用，状态限单进程，重启清空。共享原子状态若获授权需要独立定义一致性和失败行为。
- 核对 Redis 多实例读取和跨实例失效，也核对 memory 容量、TTL 和重启。命中收益与查询计划分别验证。

**样板**　概览键、校验和与失效见 `src/features/evidence/overview-cache.ts`。测试可观察命中、miss、过期、版本与品牌隔离、提交后读，以及 Redis 中断和恢复。

[证据概览缓存验收](../tasks/M0-35-evidence-overview-cache.md) · [支持定位验收](../tasks/B14-support-recovery.md)

### 投影样板的作用域区别

| 投影 | 授权与失效依据 |
| --- | --- |
| 支持定位 | `src/features/support/read.ts` 按 `support:v1` 与操作号读取脱敏投影。每次重新从数据库核验权限及当前信息，副本不一致即替换或丢弃 |
| 证据概览 | 已授权用户和品牌使用按版本、来源、通道和条件划分的聚合。写后失效影响对应品牌，缓存分块的范围和摘要须通过校验 |

- 支持缓存只存最小运维元信息。客户正文、附件和私人报告归业务数据源。
- Redis 恢复时用已有授权记录检查旧条目的实际作用域和可见时间。历史 memory 用例可核对原接口约束。
- 同一改动影响渲染和原始聚合时分开验证展示 locale 与原始业务范围。

<a id="database-setup"></a>
## 迁移与全量 DDL

| 后端 | 生成配置 | 迁移与日志 | 全量 DDL |
| --- | --- | --- | --- |
| PostgreSQL | `drizzle.config.ts` | `drizzle/`、`drizzle/meta/` | `drizzle/ddl/postgresql.sql` |
| SQLite3 | `drizzle.sqlite.config.ts` | `drizzle/sqlite/`、`drizzle/sqlite/meta/` | `drizzle/ddl/sqlite.sql` |

- Schema 是目标结构。应用初始化、升级走已审核迁移，全量 DDL 只含结构，不带客户数据和迁移历史。
- `auth.schema.config.ts` 复用 `src/lib/auth/options.ts`，生成不连运行库。认证 CLI 版本与参数见 `scripts/database.mjs`。
- SQLite 依 journal、解析器和校验和在一个 `BEGIN IMMEDIATE` 事务内迁移并记账，历史校验和不符拒绝。
- `scripts/export-ddl.mjs` 用本地 Drizzle Kit 离线导出。生成失败保留该方言原产物，检查模式比较仓库快照。
- 生成、SQL 审核、目标库选择和验证命令归 `.agents/skills/database-change/SKILL.md`。涉及导入、恢复才查[操作边界](#database-operations)。

<a id="database-evidence"></a>
### 证据范围

- DDL 比较结果证明快照与 Schema 一致。升级和空库对照另提供真实数据库证据。
- 一次仅迁移一个目标后端。验证双库时分别记录环境、实际 migration 范围、历史表与结构。
- 对空库核对表、列、外键、唯一规则和索引。需要持续管理的库还要验证迁移历史和重复启动行为。
- 数据行为按本次确实运行的真实数据目标分别记录。历史双库脚本的产物用于核对既有结构证据。

<a id="database-operations"></a>
### 独立服务、导入与恢复

- 独立开发 PostgreSQL 使用 `compose.yaml` 的回环 profile。私有 env 提供 `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`、`GEO_POSTGRES_PORT`。指定实际 env 文件，应用连接同一实例。
  `docker compose --env-file /path/to/private-compose.env -p geo-pro-local --profile local-postgres up -d postgres`
- 隔离空库导入需确认目标。PostgreSQL 客户端安全配置连接后用 `psql -X -v ON_ERROR_STOP=1 --single-transaction -f drizzle/ddl/postgresql.sql`，SQLite 启用外键后显式开启事务整批执行。接管前核实真实结构并拟定迁移基线。
- 恢复含已删除品牌的备份时隔离[重放清除决定](../tasks/B07-brand-purge.md#backup-replay)，验证旧下载不可见再考虑开放。清除清单和账务恢复资料分别保管。

[双库结构与升级记录](../tasks/M0-38-dual-database-verification.md)

<a id="object-storage"></a>
## 私有对象存储

### 数据与权限

- S3 适配在 `src/lib/storage/`，用户业务对象的元数据、权限与字节生命周期由 `src/features/stored-objects/` 和所属领域协同管理。
- 私有对象访问以应用记录为准。业务接口用不透明标识定位，重新验证会话、品牌、对象状态与该动作的权限。
- 元数据和私有字节分别保存。摘要用于确认读回的字节和已批准、已生成或已冻结的产物一致。
- 已导出的报告或交付包维持其原始指纹和原字节。修订创建对应版本，下载时以当前授权决定可见性。
- 品牌容量按对象合同核算待完成与就绪对象。回滚和回收后重新核对占用，避免把部分成功解释成可下载。

### 端点和生命周期

- SeaweedFS 和阿里云 OSS 共用 S3 协议合同。按现有适配设置路径风格，SeaweedFS 使用 `S3_FORCE_PATH_STYLE=true`，阿里云 OSS 使用 `false`。
- 服务端上传和浏览器下载可使用不同端点。需要预签名时，通过 `S3_ENDPOINT_BROWSER` 配置客户端可达的 HTTP(S) 端点，并实测可达性。
- 预签名 URL 只在获准的一次下载流程发给客户端。保存业务对象标识和摘要，避免把临时签名或对象存储凭据持久化到业务输出和日志。
- 对象写入异常、元数据失败、缺失或摘要不符按产品合同回报。补偿清理与清除重试保留可定位的步骤，库和存储均回读核实。
- 测试覆盖写后读取、失权、删除、版本和旧记录兼容。第三方或真实桶验收记录实际提供方、授权范围和未覆盖动作。

**样板**　配置看 `src/lib/storage/config.ts`，操作看 `src/lib/storage/operations.ts`，对象状态与容量看 `src/features/stored-objects/dao.ts`。

### 写入、失权与回收对照

| 事件 | 可回读的状态 |
| --- | --- |
| 发起写入并分配对象键 | 元数据处于待完成态，用户成功状态等待摘要核对 |
| 写入成功、读回且摘要匹配 | 对象可转为 ready，依业务状态提供下载 |
| 写入、读回或校验失败 | 保存可恢复失败，补偿清理并保留可定位步骤 |
| 冻结品牌或撤销素材 | 再次访问按新授权拒绝，清除与审计仍依生命周期 |
| 到期清除 | 删除私有字节后保留最小 tombstone，旧文件名与对象键退出可见面 |

核对历史业务对象的兼容路径。对象状态、业务记录、权限和文件字节使用各自的真实来源。

[存储客户端合同](../oss/02-对象存储功能规格-SPEC.md#oss-sdk) · [对象命令](../oss/02-对象存储功能规格-SPEC.md#oss-commands) · [失败语义](../oss/02-对象存储功能规格-SPEC.md#oss-failures)
