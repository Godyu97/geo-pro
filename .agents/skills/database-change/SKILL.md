---
name: database-change
description: 维护 GeoPro 的 Better Auth Schema、SQLite3/PostgreSQL migration 与全量 DDL。用于结构生成、迁移审查、显式目标库升级或空库部署。
---

# GeoPro 数据库变更

执行前查 [双方言与事务](../../../docs/references/data-platform.md#dual-database)、[查询与索引](../../../docs/references/data-platform.md#query-design) 及 [迁移边界](../../../docs/references/data-platform.md#database-setup) 中与改动对应的章节。

## 生成与审核

1. 从实际迁移配置确认双方言入口。新增表、约束和索引按用例的归属、保留、读写路径及并发要求设计。
2. 涉及认证表时先运行 `pnpm db:auth-schema`，审核两份官方生成 Schema。普通业务表直接修改相应源 Schema。
3. 执行 `pnpm db:generate`。分别审核 PostgreSQL、SQLite 的 SQL、快照与 journal，核对旧数据、约束、索引、重跑和回滚。保留已应用的历史 migration。
4. 执行 `pnpm db:ddl`，审查双方言全量产物，再执行 `pnpm db:ddl:check`。同一次变更带齐 Schema、migration 和全量 DDL。查询或文档改动没有结构差异时沿用已有产物。

## 应用到已选目标

- 应用前确认后端、目标实例或文件以及环境授权。生成命令只产生结构文件。`pnpm db:migrate` 只动当前配置的后端，部署使用已提交且审核过的迁移。
- PostgreSQL 先安全设置目标的 `DATABASE_URL`，然后执行 `DATABASE_PROVIDER=postgresql pnpm db:migrate`。
- SQLite 本地示例为 `DATABASE_PROVIDER=sqlite SQLITE_PATH=./geo-pro-dev.sqlite pnpm db:migrate`。将示例文件替换为明确的目标文件，父目录须存在。
- 独立开发 PostgreSQL 可使用 `docker compose --env-file /path/to/private-compose.env -p geo-pro-local --profile local-postgres up -d postgres`。私有 env 文件由操作者配置，应用连接指向同一实例。
- 直接导入全量 DDL 仅用于 DBA 结构核对或隔离空库。PostgreSQL 在已安装客户端并安全配置连接的环境可用 `psql -X -v ON_ERROR_STOP=1 --single-transaction -f drizzle/ddl/postgresql.sql`。SQLite 启用外键并显式开事务。将这种库交给项目迁移前另核结构和历史。

## 验证和恢复

| 改动 | 验证 |
| --- | --- |
| Schema、迁移和全量 DDL | `pnpm db:ddl:check`，并分别核对隔离空库迁移、直接导入对照与旧版本升级 |
| 双库数据行为 | 对明确获准且已有真实数据的 PostgreSQL、SQLite 目标分别核对。缺少任一后端时报告该后端的数据行为未验证 |
| 查询、性能和索引 | 以登记的实际品牌和数据范围回读，保留实际 SQL 次数、计划与双方言差异 |
| Auth Schema | 已迁移的目标沿用持久化账号，经正常入口检查会话。可执行当前开发目标的 `pnpm test:live` |

涉及恢复、永久删除或故障演练时，先确认专供该操作的授权目标，使用获准的真实数据副本。日常持久化账号和品牌只用于已授权的操作。

在生产操作的明确授权内按 [运行手册](../../../docs/operations/m0-runbook.md) 执行备份和回读。含已清除品牌资料的备份按 [清除记录重放](../../../docs/tasks/B07-brand-purge.md#backup-replay) 在隔离环境恢复。缺页、清除失败或账务待核对时保留隔离并记录原因。
