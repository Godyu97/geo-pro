---
name: database-change
description: GeoPro 业务或 Better Auth Schema 生成、双方言迁移及全量 DDL 审核、授权目标升级与恢复。
---

# 数据库变更

## 生成与审核

1. 从[迁移配置与产物](../../../docs/references/data-platform.md#database-setup)定位两份源 Schema。查[方言与事务](../../../docs/references/data-platform.md#dual-database)和[表与索引](../../../docs/references/data-platform.md#query-design)对应小节，核对归属、保留、读写路径与并发。无结构差异沿用现有产物。
2. 认证表先 `pnpm db:auth-schema` 并审两份官方产物，业务表改双方言源 Schema。
3. `pnpm db:generate` 只生成文件。分别审 PostgreSQL、SQLite 的 SQL、快照、journal，检查旧数据、约束、索引、重跑与回滚。禁止绕过审核或替换已应用迁移。
4. `pnpm db:ddl` 生成并审两库全量结构，执行 `pnpm db:ddl:check`。同次变更带齐 Schema、迁移和 DDL。

## 应用到已选目标

确认后端、实例或文件及授权。部署只用已提交且审核的迁移。`pnpm db:migrate` 每次仅作用于当前后端。

- PostgreSQL 私下设置目标 `DATABASE_URL` 后执行 `DATABASE_PROVIDER=postgresql pnpm db:migrate`。
- SQLite 明确设置 `SQLITE_PATH` 并确认父目录存在，再执行 `DATABASE_PROVIDER=sqlite pnpm db:migrate`。
- 全量导入仅限 DBA 核对或隔离空库。持续管理的库用迁移。独立服务、导入与接管见[操作边界](../../../docs/references/data-platform.md#database-operations)。

## 验证和恢复

- 两库分别验证隔离空库迁移、直接导入对照和旧版升级。按[证据范围](../../../docs/references/data-platform.md#database-evidence)区分结构与行为。后者只用获准的两库真实存量数据，分列缺失后端。
- 查询和索引用登记品牌回读实际 SQL 次数、计划和双方言差异。Auth 改动在已迁移目标用持久化账号检查正常会话，开发目标跑 `pnpm test:live`。
- 生产按[获准运行手册](../../../docs/operations/m0-runbook.md)备份和回读。恢复、永久删除和故障演练需获准专用目标及真实副本。按[清除重放](../../../docs/tasks/B07-brand-purge.md#backup-replay)隔离恢复，缺页、清除失败或账务未清保持隔离并记录原因。
